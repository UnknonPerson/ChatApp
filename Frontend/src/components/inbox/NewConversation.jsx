import { useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { X } from 'lucide-react'
import { createConversation, searchUsers } from '../../features/conversations/conversationAPI'
import { openConversation } from '../../features/conversations/conversationSlice'

export default function NewConversation({ currentUser, onClose, onOpened }) {
  const dispatch = useDispatch()
  const dialog = useRef(null)
  const pending = useRef(null)
  const [input, setInput] = useState('')
  const [results, setResults] = useState(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')
  const query = input.trim()

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => {
      pending.current?.abort()
      node.close()
    }
  }, [])

  useEffect(() => {
    if (query.length < 2) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const users = await searchUsers(query, signal)
        if (!signal.aborted) setResults(users.filter(user => user._id !== currentUser._id))
      } catch {
        if (!signal.aborted) setError('Search failed. Edit the name to try again.')
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, currentUser._id])

  const start = async (peer) => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setOpening(true)
    setError('')
    try {
      const conversation = await createConversation(peer._id, controller.signal)
      if (controller.signal.aborted) return
      dispatch(openConversation({ conversation, currentUser, peer }))
      onOpened()
    } catch {
      if (controller.signal.aborted) return
      pending.current = null
      setOpening(false)
      setError('Could not open this chat. Select the person to retry.')
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="new-chat-title"
      onCancel={onClose}
      className="m-auto max-h-[85dvh] w-[min(26rem,90vw)] overflow-y-auto border-2 border-black bg-[#FFFDF7] p-4 shadow-[6px_6px_0_#171717] backdrop:bg-black/40">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="new-chat-title" className="text-xl font-black">NEW CHAT<span className="text-[#FF8066]">.</span></h2>
        <button aria-label="Close" onClick={onClose} className="grid size-11 place-items-center hover:bg-[#C7B8FF]"><X /></button>
      </div>
      <input autoFocus type="search" aria-label="Search by username" placeholder="Search by username"
        className="w-full border-2 border-black bg-white p-3 text-base"
        maxLength={20} value={input} disabled={opening}
        onChange={event => {
          const value = event.target.value
          if (value.trim() !== query) {
            setResults(null)
            setError('')
          }
          setInput(value)
        }} />
      <p role="status" className="my-3 text-sm font-semibold">
        {error || (opening ? 'Opening chat…' : query.length < 2 ? 'Enter at least two characters.'
          : !results ? 'Searching…' : results.length ? 'Choose someone to chat with' : 'No users found.')}
      </p>
      {results?.map(peer => (
        <button key={peer._id} disabled={opening} onClick={() => start(peer)}
          className="flex w-full items-center gap-3 border-t border-black/15 p-2 text-left hover:bg-[#F9E547] focus-visible:bg-[#F9E547]">
          <span className="grid size-10 shrink-0 place-items-center overflow-hidden border-2 border-black bg-[#C7B8FF] font-black" aria-hidden="true">
            {peer.profilePicture ? <img alt="" src={peer.profilePicture} className="size-full object-cover" /> : peer.username[0].toUpperCase()}
          </span>
          <span className="truncate font-bold">{peer.username}</span>
        </button>
      ))}
    </dialog>
  )
}
