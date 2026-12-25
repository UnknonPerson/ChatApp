export const formatTypingIndicator = (userIds, participants = [], currentUserId) => {
  const otherUserIds = [...new Set(userIds.map(String))]
    .filter((userId) => userId !== String(currentUserId))
  const names = otherUserIds
    .map((userId) => participants.find((participant) => String(participant._id) === userId)?.username)
    .filter(Boolean)

  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  if (names.length > 2) return `${names[0]}, ${names[1]} and ${names.length - 2} others are typing…`
  return otherUserIds.length > 0 ? 'Someone is typing…' : ''
}
