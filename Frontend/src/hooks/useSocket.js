
import { useEffect } from 'react'
import { useDispatch, useSelector, useStore } from 'react-redux'
import { connectSocket, disconnectSocket } from '../services/socket'
import { receiptAckQueue } from '../services/receiptAckQueue'

import {
  addIncomingMessage,
  invalidateMessageHistory,
  updateMessageDelivery,
  markMessagesRead,
} from '../features/messages/messageSlice'
import { attachPresenceListeners } from '../features/presence/presenceSocket'
import { clearOnlineUsers } from '../features/presence/presenceSlice'
import { conversationRemoved, fetchConversations } from '../features/conversations/conversationSlice'
import { attachInboxSync } from '../features/conversations/inboxSync'
import { fetchProfile } from '../features/auth/authSlice'

export default function useSocket() {
  const dispatch = useDispatch()
  const store = useStore()
  const accountId = useSelector(state => state.auth.user?._id)

  useEffect(() => {
    if (!accountId) return
    const socket = connectSocket({ deferConnect: true })
    socket.auth = { accountId }
    receiptAckQueue.attach(socket)
    let disposed = false
    let recoveryAttempted = false

    const enqueuePendingDeliveries = () => {
      const { auth, messages } = store.getState()
      const currentUserId = auth.user?._id
      if (!currentUserId) return

      Object.values(messages.messagesByConversation).forEach((conversationMessages) => {
        conversationMessages.forEach((message) => {
          const senderId = message.sender?._id || message.sender
          if (String(senderId) === String(currentUserId)) return

          const receipt = message.receipts?.find(
            (item) => String(item.user?._id || item.user) === String(currentUserId)
          )
          if (receipt && !receipt.deliveredAt) {
            receiptAckQueue.queueDelivery(socket, String(message._id))
          }
        })
      })
    }

    // Recover receipt events missed while the sender was disconnected.
    const refreshActiveChat = () => {
      recoveryAttempted = false
      dispatch(invalidateMessageHistory())
    }

    const handleNewMessage = (message) => {
      if (store.getState().auth.user?._id !== accountId) return
      const conversationId = String(
        message.conversation?._id || message.conversation
      )

      const currentUserId = store.getState().auth.user?._id
      const senderId = message.sender?._id || message.sender
      const receipt = message.receipts?.find(
        (item) => String(item.user?._id || item.user) === String(currentUserId)
      )

      if (
        currentUserId &&
        String(senderId) !== String(currentUserId) &&
        receipt &&
        !receipt.deliveredAt
      ) {
        receiptAckQueue.queueDelivery(socket, String(message._id))
      }

      dispatch(addIncomingMessage({
        conversationId,
        message,
      }))
    }

    const handleDelivery = (data) => {
      dispatch(updateMessageDelivery(data))
    }
    const removeChat = ({ conversationId }) => dispatch(conversationRemoved(conversationId))
    socket.on('conversation_removed', removeChat)

    const handleRead = (data) => {
      dispatch(markMessagesRead(data))
    }

    const handleConnectError = async (error) => {
      if (error.data?.code !== 'SESSION_REQUIRED' || recoveryAttempted) return
      recoveryAttempted = true
      // Profile uses the same single-flight refresh as ordinary HTTP requests.
      const result = await dispatch(fetchProfile())
      if (!disposed && result.payload?._id === accountId) socket.connect()
    }
    const detachPresenceListeners = attachPresenceListeners(socket, dispatch)
    const detachInbox = attachInboxSync(socket, () => dispatch(fetchConversations({ background: true })))

    socket.on('connect', enqueuePendingDeliveries)
    socket.on('connect', refreshActiveChat)
    socket.on('new_message', handleNewMessage)
    socket.on('message_status_updated', handleDelivery)
    socket.on('messages_read', handleRead)
    socket.on('connect_error', handleConnectError)

    if (socket.connected) enqueuePendingDeliveries()
    else socket.connect()

    return () => {
      disposed = true
      socket.off('conversation_removed', removeChat)
      socket.off('connect', enqueuePendingDeliveries)
      socket.off('connect', refreshActiveChat)
      socket.off('new_message', handleNewMessage)
      detachInbox()
      socket.off('message_status_updated', handleDelivery)
      socket.off('messages_read', handleRead)
      socket.off('connect_error', handleConnectError)
      detachPresenceListeners()
      dispatch(clearOnlineUsers())
      disconnectSocket()
    }
  }, [accountId, dispatch, store])
}
