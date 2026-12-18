import type { ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { StatusAlert } from './StatusAlert'
import { useCoordinatorAuth } from '../hooks/useCoordinatorAuth'

interface ProtectedCoordinatorRouteProps {
  children: ReactNode
}

export function ProtectedCoordinatorRoute({ children }: ProtectedCoordinatorRouteProps) {
  const { loading, coordinator, error, refresh } = useCoordinatorAuth()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAF8] text-[#6B7280]">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-[#B52F3B]" />
          <span>Verifying coordinator access...</span>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAF8] p-4">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-[#E8E8E8] bg-white p-6 shadow-xs">
          <StatusAlert variant="error" title="Coordinator verification failed">
            {error}
          </StatusAlert>
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => void refresh()}
              className="rounded-xl bg-[#B52F3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#842632]"
            >
              Retry
            </button>
            <Link
              to="/coordinator/login"
              className="rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8]"
            >
              Back to Sign In
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (!coordinator) {
    return <Navigate to="/coordinator/login" replace />
  }

  return <>{children}</>
}
