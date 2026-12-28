import test from "node:test";
import assert from "node:assert/strict";
import { registerReceiptSocketHandlers } from "./receiptSocketHandlers.js";

const ids = {
    conversationA: "100000000000000000000001",
    conversationB: "100000000000000000000002",
    sender: "200000000000000000000001",
    recipientA: "200000000000000000000002",
    recipientB: "200000000000000000000003",
    outsider: "200000000000000000000004",
    messageA: "300000000000000000000001",
    messageB: "300000000000000000000002",
};

const createHarness = ({ userId, conversations, messages }) => {
    const handlers = new Map();
    const emitted = [];
  let updateManyCalls = 0;
    const socket = {
        userId,
        on: (event, handler) => handlers.set(event, handler),
    };
    const io = {
        to: (room) => ({
            emit: (event, payload) => emitted.push({ room, event, payload }),
        }),
    };

    const Conversation = {
        findOne: async ({ _id, participants }) => conversations.find(
            (conversation) => conversation._id === String(_id) &&
                conversation.participants.includes(String(participants))
        ) ?? null,
    };

    const Message = {
        findById: async (messageId) => messages.find(
            (message) => message._id === String(messageId)
        ) ?? null,
        findOneAndUpdate: async (filter, update, options) => {
            const message = messages.find((entry) =>
                entry._id === String(filter._id) &&
                entry.conversation === String(filter.conversation) &&
                entry.sender !== String(filter.sender.$ne)
            );

            if (!message) return null;

            const receiptFilter = filter.receipts.$elemMatch;
            const matchingReceipts = message.receipts.filter((receipt) =>
                receipt.user === String(receiptFilter.user) &&
                receipt[Object.keys(receiptFilter).find((key) => key !== "user")] === null
            );

            if (matchingReceipts.length === 0) return null;

            const arrayFilter = options.arrayFilters[0];
            const receiptUser = String(arrayFilter["receipt.user"]);
            const timestampField = Object.keys(arrayFilter).find(
                (key) => key !== "receipt.user"
            ).split(".")[1];
            const updateField = Object.keys(update.$set)[0].split(".").at(-1);
            const timestamp = Object.values(update.$set)[0];

            for (const receipt of message.receipts) {
                if (
                    receipt.user === receiptUser &&
                    receipt[timestampField] === null
                ) {
                    receipt[updateField] = timestamp;
                }
            }

            return message;
        },
        updateMany: async (filter, update, options) => {
            updateManyCalls += 1;
            const ids = new Set(filter._id.$in.map(String));
            let modifiedCount = 0;

            for (const message of messages) {
                if (
                    !ids.has(message._id) ||
                    message.conversation !== String(filter.conversation) ||
                    message.sender === String(filter.sender.$ne)
                ) continue;

                const receiptFilter = filter.receipts.$elemMatch;
                const timestampField = Object.keys(receiptFilter).find((key) => key !== "user");
                const arrayFilter = options.arrayFilters[0];
                const receiptUser = String(arrayFilter["receipt.user"]);
                const updateField = Object.keys(update.$set)[0].split(".").at(-1);
                const timestamp = Object.values(update.$set)[0];
                const matchingReceipts = message.receipts.filter((receipt) =>
                    receipt.user === String(receiptFilter.user) &&
                    receipt[receiptFilter.timestampField ?? timestampField] === null
                );

                if (matchingReceipts.length === 0) continue;

                for (const receipt of message.receipts) {
                    if (receipt.user === receiptUser && receipt[timestampField] === null) {
                        receipt[updateField] = timestamp;
                        modifiedCount += 1;
                    }
                }
            }

            return { modifiedCount };
        },
        find: (filter) => ({
            select: async () => messages.filter((message) => {
                const ids = new Set(filter._id.$in.map(String));
                const readAt = filter.receipts.$elemMatch.readAt;
                return ids.has(message._id) &&
                    message.conversation === String(filter.conversation) &&
                    message.sender !== String(filter.sender.$ne) &&
                    message.receipts.some((receipt) =>
                        receipt.user === String(filter.receipts.$elemMatch.user) &&
                        receipt.readAt?.getTime() === readAt.getTime()
                    );
            }),
        }),
    };

    registerReceiptSocketHandlers(socket, { Conversation, Message, io });

    return {
        emitted,
        messages,
        get updateManyCalls() { return updateManyCalls; },
        call: (event, ...args) => handlers.get(event)(...args),
    };
};

