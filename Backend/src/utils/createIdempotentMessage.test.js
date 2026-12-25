import test from "node:test";
import assert from "node:assert/strict";
import Message from "../models/message.model.js";
import {
    createIdempotentMessage,
    IdempotencyKeyConflictError,
    isValidClientMessageId,
} from "./createIdempotentMessage.js";

const conversationA = "100000000000000000000001";
const conversationB = "100000000000000000000002";
const senderA = "200000000000000000000001";
const senderB = "200000000000000000000002";
const recipient = "200000000000000000000003";
const keyA = "550e8400-e29b-41d4-a716-446655440000";
const keyB = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";

const makeConversation = (id = conversationA) => ({
    _id: id,
    participants: [senderA, recipient],
});

const createStore = () => {
    const records = [];
    let nextId = 1;
    const MessageModel = {
        findOne: async (query) => records.find((message) =>
            String(message.sender) === String(query.sender) &&
            String(message.conversation) === String(query.conversation) &&
            message.clientMessageId === query.clientMessageId
        ) ?? null,
        create: async (data) => {
            if (data.clientMessageId && records.some((message) =>
                String(message.sender) === String(data.sender) &&
                String(message.conversation) === String(data.conversation) &&
                message.clientMessageId === data.clientMessageId
            )) {
                const error = new Error("duplicate key");
                error.code = 11000;
                throw error;
            }

            const message = { ...data, _id: String(nextId++).padStart(24, "0") };
            records.push(message);
            return message;
        },
    };

    return { MessageModel, records };
};

const send = (Message, {
    conversation = makeConversation(),
    senderId = senderA,
    content = "hello",
    clientMessageId = keyA,
} = {}) => createIdempotentMessage({
    Message,
    conversation,
    senderId,
    content,
    clientMessageId,
});

test("first send creates one message and retry returns that same message", async () => {
    const { MessageModel, records } = createStore();

    const first = await send(MessageModel);
    const retry = await send(MessageModel);

    assert.equal(first.created, true);
    assert.equal(retry.created, false);
    assert.equal(retry.message._id, first.message._id);
    assert.equal(records.length, 1);
    assert.equal(records[0].receipts.length, 1);
    assert.equal(records[0].receipts[0].user, recipient);
});

test("same content with different keys creates separate intentional messages", async () => {
    const { MessageModel, records } = createStore();

    const first = await send(MessageModel, { clientMessageId: keyA });
    const second = await send(MessageModel, { clientMessageId: keyB });

    assert.equal(first.created, true);
    assert.equal(second.created, true);
    assert.notEqual(first.message._id, second.message._id);
    assert.equal(records.length, 2);
});

test("idempotency scope allows different senders and conversations to reuse a key", async () => {
    const { MessageModel, records } = createStore();

    const senderOne = await send(MessageModel, { senderId: senderA });
    const senderTwo = await send(MessageModel, { senderId: senderB });
    const otherConversation = await send(MessageModel, {
        senderId: senderA,
        conversation: makeConversation(conversationB),
    });

    assert.equal(senderOne.created, true);
    assert.equal(senderTwo.created, true);
    assert.equal(otherConversation.created, true);
    assert.equal(records.length, 3);
});

test("a unique-index race resolves to the message created by the winning request", async () => {
    const { MessageModel, records } = createStore();
    const originalCreate = MessageModel.create;
    let raceInjected = false;
    MessageModel.create = async (data) => {
        if (!raceInjected) {
            raceInjected = true;
            records.push({
                ...data,
                _id: "999999999999999999999999",
            });
            const error = new Error("duplicate key");
            error.code = 11000;
            throw error;
        }
        return originalCreate(data);
    };

    const result = await send(MessageModel);

    assert.equal(result.created, false);
    assert.equal(result.message._id, "999999999999999999999999");
    assert.equal(records.length, 1);
});

test("reusing a key with different content returns a conflict", async () => {
    const { MessageModel } = createStore();
    await send(MessageModel, { content: "original" });

    await assert.rejects(
        send(MessageModel, { content: "different" }),
        IdempotencyKeyConflictError
    );
});

test("validates UUIDv4 client message IDs", () => {
    assert.equal(isValidClientMessageId(keyA), true);
    assert.equal(isValidClientMessageId(keyA.toUpperCase()), true);
    assert.equal(isValidClientMessageId("not-a-uuid"), false);
    assert.equal(isValidClientMessageId(123), false);
});

test("declares a unique sender/conversation/key compound index for keyed messages", () => {
    const indexes = Message.schema.indexes();
    const idempotencyIndex = indexes.find(([keys]) =>
        keys.sender === 1 &&
        keys.conversation === 1 &&
        keys.clientMessageId === 1
    );

    assert.ok(idempotencyIndex);
    assert.equal(idempotencyIndex[1].unique, true);
    assert.deepEqual(idempotencyIndex[1].partialFilterExpression, {
        clientMessageId: { $type: "string" },
    });
});
