
import { io } from 'socket.io-client'

let socket = null

export const connectSocket = ({ deferConnect = false } = {}) => {
  if (socket?.connected) return socket

  if (!socket) {
    const proxy = import.meta.env.VERCEL_PROXY
    socket = io(proxy ? window.location.origin : import.meta.env.VITE_SOCKET_URL, {
      withCredentials: true,
      // Avoid leaving an initial polling session alive when a tab closes mid-upgrade.
      // Same-origin HTTP polling keeps the session cookie first-party on Vercel.
      transports: proxy ? ['polling'] : ['websocket', 'polling'],
      addTrailingSlash: !proxy,
      tryAllTransports: true,
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    })
  }

  if (!deferConnect) socket.connect()
  return socket
}

export const getSocket = () => socket

export const disconnectSocket = () => {
  if (socket) {
    socket.removeAllListeners()
    socket.disconnect()
    socket = null
  }
}
