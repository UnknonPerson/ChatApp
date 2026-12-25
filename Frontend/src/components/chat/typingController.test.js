import test from 'node:test'
import assert from 'node:assert/strict'
import { createTypingController } from './typingController.js'

const fakeTimers = () => {
  let id = 0
  const callbacks = new Map()
  return {
    callbacks,
    schedule: (callback) => { const key = ++id; callbacks.set(key, callback); return key },
    cancel: (key) => callbacks.delete(key),
    run: (key) => { const callback = callbacks.get(key); callbacks.delete(key); callback?.() },
  }
}

test('typing starts once while input is active and stops after inactivity', () => {
  const timers = fakeTimers()
  const events = []
  const controller = createTypingController({
    onTypingStart: () => events.push('typing'),
    onTypingStop: () => events.push('stop_typing'),
    schedule: timers.schedule,
    cancelSchedule: timers.cancel,
  })
  controller.input('h')
  const oldTimer = [...timers.callbacks.keys()][0]
  controller.input('he')
  assert.deepEqual(events, ['typing'])
  assert.equal(timers.callbacks.has(oldTimer), false)
  timers.run([...timers.callbacks.keys()][0])
  assert.deepEqual(events, ['typing', 'stop_typing'])
})

test('clearing, sending, switching, and disposal stop typing without duplicate stops', () => {
  const timers = fakeTimers()
  const events = []
  const controller = createTypingController({
    onTypingStart: () => events.push('typing'),
    onTypingStop: () => events.push('stop_typing'),
    schedule: timers.schedule,
    cancelSchedule: timers.cancel,
  })
  controller.input('draft')
  controller.stop() // submit/send path
  controller.input('draft')
  controller.input('   ') // clear path
  controller.dispose() // conversation switch/unmount
  assert.deepEqual(events, ['typing', 'stop_typing', 'typing', 'stop_typing'])
  assert.equal(timers.callbacks.size, 0)
})

test('disconnect cancels timers without sending stale stop; later typing restarts cleanly', () => {
  const timers = fakeTimers()
  const events = []
  const controller = createTypingController({
    onTypingStart: () => events.push('typing'),
    onTypingStop: () => events.push('stop_typing'),
    schedule: timers.schedule,
    cancelSchedule: timers.cancel,
  })
  controller.input('draft')
  controller.disconnect()
  assert.deepEqual(events, ['typing'])
  assert.equal(timers.callbacks.size, 0)
  controller.input('draft again')
  assert.deepEqual(events, ['typing', 'typing'])
})
