import test from 'node:test'
import assert from 'node:assert/strict'
import { attachPresenceListeners } from './presenceSocket.js'
import reducer from './presenceSlice.js'

const createSocket = () => {
  const listeners = new Map()
  return {
    listeners,
    on: (event, handler) => listeners.set(event, [...(listeners.get(event) || []), handler]),
    off: (event, handler) => listeners.set(event, (listeners.get(event) || []).filter((listener) => listener !== handler)),
    trigger: (event, payload) => (listeners.get(event) || []).forEach((handler) => handler(payload)),
  }
}

test('presence listeners apply snapshots, live changes, disconnect, and reconnection snapshots', () => {
  const socket = createSocket()
  let state = reducer(undefined, { type: '@@init' })
  const dispatch = (action) => { state = reducer(state, action) }
  const cleanup = attachPresenceListeners(socket, dispatch)
  socket.trigger('online_users', ['self', 'peer'])
  socket.trigger('user_online', { userId: 'new-peer' })
  socket.trigger('disconnect')
  assert.deepEqual(state.onlineUserIds, [])
  socket.trigger('online_users', ['self', 'peer'])
  assert.deepEqual(state.onlineUserIds, ['self', 'peer'])
  cleanup()
  assert.equal([...socket.listeners.values()].flat().length, 0)
})

test('listener cleanup prevents duplicate presence dispatch after remount', () => {
  const socket = createSocket()
  let state = reducer(undefined, { type: '@@init' })
  const dispatch = (action) => { state = reducer(state, action) }
  const firstCleanup = attachPresenceListeners(socket, dispatch)
  firstCleanup()
  const secondCleanup = attachPresenceListeners(socket, dispatch)
  socket.trigger('user_online', { userId: 'peer' })
  assert.deepEqual(state.onlineUserIds, ['peer'])
  assert.equal(socket.listeners.get('user_online').length, 1)
  secondCleanup()
})
