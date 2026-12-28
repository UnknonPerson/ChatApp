import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import { createClientMessageId } from './messageIdempotency.js'

const normalizeId = (value) => {
  const id = value?._id ?? value
  return id === null || id === undefined ? '' : String(id).toLowerCase()
}

const isPopulatedEntity = (value) =>
  Boolean(
    value &&
    typeof value === 'object' &&
    value._bsontype !== 'ObjectId' &&
    typeof value.toHexString !== 'function' &&
    Object.keys(value).some((key) => key !== '_id')
  )

const latestTimestamp = (current, incoming) => {
  if (!current) return incoming || null
  if (!incoming) return current

  const currentTime = new Date(current).getTime()
  const incomingTime = new Date(incoming).getTime()
  if (!Number.isFinite(currentTime)) return incoming
  if (!Number.isFinite(incomingTime)) return current
  return incomingTime > currentTime ? incoming : current
}

const mergeReceipts = (currentReceipts = [], incomingReceipts = []) => {
  const receiptsByUser = new Map()

  for (const receipt of [...currentReceipts, ...incomingReceipts]) {
    const userId = normalizeId(receipt.user)
    if (!userId) continue

    const existing = receiptsByUser.get(userId)
    if (!existing) {
      receiptsByUser.set(userId, { ...receipt })
      continue
    }

    const existingUserIsPopulated = isPopulatedEntity(existing.user)
    const incomingUserIsPopulated = isPopulatedEntity(receipt.user)
    receiptsByUser.set(userId, {
      ...existing,
      ...receipt,
      user: incomingUserIsPopulated || !existingUserIsPopulated
        ? receipt.user
        : existing.user,
      deliveredAt: latestTimestamp(existing.deliveredAt, receipt.deliveredAt),
      readAt: latestTimestamp(existing.readAt, receipt.readAt),
    })
  }

  return [...receiptsByUser.values()]
}

const mergePopulatedValue = (current, incoming) => {
  const currentPopulated = isPopulatedEntity(current)
  const incomingPopulated = isPopulatedEntity(incoming)

  if (currentPopulated && incomingPopulated) return { ...current, ...incoming }
  if (incomingPopulated) return incoming
  if (currentPopulated) return current
  return incoming ?? current
}

const mergeMessage = (current, incoming) => ({
  ...current,
  ...incoming,
  sender: mergePopulatedValue(current.sender, incoming.sender),
  conversation: mergePopulatedValue(current.conversation, incoming.conversation),
  receipts: mergeReceipts(current.receipts, incoming.receipts),
})

const compareMessagesChronologically = (left, right) => {
  const leftTime = new Date(left.createdAt || 0).getTime()
  const rightTime = new Date(right.createdAt || 0).getTime()
  const safeLeftTime = Number.isFinite(leftTime) ? leftTime : 0
  const safeRightTime = Number.isFinite(rightTime) ? rightTime : 0

  if (safeLeftTime !== safeRightTime) return safeLeftTime - safeRightTime
  return normalizeId(left._id).localeCompare(normalizeId(right._id))
}

const mergeMessageLists = (currentMessages = [], incomingMessages = []) => {
  const messagesById = new Map()

  // Stored messages are already normalized. Reuse untouched objects across pages.
  for (const message of currentMessages) messagesById.set(normalizeId(message._id), message)

  for (const message of incomingMessages) {
    const id = normalizeId(message._id)
    if (!id) continue
    messagesById.set(id, mergeMessage(messagesById.get(id) || {}, message))
  }

  return [...messagesById.values()].sort(compareMessagesChronologically)
}

