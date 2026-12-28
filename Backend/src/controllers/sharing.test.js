import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import Conversation from '../models/conversation.model.js'
import Message from '../models/message.model.js'
import routes from '../routes/message.route.js'
import { generateAccessToken } from '../utils/token.js'
import { changeGroup } from './group.controller.js'

const owner = 'a'.repeat(24)
const member = 'b'.repeat(24)
const id = 'c'.repeat(24)

test('multipart HTTP retries, private downloads and file type checks with in-memory model doubles', async t => {
  const app = express()
  app.use((await import('cookie-parser')).default())
  app.use('/messages', routes)
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/messages/attachments'
  process.env.JWT_SECRET = randomUUID()
  const headers = { cookie: 'accessToken=' + generateAccessToken(owner) }
  let stored
  let authorized = true
  const chat = new Conversation({ _id: id, participants: [owner, member] })
  t.mock.method(Conversation, 'findById', async () => chat)
  t.mock.method(Conversation, 'exists', async () => authorized)
  t.mock.method(Conversation, 'updateOne', async () => ({ matchedCount: 1 }))
  t.mock.method(Message, 'create', async data => (stored = new Message(data)))
  t.mock.method(Message, 'findOne', query => query.clientMessageId ? stored : {
    sort() { return this }, select() { return this }, lean() { return stored },
  })
  t.mock.method(Message, 'findById', () => {
    const projected = stored.toObject()
    delete projected.attachmentBytes
    return { ...projected, select: field => field === '+attachmentBytes' ? stored : { lean: () => projected } }
  })
  const form = new FormData()
  form.append('conversationId', id)
  form.append('clientMessageId', randomUUID())
  const send = (text, name) => {
    form.set('attachment', new Blob([text]), name)
    return fetch(url, { headers, method: 'POST', body: form })
  }
  assert.equal((await send('invalid', 'fake.png')).status, 400)
  const response = await send('hello', 'hello.txt')
  assert.equal(response.status, 201)
  const { data } = await response.json()
  assert.equal(data.attachmentBytes, undefined)
  assert.equal(data.receipts[0].user, member)
  assert.equal((await send('hello', 'hello.txt')).status, 200)
  assert.equal((await send('changed', 'hello.txt')).status, 409)
  const download = () => fetch(url + '/' + data._id, { headers })
  assert.equal(await (await download()).text(), 'hello')
  authorized = false
  assert.equal((await download()).status, 404)
})

test('ownership transfer requires an existing member and leave removes only the caller', async t => {
  const chat = new Conversation({ _id: id, participants: [owner, member], groupOwner: owner })
  const req = { params: { id, memberId: id }, user: { userId: owner }, app: { locals: {} } }
  const res = { status: status => ({ json: () => status }), json: body => body }
  t.mock.method(Conversation, 'findOne', async () => chat)
  const update = t.mock.method(Conversation, 'findOneAndUpdate', () => ({
    populate() { return { populate: async () => chat } },
  }))
  assert.equal(await changeGroup('transfer')(req, res), 400)
  req.params.memberId = member
  await changeGroup('transfer')(req, res)
  assert.equal(update.mock.calls[0].arguments[0].groupOwner, owner)
  assert.deepEqual(update.mock.calls[0].arguments[1], { $set: { groupOwner: member } })
  delete req.params.memberId
  await changeGroup('leave')(req, res)
  assert.deepEqual(update.mock.calls[1].arguments[0].groupOwner, { $exists: true, $ne: owner })
  assert.deepEqual(update.mock.calls[1].arguments[1], { $pull: { participants: owner } })
})