const conversation = (id, participants) => ({ _id: id, participants });
const message = (id, conversationId, senderId, recipients) => ({
    _id: id,
    conversation: conversationId,
    sender: senderId,
    receipts: recipients.map((user) => ({
        user,
        deliveredAt: null,
        readAt: null,
    })),
});

test("rejects invalid delivery message IDs", async () => {
    const harness = createHarness({ userId: ids.recipientA, conversations: [], messages: [] });
    let response;

    await harness.call("message_delivered", "bad-id", (result) => { response = result; });

    assert.equal(response.success, false);
    assert.equal(harness.emitted.length, 0);
});

test("returns a retryable generic error when receipt storage fails", async () => {
    const handlers = new Map();
    const socket = {
        userId: ids.recipientA,
        on: (event, handler) => handlers.set(event, handler),
    };
    const io = { to: () => ({ emit: () => assert.fail("unexpected broadcast") }) };
    registerReceiptSocketHandlers(socket, {
        Conversation: { findOne: async () => { throw new Error("private database detail"); } },
        Message: { findById: async () => ({
            _id: ids.messageA,
            conversation: ids.conversationA,
            sender: ids.sender,
        }) },
        io,
    });
    let response;

    await handlers.get("message_delivered")(ids.messageA, (result) => { response = result; });

    assert.equal(response.success, false);
    assert.equal(response.code, "RECEIPT_PROCESSING_FAILED");
    assert.equal(response.retryable, true);
    assert.equal(response.message.includes("private database detail"), false);
});

test("rejects an unauthorized delivery acknowledgement", async () => {
    const harness = createHarness({
        userId: ids.outsider,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA])],
        messages: [message(ids.messageA, ids.conversationA, ids.sender, [ids.recipientA])],
    });
    let response;

    await harness.call("message_delivered", ids.messageA, (result) => { response = result; });

    assert.equal(response.success, false);
    assert.equal(harness.messages[0].receipts[0].deliveredAt, null);
    assert.equal(harness.emitted.length, 0);
});

test("rejects a delivery acknowledgement naming the wrong conversation", async () => {
    const harness = createHarness({
        userId: ids.recipientA,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA])],
        messages: [message(ids.messageA, ids.conversationA, ids.sender, [ids.recipientA])],
    });
    let response;

    await harness.call("message_delivered", {
        messageId: ids.messageA,
        conversationId: ids.conversationB,
    }, (result) => { response = result; });

    assert.equal(response.success, false);
    assert.equal(harness.messages[0].receipts[0].deliveredAt, null);
    assert.equal(harness.emitted.length, 0);
});

test("delivery updates only the authenticated recipient and reaches sender sockets", async () => {
    const harness = createHarness({
        userId: ids.recipientA,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA, ids.recipientB])],
        messages: [message(ids.messageA, ids.conversationA, ids.sender, [ids.recipientA, ids.recipientB])],
    });
    let response;

    await harness.call("message_delivered", ids.messageA, (result) => { response = result; });

    assert.equal(response.success, true);
    assert.ok(harness.messages[0].receipts[0].deliveredAt instanceof Date);
    assert.equal(harness.messages[0].receipts[1].deliveredAt, null);
    assert.equal(harness.emitted.length, 1);
    assert.equal(harness.emitted[0].room, `user:${ids.sender}`);
    assert.equal(harness.emitted[0].event, "message_status_updated");
});

test("repeated delivery acknowledgements are idempotent", async () => {
    const harness = createHarness({
        userId: ids.recipientA,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA])],
        messages: [message(ids.messageA, ids.conversationA, ids.sender, [ids.recipientA])],
    });
    let firstResponse;
    let secondResponse;

    await harness.call("message_delivered", ids.messageA, (result) => { firstResponse = result; });
    await harness.call("message_delivered", ids.messageA, (result) => { secondResponse = result; });

    assert.equal(firstResponse.success, true);
    assert.equal(secondResponse.success, true);
    assert.equal(secondResponse.alreadyAcknowledged, true);
    assert.equal(harness.emitted.length, 1);
});

