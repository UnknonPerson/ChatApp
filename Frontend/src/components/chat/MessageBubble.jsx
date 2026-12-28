
import { memo, useCallback, useState } from 'react'
import api from '../../services/api'
import MessageTicks from './MessageTicks'

function MessageBubble({ message, isOwn, onMessageNode }) {
  const [failed, setFailed] = useState(false)
  const download = async () => {
    setFailed(false)
    try {
      const { data } = await api.get('/messages/attachments/' + message._id, { responseType: 'blob' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(data)
      link.download = message.attachmentName
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch {
      setFailed(true)
    }
  }
  const attachMessageNode = useCallback(
    (node) => onMessageNode?.(String(message._id), node),
    [message._id, onMessageNode]
  )

  const time = message.createdAt
    ? new Date(message.createdAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''

  return (
    <div className={`flex w-full ${isOwn ? 'justify-end' : 'justify-start'}`}>
      <div
        ref={attachMessageNode}
        data-message-id={message._id}
        className={`min-w-0 max-w-[90%] sm:max-w-[70%] md:max-w-[65%]
          border-2 border-black px-4 py-3
          shadow-[3px_3px_0px_#171717]
          ${isOwn ? 'bg-[#F9E547]' : 'bg-white'}`}
      >
        {!isOwn && (
          <p className="mb-1 text-[10px] font-black uppercase
            tracking-wider text-[#765BC7]">
            {message.sender?.username || 'User'}
          </p>
        )}

        {message.attachmentName && <button onClick={download} className="text-left text-sm font-bold underline [overflow-wrap:anywhere]">↓ {message.attachmentName}</button>}
        {failed && <p role="alert">Download failed. Try again.</p>}
        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm
          font-medium leading-6">
          {message.content}
        </p>

        <div className="mt-2 flex items-center justify-end gap-1
          text-[9px] font-bold text-neutral-500">
          <span>{time}</span>

          {isOwn && <MessageTicks receipts={message.receipts} />}
        </div>
      </div>
    </div>
  )
}

export default memo(MessageBubble)
