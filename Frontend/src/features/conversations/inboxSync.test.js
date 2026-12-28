import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { attachInboxSync } from './inboxSync.js'
import reducer, { fetchConversations, setActiveConversation } from './conversationSlice.js'

test('duplicate messages, switching chats, confirmed reads and reconnect use absolute counts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const socket = new EventEmitter()
  let state
  let calls = 0
  let count = 1
  const detach = attachInboxSync(socket, async () => {
    const id = String(++calls)
    state = reducer(state, fetchConversations.pending(id, { background: true }))
    state = reducer(state, fetchConversations.fulfilled([
      { _id: 'a', unreadCount: count }, { _id: 'b', unreadCount: 3 },
    ], id))
  })
  const flush = async () => { t.mock.timers.tick(150); await Promise.resolve() }
  socket.emit('new_message', { _id: 'one' })
  socket.emit('new_message', { _id: 'one' })
  await flush()
  assert.equal(calls, 1)
  for (const id of ['a', 'b']) state = reducer(state, setActiveConversation(id))
  socket.emit('new_message', { _id: 'one' })
  await flush()
  assert.deepEqual(state.items.map(item => item.unreadCount), [1, 3])
  count = 0
  socket.emit('unread_changed')
  await flush()
  assert.equal(state.items[0].unreadCount, 0)
  assert.equal(state.activeConversationId, 'b')
  count = 4
  socket.emit('connect')
  await flush()
  assert.equal(state.items[0].unreadCount, 4)
  socket.emit('messages_read')
  socket.emit('message_status_updated')
  await flush()
  assert.equal(calls, 5)
  socket.emit('new_message')
  detach()
  await flush()
  assert.equal(calls, 5)
  assert.deepEqual(socket.eventNames(), [])
})

test('a read during an in-flight snapshot schedules one follow-up', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const socket = new EventEmitter()
  const { promise, resolve } = Promise.withResolvers()
  const refresh = t.mock.fn(() => promise)
  const detach = attachInboxSync(socket, refresh)
  socket.emit('new_message')
  t.mock.timers.tick(150)
  socket.emit('unread_changed')
  socket.emit('new_message')
  resolve()
  await promise
  t.mock.timers.tick(150)
  assert.equal(refresh.mock.calls.length, 2)
  detach()
})
