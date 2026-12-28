import { createMessageReceipts } from "./createMessageReceipts.js";

const CLIENT_MESSAGE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isValidClientMessageId = (clientMessageId) =>
    typeof clientMessageId === "string" &&
    CLIENT_MESSAGE_ID_PATTERN.test(clientMessageId);

export class IdempotencyKeyConflictError extends Error {
    constructor() {
        super("This message ID was already used for a different message");
        this.name = "IdempotencyKeyConflictError";
        this.code = "IDEMPOTENCY_KEY_CONFLICT";
        this.statusCode = 409;
    }
}

const idempotencyQuery = ({ conversationId, senderId, clientMessageId }) => ({
    conversation: conversationId,
    sender: senderId,
    clientMessageId,
});

const assertSameRequest = (existingMessage, content, messageType, hash) => {
    if (
        existingMessage.content !== content ||
        existingMessage.messageType !== messageType || existingMessage.attachmentHash !== hash
    ) {
        throw new IdempotencyKeyConflictError();
    }
};

/** Create a message once per sender/conversation/client-generated key. */
export const createIdempotentMessage = async ({
    Message,
    conversation,
    senderId,
    content,
    attachment,
    clientMessageId,
}) => {
    const conversationId = conversation._id ?? conversation;
    const messageType = attachment ? "file" : "text";
    const messageData = {
        conversation: conversationId,
        sender: senderId,
        content,
        messageType,
        ...attachment,
        receipts: createMessageReceipts(conversation.participants, senderId),
    };

    if (!clientMessageId) {
        return {
            message: await Message.create(messageData),
            created: true,
        };
    }

    const normalizedClientMessageId = clientMessageId.toLowerCase();
    const query = idempotencyQuery({
        conversationId,
        senderId,
        clientMessageId: normalizedClientMessageId,
    });
    const existingMessage = await Message.findOne(query);

    if (existingMessage) {
        assertSameRequest(existingMessage, content, messageType, attachment?.attachmentHash);
        return { message: existingMessage, created: false };
    }

    try {
        return {
            message: await Message.create({
                ...messageData,
                clientMessageId: normalizedClientMessageId,
            }),
            created: true,
        };
    } catch (error) {
        if (error.code !== 11000) throw error;

        // A concurrent request may have won the unique compound index race.
        const racedMessage = await Message.findOne(query);
        if (!racedMessage) throw error;

        assertSameRequest(racedMessage, content, messageType, attachment?.attachmentHash);
        return { message: racedMessage, created: false };
    }
};
