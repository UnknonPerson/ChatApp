
import MessageTicks from '../chat/MessageTicks'
import { Users } from 'lucide-react'

function getOtherParticipant(conversation, currentUserId) {
  return conversation.participants?.find(
    (participant) => String(participant._id) !== String(currentUserId)
  ) || conversation.participants?.[0]
}

function formatTime(date) {
  if (!date) return ''

  const messageDate = new Date(date)

  if (Number.isNaN(messageDate.getTime())) return ''

  return messageDate.toDateString() === new Date().toDateString()
    ? messageDate.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : messageDate.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      })
}

export default function ConversationItem({
  conversation,
  currentUserId,
  onlineUserIds = [],
  active,
  onClick,
}) {
  const otherUser = getOtherParticipant(conversation, currentUserId)
  const isOnline = onlineUserIds.includes(String(otherUser?._id))
  const lastMessage = conversation.lastMessage
  const ownPreview = currentUserId && String(lastMessage?.sender?._id ?? lastMessage?.sender) === String(currentUserId)

  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-3 border-b
        border-black/10 p-4 text-left transition
        ${active
          ? 'bg-[#F9E547]'
          : 'bg-transparent hover:bg-[#F3EDDD]'
        }`}
    >
      <div className="relative h-12 w-12 shrink-0 border-2
        border-black bg-[#C7B8FF]">
        {conversation.groupOwner ? <Users className="m-auto h-full" /> : otherUser?.profilePicture ? (
          <img
            src={otherUser.profilePicture}
            alt={otherUser.username}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center
            text-lg font-black">
            {otherUser?.username?.charAt(0)?.toUpperCase() || '?'}
          </div>
        )}
        {!conversation.groupOwner && <span
          role="img"
          aria-label={isOnline ? 'Online' : 'Offline'}
          title={isOnline ? 'Online' : 'Offline'}
          className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 border-2 border-white ${isOnline ? 'bg-emerald-500' : 'bg-neutral-400'}`}
        />}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-sm font-black">
            {conversation.groupName || otherUser?.username || 'Unknown user'}
          </h3>

          <span className="shrink-0 text-[10px] font-bold text-neutral-500">
            {formatTime(lastMessage?.createdAt || conversation.updatedAt)}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="truncate text-xs font-medium text-neutral-600">
            {lastMessage?.content || lastMessage?.attachmentName || 'Start a conversation'}
          </p>
          {conversation.unreadCount > 0 ? (
            <span
              aria-label={`${conversation.unreadCount} unread messages`}
              className="shrink-0 border-2 border-black bg-[#C7B8FF] px-1.5 text-xs font-black"
            >
              {conversation.unreadCount}
            </span>
          ) : ownPreview && <MessageTicks receipts={lastMessage.receipts} />}
        </div>
      </div>
    </button>
  )
}
