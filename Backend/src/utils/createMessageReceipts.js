const getUserId = (user) => user?._id ?? user;

const normalizeUserId = (user) => {
    const userId = getUserId(user);

    if (userId === null || userId === undefined) {
        return null;
    }

    return userId.toString().toLowerCase();
};

/**
 * Build one pending delivery/read receipt for each conversation recipient.
 * Duplicate participant IDs and the authenticated sender are excluded.
 */
export const createMessageReceipts = (participants, senderId) => {
    const senderKey = normalizeUserId(senderId);
    const recipients = new Map();

    for (const participant of participants ?? []) {
        const participantKey = normalizeUserId(participant);

        if (!participantKey || participantKey === senderKey) {
            continue;
        }

        if (!recipients.has(participantKey)) {
            recipients.set(participantKey, getUserId(participant));
        }
    }

    return [...recipients.values()].map((user) => ({
        user,
        deliveredAt: null,
        readAt: null,
    }));
};
