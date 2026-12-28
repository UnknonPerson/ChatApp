import test from 'node:test'
import assert from 'node:assert/strict'
import { messageStatus } from './messageStatus.js'
import reducer, { addIncomingMessage, markMessagesRead, updateMessageDelivery } from '../../features/messages/messageSlice.js'

test('sender ticks advance on delivery and read and survive a late delivery event', () => {
  const conversationId = 'chat'
  const messageId = 'message'
  const userId = 'peer'
  const message = { _id: messageId, receipts: [{ user: userId }] }
  let state = reducer(undefined, addIncomingMessage({ conversationId, message }))
  const status = () => messageStatus(state.messagesByConversation.chat[0].receipts)
  assert.equal(status(), 'Sent')
  const delivered = updateMessageDelivery({ messageId, userId, deliveredAt: '2026-01-01' })
  state = reducer(state, delivered)
  assert.equal(status(), 'Delivered')
  state = reducer(state, markMessagesRead({ conversationId, messageIds: [messageId], userId, readAt: '2026-01-02' }))
  assert.equal(status(), 'Read')
  state = reducer(state, delivered)
  assert.equal(status(), 'Read')
})

test('all recipients must read, and a read before delivery still counts', () => {
  assert.equal(messageStatus([]), 'Sent')
  assert.equal(messageStatus([{ readAt: 1 }, { deliveredAt: 2 }]), 'Delivered')
  assert.equal(messageStatus([{ readAt: 1 }, { readAt: 2 }]), 'Read')
})
