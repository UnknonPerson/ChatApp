import { createSlice } from '@reduxjs/toolkit'

const normalizeIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).map(String))]

const presenceSlice = createSlice({
  name: 'presence',
  initialState: { onlineUserIds: [] },
  reducers: {
    setOnlineUsers: (state, action) => {
      state.onlineUserIds = normalizeIds(action.payload)
    },
    userCameOnline: (state, action) => {
      const rawUserId = action.payload?.userId ?? action.payload
      if (rawUserId == null) return
      const userId = String(rawUserId)
      if (userId && !state.onlineUserIds.includes(userId)) state.onlineUserIds.push(userId)
    },
    userWentOffline: (state, action) => {
      const rawUserId = action.payload?.userId ?? action.payload
      if (rawUserId == null) return
      const userId = String(rawUserId)
      state.onlineUserIds = state.onlineUserIds.filter((id) => id !== userId)
    },
    clearOnlineUsers: (state) => {
      state.onlineUserIds = []
    },
  },
})

export const {
  setOnlineUsers,
  userCameOnline,
  userWentOffline,
  clearOnlineUsers,
} = presenceSlice.actions

export default presenceSlice.reducer
