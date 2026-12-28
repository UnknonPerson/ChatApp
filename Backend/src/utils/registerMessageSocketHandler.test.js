import test from "node:test";
import assert from "node:assert/strict";
import { registerMessageSocketHandler } from "./registerMessageSocketHandler.js";

const conversationId = "100000000000000000000001";
const senderId = "200000000000000000000001";
const recipientId = "200000000000000000000002";
const clientMessageId = "550e8400-e29b-41d4-a716-446655440000";

test("Socket.IO retry returns the existing message with the REST-compatible acknowledgement shape", async () => {
    const handlers = new Map();
    const messages = [];
    const broadcasts = [];
    let nextMessageId = 1;
    let conversationSaves = 0;
    const conversation = {
        _id: conversationId,
        participants: [senderId, recipientId],
    };
    const Conversation = {
        findById: async () => conversation,
        updateOne: async () => { conversationSaves += 1; return { matchedCount: 1 }; },
    };
    const Message = {
        findOne: (query) => !query.clientMessageId
            ? { sort() { return this; }, select() { return this; }, lean: () => messages.at(-1) }
            : messages.find((message) =>
            message.sender === query.sender &&
            message.conversation === query.conversation &&
            message.clientMessageId === query.clientMessageId
        ) ?? null,
        create: async (data) => {
            const message = {
                ...data,
                _id: String(nextMessageId++).padStart(24, "0"),
                populate: async () => message,
            };
            messages.push(message);
            return message;
        },
    };
    const io = {
        to: (room) => ({
            emit: (event, payload) => broadcasts.push({ room, event, payload }),
        }),
    };
    const socket = { userId: senderId, on: (event, handler) => handlers.set(event, handler) };
    registerMessageSocketHandler(socket, { Conversation, Message, io });
    const invoke = () => new Promise((resolve) => {
        handlers.get("send_message")({
            conversationId,
            content: " hello ",
            clientMessageId,
        }, resolve);
    });

    const first = await invoke();
    const retry = await invoke();

    assert.equal(first.success, true);
    assert.equal(retry.success, true);
    assert.equal(first.message, "Message sent successfully");
    assert.equal(retry.message, first.message);
    assert.equal(retry.data._id, first.data._id);
    assert.equal(messages.length, 1);
    assert.equal(conversationSaves, 1);
    assert.equal(broadcasts.length, 2);
    assert.deepEqual(broadcasts[0].room, [`user:${senderId}`, `user:${recipientId}`]);
});

test("Socket.IO rejects a malformed client message ID", async () => {
    const handlers = new Map();
    const socket = { userId: senderId, on: (event, handler) => handlers.set(event, handler) };
    registerMessageSocketHandler(socket, {
        Conversation: { findById: async () => assert.fail("should not query conversation") },
        Message: {},
        io: {},
    });

    const response = await new Promise((resolve) => {
        handlers.get("send_message")({ conversationId, content: "hello", clientMessageId: "bad" }, resolve);
    });

    assert.equal(response.success, false);
    assert.equal(response.code, "INVALID_CLIENT_MESSAGE_ID");
});
