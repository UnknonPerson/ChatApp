import test from "node:test";
import assert from "node:assert/strict";
import { createTypingSocketHandlers } from "./typingSocketHandlers.js";

const conversationId = "100000000000000000000001";
const otherConversationId = "100000000000000000000002";
const userA = "200000000000000000000001";
const userB = "200000000000000000000002";

const createHarness = () => {
    const events = [];
    const handlers = new Map();
    const timers = new Map();
    let timerId = 0;
    const io = {
        to: (room) => ({ emit: (event, payload) => events.push({ room, event, payload }) }),
    };
    const Conversation = {
        findOne: async ({ _id, participants }) =>
            [conversationId, otherConversationId].includes(String(_id)) &&
            [userA, userB].includes(String(participants))
                ? { _id: String(_id) }
                : null,
    };
    const registry = createTypingSocketHandlers({
        io,
        Conversation,
        schedule: (callback) => {
            const id = ++timerId;
            timers.set(id, callback);
            return id;
        },
        cancelSchedule: (id) => timers.delete(id),
    });
    const makeSocket = (id, userId, rooms = [conversationId]) => {
        const socketHandlers = new Map();
        const socket = {
            id,
            userId,
            rooms: new Set(rooms),
            on: (event, handler) => socketHandlers.set(event, handler),
            to: (room) => ({ emit: (event, payload) => events.push({ room, event, payload, from: id }) }),
            leave: async (room) => socket.rooms.delete(room),
        };
        registry.register(socket);
        handlers.set(id, socketHandlers);
        return socket;
    };
    const fire = async (socket, event, payload) => handlers.get(socket.id).get(event)(payload);
    return { events, timers, makeSocket, fire };
};

test("authorized typing broadcasts authenticated identity only to the conversation", async () => {
    const h = createHarness();
    const socket = h.makeSocket("socket-a", userA);
    await h.fire(socket, "typing", conversationId);
    assert.deepEqual(h.events, [{
        room: conversationId,
        event: "user_typing",
        payload: { conversationId, userId: userA },
        from: "socket-a",
    }]);
    await h.fire(socket, "typing", { conversationId, userId: userB });
    assert.equal(h.events.length, 1);
});

test("invalid IDs, outsiders, and sockets outside an authorized room cannot type", async () => {
    const h = createHarness();
    const outsider = h.makeSocket("outsider", "200000000000000000000099");
    const unjoined = h.makeSocket("unjoined", userA, []);
    await h.fire(outsider, "typing", conversationId);
    await h.fire(unjoined, "typing", conversationId);
    await h.fire(unjoined, "typing", "bad-id");
    assert.equal(h.events.length, 0);
});

test("stop cancels a typing start before membership lookup completes", async () => {
    const h = createHarness();
    const socket = h.makeSocket("socket-a", userA);
    const start = h.fire(socket, "typing", conversationId);
    await h.fire(socket, "stop_typing", conversationId);
    await start;
    assert.deepEqual(h.events, []);
    assert.equal(h.timers.size, 0);
});

test("stop typing clears only that user and disconnect cleans up", async () => {
    const h = createHarness();
    const a = h.makeSocket("socket-a", userA);
    const b = h.makeSocket("socket-b", userB);
    await h.fire(a, "typing", conversationId);
    await h.fire(b, "typing", conversationId);
    await h.fire(a, "stop_typing", conversationId);
    await h.fire(b, "disconnect");
    assert.deepEqual(h.events.filter((event) => event.event === "user_stopped_typing").map((event) => event.payload.userId), [userA, userB]);
});

test("multiple sockets for one user emit one start and stop after the last socket", async () => {
    const h = createHarness();
    const first = h.makeSocket("first", userA);
    const second = h.makeSocket("second", userA);
    await h.fire(first, "typing", conversationId);
    await h.fire(second, "typing", conversationId);
    assert.equal(h.events.filter((event) => event.event === "user_typing").length, 1);
    await h.fire(first, "disconnect");
    assert.equal(h.events.filter((event) => event.event === "user_stopped_typing").length, 0);
    await h.fire(second, "stop_typing", conversationId);
    assert.equal(h.events.filter((event) => event.event === "user_stopped_typing").length, 1);
});

test("leaving a conversation clears typing and expires stale typing state", async () => {
    const h = createHarness();
    const a = h.makeSocket("socket-a", userA);
    await h.fire(a, "typing", conversationId);
    await h.fire(a, "leave_conversation", conversationId);
    assert.equal(a.rooms.has(conversationId), false);
    assert.equal(h.events.at(-1).event, "user_stopped_typing");

    const b = h.makeSocket("socket-b", userB, [otherConversationId]);
    await h.fire(b, "typing", otherConversationId);
    const timeout = [...h.timers.values()][0];
    timeout();
    assert.equal(h.events.at(-1).room, otherConversationId);
    assert.equal(h.events.at(-1).event, "user_stopped_typing");
});
