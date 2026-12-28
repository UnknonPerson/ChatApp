const objectIdPattern = /^[0-9a-fA-F]{24}$/;

const asId = (value) => String(value?._id ?? value);

export const getUserRoomName = (userId) => `user:${asId(userId)}`;

const isValidId = (value) =>
    typeof value === "string" && objectIdPattern.test(value);

const respond = (callback, result) => {
    if (typeof callback === "function") {
        callback(result);
    }
};

const failure = (callback, message) => {
    respond(callback, {
        success: false,
        message,
        code: "RECEIPT_REQUEST_REJECTED",
        retryable: false,
    });
};

const receiptFor = (message, userId) =>
    message.receipts?.find((receipt) => asId(receipt.user) === asId(userId));

let lastReadTimestamp = 0;

const createReadTimestamp = () => {
    lastReadTimestamp = Math.max(Date.now(), lastReadTimestamp + 1);
    return new Date(lastReadTimestamp);
};

/** Register delivery and read handlers for an authenticated socket. */
export const registerReceiptSocketHandlers = (
    socket,
    { Conversation, Message, io }
) => {
    socket.on("message_delivered", async (payload, callback) => {
        try {
            const messageId = typeof payload === "string"
                ? payload
                : payload?.messageId;
            const suppliedConversationId = typeof payload === "object"
                ? payload?.conversationId
                : undefined;

            if (!isValidId(messageId)) {
                return failure(callback, "Invalid message ID");
            }

            if (
                suppliedConversationId !== undefined &&
                !isValidId(suppliedConversationId)
            ) {
                return failure(callback, "Invalid conversation ID");
            }

            const message = await Message.findById(messageId);
            if (!message) {
                return failure(callback, "Message not found");
            }

            const conversationId = asId(message.conversation);
            if (
                suppliedConversationId !== undefined &&
                suppliedConversationId.toLowerCase() !== conversationId.toLowerCase()
            ) {
                return failure(callback, "Message does not belong to this conversation");
            }

            const conversation = await Conversation.findOne({
                _id: conversationId,
                participants: socket.userId,
            });

            if (!conversation) {
                return failure(callback, "You are not authorized to acknowledge this message");
            }

            const deliveredAt = new Date();
            const updatedMessage = await Message.findOneAndUpdate(
                {
                    _id: messageId,
                    conversation: conversationId,
                    sender: { $ne: socket.userId },
                    receipts: {
                        $elemMatch: {
                            user: socket.userId,
                            deliveredAt: null,
                        },
                    },
                },
                {
                    $set: {
                        "receipts.$[receipt].deliveredAt": deliveredAt,
                    },
                },
                {
                    returnDocument: "after",
                    arrayFilters: [
                        {
                            "receipt.user": socket.userId,
                            "receipt.deliveredAt": null,
                        },
                    ],
                }
            );

            if (!updatedMessage) {
                // Re-read after the atomic update so concurrent acknowledgements
                // from another device observe the committed receipt state.
                const latestMessage = await Message.findById(messageId);
                const existingReceipt = receiptFor(latestMessage, socket.userId);
                if (existingReceipt?.deliveredAt) {
                    return respond(callback, {
                        success: true,
                        status: "delivered",
                        deliveredAt: existingReceipt.deliveredAt,
                        alreadyAcknowledged: true,
                    });
                }

                return failure(callback, "No delivery receipt exists for this user");
            }

            const updatedReceipt = receiptFor(updatedMessage, socket.userId);
            const status = {
                messageId: updatedMessage._id,
                conversationId,
                userId: socket.userId,
                status: "delivered",
                deliveredAt: updatedReceipt?.deliveredAt ?? deliveredAt,
            };

            if (!conversation.groupOwner || conversation.participants.some(id => asId(id) === asId(updatedMessage.sender))) {
                io.to(getUserRoomName(updatedMessage.sender)).emit("message_status_updated", status);
            }

            respond(callback, { success: true, ...status });
        } catch (error) {
            console.error("Delivery acknowledgment error:", error);
            respond(callback, {
                success: false,
                message: "Failed to acknowledge message delivery",
                code: "RECEIPT_PROCESSING_FAILED",
                retryable: true,
            });
        }
    });

    socket.on("mark_messages_read", async (payload = {}, callback) => {
        try {
            const { conversationId, messageIds } = payload ?? {};

            if (!isValidId(conversationId)) {
                return failure(callback, "Invalid conversation ID");
            }

            if (
                !Array.isArray(messageIds) ||
                messageIds.length === 0 ||
                messageIds.length > 100 ||
                !messageIds.every(isValidId)
            ) {
                return failure(callback, "Invalid message IDs");
            }

            const conversation = await Conversation.findOne({
                _id: conversationId,
                participants: socket.userId,
            });

            if (!conversation) {
                return failure(callback, "You are not authorized to read this conversation");
            }

            const uniqueMessageIds = [...new Set(messageIds.map((id) => id.toLowerCase()))];
            const readAt = createReadTimestamp();

            const updateResult = await Message.updateMany(
                {
                    _id: { $in: uniqueMessageIds },
                    conversation: conversationId,
                    sender: { $ne: socket.userId },
                    receipts: {
                        $elemMatch: {
                            user: socket.userId,
                            readAt: null,
                        },
                    },
                },
                {
                    $set: {
                        "receipts.$[receipt].readAt": readAt,
                    },
                },
                {
                    arrayFilters: [
                        {
                            "receipt.user": socket.userId,
                            "receipt.readAt": null,
                        },
                    ],
                }
            );

            if (updateResult.modifiedCount > 0) {
                io.to(getUserRoomName(socket.userId)).emit("unread_changed", { conversationId });
            }
            const updatedMessages = updateResult.modifiedCount > 0
                ? await Message.find({
                    _id: { $in: uniqueMessageIds },
                    conversation: conversationId,
                    sender: { $ne: socket.userId },
                    receipts: {
                        $elemMatch: {
                            user: socket.userId,
                            readAt,
                        },
                    },
                }).select("_id sender")
                : [];
            const messagesBySender = new Map();

            for (const message of updatedMessages) {
                const senderId = asId(message.sender);
                const senderMessages = messagesBySender.get(senderId) ?? [];
                senderMessages.push(message._id);
                messagesBySender.set(senderId, senderMessages);
            }

            for (const [senderId, updatedMessageIds] of messagesBySender) {
                if (conversation.groupOwner && !conversation.participants.some(id => asId(id) === senderId)) continue;
                io.to(getUserRoomName(senderId)).emit("messages_read", {
                    conversationId,
                    userId: socket.userId,
                    messageIds: updatedMessageIds,
                    readAt,
                });
            }

            respond(callback, {
                success: true,
                conversationId,
                messageIds: updatedMessages.map((message) => message._id),
                readAt,
            });
        } catch (error) {
            console.error("Mark messages read error:", error);
            respond(callback, {
                success: false,
                message: "Failed to acknowledge message reads",
                code: "RECEIPT_PROCESSING_FAILED",
                retryable: true,
            });
        }
    });
};
