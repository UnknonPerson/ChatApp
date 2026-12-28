import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { getConversations } from './conversation.controller.js'
import Conversation from '../models/conversation.model.js'
import Message from '../models/message.model.js'

test('inbox returns a stable continuation for the next 100 chats', async t => {
  const now = new Date()
  const rows = Array.from({ length: 101 }, () => ({ _id: new mongoose.Types.ObjectId(), updatedAt: now }))
  const find = t.mock.method(Conversation, 'find', () => ({
    populate() { return this }, sort() { return this }, limit() { return this },
    lean: async () => rows.slice(),
  }))
  t.mock.method(Message, 'aggregate', async () => [])
  const res = { status(code) { assert.equal(code, 200); return this }, json: body => body }
  const user = { userId: String(new mongoose.Types.ObjectId()) }
  const first = await getConversations({ user }, res)
  assert.equal(first.count, 100)
  assert.equal(first.nextCursor.beforeId, rows[99]._id)
  await getConversations({ user, query: JSON.parse(JSON.stringify(first.nextCursor)) }, res)
  const filter = find.mock.calls[1].arguments[0]
  assert.equal(filter.participants, user.userId)
  assert.equal(filter.$or[1]._id.$lt, String(rows[99]._id))
})

test('inbox counts pending incoming messages once across authorized conversations', async t => {
  const [me, peer, a, b, outside] = Array.from({ length: 5 }, () => new mongoose.Types.ObjectId())
  const query = {
    populate() { return this },
    sort(order) { assert.deepEqual(order, { updatedAt: -1, _id: -1 }); return this },
    limit(n) { assert.equal(n, 101); return this },
    lean: async () => [{ _id: b }, { _id: a }],
  }
  const find = t.mock.method(Conversation, 'find', () => query)
  const messages = []
  const aggregate = t.mock.method(Message, 'aggregate', async pipeline => {
    const [{ $match: match }, group] = pipeline
    assert.deepEqual(pipeline, [
      { $match: { conversation: { $in: [b, a] }, sender: { $ne: me },
        receipts: { $elemMatch: { user: me, readAt: null } } } },
      { $group: { _id: '$conversation', unreadCount: { $sum: 1 } } },
    ])
    const totals = new Map()
    for (const msg of messages) {
      const receipt = match.receipts.$elemMatch
      if (!match.conversation.$in.includes(msg.conversation) || msg.sender.equals(match.sender.$ne)) continue
      if (!msg.receipts.some(r => r.user.equals(receipt.user) && r.readAt === receipt.readAt)) continue
      totals.set(msg.conversation, (totals.get(msg.conversation) || 0) + group.$group.unreadCount.$sum)
    }
    return Array.from(totals, ([_id, unreadCount]) => ({ _id, unreadCount }))
  })
  const counts = async () => {
    const res = { status(code) { assert.equal(code, 200); return this }, json: body => body }
    const result = await getConversations({ user: { userId: String(me) } }, res)
    return result.conversations.map(c => c.unreadCount)
  }
  const pending = { user: me, readAt: null }
  messages.push({ conversation: a, sender: me, receipts: [pending] },
    { conversation: outside, sender: peer, receipts: [pending] },
    { conversation: a, sender: peer, receipts: [{ user: peer, readAt: null }, { user: me, readAt: new Date() }] })
  assert.deepEqual(await counts(), [0, 0])
  const incoming = { conversation: a, sender: peer, receipts: [pending, pending] }
  messages.push(incoming)
  assert.deepEqual(await counts(), [0, 1])
  messages.push({ ...incoming, conversation: b }, { ...incoming })
  assert.deepEqual(await counts(), [1, 2])
  incoming.receipts = [{ user: me, readAt: new Date() }]
  assert.deepEqual(await counts(), [1, 1])
  assert.deepEqual(find.mock.calls[0].arguments[0], { participants: String(me) })
  assert.equal(aggregate.mock.calls.length, 4)
})
