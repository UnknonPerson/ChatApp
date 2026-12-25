
import { useEffect } from 'react'
import { useDispatch, useStore } from 'react-redux'
import { connectSocket, disconnectSocket } from '../services/socket'
import { receiptAckQueue } from '../services/receiptAckQueue'

import {
  addIncomingMessage,
  updateMessageDelivery,
  markMessagesRead,
} from '../features/messages/messageSlice'
import { attachPresenceListeners } from '../features/presence/presenceSocket'
import { clearOnlineUsers } from '../features/presence/presenceSlice'

export default function useSocket() {
  const dispatch = useDispatch()
  const store = useStore()

  useEffect(() => {
    const socket = connectSocket({ deferConnect: true })
    receiptAckQueue.attach(socket)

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

    const handleNewMessage = (message) => {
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

    const handleRead = (data) => {
      dispatch(markMessagesRead(data))
    }

    const handleConnectError = (error) => {
      console.error('Socket connection error:', error.message)
    }
    const detachPresenceListeners = attachPresenceListeners(socket, dispatch)

    socket.on('connect', enqueuePendingDeliveries)
    socket.on('new_message', handleNewMessage)
    socket.on('message_status_updated', handleDelivery)
    socket.on('messages_read', handleRead)
    socket.on('connect_error', handleConnectError)

    if (socket.connected) enqueuePendingDeliveries()
    else socket.connect()

    return () => {
      socket.off('connect', enqueuePendingDeliveries)
      socket.off('new_message', handleNewMessage)
      socket.off('message_status_updated', handleDelivery)
      socket.off('messages_read', handleRead)
      socket.off('connect_error', handleConnectError)
      detachPresenceListeners()
      dispatch(clearOnlineUsers())
      disconnectSocket()
    }
  }, [dispatch, store])
}
