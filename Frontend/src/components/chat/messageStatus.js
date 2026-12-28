export function messageStatus(receipts = []) {
  if (receipts.length && receipts.every(item => item.readAt)) return 'Read'
  if (receipts.length && receipts.every(item => item.readAt || item.deliveredAt)) return 'Delivered'
  return 'Sent'
}
