
import {
  MessageSquare,
  Users,
  Settings,
  LogOut,
  Zap,
} from 'lucide-react'
import { useDispatch, useSelector } from 'react-redux'
import { logout } from '../../features/auth/authSlice'
import { useNavigate } from 'react-router-dom'

export default function Sidebar() {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const user = useSelector((state) => state.auth.user)

  const handleLogout = async () => {
    const result = await dispatch(logout())
    if (logout.fulfilled.match(result)) {
      navigate('/login', { replace: true })
    }
  }

  const avatar = user?.profilePicture

  return (
    <aside className="flex h-16 w-full shrink-0 flex-row items-center
      justify-between border-b-2 border-black bg-[#171717]
      px-3 text-white md:h-full md:w-16 md:flex-col
      md:justify-start md:gap-8 md:border-b-0 md:border-r-2
      md:px-2 md:py-4 lg:w-[88px] lg:gap-10 lg:p-4">

      <div className="flex h-10 w-10 shrink-0 items-center
        justify-center border-2 border-black bg-[#F9E547]
        text-black shadow-[3px_3px_0px_white] md:h-12 md:w-12">
        <Zap size={23} fill="black" />
      </div>

      <nav className="flex items-center gap-1 md:flex-col md:gap-3 lg:gap-5">
        <button title="Inbox" aria-label="Inbox" className="flex h-11 w-11
          items-center justify-center border-2 border-black
          bg-[#F9E547] text-black md:h-12 md:w-12">
          <MessageSquare size={21} />
        </button>

        <button title="Contacts" aria-label="Contacts" className="flex h-11 w-11
          items-center justify-center text-neutral-400
          transition hover:bg-white/10 hover:text-white md:h-12 md:w-12">
          <Users size={21} />
        </button>

        <button title="Settings" aria-label="Settings" className="flex h-11 w-11
          items-center justify-center text-neutral-400
          transition hover:bg-white/10 hover:text-white md:h-12 md:w-12">
          <Settings size={21} />
        </button>
      </nav>

      <div className="flex items-center gap-2 md:mt-auto md:flex-col md:gap-3">
        <div className="h-10 w-10 overflow-hidden border-2
          border-white bg-[#C7B8FF]">
          {avatar ? (
            <img src={avatar} alt="Profile" className="h-full w-full object-cover"/>
          ) : (
          <div className="flex h-full items-center justify-center
              text-lg font-black text-black">
              {user?.username?.charAt(0)?.toUpperCase() || 'N'}
            </div>
          )}
        </div>

        <button
          onClick={handleLogout}
          title="Logout"
          className="flex h-11 w-11 items-center justify-center
            text-neutral-400 hover:bg-[#FF8066] hover:text-black"
        >
          <LogOut size={20} />
        </button>
      </div>
    </aside>
  )
}
