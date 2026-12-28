import Conversation from '../models/conversation.model.js'
import { conversationWrite } from "../utils/conversationWrite.js";
import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import Message from "../models/message.model.js";
import { getUserRoomName } from "../utils/receiptSocketHandlers.js";
import { updateLastMessage } from "../utils/updateLastMessage.js";
import {
    createIdempotentMessage,
    isValidClientMessageId,
} from "../utils/createIdempotentMessage.js";


export const sendMessage = (req, res) => conversationWrite(req.body?.conversationId, async () => {
    try {
        const { conversationId, content = "", clientMessageId } = req.body ?? {};
        const userId = req.user.userId;

        // 1. Validate conversation ID
        if (
            typeof conversationId !== "string" ||
            !mongoose.Types.ObjectId.isValid(conversationId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid conversation ID"
            });
        }

        // 2. Validate message content
        if (
            typeof content !== "string" ||
            (!req.file && !content.trim()) || content.length > 5000
        ) {
            return res.status(400).json({
                success: false,
                message: "Message must contain 1 to 5000 characters"
            });
        }

        if (
            clientMessageId !== undefined &&
            !isValidClientMessageId(clientMessageId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid client message ID",
                code: "INVALID_CLIENT_MESSAGE_ID",
            });
        }

        // 3. Find the conversation
        const conversation = await Conversation.findById(conversationId);

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found"
            });
        }

        // 4. Check whether the authenticated user is a participant
        const isParticipant = conversation.participants.some(
            participant => participant.equals(userId)
        );

        if (!isParticipant) {
            return res.status(403).json({
                success: false,
                message: "You are not a participant in this conversation"
            });
        }

        // 5. Create the message
        const { message: newMessage, created } = await createIdempotentMessage({
            Message,
            conversation,
            senderId: userId,
            content: content.trim(),
            attachment: req.file && {
                attachmentName: req.file.originalname,
                attachmentBytes: req.file.buffer,
                attachmentHash: createHash('sha256').update(req.file.originalname).update('\0').update(req.file.buffer).digest('hex'),
            },
            clientMessageId,
        });

        // Freshly created documents still contain fields excluded from query projections.
        const result = req.file ? await Message.findById(newMessage._id) : newMessage;
        if (created) {
            await updateLastMessage(Conversation, Message, conversation, userId);
            const io = req.app?.locals?.io;
            if (io) {
                const event = result.toObject();
                try {
                    await Message.populate(event, { path: "sender", select: "username profilePicture" });
                } catch {
                    // The send is committed. Clients also accept a sender ID.
                    event.sender = userId;
                }
                io.to(conversation.participants.map(getUserRoomName)).emit("new_message", event);
            }
        }

        // 7. Return the response
        return res.status(created ? 201 : 200).json({
            success: true,
            message: "Message sent successfully",
            data: result
        });

    } catch (error) {
        if (error.code === "IDEMPOTENCY_KEY_CONFLICT") {
            return res.status(409).json({
                success: false,
                message: error.message,
                code: error.code,
            });
        }

        console.error("Send message error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to send message"
        });
    }
});


export async function downloadAttachment(req, res) {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.sendStatus(400);
    const message = await Message.findById(id).select("conversation attachmentName").lean();
    if (!message?.attachmentName || !await Conversation.exists({ _id: message.conversation, participants: req.user.userId })) {
        return res.sendStatus(404);
    }
    const file = await Message.findById(id).select("+attachmentBytes");
    if (!file?.attachmentBytes) return res.sendStatus(404);
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    return res.attachment(message.attachmentName).type("application/octet-stream").send(file.attachmentBytes);
}

export const getMessages = async (req, res) => {
    try {
        // 1. Get conversation ID and authenticated user ID
        const { conversationId } = req.params;
        const userId = req.user.userId;

        // 2. Get pagination parameters
        const { page: rawPage = "1", limit: rawLimit = "20" } = req.query;
        const positive = value => typeof value === "string" && /^[1-9]\d{0,8}$/.test(value);
        if (!positive(rawPage) || !positive(rawLimit) || Number(rawPage) > 10000) {
            return res.status(400).json({ success: false, message: "Invalid pagination" });
        }
        const page = Number(rawPage);
        const limit = Math.min(50, Number(rawLimit));

        // 3. Validate conversation ID
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid conversation ID"
            });
        }

        // 4. Find conversation
        const conversation = await Conversation.findById(conversationId);

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found"
            });
        }

        // 5. Verify user is a participant
        const isParticipant = conversation.participants.some(
            participant => participant.equals(userId)
        );

        if (!isParticipant) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to view these messages"
            });
        }

        // 6. Calculate pagination offset
        const skip = (page - 1) * limit;

        // Run independent read-only queries after authorization.
        const filter = { conversation: conversationId };
        const [messages, totalMessages] = await Promise.all([
            Message.find(filter)
                .populate("sender", "username profilePicture")
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Message.countDocuments(filter),
        ]);

        messages.reverse();

        return res.status(200).json({
            success: true,
            messages,
            pagination: {
                currentPage: page,
                totalPages: Math.ceil(totalMessages / limit),
                totalMessages,
                limit,
                hasNextPage: page < Math.ceil(totalMessages / limit),
                hasPreviousPage: page > 1
            }
        });

    } catch (error) {
        console.error("Get messages error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch messages"
        });
    }
};
