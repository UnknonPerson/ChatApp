
import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'

export const fetchConversations = createAsyncThunk(
  'conversations/fetch',
  async (_, { rejectWithValue, signal }) => {
    try {
      const { getConversations } = await import('./conversationAPI.js')
      return await getConversations(signal)
    } catch (error) {
      return rejectWithValue(
        error.response?.data?.message || 'Unable to load conversations'
      )
    }
  }
)

const conversationSlice = createSlice({
  name: 'conversations',

  initialState: {
    items: [],
    activeConversationId: null,
    loading: false,
    error: null,
  },

  reducers: {
    groupSaved: (state, { payload: { group, open } }) => {
      const index = state.items.findIndex(item => item._id === group._id)
      if (index < 0) state.items.unshift(group)
      else state.items[index] = { ...state.items[index], ...group }
      if (open) state.activeConversationId = group._id
      state.requestId = null
      state.loading = false
      state.error = null
    },
    conversationRemoved: (state, { payload: id }) => {
      state.items = state.items.filter(item => item._id !== id)
      if (state.activeConversationId === id) state.activeConversationId = null
      state.requestId = null
      state.loading = false
    },
    openConversation: (state, { payload }) => {
      const { conversation, currentUser, peer } = payload
      const existing = state.items.find(item => item._id === conversation._id)
      if (!existing) {
        // POST returns participant IDs. Keep the same display shape as GET.
        const { _id, username, profilePicture } = currentUser
        state.items.unshift({
          ...conversation,
          participants: [{ _id, username, profilePicture }, peer],
          lastMessage: typeof conversation.lastMessage === 'object' ? conversation.lastMessage : null,
        })
      }
      state.error = null
      state.activeConversationId = conversation._id
      // An older inbox response may predate this POST.
      state.requestId = null
      state.loading = false
    },

    setActiveConversation: (state, action) => {
      state.activeConversationId = action.payload
    },

    clearActiveConversation: (state) => {
      state.activeConversationId = null
    },
  },

  extraReducers: (builder) => {
    builder
      .addCase(fetchConversations.pending, (state, action) => {
        state.requestId = action.meta.requestId
        if (!action.meta.arg?.background) state.loading = true
        state.error = null
      })
      .addCase(fetchConversations.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return
        state.loading = false
        state.items = action.payload

        if (
          state.activeConversationId &&
          !action.payload.some(
            (item) => item._id === state.activeConversationId
          )
        ) {
          state.activeConversationId = null
        }
      })
      .addCase(fetchConversations.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId) return
        state.loading = false
        if (action.meta.aborted) return
        state.error = action.payload
      })
  },
})

export const {
  groupSaved,
  conversationRemoved,
  openConversation,
  setActiveConversation,
  clearActiveConversation,
} = conversationSlice.actions

export default conversationSlice.reducer
