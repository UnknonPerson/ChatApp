import test from 'node:test'
import assert from 'node:assert/strict'
import { searchUsers } from './user.controller.js'
import { createConversation } from './conversation.controller.js'
import User from '../models/user.model.js'
import Conversation from '../models/conversation.model.js'

const userId = '1'.repeat(24)
const receiverId = '2'.repeat(24)
const user = { userId }
const res = { status(code) { return { json: body => ({ code, body }) } } }

test('username search validates length, treats punctuation literally and excludes self', async t => {
  for (const query of [' a ', 'x'.repeat(21), ['abc'], 'a\0b', null]) {
    assert.equal((await searchUsers({ user, query: { query } }, res)).code, 400)
  }
  const find = t.mock.method(User, 'find', () => ({
    select: fields => {
      assert.equal(fields, '_id username profilePicture')
      return { limit: n => { assert.equal(n, 10); return [] } }
    }
  }))
  await searchUsers({ user, query: { query: ' a.b[ ' } }, res)
  const filter = find.mock.calls[0].arguments[0]
  assert.equal(filter.username.$regex, 'a\\.b\\[')
  assert.equal(filter._id.$ne, userId)
})

test('only new chats notify both participant rooms and retries reuse the chat', async t => {
  let chat = null
  const events = []
  const io = { to: rooms => ({ emit: (event, data) => events.push({ rooms, event, data }) }) }
  const req = { user, body: { receiverId }, app: { locals: { io } } }
  t.mock.method(User, 'findById', async () => ({ _id: receiverId }))
  t.mock.method(Conversation, 'findOne', async () => chat)
  t.mock.method(Conversation, 'create', async data => (chat = { ...data, _id: 'chat' }))
  const reverse = { ...req, user: { userId: receiverId }, body: { receiverId: userId } }
  const responses = await Promise.all([createConversation(req, res), createConversation(reverse, res)])
  assert.deepEqual(responses.map(r => r.code).sort(), [200, 201])
  assert.equal((await createConversation(req, res)).code, 200)
  assert.deepEqual(events, [{
    rooms: ['user:' + userId, 'user:' + receiverId],
    event: 'conversation_created', data: { conversationId: 'chat' }
  }])
})
