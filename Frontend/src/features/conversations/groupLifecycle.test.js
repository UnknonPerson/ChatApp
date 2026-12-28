import test from 'node:test'
import assert from 'node:assert/strict'
import conversations, { conversationRemoved, fetchConversations, groupSaved } from './conversationSlice.js'
import messages, { addIncomingMessage, fetchMessages, sendMessage } from '../messages/messageSlice.js'

const group = { _id: 'group', groupName: 'Crew', groupOwner: 'alice' }

test('membership refresh keeps the active chat and stale inbox data cannot restore a removed group', () => {
  let state = conversations(undefined, groupSaved({ group, open: true }))
  state = conversations(state, groupSaved({ group: { ...group, participants: ['alice', 'bob'] } }))
  assert.equal(state.items.length, 1)
  assert.equal(state.activeConversationId, group._id)
  state = conversations(state, fetchConversations.pending('before'))
  state = conversations(state, conversationRemoved(group._id))
  state = conversations(state, fetchConversations.fulfilled([group], 'before'))
  assert.equal(state.activeConversationId, null)
  assert.deepEqual(state.items, [])
})

test('group removal discards pending sends and history without clearing direct messages', () => {
  const message = { _id: 'one', content: 'hello' }
  const arg = { conversationId: group._id }
  let state = messages(undefined, addIncomingMessage({ conversationId: 'direct', message }))
  const original = state
  state = messages(state, addIncomingMessage({ ...arg, message }))
  state = messages(state, fetchMessages.pending('history', arg))
  state = messages(state, sendMessage.pending('send', arg))
  state = messages(state, conversationRemoved(group._id))
  state = messages(state, fetchMessages.fulfilled({ ...arg, messages: [message] }, 'history', arg))
  state = messages(state, sendMessage.fulfilled({ ...arg, message }, 'send', arg))
  assert.deepEqual(state, original)
})
