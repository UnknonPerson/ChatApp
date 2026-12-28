import test from 'node:test'
import assert from 'node:assert/strict'
import messageReducer, {
  addIncomingMessage,
  fetchMessages,
  markMessagesRead,
  sendMessage,
  updateMessageDelivery,
} from './messageSlice.js'

const conversationA = '100000000000000000000001'
const conversationB = '100000000000000000000002'
const userA = '200000000000000000000001'
const userB = '200000000000000000000002'

const makeMessage = (id, time, overrides = {}) => ({
  _id: id,
  conversation: conversationA,
  sender: { _id: userA, username: 'Alice' },
  content: `message ${id}`,
  createdAt: new Date(time).toISOString(),
  receipts: [{ user: userB, deliveredAt: null, readAt: null }],
  ...overrides,
})

const page = (currentPage, totalPages, totalMessages = 40) => ({
  currentPage,
  totalPages,
  totalMessages,
  limit: 20,
  hasNextPage: currentPage < totalPages,
  hasPreviousPage: currentPage > 1,
})

const reduce = (state, action) => messageReducer(state, action)
const initial = () => messageReducer(undefined, { type: 'test/init' })

test('live inserts preserve unrelated message references and order equal timestamps by ID', () => {
  const insert = (state, id, date) => reduce(state, addIncomingMessage({
    conversationId: conversationA, message: makeMessage(id, date),
  }))
  let state = insert(initial(), 'cc', '2026-01-03')
  const original = state.messagesByConversation[conversationA][0]
  state = insert(state, 'bb', '2026-01-01')
  state = insert(state, 'aa', '2026-01-01')
  state = insert(state, 'BB', '2026-01-04')
  const list = state.messagesByConversation[conversationA]
  assert.deepEqual(list.map(item => item._id), ['aa', 'cc', 'BB'])
  assert.equal(list[1], original)
  const wrongChat = updateMessageDelivery({
    conversationId: conversationB, messageId: 'cc', userId: userB, deliveredAt: '2026-01-05',
  })
  assert.equal(reduce(state, wrongChat), state)
})

test('late send responses cannot repopulate a reset session', () => {
  const state = initial()
  const arg = { conversationId: conversationA }
  const response = { ...arg, message: makeMessage('a', '2026-02-01') }
  assert.equal(reduce(state, sendMessage.fulfilled(response, 'old', arg)), state)
  assert.equal(reduce(state, sendMessage.rejected(new Error(), 'old', arg)), state)
  const pending = reduce(state, sendMessage.pending('new', arg))
  const sent = reduce(pending, sendMessage.fulfilled(response, 'new', arg))
  assert.equal(sent.messagesByConversation[conversationA].length, 1)
})

test('page-one response merges instead of overwriting a message received through Socket.IO', () => {
  let state = initial()
  const pending = fetchMessages.pending('fetch-a-1', { conversationId: conversationA, page: 1 })
  state = reduce(state, pending)
  state = reduce(state, addIncomingMessage({
    conversationId: conversationA,
    message: makeMessage('300000000000000000000003', '2026-01-03T00:00:00Z'),
  }))

  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [makeMessage('300000000000000000000001', '2026-01-01T00:00:00Z')],
    pagination: page(1, 2),
  }, 'fetch-a-1', { conversationId: conversationA, page: 1 }))

  assert.deepEqual(
    state.messagesByConversation[conversationA].map((message) => message._id),
    ['300000000000000000000001', '300000000000000000000003']
  )
});

test('socket delivery and read updates survive a stale HTTP message response', () => {
  let state = initial()
  const messageId = '300000000000000000000001'
  const deliveredAt = new Date('2026-01-02T00:00:00Z')
  const readAt = new Date('2026-01-03T00:00:00Z')
  const arg = { conversationId: conversationA, page: 1 }

  state = reduce(state, addIncomingMessage({
    conversationId: conversationA,
    message: makeMessage(messageId, '2026-01-01T00:00:00Z'),
  }))
  state = reduce(state, updateMessageDelivery({ messageId, userId: userB, deliveredAt }))
  state = reduce(state, markMessagesRead({
    conversationId: conversationA,
    messageIds: [messageId],
    userId: userB,
    readAt,
  }))
  state = reduce(state, fetchMessages.pending('fetch-a', arg))
  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [makeMessage(messageId.toUpperCase(), '2026-01-01T00:00:00Z')],
    pagination: page(1, 1, 1),
  }, 'fetch-a', arg))

  const [message] = state.messagesByConversation[conversationA]
  assert.equal(message.receipts[0].deliveredAt.getTime(), deliveredAt.getTime())
  assert.equal(message.receipts[0].readAt.getTime(), readAt.getTime())
});

