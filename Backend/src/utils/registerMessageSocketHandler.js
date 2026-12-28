import {
    createIdempotentMessage,
    isValidClientMessageId,
} from "./createIdempotentMessage.js";
import { getUserRoomName } from "./receiptSocketHandlers.js";
import { updateLastMessage } from "./updateLastMessage.js";
import { conversationWrite } from "./conversationWrite.js";

const isValidConversationId = (id) =>
    typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);

const sameUser = (left, right) =>
    String(left?._id ?? left).toLowerCase() ===
    String(right?._id ?? right).toLowerCase();

export const registerMessageSocketHandler = (socket, { Conversation, Message, io }) => {
    socket.on("send_message", (data, callback) => conversationWrite(data?.conversationId, async () => {
        const respond = (result) => {
            if (typeof callback === "function") callback(result);
        };

        try {
            const { conversationId, content, clientMessageId } = data || {};

            if (!isValidConversationId(conversationId)) {
                return respond({ success: false, message: "Invalid conversation ID" });
            }

            if (typeof content !== "string" || !content.trim() || content.length > 5000) {
                return respond({ success: false, message: "Message must contain 1 to 5000 characters" });
            }

            if (
                clientMessageId !== undefined &&
                !isValidClientMessageId(clientMessageId)
            ) {
                return respond({
                    success: false,
                    message: "Invalid client message ID",
                    code: "INVALID_CLIENT_MESSAGE_ID",
                });
            }

            const conversation = await Conversation.findById(conversationId);
            if (!conversation) {
                return respond({ success: false, message: "Conversation not found" });
            }

            const isParticipant = conversation.participants.some((participant) =>
                sameUser(participant, socket.userId)
            );
            if (!isParticipant) {
                return respond({
                    success: false,
                    message: "You are not allowed to send messages here",
                });
            }

            const { message, created } = await createIdempotentMessage({
                Message,
                conversation,
                senderId: socket.userId,
                content: content.trim(),
                clientMessageId,
            });

            if (created) {
                await updateLastMessage(Conversation, Message, conversation, socket.userId);
            }

            await message.populate("sender", "username profilePicture");
            io.to(conversation.participants.map(getUserRoomName)).emit("new_message", message);
            respond({
                success: true,
                message: "Message sent successfully",
                data: message,
            });
        } catch (error) {
            if (error.code === "IDEMPOTENCY_KEY_CONFLICT") {
                return respond({
                    success: false,
                    message: error.message,
                    code: error.code,
                });
            }

            console.error("Send message error:", error);
            respond({
                success: false,
                message: "Failed to send message",
            });
        }
    }));
};
