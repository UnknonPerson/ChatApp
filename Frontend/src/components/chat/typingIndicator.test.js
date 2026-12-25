import test from 'node:test'
import assert from 'node:assert/strict'
import { formatTypingIndicator } from './typingIndicator.js'

const participants = [
  { _id: 'a', username: 'Alex' },
  { _id: 'b', username: 'Sam' },
  { _id: 'c', username: 'Lee' },
]

test('formats multiple distinct typing participants and excludes the current user', () => {
  assert.equal(formatTypingIndicator(['a', 'b', 'a'], participants, 'c'), 'Alex and Sam are typing…')
  assert.equal(formatTypingIndicator(['a', 'b', 'c'], participants, 'c'), 'Alex and Sam are typing…')
  assert.equal(formatTypingIndicator(['a', 'b', 'c', 'c'], participants, 'x'), 'Alex, Sam and 1 others are typing…')
})

test('uses a generic label when a typing participant is not in loaded participant data', () => {
  assert.equal(formatTypingIndicator(['unknown'], participants, 'me'), 'Someone is typing…')
  assert.equal(formatTypingIndicator(['c'], participants, 'c'), '')
})
