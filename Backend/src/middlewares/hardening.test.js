import test from "node:test";
import assert from "node:assert/strict";
import { createBudget, limit, guardSocket, sendBudget } from "./rateLimit.js";
import { matchesImage, uploadProfilePictureMiddleware } from "./upload.middleware.js";
import { Readable } from "node:stream";
import { getMessages } from "../controllers/message.controller.js";
import { getConversations } from "../controllers/conversation.controller.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import { registerMessageSocketHandler } from "../utils/registerMessageSocketHandler.js";
import { updateLastMessage } from "../utils/updateLastMessage.js";

const id = "a".repeat(24);
const res = { status(code) { return { json: body => ({ code, body }) }; } };

test("REST limits isolate IPs, send Retry-After and reset", () => {
    let time = 0;
    const middleware = limit(createBudget(1, 1000, () => time));
    const run = ip => middleware({ ip }, {
        ...res, set(name, value) { assert.deepEqual([name, value], ["Retry-After", "1"]); }
    }, () => true);
    assert.equal(run("a"), true);
    assert.equal(run("b"), true);
    const failure = run("a");
    assert.equal(failure.code, 429);
    assert.equal(failure.body.code, "RATE_LIMITED");
    time = 1000;
    assert.equal(run("a"), true);
});

test("socket sends share the authenticated REST budget and leave reads independent", () => {
    let middleware;
    guardSocket({ userId: id, use: fn => { middleware = fn; } });
    for (let i = 0; i < 120; i++) assert.equal(sendBudget(id), null);
    let response;
    middleware(["send_message", { userId: "other" }, r => { response = r; }], assert.fail);
    assert.equal(response.code, "RATE_LIMITED");
    assert.equal(middleware(["mark_messages_read", {}], () => true), true);
});

test("invalid socket payloads never query storage, unauthorized send never broadcasts", async () => {
    let send;
    let lookups = 0;
    registerMessageSocketHandler({ userId: id, on: (_, fn) => { send = fn; } }, {
        Conversation: { findById: async () => { lookups++; return { participants: ["other"] }; } },
        io: { to: assert.fail },
    });
    for (const data of [null, [], { conversationId: id, content: {} },
        { conversationId: id, content: "x".repeat(5001) }, { conversationId: "bad", content: "x" }]) {
        let response;
        await send(data, r => { response = r; });
        assert.equal(response.success, false);
    }
    assert.equal(lookups, 0);
    let result;
    await send({ conversationId: id, content: "hello", sender: "other" }, r => { result = r; });
    assert.match(result.message, /not allowed/);
});

test("history rejects invalid pagination and unauthorized reads and caps pages at 50 messages", async t => {
    const req = { user: { userId: id }, params: { conversationId: id } };
    for (const query of [{ page: "10001" }, { limit: "1x" }, { page: ["1"] }, { page: "0" }]) {
        assert.equal((await getMessages({ ...req, query }, res)).code, 400);
    }
    assert.equal((await getConversations({ ...req, query: { before: "bad" } }, res)).code, 400);
    let member = false;
    t.mock.method(Conversation, "findById", async () => ({ participants: [{ equals: () => member }] }));
    req.query = { page: "2", limit: "999" };
    assert.equal((await getMessages(req, res)).code, 403);
    member = true;
    t.mock.method(Message, "find", () => ({
        populate() { return this; }, sort() { return this; },
        skip(n) { assert.equal(n, 50); return this; },
        limit(n) { assert.equal(n, 50); return this; },
        lean() { return []; },
    }));
    t.mock.method(Message, "countDocuments", async () => 100);
    assert.equal((await getMessages(req, res)).body.pagination.limit, 50);
});

test("profile uploads require matching JPEG, PNG or WebP signatures", () => {
    for (const [mimetype, hex] of [
        ["image/jpeg", "ffd8ffe000104a464946000101000001"],
        ["image/png", "89504e470d0a1a0a0000000d49484452"],
        ["image/webp", "52494646000000005745425056503858"],
    ]) {
        const buffer = Buffer.from(hex, "hex");
        assert.ok(matchesImage({ mimetype, buffer }));
        assert.equal(matchesImage({ mimetype: "image/gif", buffer }), false);
        assert.equal(matchesImage({ mimetype, buffer: Buffer.alloc(32) }), false);
    }
});

test("multipart middleware rejects oversized images and mismatched content before upload", async () => {
    for (const [size, expected] of [[5242881, 413], [24, 400]]) {
        const form = new FormData();
        form.append("profilePicture", new Blob([Buffer.alloc(size)], { type: "image/png" }), "pic.png");
        const request = new Request("http://localhost/", { method: "POST", body: form });
        const bytes = Buffer.from(await request.arrayBuffer());
        const req = Readable.from([bytes]);
        req.headers = { "content-type": request.headers.get("content-type"), "content-length": String(bytes.length) };
        const code = await new Promise((resolve, reject) => uploadProfilePictureMiddleware(req,
            { status: status => ({ json: () => resolve(status) }) }, () => reject(new Error("unexpected upload"))));
        assert.equal(code, expected);
    }
});

test("a competing newer preview wins the compare-and-set race", async () => {
    let latest = "first";
    let writes = 0;
    const query = read => ({ sort() { return this; }, select() { return this; }, lean: read });
    await updateLastMessage({
        updateOne(filter) {
            writes++;
            assert.equal(filter.lastMessage, null);
            latest = "newer";
            return { matchedCount: 0 };
        },
        findOne: () => query(() => ({ lastMessage: latest })),
    }, { findOne: () => query(() => ({ _id: latest })) }, { _id: id }, id);
    assert.equal(writes, 1);
});
