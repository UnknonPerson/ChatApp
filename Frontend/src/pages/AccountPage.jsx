import { useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight, Camera, CodeXml, Zap } from 'lucide-react'
import api from '../services/api'
import { profileUpdated } from '../features/auth/authSlice'

const button = 'inline-flex min-h-11 items-center justify-center gap-2 border-2 border-black bg-[#F9E547] px-4 text-sm font-black shadow-[3px_3px_0_#171717] hover:bg-[#C7B8FF] disabled:opacity-50'

function Profile({ user }) {
  const dispatch = useDispatch()
  const [name, setName] = useState(user.username)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  async function save(fields) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { data } = fields instanceof FormData
        ? await api.post('/users/profile-picture', fields, { headers: { 'Content-Type': undefined } })
        : await api.patch('/users/profile', fields)
      dispatch(profileUpdated(data.user))
      if (fields.username) setName(data.user.username)
      setNotice('Profile saved.')
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save your changes. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="border-2 border-black bg-white shadow-[5px_5px_0_#171717]">
    <div className="flex flex-wrap items-center gap-5 border-b-2 border-black bg-[#C7B8FF] p-5 sm:p-8">
      <div className="grid size-24 place-items-center overflow-hidden border-2 border-black bg-[#FFFDF7] text-4xl font-black">
        {user.profilePicture ? <img className="size-full object-cover" alt="Your profile" src={user.profilePicture} /> : user.username[0].toUpperCase()}
      </div>
      <div>
        <label className={button + ' relative cursor-pointer focus-within:ring-2'}>
          <Camera size={17} /> Change photo
          <input type="file" disabled={busy} className="absolute inset-0 w-full cursor-pointer opacity-0"
            accept="image/png,image/jpeg,image/webp" onChange={event => {
              const file = event.target.files[0]
              event.target.value = ''
              if (!file) return
              if (file.size > 5 * 1024 * 1024) {
                setNotice('')
                setError('Choose a photo under 5 MB.')
                return
              }
              const form = new FormData()
              form.append('profilePicture', file)
              save(form)
            }} />
        </label>
        {user.profilePicture && <button className="ml-4 text-sm underline" disabled={busy}
          onClick={() => save({ profilePicture: '' })}>Remove</button>}
        <p className="mt-3 text-xs font-semibold">JPG, PNG or WebP · 5 MB max</p>
      </div>
    </div>
    <form className="space-y-6 p-5 sm:p-8" onSubmit={e => { e.preventDefault(); save({ username: name.trim() }) }}>
      <label className="block text-sm font-bold">Username
        <input className="mt-2 block w-full border-2 border-black bg-[#FFFDF7] p-3 text-base" value={name}
          minLength={3} maxLength={20} required disabled={busy}
          onChange={e => { setName(e.target.value); setNotice(''); setError('') }} />
        <span className="mt-2 block text-xs text-neutral-500">People can find you by this name. Use 3–20 characters.</span>
      </label>
      <div><p className="text-sm font-bold">Account email</p><p className="mt-1 break-all text-neutral-600">{user.email}</p></div>
      <button className={button} disabled={busy || name.trim().length < 3 || name.trim() === user.username}>
        {busy ? 'Saving…' : 'Save changes'}
      </button>
      {notice && <p role="status" className="font-bold text-green-800">{notice}</p>}
      {error && <p role="alert" className="font-bold text-red-700">{error}</p>}
    </form>
  </div>
}

function Developer() {
  return <article className="grid border-2 border-black bg-white shadow-[6px_6px_0_#171717] lg:grid-cols-[40%_1fr]">
    <div className="flex flex-col items-center justify-center gap-6 border-b-2 border-black bg-[#C7B8FF] p-7 lg:border-r-2 lg:border-b-0">
      <figure className="relative w-full max-w-64 -rotate-3 border-2 border-black bg-white p-2 shadow-[5px_5px_0_#171717]">
        <img src="/tanish-kumar.jpg" width="1254" height="1254" alt="Tanish Kumar" className="aspect-square w-full border border-black object-cover" />
        <figcaption className="py-2 text-center text-xs font-black tracking-[.18em]">BAAT KARO / CREATOR</figcaption>
        <Zap className="absolute -top-4 -right-4 size-12 rotate-12 border-2 border-black bg-[#F9E547] p-2" fill="black" />
      </figure>
    </div>
    <div className="space-y-5 p-6 sm:p-10">
      <p className="text-xs font-black uppercase tracking-widest text-neutral-600">Full-stack developer</p>
      <h2 className="text-4xl font-black tracking-tighter sm:text-5xl">Hi, I’m Tanish Kumar<span className="text-[#FF8066]">.</span></h2>
      <p className="leading-relaxed">I built Baat Karo from the chat screen down to the server that delivers each message. One detail I spent time on was the blue double tick. It should appear when the other person sees your message, even if they have several tabs open.</p>
      <p className="leading-relaxed">I use React and Redux for the interface, Node.js and Socket.IO for real-time updates, and MongoDB for conversations and receipts.</p>
      <a className="inline-flex items-center gap-2 text-xl font-black underline" href="https://github.com/UnknonPerson" target="_blank" rel="noreferrer">
        @UnknonPerson <ArrowUpRight size={20} />
      </a>
      <div className="flex flex-wrap gap-2">{['React', 'Redux Toolkit', 'Socket.IO', 'Express', 'MongoDB'].map(tool =>
        <span key={tool} className="border border-black bg-[#FFFDF7] px-3 py-1 text-xs font-bold">{tool}</span>)}</div>
      <a className={button} href="https://github.com/UnknonPerson/ChatApp" target="_blank" rel="noreferrer">
        View repository <ArrowUpRight size={17} />
      </a>
    </div>
  </article>
}

export default function AccountPage({ developer }) {
  const user = useSelector(state => state.auth.user)
  return <section className="min-h-0 flex-1 overflow-y-auto bg-[#F5F0E8] px-5 py-6 sm:p-10">
    <div className={developer ? 'mx-auto max-w-4xl' : 'mx-auto max-w-xl'}>
      <Link to="/app" className="inline-flex items-center gap-2 text-sm font-bold"><ArrowLeft size={16} /> Back to messages</Link>
      <h1 className="my-6 break-words text-3xl font-black tracking-tighter sm:text-5xl">{developer ? 'DEVELOPER' : 'SETTINGS'}<span className="text-[#FF8066]">.</span></h1>
      {developer ? <Developer /> : <Profile key={user._id} user={user} />}
      {!developer && <Link className="mt-7 inline-flex items-center gap-2 font-bold" to="/app/developer"><CodeXml size={18} /> About the developer</Link>}
    </div>
  </section>
}
