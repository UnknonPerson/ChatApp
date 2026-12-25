import test from 'node:test'
import assert from 'node:assert/strict'
import reducer, {
  clearOnlineUsers,
  setOnlineUsers,
  userCameOnline,
  userWentOffline,
} from './presenceSlice.js'

test('presence snapshots and events stay unique and apply offline updates', () => {
  let state = reducer(undefined, setOnlineUsers(['a', 'b', 'a']))
  assert.deepEqual(state.onlineUserIds, ['a', 'b'])
  state = reducer(state, userCameOnline({ userId: 'c' }))
  state = reducer(state, userCameOnline({ userId: 'c' }))
  assert.deepEqual(state.onlineUserIds, ['a', 'b', 'c'])
  state = reducer(state, userWentOffline({ userId: 'b' }))
  assert.deepEqual(state.onlineUserIds, ['a', 'c'])
  state = reducer(state, clearOnlineUsers())
  assert.deepEqual(state.onlineUserIds, [])
})
