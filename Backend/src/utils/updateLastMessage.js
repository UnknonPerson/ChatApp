// Compare-and-set prevents a slow send overwriting a newer preview.
// Re-read the indexed history head if another writer changed the pointer.
export async function updateLastMessage(Conversation, Message, conversation, sender) {
    let expected = conversation.lastMessage ?? null;
    for (let attempt = 0; attempt < 4; attempt++) {
        const latest = await Message.findOne({ conversation: conversation._id })
            .sort({ createdAt: -1, _id: -1 }).select("_id").lean();
        if (!latest || String(latest._id) === String(expected)) return;
        const filter = { _id: conversation._id, participants: sender };
        const result = await Conversation.updateOne(
            { ...filter, lastMessage: expected }, { $set: { lastMessage: latest._id } }
        );
        if (result.matchedCount) return;
        const current = await Conversation.findOne(filter).select("lastMessage").lean();
        if (!current) return;
        expected = current.lastMessage ?? null;
    }
    // Each conflict means another send already advanced the preview.
}