test("rejects invalid read conversation and message IDs", async () => {
    const harness = createHarness({ userId: ids.recipientA, conversations: [], messages: [] });
    let badConversation;
    let badMessage;

    await harness.call("mark_messages_read", {
        conversationId: "bad-id",
        messageIds: [ids.messageA],
    }, (result) => { badConversation = result; });
    await harness.call("mark_messages_read", {
        conversationId: ids.conversationA,
        messageIds: ["bad-id"],
    }, (result) => { badMessage = result; });

    assert.equal(badConversation.success, false);
    assert.equal(badMessage.success, false);
});

test("rejects read batches larger than the server limit", async () => {
    const harness = createHarness({
        userId: ids.recipientA,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA])],
        messages: [],
    });
    let response;
    const messageIds = Array.from({ length: 101 }, (_, index) =>
        (BigInt(index) + 1n).toString(16).padStart(24, "0")
    );

    await harness.call("mark_messages_read", {
        conversationId: ids.conversationA,
        messageIds,
    }, (result) => { response = result; });

    assert.equal(response.success, false);
    assert.equal(response.retryable, false);
    assert.equal(harness.updateManyCalls, 0);
});

test("read updates never cross the specified conversation boundary", async () => {
    const harness = createHarness({
        userId: ids.recipientA,
        conversations: [
            conversation(ids.conversationA, [ids.sender, ids.recipientA]),
            conversation(ids.conversationB, [ids.sender, ids.recipientA]),
        ],
        messages: [message(ids.messageB, ids.conversationB, ids.sender, [ids.recipientA])],
    });
    let response;

    await harness.call("mark_messages_read", {
        conversationId: ids.conversationA,
        messageIds: [ids.messageB],
    }, (result) => { response = result; });

    assert.equal(response.success, true);
    assert.deepEqual(response.messageIds, []);
    assert.equal(harness.messages[0].receipts[0].readAt, null);
    assert.equal(harness.emitted.length, 0);
});

test("read acknowledgements reject users outside the conversation", async () => {
    const harness = createHarness({
        userId: ids.outsider,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA])],
        messages: [message(ids.messageA, ids.conversationA, ids.sender, [ids.recipientA])],
    });
    let response;

    await harness.call("mark_messages_read", {
        conversationId: ids.conversationA,
        messageIds: [ids.messageA],
    }, (result) => { response = result; });

    assert.equal(response.success, false);
    assert.equal(harness.messages[0].receipts[0].readAt, null);
    assert.equal(harness.emitted.length, 0);
});

test("read acknowledgements update only that recipient and broadcast once to the sender", async () => {
    const harness = createHarness({
        userId: ids.recipientA,
        conversations: [conversation(ids.conversationA, [ids.sender, ids.recipientA, ids.recipientB])],
        messages: [message(ids.messageA, ids.conversationA, ids.sender, [ids.recipientA, ids.recipientB])],
    });
    let firstResponse;
    let secondResponse;
    const payload = {
        conversationId: ids.conversationA,
        messageIds: [ids.messageA, ids.messageA],
    };

    await harness.call("mark_messages_read", payload, (result) => { firstResponse = result; });
    await harness.call("mark_messages_read", payload, (result) => { secondResponse = result; });

    assert.equal(firstResponse.success, true);
    assert.equal(firstResponse.messageIds.length, 1);
    assert.equal(secondResponse.success, true);
    assert.deepEqual(secondResponse.messageIds, []);
    assert.ok(harness.messages[0].receipts[0].readAt instanceof Date);
    assert.equal(harness.messages[0].receipts[1].readAt, null);
    assert.equal(harness.emitted.length, 2);
    assert.deepEqual(harness.emitted[0], {
        room: `user:${ids.recipientA}`,
        event: "unread_changed",
        payload: { conversationId: ids.conversationA },
    });
    assert.equal(harness.emitted[1].room, `user:${ids.sender}`);
    assert.equal(harness.emitted[1].event, "messages_read");
});
