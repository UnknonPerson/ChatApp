import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createReadVisibilityTracker,
  READ_VISIBILITY_THRESHOLD,
} from './readVisibilityTracker.js'

const makeEnvironment = () => {
  const listeners = { window: new Map(), document: new Map() }
  const windowObject = {
    innerWidth: 100,
    innerHeight: 100,
    addEventListener: (name, callback) => listeners.window.set(name, callback),
    removeEventListener: (name, callback) => {
      if (listeners.window.get(name) === callback) listeners.window.delete(name)
    },
  }
  const documentObject = {
    visibilityState: 'visible',
    documentElement: { clientWidth: 100, clientHeight: 100 },
    focused: true,
    hasFocus() { return this.focused },
    addEventListener: (name, callback) => listeners.document.set(name, callback),
    removeEventListener: (name, callback) => {
      if (listeners.document.get(name) === callback) listeners.document.delete(name)
    },
  }
  const observers = []
  class FakeIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback
      this.options = options
      this.observed = new Set()
      this.disconnected = false
      observers.push(this)
    }
    observe(target) { this.observed.add(target) }
    unobserve(target) { this.observed.delete(target) }
    disconnect() { this.disconnected = true; this.observed.clear() }
    trigger(entries) { this.callback(entries) }
  }
  windowObject.IntersectionObserver = FakeIntersectionObserver

  return { windowObject, documentObject, listeners, observers }
}

const makeTarget = (messageId, bounds = { left: 10, top: 10, right: 50, bottom: 50 }) => ({
  dataset: { messageId },
  getBoundingClientRect: () => ({
    ...bounds,
    width: bounds.right - bounds.left,
    height: bounds.bottom - bounds.top,
  }),
})

const createTracker = (environment, messages, onVisibleRead, currentConversation = () => true) => {
  const root = {
    clientLeft: 0,
    clientTop: 0,
    clientWidth: 100,
    clientHeight: 100,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100 }),
  }
  const tracker = createReadVisibilityTracker({
    root,
    currentUserId: 'user-current',
    getMessage: (id) => messages.get(id),
    isCurrentConversation: currentConversation,
    onVisibleRead,
    windowObject: environment.windowObject,
    documentObject: environment.documentObject,
    IntersectionObserverImpl: environment.windowObject.IntersectionObserver,
  })
  return { tracker, root }
}

const incoming = (id, { sender = 'user-other', readAt = null } = {}) => ({
  _id: id,
  sender,
  receipts: [{ user: 'user-current', readAt }],
})

test('observes against the chat scroll root and ignores off-screen messages', () => {
  const environment = makeEnvironment()
  const messages = new Map([['m1', incoming('m1')]])
  const calls = []
  const { tracker, root } = createTracker(environment, messages, (ids) => calls.push(ids))
  const target = makeTarget('m1')

  tracker.observe(target)
  assert.equal(environment.observers.length, 1)
  assert.equal(environment.observers[0].options.root, root)
  assert.deepEqual(environment.observers[0].options.threshold, [READ_VISIBILITY_THRESHOLD])
  environment.observers[0].trigger([{
    target,
    isIntersecting: true,
    intersectionRatio: 0.49,
  }])

  assert.deepEqual(calls, [])
  tracker.disconnect()
})

test('queues visible incoming messages together but ignores own and already-read messages', () => {
  const environment = makeEnvironment()
  const messages = new Map([
    ['incoming', incoming('incoming')],
    ['own', incoming('own', { sender: 'user-current' })],
    ['read', incoming('read', { readAt: new Date() })],
  ])
  const calls = []
  const { tracker } = createTracker(environment, messages, (ids) => calls.push(ids))
  const incomingTarget = makeTarget('incoming')
  const ownTarget = makeTarget('own')
  const readTarget = makeTarget('read')

  tracker.observe(incomingTarget)
  tracker.observe(ownTarget)
  tracker.observe(readTarget)
  environment.observers[0].trigger([
    { target: incomingTarget, isIntersecting: true, intersectionRatio: 0.5 },
    { target: ownTarget, isIntersecting: true, intersectionRatio: 0.9 },
    { target: readTarget, isIntersecting: true, intersectionRatio: 1 },
  ])

  assert.deepEqual(calls, [['incoming']])
  tracker.disconnect()
})

test('hidden or unfocused pages defer reads and recheck visible messages on focus', () => {
  const environment = makeEnvironment()
  const messages = new Map([['m1', incoming('m1')]])
  const calls = []
  const { tracker } = createTracker(environment, messages, (ids) => calls.push(ids))
  const target = makeTarget('m1')
  tracker.observe(target)
  const observer = environment.observers[0]

  environment.documentObject.visibilityState = 'hidden'
  observer.trigger([{ target, isIntersecting: true, intersectionRatio: 1 }])
  assert.deepEqual(calls, [])

  environment.documentObject.visibilityState = 'visible'
  environment.documentObject.focused = false
  observer.trigger([{ target, isIntersecting: true, intersectionRatio: 1 }])
  assert.deepEqual(calls, [])

  environment.documentObject.focused = true
  environment.listeners.document.get('visibilitychange')()
  assert.deepEqual(calls, [['m1']])
  environment.listeners.window.get('focus')()
  assert.deepEqual(calls, [['m1']])
  tracker.disconnect()
})

test('repeated intersections and focus checks do not enqueue duplicate acknowledgements', () => {
  const environment = makeEnvironment()
  const messages = new Map([['m1', incoming('m1')]])
  const calls = []
  const { tracker } = createTracker(environment, messages, (ids) => calls.push(ids))
  const target = makeTarget('m1')
  tracker.observe(target)
  const observer = environment.observers[0]
  const entry = { target, isIntersecting: true, intersectionRatio: 0.8 }

  observer.trigger([entry])
  observer.trigger([entry])
  environment.listeners.window.get('focus')()

  assert.deepEqual(calls, [['m1']])
  tracker.disconnect()
})

test('manual visibility recheck measures the visible fraction inside the root', () => {
  const environment = makeEnvironment()
  const messages = new Map([['m1', incoming('m1')]])
  const calls = []
  const { tracker } = createTracker(environment, messages, (ids) => calls.push(ids))
  const target = makeTarget('m1', { left: 10, top: 80, right: 50, bottom: 120 })
  tracker.observe(target)

  tracker.checkVisible()
  assert.deepEqual(calls, [['m1']])
  tracker.disconnect()
})

test('disconnect cleans up the observer and focus/visibility listeners', () => {
  const environment = makeEnvironment()
  const { tracker } = createTracker(environment, new Map(), () => {})
  const observer = environment.observers[0]
  tracker.disconnect()

  assert.equal(observer.disconnected, true)
  assert.equal(environment.listeners.window.has('focus'), false)
  assert.equal(environment.listeners.document.has('visibilitychange'), false)
})

test('new message nodes use the existing observer and conversation switches suppress stale entries', () => {
  const environment = makeEnvironment()
  const messages = new Map([['m1', incoming('m1')], ['m2', incoming('m2')]])
  const calls = []
  let current = true
  const { tracker } = createTracker(environment, messages, (ids) => calls.push(ids), () => current)
  const first = makeTarget('m1')
  const second = makeTarget('m2')
  tracker.observe(first)
  tracker.observe(second)

  assert.equal(environment.observers.length, 1)
  assert.equal(environment.observers[0].observed.size, 2)
  current = false
  environment.observers[0].trigger([{ target: second, isIntersecting: true, intersectionRatio: 1 }])
  assert.deepEqual(calls, [])
  tracker.disconnect()
});
