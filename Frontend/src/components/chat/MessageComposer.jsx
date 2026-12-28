
import { useEffect, useRef, useState } from 'react'
import { Paperclip, Send, Smile } from 'lucide-react'
import { getClientMessageIdForDraft } from '../../features/messages/messageIdempotency'
import { getSocket } from '../../services/socket'
import { createTypingController } from './typingController'
import api from '../../services/api'
import { useDispatch } from 'react-redux'
import { addIncomingMessage } from '../../features/messages/messageSlice'

export default function MessageComposer({
  onSend,
  sending,
  conversationId,
  onTypingStart,
  onTypingStop,
}) {
  const [content, setContent] = useState('')
  const dispatch = useDispatch()
  const [file, setFile] = useState(null)
  const [emojis, setEmojis] = useState(false)
  const input = useRef(null)
  const picker = useRef(null)
  const upload = useRef(null)
  const selectFile = next => {
    pendingDraftRef.current = null
    setFile(next)
    setSendError('')
  }
  const [submitting, setSubmitting] = useState(false)
  const [sendError, setSendError] = useState('')
  const busy = sending || submitting
  const pendingDraftRef = useRef(null)
  const typingControllerRef = useRef(null)

  useEffect(() => {
    const controller = createTypingController({ onTypingStart, onTypingStop })
    typingControllerRef.current = controller
    const socket = getSocket()
    const resetOnDisconnect = () => controller.disconnect()
    socket?.on('disconnect', resetOnDisconnect)

    return () => {
      upload.current?.abort()
      socket?.off('disconnect', resetOnDisconnect)
      controller.dispose()
      if (typingControllerRef.current === controller) typingControllerRef.current = null
    }
  }, [conversationId, onTypingStart, onTypingStop])


  const handleSubmit = async (e) => {
    e.preventDefault()
    const trimmed = content.trim()
    if ((!trimmed && !file) || busy) return
    setEmojis(false)
    setSubmitting(true)
    setSendError('')

    typingControllerRef.current?.stop()

    const clientMessageId = getClientMessageIdForDraft(
      pendingDraftRef,
      trimmed
    )

    try {
      if (file) {
        const form = new FormData()
        form.append('conversationId', conversationId)
        form.append('clientMessageId', clientMessageId)
        form.append('content', trimmed)
        form.append('attachment', file)
        upload.current = new AbortController()
        const response = await api.post('/messages/attachments', form, {
          headers: { 'Content-Type': undefined }, signal: upload.current.signal, timeout: 60000,
        })
        dispatch(addIncomingMessage({ conversationId, message: response.data.data }))
        setFile(null)
      } else await onSend(trimmed, clientMessageId)
      // A reply typed while awaiting confirmation belongs to the next send.
      setContent(current => current === content ? '' : current)
      if (pendingDraftRef.current?.clientMessageId === clientMessageId) {
        pendingDraftRef.current = null
      }
    } catch (error) {
      setSendError(error.response?.data?.message || error.message || 'Message failed. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }


  return (
    <form
      onSubmit={handleSubmit}
      className="shrink-0 border-t-2 border-black
        bg-white p-3 md:p-5"
    >
      {sendError && <p role="alert" className="mb-2 text-xs font-bold text-red-700">{sendError}</p>}
      <input type="file" hidden ref={picker} accept=".jpg,.jpeg,.png,.webp,.txt,.pdf" onChange={event => {
        const next = event.target.files[0]
        event.target.value = ''
        if (!next) return
        if (!next.size || next.size > 5242880) return setSendError('Choose a nonempty file up to 5 MB.')
        selectFile(next)
      }} />
      {file && <div className="mb-2 flex items-center justify-between gap-2 border-2 border-black bg-[#C7B8FF] p-2 text-sm">
        <span className="truncate">{file.name}</span>
        <button type="button" disabled={busy} onClick={() => selectFile(null)}>Remove</button>
      </div>}
      {emojis && <div className="mb-2 flex max-h-28 flex-wrap overflow-auto border-2 border-black bg-white">
        {Array.from('😀😄😂🥰😍😎🤔😭😅🥳👍👏🙌🙏🔥🎉💜💯🚀✨').map(emoji =>
          <button type="button" key={emoji} className="size-11 hover:bg-[#F9E547]" onClick={() => {
            const field = input.current
            const start = field.selectionStart
            const next = content.slice(0, start) + emoji + content.slice(field.selectionEnd)
            if (next.length > 5000) return
            setContent(next)
            typingControllerRef.current?.input(next)
            setEmojis(false)
            field.focus()
            requestAnimationFrame(() => field.setSelectionRange(start + emoji.length, start + emoji.length))
          }}>{emoji}</button>)}
      </div>}
      <div className="flex items-center gap-2 border-2
        border-black bg-[#FFFDF7] p-2">

        <button
          type="button"
          title="Attach image, PDF or text file up to 5 MB" aria-label="Attach file"
          disabled={busy} onClick={() => picker.current.click()}
          className="flex h-11 w-11 shrink-0 items-center
            justify-center hover:bg-[#C7B8FF]"
        >
          <Paperclip size={19} />
        </button>

        <input
          ref={input} value={content}
          onChange={(e) => {
            setContent(e.target.value)
            setSendError('')
            typingControllerRef.current?.input(e.target.value)
          }}
          placeholder="Write something worth saying..."
          className="min-w-0 flex-1 bg-transparent px-1
            py-3 text-base font-semibold outline-none md:text-sm"
          maxLength={5000}
          enterKeyHint="send"
        />

        <button
          type="button"
          title="Emoji" aria-label="Emoji" aria-expanded={emojis} onClick={() => setEmojis(!emojis)}
          className="flex h-11 w-11 shrink-0 items-center
            justify-center hover:bg-[#F9E547] sm:flex"
        >
          <Smile size={19} />
        </button>

        <button
          type="submit"
          disabled={(!content.trim() && !file) || busy}
          className="flex h-11 w-11 shrink-0 items-center
            justify-center border-2 border-black
            bg-[#F9E547] transition
            hover:translate-x-0.5 hover:translate-y-0.5
            hover:shadow-none
            disabled:cursor-not-allowed disabled:opacity-40
            shadow-[3px_3px_0px_#171717]"
          aria-label="Send message"
        >
          <Send size={18} />
        </button>
      </div>

      <p className="mt-2 text-right text-[9px]
        font-bold uppercase tracking-widest text-neutral-400">
        ENTER TO SEND · {content.length}/5000
      </p>
    </form>
  )
}
