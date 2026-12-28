// Events invalidate the receipt snapshot. Never apply a delta twice on replay.
// Keep one refresh in flight and remember changes that arrive during it.
export function attachInboxSync(socket, refresh) {
  let timer
  let pending
  let dirty = false
  let disposed = false

  function invalidate() {
    dirty = true
    if (disposed || timer || pending) return
    timer = setTimeout(async () => {
      timer = null
      dirty = false
      pending = refresh()
      try {
        await pending
      } finally {
        pending = null
        if (dirty && !disposed) invalidate()
      }
    }, 150)
  }

  const events = ['connect', 'new_message', 'unread_changed', 'conversation_created', 'group_changed', 'conversation_removed',
    'message_status_updated', 'messages_read']
  for (const event of events) socket.on(event, invalidate)
  if (socket.connected) invalidate()

  return () => {
    disposed = true
    clearTimeout(timer)
    pending?.abort?.()
    for (const event of events) socket.off(event, invalidate)
  }
}
