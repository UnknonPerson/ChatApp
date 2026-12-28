import test from 'node:test'
import assert from 'node:assert/strict'
import reducer, { fetchConversations, openConversation } from './conversationSlice.js'

const currentUser = { _id: 'me', username: 'Morgan', email: 'private' }
const peer = { _id: 'peer', username: 'Alex' }
const conversation = { _id: 'chat', participants: ['me', 'peer'] }
const open = openConversation({ currentUser, peer, conversation })

test('opening a new conversation selects it and supplies display participants', () => {
  const state = reducer(undefined, open)
  assert.equal(state.activeConversationId, 'chat')
  assert.equal(state.items[0].participants[1].username, 'Alex')
  assert.equal('email' in state.items[0].participants[0], false)
})

test('reopening an existing chat keeps its preview without duplication', () => {
  const loading = reducer(undefined, fetchConversations.pending('one'))
  const existing = { ...conversation, lastMessage: { content: 'hello' } }
  const state = reducer(loading, fetchConversations.fulfilled([existing], 'one'))
  assert.deepEqual(reducer(state, open).items, [existing])
})

test('an earlier list request cannot remove a newly opened chat', () => {
  const loading = reducer(undefined, fetchConversations.pending('old'))
  const state = reducer(loading, open)
  assert.equal(reducer(state, fetchConversations.fulfilled([], 'old')).activeConversationId, 'chat')
})
