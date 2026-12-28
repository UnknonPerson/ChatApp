
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import {
  MessageSquare,
  ArrowLeft,
  Users,
} from 'lucide-react'

import {
  fetchMessages,
} from '../../features/messages/messageSlice'

import { getSocket } from '../../services/socket'
import MessageList from '../chat/MessageList'
import MessageComposer from '../chat/MessageComposer'
import { formatTypingIndicator } from '../chat/typingIndicator'

const EMPTY_MESSAGES = []
const GroupDialog = lazy(() => import('./GroupDialog'))

export default function ChatPanel({ onBack }) {
  const dispatch = useDispatch()
  const [groupDetails, setGroupDetails] = useState(null)
  const [typingState, setTypingState] = useState({ conversationId: '', users: [] })

  const { items, activeConversationId } = useSelector(
    (state) => state.conversations
  )

  const { user } = useSelector((state) => state.auth)
  const onlineUserIds = useSelector((state) => state.presence.onlineUserIds)

  const {
    messagesByConversation,
    paginationByConversation,
    loadingByConversation,
    sendingByConversation,
    errorsByConversation,
    initialPageLoadedByConversation,
  } = useSelector((state) => state.messages)

  const conversation = items.find(
    (item) => String(item._id) === String(activeConversationId)
  )

  const conversationId = conversation?._id
  const conversationKey = String(conversationId || '').toLowerCase()
  const loading = Boolean(loadingByConversation[conversationKey])
  const sending = Boolean(sendingByConversation[conversationKey])
  const error = errorsByConversation[conversationKey]

  const messages = conversationId
    ? messagesByConversation[conversationKey] || EMPTY_MESSAGES
    : EMPTY_MESSAGES

  const pagination = conversationId
    ? paginationByConversation[conversationKey]
    : null

  const otherUser = conversation?.participants?.find(
    (participant) => String(participant._id) !== String(user?._id)
  ) || conversation?.participants?.[0]
  const otherUserOnline = onlineUserIds.includes(String(otherUser?._id))

  const activeTypingUsers = typingState.conversationId === conversationKey ? typingState.users : []
  const typingLabel = formatTypingIndicator(
    activeTypingUsers,
    conversation?.participants,
    user?._id
  )

  // Join the selected conversation room.
  useEffect(() => {
    if (!conversationId) return

    const socket = getSocket()
    if (!socket) return

    const joinRoom = () => {
      socket.emit('join_conversation', String(conversationId))
    }

    if (socket.connected) {
      joinRoom()
    }

    socket.on('connect', joinRoom)

    return () => {
      socket.off('connect', joinRoom)
      if (socket.connected) {
        socket.emit('leave_conversation', String(conversationId))
      }
    }
  }, [conversationId])

  const handleTypingStart = useCallback(() => {
    const socket = getSocket()
    if (conversationKey && socket?.connected) socket.emit('typing', conversationKey)
  }, [conversationKey])

  const handleTypingStop = useCallback(() => {
    const socket = getSocket()
    if (conversationKey && socket?.connected) socket.emit('stop_typing', conversationKey)
  }, [conversationKey])

  useEffect(() => {
    if (!conversationId) return undefined
    const socket = getSocket()
    if (!socket) return undefined
    const activeConversationId = String(conversationId)
    const timers = new Map()
    const stopUser = (userId) => {
      const key = String(userId)
      const timer = timers.get(key)
      if (timer) clearTimeout(timer)
      timers.delete(key)
      setTypingState((current) => ({
        conversationId: activeConversationId,
        users: (current.conversationId === activeConversationId ? current.users : [])
          .filter((id) => String(id) !== key),
      }))
    }
    const handleTyping = (payload) => {
      if (String(payload?.conversationId) !== activeConversationId || !payload?.userId) return
      if (String(payload.userId) === String(user?._id)) return
      const key = String(payload.userId)
      setTypingState((current) => {
        const users = current.conversationId === activeConversationId ? current.users : []
        return {
          conversationId: activeConversationId,
          users: users.some((id) => String(id) === key) ? users : [...users, payload.userId],
        }
      })
      if (timers.has(key)) clearTimeout(timers.get(key))
      timers.set(key, setTimeout(() => stopUser(payload.userId), 12000))
    }
    const handleStopped = (payload) => {
      if (String(payload?.conversationId) !== activeConversationId || !payload?.userId) return
      stopUser(payload.userId)
    }
    const clearTyping = () => {
      setTypingState((current) => current.conversationId === activeConversationId
        ? { conversationId: '', users: [] }
        : current)
      timers.forEach((timer) => clearTimeout(timer))
      timers.clear()
    }
    socket.on('user_typing', handleTyping)
    socket.on('user_stopped_typing', handleStopped)
    socket.on('disconnect', clearTyping)
    return () => {
      socket.off('user_typing', handleTyping)
      socket.off('user_stopped_typing', handleStopped)
      socket.off('disconnect', clearTyping)
      clearTyping()
    }
  }, [conversationId, user?._id])

  // Fetch messages for the selected conversation.
  useEffect(() => {
    if (
      conversationId &&
      !initialPageLoadedByConversation[conversationKey] &&
      !loading &&
      !error
    ) {
      dispatch(fetchMessages({
        conversationId,
        page: 1,
      }))
    }
  }, [
    conversationId,
    conversationKey,
    dispatch,
    error,
    initialPageLoadedByConversation,
    loading,
  ])

  // Send message with server acknowledgement.
  const handleSend = (content, clientMessageId) => {
    return new Promise((resolve, reject) => {
      const socket = getSocket()

      if (!socket?.connected) {
        reject(new Error('Connection lost. Please reconnect.'))
        return
      }

      socket.timeout(10000).emit(
        'send_message',
        {
          conversationId: String(conversationId),
          content,
          clientMessageId,
        },
        (error, response) => {
          if (error) {
            reject(new Error('Message confirmation timed out.'))
            return
          }

          if (!response?.success) {
            reject(
              new Error(response?.message || 'Message failed.')
            )
            return
          }

          resolve(response.data)
        }
      )
    })
  }

  // Load older messages.
  const handleLoadOlder = () => {
    if (!conversationId || !pagination?.hasNextPage || loading) {
      return
    }

    dispatch(fetchMessages({
      conversationId,
      page: pagination.currentPage + 1,
    }))
  }

  if (!conversation) {
    return (
      <section
        className="hidden flex-1 items-center justify-center
          bg-[#F5F0E8] md:flex"
      >
        <div className="text-center">
          <MessageSquare size={55} className="mx-auto mb-5" />

          <h2 className="text-3xl font-black">
            YOUR SPACE. YOUR PEOPLE.
          </h2>

          <p className="mt-3 text-sm text-neutral-500">
            Select a conversation to start messaging.
          </p>
        </div>
      </section>
    )
  }

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col
        bg-[#F5F0E8]"
    >
      {/* Header */}
      <header
        className="flex shrink-0 items-center
          justify-between border-b-2 border-black
          bg-white px-4 py-4 md:px-6"
      >
        <div className="flex min-w-0 items-center gap-3">
          <button
            onClick={onBack}
            className="flex h-11 w-11 shrink-0 items-center
              justify-center lg:hidden"
            aria-label="Back to conversations"
          >
            <ArrowLeft size={21} />
          </button>

          <div
            className="flex h-11 w-11 shrink-0
              items-center justify-center overflow-hidden
              border-2 border-black bg-[#C7B8FF] font-black"
          >
            {conversation.groupOwner ? <Users /> : otherUser?.profilePicture ? (
              <img
                src={otherUser.profilePicture}
                alt={otherUser.username}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : (
              otherUser?.username?.charAt(0)?.toUpperCase() || '?'
            )}
          </div>

          <div className="min-w-0">
            <h2 className="truncate font-black">
              {conversation.groupName || otherUser?.username || 'Unknown user'}
            </h2>

            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
              {conversation.groupOwner ? conversation.participants.length + ' members' : <>
                <span className={`h-2 w-2 ${otherUserOnline ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                {otherUserOnline ? 'ONLINE' : 'OFFLINE'}
              </>}
            </p>
          </div>
        </div>

        {conversation.groupOwner && <button
          className="grid size-11 shrink-0 place-items-center border-2 border-black bg-[#F9E547]"
          aria-label="Group members" title="Group members" aria-haspopup="dialog"
          onClick={() => setGroupDetails(conversationId)}
        >
          <Users size={22} />
        </button>}
        {conversation.groupOwner && groupDetails === conversationId && <Suspense fallback={null}>
          <GroupDialog group={conversation} onClose={() => setGroupDetails(null)} />
        </Suspense>}
      </header>

      {/* Load older messages */}
      {pagination?.hasNextPage && (
        <button
          onClick={handleLoadOlder}
          disabled={loading}
          className="mx-auto mt-3 border-2 border-black
            bg-white px-4 py-2 text-xs font-black
            shadow-[3px_3px_0px_#171717]"
        >
          {loading ? 'LOADING...' : 'LOAD OLDER MESSAGES'}
        </button>
      )}

      {/* Message list */}
      <MessageList
        messages={messages}
        currentUserId={user?._id}
        conversationId={String(conversationId)}
        loading={loading}
      />

      {typingLabel && (
        <p role="status" aria-live="polite" className="shrink-0 px-5 pb-2 text-xs font-semibold text-neutral-500">
          {typingLabel}
        </p>
      )}

      {/* Error */}
      {error && (
        <div
          role="alert"
          className="mx-4 mb-2 border-2
            border-[#FF8066] bg-[#FFE0D8] p-3
            text-xs font-bold"
        >
          {error}
        </div>
      )}

      {/* Composer */}
      <MessageComposer
        key={conversationKey}
        onSend={handleSend}
        sending={sending}
        conversationId={String(conversationId)}
        onTypingStart={handleTypingStart}
        onTypingStop={handleTypingStop}
      />
    </section>
  )
}
