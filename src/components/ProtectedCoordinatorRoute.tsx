import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useCoordinatorAuth } from '../hooks/useCoordinatorAuth'

interface ProtectedCoordinatorRouteProps {
  children: ReactNode
}

export function ProtectedCoordinatorRoute({ children }: ProtectedCoordinatorRouteProps) {
  const { loading, coordinator } = useCoordinatorAuth()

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

  if (!coordinator) {
    return <Navigate to="/coordinator/login" replace />
  }

  return <>{children}</>
}
