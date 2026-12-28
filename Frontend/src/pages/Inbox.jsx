
import { useEffect } from 'react'
import { useOutlet } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'

import Sidebar from '../components/inbox/Sidebar'
import ConversationList from '../components/inbox/ConversationList'
import ChatPanel from '../components/inbox/ChatPanel'

import {
  fetchConversations,
  clearActiveConversation,
} from '../features/conversations/conversationSlice'

import useSocket from '../hooks/useSocket'

export default function Inbox() {
  const dispatch = useDispatch()
  const page = useOutlet()

  useSocket()

  const { activeConversationId } = useSelector(
    (state) => state.conversations
  )

  useEffect(() => {
    dispatch(fetchConversations())
  }, [dispatch])

  return (
    <main className="h-[100dvh] min-h-0 overflow-hidden bg-[#F5F0E8] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:p-3 lg:p-5">
      <div
        className="mx-auto flex h-full min-h-0 w-full max-w-[1800px] flex-col
        overflow-hidden border-0 border-black bg-white
        md:flex-row md:border-2 md:shadow-[7px_7px_0px_#171717]"
      >
        <Sidebar />

        {page || <div className="flex min-h-0 min-w-0 flex-1 md:flex-row">
          {/* Conversation list */}
          <div
            className={`h-full min-h-0 w-full shrink-0 md:w-[260px] lg:w-[340px] xl:w-[390px]
              ${activeConversationId ? 'hidden md:flex' : 'flex'}`}
          >
            <ConversationList />
          </div>

          {/* Chat workspace */}
          <div
            className={`min-h-0 min-w-0 flex-1
              ${activeConversationId ? 'flex' : 'hidden md:flex'}`}
          >
            <ChatPanel
              onBack={() => dispatch(clearActiveConversation())}
            />
          </div>
        </div>}
      </div>
    </main>
  )
}
