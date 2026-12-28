import { combineReducers, configureStore } from '@reduxjs/toolkit'
import authReducer from '../features/auth/authSlice'
import conversationReducer, { conversationRemoved, fetchConversations } from '../features/conversations/conversationSlice'
import messageReducer from '../features/messages/messageSlice'
import presenceReducer from '../features/presence/presenceSlice'
import { receiptAckQueue } from '../services/receiptAckQueue'

const reduce = combineReducers({
  auth: authReducer,
  conversations: conversationReducer,
  messages: messageReducer,
  presence: presenceReducer,
})

let accountId
function syncReceiptSession() {
  const next = store.getState().auth.user?._id
  if (accountId === next) return
  accountId = next
  receiptAckQueue.reset()
}

export const store = configureStore({
  reducer(state, action) {
    const next = reduce(state, action)
    // A device can miss removal events while disconnected. Only trust an
    // accepted, complete inbox snapshot, never a stale or failed request.
    if (fetchConversations.fulfilled.match(action) && next.conversations.items !== state.conversations.items) {
      const current = new Set(next.conversations.items.map(item => item._id))
      for (const chat of state.conversations.items) {
        if (chat.groupOwner && !current.has(chat._id)) {
          next.messages = messageReducer(next.messages, conversationRemoved(chat._id))
        }
      }
    }
    if (state?.auth.user?._id === next.auth.user?._id) return next
    // Clear private history and pending request IDs before rendering a new session.
    return reduce({ auth: next.auth }, { type: 'session/reset' })
  },
})

store.subscribe(syncReceiptSession)