test('normalized IDs merge duplicate HTTP and Socket.IO messages while retaining populated sender data', () => {
  let state = initial()
  const messageId = '300000000000000000000001'
  const arg = { conversationId: conversationA, page: 1 }

  state = reduce(state, addIncomingMessage({
    conversationId: conversationA.toUpperCase(),
    message: makeMessage(messageId.toUpperCase(), '2026-01-01T00:00:00Z'),
  }))
  state = reduce(state, fetchMessages.pending('fetch-a', arg))
  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [makeMessage(messageId, '2026-01-01T00:00:00Z', {
      sender: userA,
      receipts: [{ user: { _id: userB }, deliveredAt: null, readAt: null }],
    })],
    pagination: page(1, 1, 1),
  }, 'fetch-a', arg))

  const messages = state.messagesByConversation[conversationA]
  assert.equal(messages.length, 1)
  assert.equal(messages[0].sender.username, 'Alice')
  assert.equal(messages[0].receipts.length, 1)
});

test('older pages merge without duplicates and remain chronologically ordered', () => {
  let state = initial()
  const firstPageArg = { conversationId: conversationA, page: 1 }
  const olderPageArg = { conversationId: conversationA, page: 2 }

  state = reduce(state, fetchMessages.pending('page-1', firstPageArg))
  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [
      makeMessage('300000000000000000000003', '2026-01-03T00:00:00Z'),
      makeMessage('300000000000000000000004', '2026-01-04T00:00:00Z'),
    ],
    pagination: page(1, 2),
  }, 'page-1', firstPageArg))

  state = reduce(state, fetchMessages.pending('page-2', olderPageArg))
  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [
      makeMessage('300000000000000000000001', '2026-01-01T00:00:00Z'),
      makeMessage('300000000000000000000003', '2026-01-03T00:00:00Z', {
        receipts: [{ user: userB, deliveredAt: null, readAt: null }],
      }),
    ],
    pagination: page(2, 2),
  }, 'page-2', olderPageArg))

  const messages = state.messagesByConversation[conversationA]
  assert.deepEqual(messages.map((message) => message._id), [
    '300000000000000000000001',
    '300000000000000000000003',
    '300000000000000000000004',
  ])
  assert.equal(state.paginationByConversation[conversationA].currentPage, 2)
});

test('rapid conversation switches keep loading and errors scoped to each conversation', () => {
  let state = initial()
  const argsA = { conversationId: conversationA, page: 1 }
  const argsB = { conversationId: conversationB, page: 1 }

  state = reduce(state, fetchMessages.pending('a-request', argsA))
  state = reduce(state, fetchMessages.pending('b-request', argsB))
  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationB,
    messages: [],
    pagination: page(1, 0, 0),
  }, 'b-request', argsB))
  state = reduce(state, fetchMessages.rejected(
    new Error('A failed'), 'a-request', argsA, 'Conversation A failed'
  ))

  assert.equal(state.loadingByConversation[conversationA], false)
  assert.equal(state.loadingByConversation[conversationB], false)
  assert.equal(state.errorsByConversation[conversationA], 'Conversation A failed')
  assert.equal(state.errorsByConversation[conversationB], undefined)
});

test('superseded same-page responses cannot replace the current request result', () => {
  let state = initial()
  const arg = { conversationId: conversationA, page: 1 }

  state = reduce(state, fetchMessages.pending('old-request', arg))
  state = reduce(state, fetchMessages.pending('new-request', arg))
  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [makeMessage('300000000000000000000001', '2026-01-01T00:00:00Z')],
    pagination: page(1, 1, 1),
  }, 'old-request', arg))

  assert.equal(state.messagesByConversation[conversationA], undefined)
  assert.equal(state.loadingByConversation[conversationA], true)

  state = reduce(state, fetchMessages.fulfilled({
    conversationId: conversationA,
    messages: [makeMessage('300000000000000000000002', '2026-01-02T00:00:00Z')],
    pagination: page(1, 1, 1),
  }, 'new-request', arg))

  assert.deepEqual(
    state.messagesByConversation[conversationA].map((message) => message._id),
    ['300000000000000000000002']
  )
});

test('delivery and read timestamps never regress when older status events arrive', () => {
  let state = initial()
  const messageId = '300000000000000000000001'
  const laterDelivery = new Date('2026-01-03T00:00:00Z')
  const laterRead = new Date('2026-01-04T00:00:00Z')
  state = reduce(state, addIncomingMessage({
    conversationId: conversationA,
    message: makeMessage(messageId, '2026-01-01T00:00:00Z', {
      receipts: [{ user: { _id: userB, username: 'Bob' }, deliveredAt: laterDelivery, readAt: laterRead }],
    }),
  }))

  state = reduce(state, updateMessageDelivery({
    messageId: messageId.toUpperCase(),
    userId: { _id: userB },
    deliveredAt: new Date('2026-01-02T00:00:00Z'),
  }))
  state = reduce(state, markMessagesRead({
    conversationId: conversationA.toUpperCase(),
    messageIds: [messageId.toUpperCase()],
    userId: userB,
    readAt: new Date('2026-01-02T00:00:00Z'),
  }))

  const receipt = state.messagesByConversation[conversationA][0].receipts[0]
  assert.equal(receipt.deliveredAt.getTime(), laterDelivery.getTime())
  assert.equal(receipt.readAt.getTime(), laterRead.getTime())
});
