import {
  clearOnlineUsers,
  setOnlineUsers,
  userCameOnline,
  userWentOffline,
} from './presenceSlice.js'

export const attachPresenceListeners = (socket, dispatch) => {
  const handleOnlineUsers = (ids) => dispatch(setOnlineUsers(ids))
  const handleUserOnline = (payload) => dispatch(userCameOnline(payload))
  const handleUserOffline = (payload) => dispatch(userWentOffline(payload))
  const handleDisconnect = () => dispatch(clearOnlineUsers())

  socket.on('online_users', handleOnlineUsers)
  socket.on('user_online', handleUserOnline)
  socket.on('user_offline', handleUserOffline)
  socket.on('disconnect', handleDisconnect)

  return () => {
    socket.off('online_users', handleOnlineUsers)
    socket.off('user_online', handleUserOnline)
    socket.off('user_offline', handleUserOffline)
    socket.off('disconnect', handleDisconnect)
  }
}
