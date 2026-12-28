import test from "node:test";
import assert from "node:assert/strict";
import { createPresenceSocketHandlers } from "./presenceSocketHandlers.js";

const alice = "100000000000000000000001";
const bob = "100000000000000000000002";
const cara = "100000000000000000000003";

const createHarness = (conversationSets = [[alice, bob], [alice, cara]]) => {
    const handlers = createPresenceSocketHandlers({
        io: {
            to: (room) => ({ emit: (event, payload) => events.push({ room, event, payload }) }),
        },
        Conversation: {
            find: ({ participants }) => ({
                lean() { return this; },
                cursor: () => conversationSets
                    .filter((members) => members.includes(String(participants)))
                    .map((members) => ({ participants: members })),
            }),
        },
    });
    const events = [];
    const makeSocket = (id, userId) => ({
        id,
        userId,
        emit: (event, payload) => events.push({ socket: id, event, payload }),
        join: () => {},
    });
    return { handlers, events, makeSocket };
};

test("multiple sockets keep a user online until the last one disconnects", async () => {
    const h = createHarness();
    const aliceOne = h.makeSocket("alice-1", alice);
    const aliceTwo = h.makeSocket("alice-2", alice);
    const bobSocket = h.makeSocket("bob-1", bob);
    h.handlers.connect(bobSocket);
    h.handlers.connect(aliceOne);
    h.handlers.connect(aliceTwo);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(h.events.filter((event) => event.event === "user_online" && event.payload.userId === alice).length, 1);
    h.handlers.disconnect(aliceOne);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.events.some((event) => event.event === "user_offline" && event.payload.userId === alice), false);
    assert.equal(h.handlers.getOnlineUserIds().includes(alice), true);

    h.handlers.disconnect(aliceTwo);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.events.filter((event) => event.event === "user_offline" && event.payload.userId === alice).length, 1);
});

test("snapshots include only online conversation peers and derive identity from the socket", async () => {
    const h = createHarness();
    const bobSocket = h.makeSocket("bob-1", bob);
    const aliceSocket = h.makeSocket("alice-1", alice);
    h.handlers.connect(bobSocket);
    h.handlers.connect(aliceSocket);
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(h.events.find((event) => event.socket === "alice-1" && event.event === "online_users").payload, [alice, bob]);
    assert.equal(h.events.some((event) => event.event === "user_online" && event.payload.userId === alice && event.room === `user:${cara}`), false);
});

test("duplicate disconnects and concurrent connection changes do not duplicate presence events", async () => {
    const h = createHarness();
    const bobSocket = h.makeSocket("bob-1", bob);
    const aliceSocket = h.makeSocket("alice-1", alice);
    h.handlers.connect(bobSocket);
    h.handlers.connect(aliceSocket);
    h.handlers.disconnect(aliceSocket);
    const reconnect = h.makeSocket("alice-2", alice);
    h.handlers.connect(reconnect);
    h.handlers.disconnect(aliceSocket);
    await new Promise((resolve) => setImmediate(resolve));

    const offlineEvents = h.events.filter((event) => event.event === "user_offline" && event.payload.userId === alice);
    const onlineEvents = h.events.filter((event) => event.event === "user_online" && event.payload.userId === alice);
    assert.equal(offlineEvents.length, 0);
    assert.equal(onlineEvents.length, 1);
    assert.equal(h.handlers.getOnlineUserIds().includes(alice), true);
});

test("conversation room changes do not alter global socket presence", () => {
    const h = createHarness();
    const rooms = new Set();
    const aliceSocket = {
        ...h.makeSocket("alice-1", alice),
        join: (room) => rooms.add(room),
        leave: (room) => rooms.delete(room),
    };
    h.handlers.connect(aliceSocket);
    rooms.add("conversation-a");
    rooms.delete("conversation-a");
    assert.deepEqual(h.handlers.getOnlineUserIds(), [alice]);
    assert.equal(rooms.has("conversation-a"), false);
    assert.deepEqual(h.handlers.getOnlineUserIds(), [alice]);
});

test("concurrent users receive presence only in relevant user rooms", async () => {
    const h = createHarness();
    const sockets = [
        h.makeSocket("alice-1", alice),
        h.makeSocket("bob-1", bob),
        h.makeSocket("cara-1", cara),
    ];
    for (const socket of sockets) h.handlers.connect(socket);
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(new Set(h.handlers.getOnlineUserIds()), new Set([alice, bob, cara]));
    const aliceOnlineRecipients = h.events
        .filter((event) => event.event === "user_online" && event.payload.userId === alice)
        .map((event) => event.room);
    assert.deepEqual(new Set(aliceOnlineRecipients), new Set([`user:${bob}`, `user:${cara}`]));

    for (const socket of sockets) h.handlers.disconnect(socket);
    assert.deepEqual(h.handlers.getOnlineUserIds(), []);
});
