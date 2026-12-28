import User from '../models/user.model.js'
import Conversation from '../models/conversation.model.js'
import mongoose from 'mongoose';
import { getUserRoomName } from "../utils/receiptSocketHandlers.js";
import Message from "../models/message.model.js";


const creating = new Map();

export const createConversation = async (req, res) => {
    let key;
    let release;
    try {
        const { receiverId } = req.body ?? {};
        const senderId = req.user.userId;

        if (typeof receiverId !== "string" || !mongoose.Types.ObjectId.isValid(receiverId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid receiver ID"
            });
        }

        if (new mongoose.Types.ObjectId(receiverId).equals(senderId)) {
            return res.status(400).json({
                success: false,
                message: "You cannot create a conversation with yourself"
            });
        }
        const receiver = await User.findById(receiverId);

        if (!receiver) {
            return res.status(404).json({
                success: false,
                message: "Receiver not found"
            });
        }

        // Serialize both directions of the same pair in this process.
        key = [String(senderId), receiverId.toLowerCase()].sort().join(":");
        while (creating.has(key)) await creating.get(key);
        creating.set(key, new Promise(resolve => { release = resolve; }));
        const existingConversation = await Conversation.findOne({
            groupOwner: { $exists: false },
            participants: {
                $all: [senderId, receiverId]
            },
            $expr: {
                $eq: [{ $size: "$participants" }, 2]
            }
        });

        if (existingConversation) {
            return res.status(200).json({
                success: true,
                message: "Conversation already exists",
                conversation: existingConversation
            });
        }

        const newConversation = await Conversation.create({
            participants: [senderId, receiverId]
        });

        const rooms = newConversation.participants.map(getUserRoomName);
        req.app.locals.io?.to(rooms).emit("conversation_created", {
            conversationId: String(newConversation._id)
        });

        return res.status(201).json({
            success: true,
            message: "Conversation created successfully",
            conversation: newConversation
        });
    } catch (error) {
        console.error("Create conversation error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create conversation"
        });
    } finally {
        if (release) {
            creating.delete(key);
            release();
        }
    }
};

export const getConversations = async (req, res) => {
    try {
        const userId = req.user.userId;

        const { before, beforeId } = req.query ?? {};
        const filter = { participants: userId };
        if (before !== undefined || beforeId !== undefined) {
            if (typeof before !== "string" || !Number.isFinite(Date.parse(before)) ||
                typeof beforeId !== "string" || !mongoose.Types.ObjectId.isValid(beforeId)) {
                return res.status(400).json({ success: false, message: "Invalid conversation cursor" });
            }
            const date = new Date(before);
            filter.$or = [{ updatedAt: { $lt: date } }, { updatedAt: date, _id: { $lt: beforeId } }];
        }
        const conversations = await Conversation.find(filter)
            .populate("participants", "username profilePicture")
            .populate("lastMessage")
            .sort({ updatedAt: -1, _id: -1 })
            .limit(101)
            .lean();
        const more = conversations.length > 100;
        if (more) conversations.pop();
        const tail = conversations.at(-1);

        // Aggregation doesn't cast JWT strings to ObjectIds. Match whole messages
        // so even duplicate pending receipts contribute only once.
        const reader = new mongoose.Types.ObjectId(userId);
        const counts = conversations.length ? await Message.aggregate([
            { $match: {
                conversation: { $in: conversations.map(item => item._id) },
                sender: { $ne: reader },
                receipts: { $elemMatch: { user: reader, readAt: null } },
            } },
            { $group: { _id: "$conversation", unreadCount: { $sum: 1 } } },
        ]) : [];
        const byId = new Map(counts.map(row => [String(row._id), row.unreadCount]));
        for (const item of conversations) {
            item.unreadCount = byId.get(String(item._id)) ?? 0;
        }

        return res.status(200).json({
            success: true,
            count: conversations.length,
            nextCursor: more ? { before: tail.updatedAt, beforeId: tail._id } : null,
            conversations
        });

    } catch (error) {
        console.error("Get conversations error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch conversations"
        });
    }
};

