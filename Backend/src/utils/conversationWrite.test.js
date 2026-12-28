import test from 'node:test'
import assert from 'node:assert/strict'
import { conversationWrite } from './conversationWrite.js'

test('writes wait for the same chat, release after errors and allow unrelated chats through', async () => {
  const chat = 'a'.repeat(24)
  const gate = Promise.withResolvers()
  const order = []
  const first = conversationWrite(chat, async () => {
    order.push('start')
    await gate.promise
    throw new Error('failed change')
  })
  const second = conversationWrite(chat.toUpperCase(), () => order.push('send'))
  const third = conversationWrite(chat, () => order.push('remove'))
  await conversationWrite('b'.repeat(24), () => order.push('other'))
  assert.deepEqual(order, ['start', 'other'])
  gate.resolve()
  await assert.rejects(first, /failed change/)
  await Promise.all([second, third])
  assert.deepEqual(order, ['start', 'other', 'send', 'remove'])
})
