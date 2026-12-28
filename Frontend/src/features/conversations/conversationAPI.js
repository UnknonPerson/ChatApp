
import api from '../../services/api'

export const searchUsers = async (query, signal) => {
  const { data } = await api.get('/users/search', { params: { query }, signal })
  return data.users
}

export const createConversation = async (receiverId, signal) => {
  const { data } = await api.post('/conversations', { receiverId }, { signal })
  return data.conversation
}

export const getConversations = async (signal) => {
  const items = new Map()
  let params
  do {
    const { data } = await api.get('/conversations', { params, signal })
    for (const item of data.conversations) items.set(item._id, item)
    params = data.nextCursor
  } while (params)
  return [...items.values()]
}
