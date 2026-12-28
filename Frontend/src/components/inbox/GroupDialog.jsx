import { useEffect, useRef, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Users, X } from 'lucide-react'
import api from '../../services/api'
import { searchUsers } from '../../features/conversations/conversationAPI'
import { conversationRemoved, groupSaved } from '../../features/conversations/conversationSlice'

const inputStyle = 'mt-2 block w-full border-2 border-black bg-white p-3 text-base'
const actionStyle = 'min-h-11 border-2 border-black px-3 text-sm font-bold disabled:opacity-50'
const base = '/conversations/groups'

export default function GroupDialog({ group, onClose, onCreated }) {
  const dispatch = useDispatch()
  const user = useSelector(state => state.auth.user)
  const owner = !group || group.groupOwner === user._id
  const [name, setName] = useState('')
  const [search, setSearch] = useState('')
  const [results, setResults] = useState(null)
  const [selected, setSelected] = useState([])
  const [confirm, setConfirm] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef(null)
  const query = search.trim()
  const members = group?.participants ?? [user, ...selected]
  const candidates = results?.filter(person => !members.some(member => member._id === person._id))

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  useEffect(() => {
    if (query.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const users = await searchUsers(query, controller.signal)
        if (!controller.signal.aborted) setResults(users)
      } catch {
        if (!controller.signal.aborted) setError('Search failed. Please try again.')
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  const clearSearch = () => {
    setSearch('')
    setResults(null)
    setError('')
  }
  async function change(action, member) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const path = group && base + '/' + group._id
      const memberPath = member && path + '/members/' + member._id
      let response
      if (action === 'create') {
        response = await api.post(base, { name: name.trim(), memberIds: selected.map(item => item._id) })
      } else if (action === 'transfer') response = await api.put(path + '/owner/' + member._id)
      else if (action === 'leave') response = await api.delete(path + '/membership')
      else if (action === 'add') response = await api.put(memberPath)
      else response = await api.delete(action === 'delete' ? path : memberPath)
      if (!dialog.current) return
      if (action === 'delete' || action === 'leave') {
        dispatch(conversationRemoved(group._id))
        onClose()
        return
      }
      dispatch(groupSaved({ group: response.data.conversation, open: !group }))
      clearSearch()
      setConfirm(null)
      if (!group) onCreated()
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save this change. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} aria-labelledby="group-title" onCancel={event => {
    event.preventDefault()
    if (!busy) onClose()
  }} className="m-auto max-h-[88dvh] w-[min(28rem,92vw)] overflow-auto border-2 border-black bg-[#FFFDF7] shadow-[6px_6px_0_#171717] backdrop:bg-black/40">
    <header className="flex items-center gap-3 border-b-2 border-black bg-[#C7B8FF] px-4 py-3">
      <Users className="shrink-0" />
      <h2 id="group-title" className="min-w-0 flex-1 break-words text-xl font-black">{group?.groupName || 'NEW GROUP'}</h2>
      <button disabled={busy} className="grid size-11 shrink-0 place-items-center" aria-label="Close" onClick={onClose}><X /></button>
    </header>
    <div className="space-y-4 p-5">
      {!group && <label className="block text-sm font-bold">Group name
        <input className={inputStyle} maxLength={60} value={name} disabled={busy} onChange={e => setName(e.target.value)} />
      </label>}
      {confirm ? <>
        <p className="break-words font-bold">{confirm.action === 'transfer' ? 'Make ' + confirm.person.username + ' owner? You will lose management rights.' :
          confirm.action === 'leave' ? 'Leave this group? You will lose access to its messages.' :
          confirm.person ? 'Remove ' + confirm.person.username + ' from this group?' :
          'Delete this group and its entire message history for everyone? This cannot be undone.'}</p>
        <div className="flex flex-wrap gap-3">
          <button className={actionStyle + ' bg-[#FF8066]'} disabled={busy}
            onClick={() => change(confirm.action, confirm.person)}>
            {{ transfer: 'Confirm transfer', leave: 'Confirm leave', remove: 'Confirm removal', delete: 'Delete permanently' }[confirm.action]}
          </button>
          <button className={actionStyle} disabled={busy} onClick={() => { setConfirm(null); setError('') }}>Cancel</button>
        </div>
      </> : <>
        {owner && members.length < 50 && <div>
          <label className="text-sm font-bold">Add people
            <input className={inputStyle} placeholder="Search by username" type="search" maxLength={20}
              value={search} disabled={busy} onChange={e => {
                if (query !== e.target.value.trim()) setResults(null)
                setSearch(e.target.value)
                setError('')
              }} />
          </label>
          <p className="mt-2 text-xs text-neutral-600">New members can see earlier messages.</p>
          {query.length >= 2 && !candidates?.length && !error && <p role="status" className="py-2 text-sm">{results ? 'No new members found.' : 'Searching…'}</p>}
          {candidates?.map(person => <button key={person._id} disabled={busy} className="mt-2 block min-h-11 w-full border-2 border-black bg-[#F9E547] p-2 text-left font-bold"
            onClick={() => {
              if (group) change('add', person)
              else { setSelected([...selected, person]); clearSearch() }
            }}>Add {person.username}</button>)}
        </div>}
        <h3 className="text-xs font-black uppercase tracking-widest">Members · {members.length} / 50</h3>
        <ul className="max-h-52 overflow-auto">{members.map(person => {
          const isOwner = person._id === (group?.groupOwner ?? user._id)
          return <li key={person._id} className="flex min-h-12 items-center justify-between gap-2 border-t border-black/15">
            <span className="truncate text-sm font-bold">{person.username}{person._id === user._id && ' (you)'}</span>
            {isOwner ? <span className="bg-[#C7B8FF] px-2 py-1 text-xs font-bold">Owner</span> : owner &&
              <div className="flex shrink-0 gap-2">
                {group && <button disabled={busy} aria-label={'Make ' + person.username + ' owner'} className="min-h-11 text-xs font-bold underline"
                  onClick={() => setConfirm({ action: 'transfer', person })}>Make owner</button>}
                <button disabled={busy} aria-label={'Remove ' + person.username} className="min-h-11 text-xs font-bold text-red-700"
                  onClick={() => group ? setConfirm({ action: 'remove', person }) : setSelected(selected.filter(item => item._id !== person._id))}>Remove</button>
              </div>}
          </li>
        })}</ul>
        {!group && <button disabled={busy || !name.trim() || !selected.length} className={actionStyle + ' w-full bg-[#F9E547] shadow-[3px_3px_0_#171717]'}
          onClick={() => change('create')}>Create group</button>}
        {group && <button disabled={busy} className={actionStyle + ' bg-[#FF8066]'} onClick={() => setConfirm({ action: owner ? 'delete' : 'leave' })}>{owner ? 'Delete group' : 'Leave group'}</button>}
      </>}
      {busy && <p role="status">Saving…</p>}
      {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
    </div>
  </dialog>
}
