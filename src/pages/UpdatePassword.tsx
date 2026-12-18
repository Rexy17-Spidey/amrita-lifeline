import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, KeyRound, Loader2 } from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { StatusAlert } from '../components/StatusAlert'
import { verifyCurrentCoordinator } from '../lib/api'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

const MIN_PASSWORD_LENGTH = 8

export function UpdatePassword() {
  const [checkingSession, setCheckingSession] = useState(true)
  const [recoveryReady, setRecoveryReady] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    password?: string
    confirmPassword?: string
  }>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [updatedState, setUpdatedState] = useState<{
    completed: boolean
    isAuthorisedCoordinator: boolean
  }>({ completed: false, isAuthorisedCoordinator: false })

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setCheckingSession(false)
      setRecoveryReady(false)
      return
    }

    let active = true

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryReady(true)
        setCheckingSession(false)
      } else if (event === 'SIGNED_IN' && session) {
        // Also support PKCE/redirect flows where session is established right before mount/event
        setRecoveryReady(true)
        setCheckingSession(false)
      }
    })

    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (!active) return
      if (session) {
        setRecoveryReady(true)
      }
      setCheckingSession(false)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (isSubmitting) return

    setSubmitError(null)
    const nextErrors: { password?: string; confirmPassword?: string } = {}
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      nextErrors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
    }
    if (confirmPassword !== newPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.'
    }
    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    if (!isSupabaseConfigured || !supabase) {
      setSubmitError(
        'Supabase authentication is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file.',
      )
      return
    }

    setIsSubmitting(true)
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      })

      if (error) {
        setSubmitError(error.message || 'Unable to update password. Please request a new recovery link.')
        return
      }

      // Preserve existing coordinator membership & permissions without modifying public.coordinators
      const coordinator = await verifyCurrentCoordinator()
      if (!coordinator) {
        await supabase.auth.signOut()
      }

      setUpdatedState({
        completed: true,
        isAuthorisedCoordinator: Boolean(coordinator),
      })
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to update password. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <PublicLayout>
      <div className="mx-auto max-w-md px-4 py-12 sm:px-6 sm:py-20">
        <Link
          to="/coordinator/login"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B7280] transition-colors hover:text-[#202124]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Coordinator Sign In
        </Link>

        <div className="card-surface mt-6 rounded-2xl p-6 sm:p-8">
          {updatedState.completed ? (
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Password updated
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-[#6B7280]">
                {updatedState.isAuthorisedCoordinator
                  ? 'Your coordinator password has been updated. Your existing coordinator membership and permissions remain active.'
                  : 'Your password has been updated. Only active authorised coordinator accounts in the directory can access the Coordinator Dashboard.'}
              </p>
              <div className="mt-6">
                {updatedState.isAuthorisedCoordinator ? (
                  <Link
                    to="/coordinator"
                    className="inline-flex w-full items-center justify-center rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632]"
                  >
                    Continue to Coordinator Dashboard
                  </Link>
                ) : (
                  <Link
                    to="/coordinator/login"
                    className="inline-flex w-full items-center justify-center rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632]"
                  >
                    Go to Coordinator Sign In
                  </Link>
                )}
              </div>
            </div>
          ) : checkingSession ? (
            <div className="flex items-center justify-center gap-2.5 py-10 text-sm text-[#6B7280]">
              <Loader2 className="h-4 w-4 animate-spin text-[#B52F3B]" />
              <span>Verifying recovery link...</span>
            </div>
          ) : !recoveryReady ? (
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#842632]">
                <KeyRound className="h-5 w-5" />
              </div>
              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Recovery link required
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-[#6B7280]">
                {!isSupabaseConfigured
                  ? 'Supabase authentication is not configured in this environment.'
                  : 'This password reset link is missing, invalid, or has expired. Please request a new recovery email.'}
              </p>
              <div className="mt-6">
                <Link
                  to="/coordinator/forgot-password"
                  className="inline-flex w-full items-center justify-center rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632]"
                >
                  Request New Recovery Link
                </Link>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#842632]">
                <KeyRound className="h-5 w-5" />
              </div>

              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Set New Password
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
                Enter and confirm a new password for your Amrita Lifeline coordinator account.
              </p>

              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
                <div>
                  <label
                    htmlFor="new-password"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    New password
                  </label>
                  <input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    placeholder="At least 8 characters"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value)
                      if (fieldErrors.password)
                        setFieldErrors((prev) => ({ ...prev, password: undefined }))
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                  {fieldErrors.password && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {fieldErrors.password}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="confirm-password"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Confirm new password
                  </label>
                  <input
                    id="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    placeholder="Re-enter your new password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value)
                      if (fieldErrors.confirmPassword)
                        setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }))
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                  {fieldErrors.confirmPassword && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {fieldErrors.confirmPassword}
                    </p>
                  )}
                </div>

                {submitError && <StatusAlert variant="error">{submitError}</StatusAlert>}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isSubmitting ? 'Updating password...' : 'Update Password'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </PublicLayout>
  )
}
