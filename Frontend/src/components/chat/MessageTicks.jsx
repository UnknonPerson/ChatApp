import { Check, CheckCheck } from 'lucide-react'
import { messageStatus } from './messageStatus'

export default function MessageTicks({ receipts }) {
  const status = messageStatus(receipts)
  const Icon = status === 'Sent' ? Check : CheckCheck
  return (
    <Icon size={16} strokeWidth={2.5} role="img" aria-label={status}
      className={status === 'Read' ? 'shrink-0 text-blue-700' : 'shrink-0 text-neutral-500'} />
  )
}