const upsertMessage = (state, conversationId, message) => {
  const key = normalizeId(conversationId)
  if (!key || !message?._id) return
  const messages = state.messagesByConversation[key] ??= []
  const id = normalizeId(message._id)
  const index = messages.findLastIndex(item => normalizeId(item._id) === id)
  const merged = mergeMessage(index < 0 ? {} : messages[index], message)
  if (index >= 0) {
    if (messages[index].createdAt === merged.createdAt) {
      messages[index] = merged
      return
    }
    messages.splice(index, 1)
  }
  if (!messages.length || compareMessagesChronologically(messages.at(-1), merged) <= 0) {
    messages.push(merged)
    return
  }
  const position = messages.findIndex(item => compareMessagesChronologically(item, merged) > 0)
  messages.splice(position, 0, merged)
}

const clearFetchRequest = (state, conversationId, page, requestId) => {
  const requests = state.fetchRequestsByConversation[conversationId]
  if (!requests || requests[page] !== requestId) return false

  delete requests[page]
  if (Object.keys(requests).length === 0) {
    delete state.fetchRequestsByConversation[conversationId]
  }
  state.loadingByConversation[conversationId] = Boolean(
    state.fetchRequestsByConversation[conversationId]
  )
  return true
}

const clearSendRequest = (state, conversationId, requestId) => {
  const requests = state.sendRequestsByConversation[conversationId]
  if (!requests?.[requestId]) return false

  delete requests[requestId]
  state.sendingByConversation[conversationId] = Object.keys(requests).length > 0
  if (!state.sendingByConversation[conversationId]) {
    delete state.sendRequestsByConversation[conversationId]
  }
  return true
}

export const fetchMessages = createAsyncThunk(
  'messages/fetch',
  async ({ conversationId, page = 1 }, { rejectWithValue }) => {
    try {
      const { fetchMessagesAPI } = await import('./messageAPI.js')
      return {
        conversationId,
        ...(await fetchMessagesAPI({ conversationId, page })),
      }
    } catch (error) {
      return rejectWithValue(
        error.response?.data?.message || 'Failed to load messages'
      )
    }
  }
)

export const sendMessage = createAsyncThunk(
  'messages/send',
  async (payload, { rejectWithValue }) => {
    try {
      const { sendMessageAPI } = await import('./messageAPI.js')
      const clientMessageId = payload.clientMessageId || createClientMessageId()
      return {
        conversationId: payload.conversationId,
        message: await sendMessageAPI({ ...payload, clientMessageId }),
      }
    } catch (error) {
      return rejectWithValue(
        error.response?.data?.message || 'Failed to send message'
      )
    }
  }
)

const initialState = {
  messagesByConversation: {},
  paginationByConversation: {},
  initialPageLoadedByConversation: {},
  loadingByConversation: {},
  sendingByConversation: {},
  errorsByConversation: {},
  fetchRequestsByConversation: {},
  sendRequestsByConversation: {},
}

