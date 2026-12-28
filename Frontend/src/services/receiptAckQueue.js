const ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const MAX_READ_BATCH_SIZE = 100;

const validId = (id) => typeof id === 'string' && ID_PATTERN.test(id)

export const createReceiptAckQueue = ({
  timeoutMs = 5000,
  maxRetries = 2,
  retryDelayMs = 250,
  schedule = setTimeout,
  cancelSchedule = clearTimeout,
} = {}) => {
  let socket = null
  const deliveries = new Map()
  const deliveryInFlight = new Map()
  const completedDeliveries = new Set()
  const blockedDeliveries = new Set()
  const reads = new Map()
  const readInFlight = new Map()
  const completedReads = new Map()
  const blockedReads = new Set()

  const completedReadSet = (conversationId) => {
    const key = conversationId.toLowerCase()
    if (!completedReads.has(key)) completedReads.set(key, new Set())
    return completedReads.get(key)
  }

  const retry = (kind, key, request, response) => {
    const wait = response?.code === 'RATE_LIMITED' ? response.retryAfterMs : 0
    if (wait > 0) request.attempts = 0
    if (request.attempts > maxRetries) {
      if (kind === 'delivery') {
        deliveryInFlight.delete(key)
        blockedDeliveries.add(key)
      } else {
        readInFlight.delete(key)
        blockedReads.add(key)
      }
      return
    }

    request.timer = schedule(() => {
      request.timer = null
      const activeRequest = kind === 'delivery'
        ? deliveryInFlight.get(key)
        : readInFlight.get(key)

      if (activeRequest !== request) return

      if (!socket?.connected) {
        if (kind === 'delivery') deliveryInFlight.delete(key)
        else readInFlight.delete(key)
        request.attempts = 0
        return
      }

      if (kind === 'delivery') sendDelivery(key, request)
      else sendRead(key, request)
    }, wait || retryDelayMs * (2 ** Math.max(0, request.attempts - 1)))
  }

  const finishDelivery = (key, request, error, response) => {
    if (deliveryInFlight.get(key) !== request) return

    if (!error && response?.success) {
      deliveries.delete(key)
      deliveryInFlight.delete(key)
      completedDeliveries.add(key)
      flush()
      return
    }

    if (!error && response?.success === false && !response.retryable) {
      deliveries.delete(key)
      deliveryInFlight.delete(key)
      flush()
      return
    }

    retry('delivery', key, request, response)
  }

  const sendDelivery = (key, request) => {
    if (!socket?.connected) return
    request.attempts += 1
    socket.timeout(timeoutMs).emit(
      'message_delivered',
      request.messageId,
      (error, response) => finishDelivery(key, request, error, response)
    )
  }

  const finishRead = (key, request, error, response) => {
    if (readInFlight.get(key) !== request) return

    const pending = reads.get(key)
    if (!error && response?.success) {
      for (const id of request.messageIds) {
        pending?.delete(id)
        completedReadSet(request.conversationId).add(id)
      }
      readInFlight.delete(key)
      if (pending?.size === 0) reads.delete(key)
      flush()
      return
    }

    if (!error && response?.success === false && !response.retryable) {
      for (const id of request.messageIds) pending?.delete(id)
      readInFlight.delete(key)
      if (pending?.size === 0) reads.delete(key)
      flush()
      return
    }

    retry('read', key, request, response)
  }

  const sendRead = (key, request) => {
    if (!socket?.connected) return
    request.attempts += 1
    socket.timeout(timeoutMs).emit(
      'mark_messages_read',
      {
        conversationId: request.conversationId,
        messageIds: request.messageIds,
      },
      (error, response) => finishRead(key, request, error, response)
    )
  }

  const flush = () => {
    if (!socket?.connected) return

    for (const [key, item] of deliveries) {
      if (!deliveryInFlight.has(key) && !blockedDeliveries.has(key)) {
        const request = { messageId: item.messageId, attempts: 0, timer: null }
        deliveryInFlight.set(key, request)
        sendDelivery(key, request)
      }
    }

    for (const [key, ids] of reads) {
      if (readInFlight.has(key) || blockedReads.has(key) || ids.size === 0) continue
      const messageIds = [...ids].slice(0, MAX_READ_BATCH_SIZE)
      const request = {
        conversationId: ids.conversationId,
        messageIds,
        attempts: 0,
        timer: null,
      }
      readInFlight.set(key, request)
      sendRead(key, request)
    }
  }

  const clearInFlight = () => {
    blockedDeliveries.clear()
    blockedReads.clear()
    for (const request of deliveryInFlight.values()) {
      if (request.timer) cancelSchedule(request.timer)
    }
    for (const request of readInFlight.values()) {
      if (request.timer) cancelSchedule(request.timer)
    }
    deliveryInFlight.clear()
    readInFlight.clear()
  }

  const onConnect = () => {
    clearInFlight()
    flush()
  }

  const reset = () => {
    socket?.off('connect', onConnect)
    socket = null
    clearInFlight()
    deliveries.clear()
    reads.clear()
    completedReads.clear()
    completedDeliveries.clear()
  }

  const attach = (nextSocket) => {
    if (!nextSocket || socket === nextSocket) return
    if (socket) {
      socket.off('connect', onConnect)
      clearInFlight()
    }
    socket = nextSocket
    socket.on('connect', onConnect)
    if (socket.connected) flush()
  }

  const queueDelivery = (nextSocket, messageId) => {
    if (!validId(messageId)) return
    attach(nextSocket)
    const key = messageId.toLowerCase()
    if (completedDeliveries.has(key) || deliveries.has(key)) return
    deliveries.set(key, { messageId })
    flush()
  }

  const queueRead = (nextSocket, conversationId, messageIds) => {
    if (!validId(conversationId) || !Array.isArray(messageIds)) return
    attach(nextSocket)
    const key = conversationId.toLowerCase()
    if (!reads.has(key)) {
      const ids = new Set()
      ids.conversationId = conversationId
      reads.set(key, ids)
    }

    const pending = reads.get(key)
    const completed = completedReadSet(conversationId)
    for (const id of messageIds) {
      if (validId(id) && !completed.has(id.toLowerCase())) {
        pending.add(id.toLowerCase())
      }
    }
    flush()
  }

  return { attach, queueDelivery, queueRead, flush, reset }
};

export const receiptAckQueue = createReceiptAckQueue();
