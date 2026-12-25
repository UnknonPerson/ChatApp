export const createTypingController = ({
  onTypingStart,
  onTypingStop,
  inactivityMs = 1800,
  schedule = setTimeout,
  cancelSchedule = clearTimeout,
}) => {
  let timer = null
  let active = false

  const stop = () => {
    if (timer !== null) {
      cancelSchedule(timer)
      timer = null
    }
    if (active) {
      active = false
      onTypingStop?.()
    }
  }

  return {
    input(value) {
      if (!String(value ?? '').trim()) {
        stop()
        return
      }
      if (!active) {
        active = true
        onTypingStart?.()
      }
      if (timer !== null) cancelSchedule(timer)
      timer = schedule(() => {
        timer = null
        stop()
      }, inactivityMs)
    },
    stop,
    disconnect() {
      if (timer !== null) cancelSchedule(timer)
      timer = null
      active = false
    },
    dispose() {
      stop()
    },
  }
}