const messageSlice = createSlice({
  name: 'messages',
  initialState,

  reducers: {
    invalidateMessageHistory: (state) => {
      // Retain cached messages, but recheck recent receipts when each chat reopens.
      state.initialPageLoadedByConversation = {}
    },
    clearMessagesError: (state, action) => {
      const conversationId = action.payload && normalizeId(action.payload)
      if (conversationId) delete state.errorsByConversation[conversationId]
      else state.errorsByConversation = {}
    },

    addIncomingMessage: (state, action) => {
      const { conversationId, message } = action.payload
      upsertMessage(state, conversationId, message)
    },

    updateMessageDelivery: (state, action) => {
      const { conversationId, messageId, userId, deliveredAt } = action.payload
      const targetMessageId = normalizeId(messageId)
      const targetUserId = normalizeId(userId)

      // Older servers omitted conversationId.
      const chats = conversationId
        ? [state.messagesByConversation[normalizeId(conversationId)] || []]
        : Object.values(state.messagesByConversation)
      for (const messages of chats) {
        const message = messages.findLast(
          (item) => normalizeId(item._id) === targetMessageId
        )
        if (!message) continue

        const receipt = message.receipts?.find(
          (item) => normalizeId(item.user) === targetUserId
        )
        if (receipt) {
          receipt.deliveredAt = latestTimestamp(receipt.deliveredAt, deliveredAt)
        }
        break
      }
    },

    markMessagesRead: (state, action) => {
      const { conversationId, messageIds, userId, readAt } = action.payload
      const targetIds = new Set((messageIds || []).map(normalizeId))
      const targetUserId = normalizeId(userId)
      const messages =
        state.messagesByConversation[normalizeId(conversationId)] || []

      messages.forEach((message) => {
        if (!targetIds.has(normalizeId(message._id))) return

        const receipt = message.receipts?.find(
          (item) => normalizeId(item.user) === targetUserId
        )
        if (receipt) {
          receipt.readAt = latestTimestamp(receipt.readAt, readAt)
        }
      })
    },
  },

  extraReducers: (builder) => {
    builder
      .addCase('conversations/conversationRemoved', (state, action) => {
        const id = normalizeId(action.payload)
        for (const key of Object.keys(initialState)) delete state[key][id]
      })
      .addCase(fetchMessages.pending, (state, action) => {
        const id = normalizeId(action.meta.arg.conversationId)
        const page = Number(action.meta.arg.page || 1)
        if (!state.fetchRequestsByConversation[id]) {
          state.fetchRequestsByConversation[id] = {}
        }
        state.fetchRequestsByConversation[id][page] = action.meta.requestId
        state.loadingByConversation[id] = true
        delete state.errorsByConversation[id]
      })

      .addCase(fetchMessages.fulfilled, (state, action) => {
        const { conversationId, messages, pagination } = action.payload
        const id = normalizeId(conversationId)
        const page = Number(action.meta.arg.page || 1)
        if (!clearFetchRequest(state, id, page, action.meta.requestId)) return

        if (page === 1) state.initialPageLoadedByConversation[id] = true

        state.messagesByConversation[id] = mergeMessageLists(
          state.messagesByConversation[id] || [],
          messages || []
        )

        const previousPagination = state.paginationByConversation[id]
        const currentPage = Math.max(
          previousPagination?.currentPage || 0,
          pagination?.currentPage || page
        )
        const totalPages = Math.max(
          previousPagination?.totalPages || 0,
          pagination?.totalPages || 0
        )
        const totalMessages = Math.max(
          previousPagination?.totalMessages || 0,
          pagination?.totalMessages || 0
        )
        state.paginationByConversation[id] = {
          ...previousPagination,
          ...pagination,
          currentPage,
          totalPages,
          totalMessages,
          hasNextPage: currentPage < totalPages,
          hasPreviousPage: currentPage > 1,
        }
      })

      .addCase(fetchMessages.rejected, (state, action) => {
        const id = normalizeId(action.meta.arg.conversationId)
        const page = Number(action.meta.arg.page || 1)
        if (!clearFetchRequest(state, id, page, action.meta.requestId)) return
        state.errorsByConversation[id] =
          action.payload || action.error.message || 'Failed to load messages'
      })

      .addCase(sendMessage.pending, (state, action) => {
        const id = normalizeId(action.meta.arg.conversationId)
        if (!state.sendRequestsByConversation[id]) {
          state.sendRequestsByConversation[id] = {}
        }
        state.sendRequestsByConversation[id][action.meta.requestId] = true
        state.sendingByConversation[id] = true
        delete state.errorsByConversation[id]
      })

      .addCase(sendMessage.fulfilled, (state, action) => {
        const { conversationId, message } = action.payload
        const id = normalizeId(conversationId)
        if (!clearSendRequest(state, id, action.meta.requestId)) return
        upsertMessage(state, id, message)
      })

      .addCase(sendMessage.rejected, (state, action) => {
        const id = normalizeId(action.meta.arg.conversationId)
        if (!clearSendRequest(state, id, action.meta.requestId)) return
        state.errorsByConversation[id] =
          action.payload || action.error.message || 'Failed to send message'
      })
  },
})

export const {
  invalidateMessageHistory,
  clearMessagesError,
  addIncomingMessage,
  updateMessageDelivery,
  markMessagesRead,
} = messageSlice.actions

export default messageSlice.reducer
