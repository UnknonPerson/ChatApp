export const READ_VISIBILITY_THRESHOLD = 0.5

const normalizeId = (value) => String(value?._id ?? value)

const isMessageVisibleInRoot = (target, root, viewport) => {
  const targetRect = target.getBoundingClientRect()
  const rootRect = root.getBoundingClientRect()
  const rootLeft = rootRect.left + root.clientLeft
  const rootTop = rootRect.top + root.clientTop
  const clipLeft = Math.max(0, rootLeft)
  const clipTop = Math.max(0, rootTop)
  const clipRight = Math.min(viewport.width, rootLeft + root.clientWidth)
  const clipBottom = Math.min(viewport.height, rootTop + root.clientHeight)
  const visibleWidth = Math.max(
    0,
    Math.min(targetRect.right, clipRight) - Math.max(targetRect.left, clipLeft)
  )
  const visibleHeight = Math.max(
    0,
    Math.min(targetRect.bottom, clipBottom) - Math.max(targetRect.top, clipTop)
  )
  const targetArea = targetRect.width * targetRect.height

  return targetArea > 0 &&
    (visibleWidth * visibleHeight) / targetArea >= READ_VISIBILITY_THRESHOLD
}

/** Observe incoming unread message bubbles and report each visible ID once. */
export const createReadVisibilityTracker = ({
  root,
  getMessage,
  currentUserId,
  isCurrentConversation,
  onVisibleRead,
  windowObject = window,
  documentObject = document,
  IntersectionObserverImpl = windowObject.IntersectionObserver,
}) => {
  const targets = new Map()
  const queuedIds = new Set()

  const isPageActive = () =>
    documentObject.visibilityState === 'visible' &&
    documentObject.hasFocus?.() !== false

  const reportVisibleTargets = (targetNodes) => {
    if (!isPageActive() || !isCurrentConversation()) return

    const ids = []
    for (const target of targetNodes) {
      const messageId = target.dataset?.messageId
      if (!messageId || queuedIds.has(messageId)) continue

      const message = getMessage(messageId)
      if (!message) continue

      const senderId = normalizeId(message.sender)
      if (senderId === normalizeId(currentUserId)) continue

      const receipt = message.receipts?.find(
        (item) => normalizeId(item.user) === normalizeId(currentUserId)
      )
      if (!receipt || receipt.readAt) continue

      queuedIds.add(messageId)
      ids.push(messageId)
    }

    if (ids.length > 0) onVisibleRead(ids)
  }

  const observer = new IntersectionObserverImpl((entries) => {
    const visibleTargets = entries
      .filter((entry) =>
        entry.isIntersecting &&
        entry.intersectionRatio >= READ_VISIBILITY_THRESHOLD
      )
      .map((entry) => entry.target)

    reportVisibleTargets(visibleTargets)
  }, {
    root,
    threshold: [READ_VISIBILITY_THRESHOLD],
  })

  const checkVisibleTargets = () => {
    if (!isPageActive() || !isCurrentConversation()) return

    const viewport = {
      width: documentObject.documentElement?.clientWidth || windowObject.innerWidth,
      height: documentObject.documentElement?.clientHeight || windowObject.innerHeight,
    }
    const visibleTargets = [...targets]
      .filter(([, messageId]) => getMessage(messageId))
      .map(([target]) => target)
      .filter((target) => isMessageVisibleInRoot(target, root, viewport))

    reportVisibleTargets(visibleTargets)
  }

  const onFocus = () => checkVisibleTargets()
  const onVisibilityChange = () => checkVisibleTargets()

  windowObject.addEventListener('focus', onFocus)
  documentObject.addEventListener('visibilitychange', onVisibilityChange)

  return {
    observe(target) {
      if (!target || targets.has(target)) return
      const messageId = target.dataset?.messageId
      if (!messageId) return
      targets.set(target, messageId)
      observer.observe(target)
    },
    unobserve(target) {
      if (!targets.has(target)) return
      targets.delete(target)
      observer.unobserve(target)
    },
    checkVisible: checkVisibleTargets,
    disconnect() {
      observer.disconnect()
      targets.clear()
      windowObject.removeEventListener('focus', onFocus)
      documentObject.removeEventListener('visibilitychange', onVisibilityChange)
    },
  }
};
