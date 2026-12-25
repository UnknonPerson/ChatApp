
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { getSocket } from '../../services/socket'
import { receiptAckQueue } from '../../services/receiptAckQueue'
import { createReadVisibilityTracker } from './readVisibilityTracker'
import MessageBubble from './MessageBubble'

export default function MessageList({
  messages,
  currentUserId,
  conversationId,
  loading,
}) {
  const scrollContainerRef = useRef(null)
  const trackerRef = useRef(null)
  const observedNodesRef = useRef(new Map())
  const activeConversationRef = useRef(String(conversationId || ''))
  const messagesByIdRef = useRef(new Map())

  useLayoutEffect(() => {
    activeConversationRef.current = String(conversationId || '')
  }, [conversationId])

  useLayoutEffect(() => {
    messagesByIdRef.current = new Map(
      messages.map((message) => [String(message._id), message])
    )
  }, [messages])

  const handleMessageNode = useCallback((messageId, node) => {
    const id = String(messageId)
    const previousNode = observedNodesRef.current.get(id)
    if (previousNode && previousNode !== node) {
      trackerRef.current?.unobserve(previousNode)
    }

    if (node) {
      observedNodesRef.current.set(id, node)
      trackerRef.current?.observe(node)
    } else {
      observedNodesRef.current.delete(id)
    }
  }, [])

  // Keep one observer per active conversation and attach newly mounted bubbles
  // through stable refs, without rebuilding the observer on message updates.
  useEffect(() => {
    if (
      !conversationId ||
      !currentUserId ||
      !scrollContainerRef.current ||
      !window.IntersectionObserver
    ) return

    const activeConversationId = String(conversationId)
    const tracker = createReadVisibilityTracker({
      root: scrollContainerRef.current,
      currentUserId,
      getMessage: (messageId) => messagesByIdRef.current.get(String(messageId)),
      isCurrentConversation: () =>
        activeConversationRef.current === activeConversationId,
      onVisibleRead: (messageIds) => {
        const socket = getSocket()
        if (socket) {
          receiptAckQueue.queueRead(socket, activeConversationId, messageIds)
        }
      },
    })

    trackerRef.current = tracker
    for (const node of observedNodesRef.current.values()) {
      tracker.observe(node)
    }
    tracker.checkVisible()

    return () => {
      tracker.disconnect()
      if (trackerRef.current === tracker) trackerRef.current = null
    }
  }, [conversationId, currentUserId])

  // Queue pending delivery receipts; the queue retries after timeouts/reconnects.
  useEffect(() => {
    const socket = getSocket()

    if (!socket || !currentUserId) return

    messages.forEach((message) => {
      const senderId = message.sender?._id || message.sender
      if (String(senderId) === String(currentUserId)) return

      const receipt = message.receipts?.find(
        (item) => String(item.user?._id || item.user) === String(currentUserId)
      )

      if (receipt && !receipt.deliveredAt) {
        receiptAckQueue.queueDelivery(socket, String(message._id))
      }
    })
  }, [messages, currentUserId])

  const latestMessageId = messages.at(-1)?._id

  // Scroll only when the latest message changes; loading an older page must
  // not pull the reader back to the bottom.
  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    container.scrollTo({
      top: container.scrollHeight,
      behavior: reduceMotion ? 'auto' : 'smooth',
    })
  }, [conversationId, latestMessageId])

  return (
    <div
      ref={scrollContainerRef}
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto
        overscroll-contain p-4 md:p-6"
    >

      {loading && messages.length === 0 ? (
        <div className="flex flex-1 items-center justify-center
          font-black tracking-wider">
          LOADING MESSAGES...
        </div>
      ) : messages.length === 0 ? (
        <div className="m-auto text-center">
          <p className="text-2xl font-black">SAY HELLO! ✳</p>
          <p className="mt-2 text-xs text-neutral-500">
            This is the beginning of your conversation.
          </p>
        </div>
      ) : null}

      {messages.map((message) => {
        const senderId =
          typeof message.sender === 'object'
            ? message.sender?._id
            : message.sender

        return (
          <MessageBubble
            key={message._id}
            message={message}
            isOwn={String(senderId) === String(currentUserId)}
            onMessageNode={handleMessageNode}
          />
        )
      })}
    </div>
  )
}
