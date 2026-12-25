import { configureStore } from '@reduxjs/toolkit'
import authReducer from '../features/auth/authSlice'
import conversationReducer from '../features/conversations/conversationSlice'
import messageReducer from '../features/messages/messageSlice'
import presenceReducer from '../features/presence/presenceSlice'

export const store = configureStore({
  reducer: {
    auth: authReducer,
    conversations: conversationReducer,
    messages: messageReducer,
    presence: presenceReducer,
  },
})
