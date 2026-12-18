import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Home } from './pages/Home'
import { DonorRegistration } from './pages/DonorRegistration'
import { RequestBlood } from './pages/RequestBlood'
import { NotificationOptOut } from './pages/NotificationOptOut'
import { CoordinatorLogin } from './pages/CoordinatorLogin'
import { ForgotPassword } from './pages/ForgotPassword'
import { UpdatePassword } from './pages/UpdatePassword'
import { CoordinatorDashboard } from './pages/CoordinatorDashboard'
import { ProtectedCoordinatorRoute } from './components/ProtectedCoordinatorRoute'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/donate" element={<DonorRegistration />} />
        <Route path="/request" element={<RequestBlood />} />
        <Route path="/notifications/opt-out" element={<NotificationOptOut />} />
        <Route path="/coordinator/login" element={<CoordinatorLogin />} />
        <Route path="/coordinator/forgot-password" element={<ForgotPassword />} />
        <Route path="/update-password" element={<UpdatePassword />} />
        <Route
          path="/coordinator"
          element={
            <ProtectedCoordinatorRoute>
              <CoordinatorDashboard />
            </ProtectedCoordinatorRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
