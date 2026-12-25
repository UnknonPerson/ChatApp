import test from 'node:test'
import assert from 'node:assert/strict'
import { createReceiptAckQueue } from './receiptAckQueue.js'

const makeSocket = (connected = true) => {
  const listeners = new Map()
  const calls = []
  return {
    connected,
    calls,
    on: (event, handler) => listeners.set(event, handler),
    off: (event, handler) => {
      if (listeners.get(event) === handler) listeners.delete(event)
    },
    timeout: (timeoutMs) => ({
      emit: (event, payload, callback) => calls.push({
        event,
        payload,
        callback,
        timeoutMs,
      }),
    }),
    trigger: (event) => listeners.get(event)?.(),
  }
}

const makeScheduler = () => {
  const timers = []
  return {
    timers,
    schedule: (callback, delay) => {
      const timer = { callback, delay, cancelled: false }
      timers.push(timer)
      return timer
    },
    cancelSchedule: (timer) => { timer.cancelled = true },
    runNext: () => {
      const timer = timers.find((item) => !item.cancelled)
      assert.ok(timer, 'expected a scheduled retry')
      timer.cancelled = true
      timer.callback()
    },
  }
}

test('delivery acknowledgement uses callback and suppresses duplicate queued events', () => {
  const socket = makeSocket()
  const queue = createReceiptAckQueue()
  const messageId = '300000000000000000000001'

  queue.queueDelivery(socket, messageId)
  queue.queueDelivery(socket, messageId)

  assert.equal(socket.calls.length, 1)
  assert.equal(socket.calls[0].event, 'message_delivered')
  assert.equal(socket.calls[0].payload, messageId)
  socket.calls[0].callback(null, { success: true })
  queue.queueDelivery(socket, messageId)
  assert.equal(socket.calls.length, 1)
})

test('delivery timeout retries safely and stops after a success response', () => {
  const socket = makeSocket()
  const scheduler = makeScheduler()
  const queue = createReceiptAckQueue(scheduler)
  const messageId = '300000000000000000000002'

  queue.queueDelivery(socket, messageId)
  socket.calls[0].callback(new Error('ack timeout'))
  scheduler.runNext()

  assert.equal(socket.calls.length, 2)
  assert.equal(socket.calls[1].payload, messageId)
  socket.calls[1].callback(null, { success: true })
  assert.equal(socket.calls.length, 2)
})

test('pending delivery acknowledgement survives disconnect and flushes on reconnect', () => {
  const socket = makeSocket(false)
  const queue = createReceiptAckQueue()
  const messageId = '300000000000000000000003'

  queue.queueDelivery(socket, messageId)
  assert.equal(socket.calls.length, 0)

  socket.connected = true
  socket.trigger('connect')
  assert.equal(socket.calls.length, 1)
  socket.calls[0].callback(null, { success: true })
})

test('read acknowledgements split large inputs into batches of at most 100', () => {
  const socket = makeSocket()
  const queue = createReceiptAckQueue()
  const conversationId = '100000000000000000000001'
  const messageIds = Array.from({ length: 205 }, (_, index) =>
    index.toString(16).padStart(24, '0')
  )

  queue.queueRead(socket, conversationId, messageIds)
  assert.equal(socket.calls.length, 1)
  assert.equal(socket.calls[0].payload.messageIds.length, 100)

  socket.calls[0].callback(null, { success: true })
  assert.equal(socket.calls.length, 2)
  assert.equal(socket.calls[1].payload.messageIds.length, 100)

  socket.calls[1].callback(null, { success: true })
  assert.equal(socket.calls.length, 3)
  assert.equal(socket.calls[2].payload.messageIds.length, 5)
})

test('pending read batch retries after an acknowledgement timeout', () => {
  const socket = makeSocket()
  const scheduler = makeScheduler()
  const queue = createReceiptAckQueue(scheduler)
  const conversationId = '100000000000000000000002'
  const messageId = '300000000000000000000004'

  queue.queueRead(socket, conversationId, [messageId])
  socket.calls[0].callback(new Error('ack timeout'))
  scheduler.runNext()

  assert.equal(socket.calls.length, 2)
  assert.deepEqual(socket.calls[1].payload, {
    conversationId,
    messageIds: [messageId],
  })
})
