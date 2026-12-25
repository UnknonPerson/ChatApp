import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createClientMessageId,
  getClientMessageIdForDraft,
} from './messageIdempotency.js'

test('client message IDs are UUIDv4 values', () => {
  const clientMessageId = createClientMessageId()
  assert.match(
    clientMessageId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  )
})

test('a draft reuses its key for retries and gets a new key after completion or edits', () => {
  const pendingDraft = { current: null }
  const firstKey = getClientMessageIdForDraft(pendingDraft, 'same text')

  assert.equal(getClientMessageIdForDraft(pendingDraft, 'same text'), firstKey)
  const editedKey = getClientMessageIdForDraft(pendingDraft, 'edited text')
  assert.notEqual(editedKey, firstKey)

  pendingDraft.current = null
  const intentionalRepeatKey = getClientMessageIdForDraft(pendingDraft, 'same text')
  assert.notEqual(intentionalRepeatKey, firstKey)
})
