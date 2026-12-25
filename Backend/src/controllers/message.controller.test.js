import test from "node:test";
import assert from "node:assert/strict";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import { sendMessage } from "./message.controller.js";

const conversationId = "100000000000000000000001";
const senderId = "200000000000000000000001";
const recipientId = "200000000000000000000002";
const clientMessageId = "550e8400-e29b-41d4-a716-446655440000";

const replaceStatic = (model, key, replacement) => {
    const original = Object.getOwnPropertyDescriptor(model, key);
    model[key] = replacement;
    return () => {
        if (original) Object.defineProperty(model, key, original);
        else delete model[key];
    };
};

test("REST retry returns the same message and does not advance lastMessage twice", async (t) => {
    const records = [];
    let nextMessageId = 1;
    let conversationSaves = 0;
    const restoreFindConversation = replaceStatic(Conversation, "findById", async () => ({
        _id: conversationId,
        participants: [{ equals: (id) => String(id) === senderId }, recipientId],
        save: async () => { conversationSaves += 1; },
    }));
    const restoreFindMessage = replaceStatic(Message, "findOne", async (query) =>
        records.find((message) =>
            message.sender === query.sender &&
            message.conversation === query.conversation &&
            message.clientMessageId === query.clientMessageId
        ) ?? null
    );
    const restoreCreateMessage = replaceStatic(Message, "create", async (data) => {
        const message = { ...data, _id: String(nextMessageId++).padStart(24, "0") };
        records.push(message);
        return message;
    });
    t.after(() => {
        restoreFindConversation();
        restoreFindMessage();
        restoreCreateMessage();
    });

    const request = {
        user: { userId: senderId },
        body: { conversationId, content: " hello ", clientMessageId },
    };
    const makeResponse = () => ({
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    });
    const firstResponse = makeResponse();
    const retryResponse = makeResponse();

    await sendMessage(request, firstResponse);
    await sendMessage(request, retryResponse);

    assert.equal(firstResponse.statusCode, 201);
    assert.equal(retryResponse.statusCode, 200);
    assert.equal(firstResponse.body.data._id, retryResponse.body.data._id);
    assert.equal(records.length, 1);
    assert.equal(conversationSaves, 1);
});
