import User from "../models/user.model.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import { getUserRoomName } from "../utils/receiptSocketHandlers.js";
import { conversationWrite } from "../utils/conversationWrite.js";

const validId = value => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const reject = (res, status, message) => res.status(status).json({ success: false, message });
const maxMembers = 50;

function notify(io, group, removed = []) {
    if (!io) return;
    const conversationId = String(group._id);
    if (removed.length) {
        const rooms = removed.map(getUserRoomName);
        io.in(rooms).socketsLeave(conversationId);
        io.to(rooms).emit("conversation_removed", { conversationId });
    }
    const remaining = group.participants.filter(user => !removed.includes(String(user._id ?? user)));
    if (remaining.length) io.to(remaining.map(getUserRoomName)).emit("group_changed", { conversationId });
}

export async function createGroup(req, res) {
    const { name, memberIds } = req.body ?? {};
    const owner = req.user.userId;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 60 || /[\u0000-\u001f]/.test(name)) {
        return reject(res, 400, "Enter a group name of 1 to 60 characters.");
    }
    if (!Array.isArray(memberIds) || memberIds.length < 1 || memberIds.length >= maxMembers || !memberIds.every(validId)) {
        return reject(res, 400, "Select 1 to 49 other people.");
    }
    const participants = [owner, ...memberIds.map(id => id.toLowerCase())];
    if (new Set(participants).size !== participants.length) return reject(res, 400, "Choose distinct members.");
    try {
        if (await User.countDocuments({ _id: { $in: participants } }) !== participants.length) {
            return reject(res, 404, "A selected account was not found.");
        }
        const group = await Conversation.create({ groupName: name.trim(), groupOwner: owner, participants });
        notify(req.app.locals.io, group);
        await group.populate("participants", "username profilePicture");
        return res.status(201).json({ success: true, conversation: group });
    } catch {
        return reject(res, 500, "Could not create the group.");
    }
}

export const changeGroup = action => async (req, res) => {
    const { id, memberId } = req.params;
    const leaving = action === "leave";
    if (!validId(id) || (!leaving && action !== "delete" && !validId(memberId))) return reject(res, 400, "Invalid ID.");
    const owner = req.user.userId;
    const target = leaving ? owner : memberId?.toLowerCase();
    if (!leaving && target === owner) return reject(res, 400, "The owner must remain in the group.");
    try {
        return await conversationWrite(id, async () => {
            const filter = { _id: id, groupOwner: leaving ? { $exists: true, $ne: owner } : owner, participants: owner };
            const group = await Conversation.findOne(filter);
            if (!group) return reject(res, 403, leaving ? "Only non-owner group members can leave." : "Only the group owner can do that.");
            const io = req.app.locals.io;
            if (leaving || action === "transfer") {
                if (!group.participants.some(user => String(user) === target)) return reject(res, 400, "Select a current member.");
                const updated = await Conversation.findOneAndUpdate(
                    { ...filter, participants: { $all: [owner, target] } },
                    leaving ? { $pull: { participants: owner } } : { $set: { groupOwner: target } },
                    { returnDocument: "after" }
                ).populate("participants", "username profilePicture").populate("lastMessage");
                if (!updated) return reject(res, 409, "Membership changed. Try again.");
                notify(io, updated, leaving ? [owner] : []);
                return res.json(leaving ? { success: true } : { success: true, conversation: updated });
            }
            if (action === "delete") {
                await Conversation.deleteOne(filter);
                notify(io, group, group.participants.map(String));
                await Message.deleteMany({ conversation: group._id });
                return res.json({ success: true });
            }
            const adding = action === "add";
            const exists = group.participants.some(user => String(user) === target);
            if (adding && !exists) {
                if (group.participants.length >= maxMembers) return reject(res, 409, "This group already has 50 members.");
                if (!await User.exists({ _id: target })) return reject(res, 404, "Account not found.");
            }
            if (exists !== adding) {
                const update = adding ? { $addToSet: { participants: target } } : { $pull: { participants: target } };
                await Conversation.updateOne(filter, update);
            }
            const updated = await Conversation.findOne(filter).populate("participants", "username profilePicture").populate("lastMessage");
            if (exists !== adding) notify(io, updated, adding ? [] : [target]);
            return res.json({ success: true, conversation: updated });
        });
    } catch {
        return reject(res, 500, "Could not complete the group change.");
    }
};
