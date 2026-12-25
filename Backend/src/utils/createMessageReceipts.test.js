import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createMessageReceipts } from "./createMessageReceipts.js";

test("creates one pending receipt for each recipient and none for the sender", () => {
    const senderId = new mongoose.Types.ObjectId();
    const recipientA = new mongoose.Types.ObjectId();
    const recipientB = new mongoose.Types.ObjectId();

    const receipts = createMessageReceipts(
        [senderId, recipientA, recipientB],
        senderId.toString()
    );

    assert.deepEqual(
        receipts.map((receipt) => receipt.user.toString()),
        [recipientA.toString(), recipientB.toString()]
    );
    assert.ok(receipts.every((receipt) =>
        receipt.deliveredAt === null && receipt.readAt === null
    ));
});

test("deduplicates ObjectId and populated participant representations", () => {
    const senderId = new mongoose.Types.ObjectId();
    const recipientId = new mongoose.Types.ObjectId();

    const receipts = createMessageReceipts(
        [
            senderId,
            recipientId,
            { _id: recipientId.toString(), username: "recipient" },
            senderId.toString(),
        ],
        { _id: senderId.toString() }
    );

    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].user.toString(), recipientId.toString());
});

test("returns no receipts when a conversation has no other participants", () => {
    const senderId = new mongoose.Types.ObjectId();

    assert.deepEqual(createMessageReceipts([senderId], senderId), []);
});
