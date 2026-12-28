import Inbox from '../pages/Inbox'
import AccountPage from '../pages/AccountPage'
import { Routes, Route, Navigate } from 'react-router-dom'
import Login from '../pages/auth/Login'
import Register from '../pages/auth/Register'
import { useSelector } from 'react-redux'

function ProtectedRoute({ children }) {
  const { isAuthenticated, isInitialized } = useSelector(
    (state) => state.auth
  )

  if (!isInitialized) {
    return (
      <div className="flex min-h-screen items-center justify-center
        bg-[#F5F0E8] font-black">
        LOADING BAAT KARO...
      </div>
    )
  }

  return isAuthenticated ? children : <Navigate to="/login" replace />
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />

      <Route
        path="/app"
        element={
          <ProtectedRoute>
            <Inbox />
          </ProtectedRoute>
        }
      >
        <Route path="settings" element={<AccountPage />} />
        <Route path="developer" element={<AccountPage developer />} />
      </Route>

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}
