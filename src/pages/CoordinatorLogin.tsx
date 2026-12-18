import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Loader2, Lock } from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { StatusAlert } from '../components/StatusAlert'
import { useCoordinatorAuth } from '../hooks/useCoordinatorAuth'
import { verifyCurrentCoordinator } from '../lib/api'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { isValidEmail } from '../lib/validation'

export function CoordinatorLogin() {
  const navigate = useNavigate()
  const { coordinator, loading: authLoading, error: authError } = useCoordinatorAuth()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!authLoading && coordinator) {
      navigate('/coordinator', { replace: true })
    }
  }, [authLoading, coordinator, navigate])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (isSubmitting) return

    setSubmitError(null)
    const nextErrors: { email?: string; password?: string } = {}
    if (!isValidEmail(email)) {
      nextErrors.email = 'Please enter a valid coordinator email address.'
    }
    if (password.length < 6) {
      nextErrors.password = 'Please enter your password (at least 6 characters).'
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
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      })

      if (error) {
        setSubmitError(error.message || 'Invalid email or password.')
        return
      }

      const verified = await verifyCurrentCoordinator(data.user?.id)
      if (!verified) {
        await supabase.auth.signOut()
        setSubmitError(
          'This account is not listed as an active authorised Amritapuri coordinator.',
        )
        return
      }

      navigate('/coordinator', { replace: true })
    } catch (err) {
      await supabase.auth.signOut().catch(() => {})
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to sign in. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <PublicLayout>
      <div className="mx-auto max-w-md px-4 py-12 sm:px-6 sm:py-20">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B7280] transition-colors hover:text-[#202124]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>

        <div className="card-surface mt-6 rounded-2xl p-6 sm:p-8">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#842632]">
            <Lock className="h-5 w-5" />
          </div>

          <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
            Coordinator Sign In
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
            Restricted access for authorised Amrita Lifeline campus coordinators at Amritapuri.
          </p>

          {!isSupabaseConfigured && (
            <div className="mt-5">
              <StatusAlert variant="warning" title="Authentication not configured">
                Configure Supabase credentials in <code>.env</code> and register coordinator users
                in Supabase Auth and the <code>coordinators</code> table to sign in.
              </StatusAlert>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
            <div>
              <label
                htmlFor="coordinator-email"
                className="mb-1.5 block text-sm font-medium text-[#202124]"
              >
                Email
              </label>
              <input
                id="coordinator-email"
                type="email"
                autoComplete="email"
                required
                placeholder="coordinator@am.amrita.edu"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }))
                }}
                className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
              />
              {fieldErrors.email && (
                <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="coordinator-password"
                  className="block text-sm font-medium text-[#202124]"
                >
                  Password
                </label>
                <Link
                  to="/coordinator/forgot-password"
                  className="text-xs font-medium text-[#B52F3B] transition-colors hover:text-[#842632] hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <input
                id="coordinator-password"
                type="password"
                autoComplete="current-password"
                required
                placeholder="Enter your password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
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

            {(submitError || authError) && (
              <StatusAlert variant="error">{submitError || authError}</StatusAlert>
            )}

            <button
              type="submit"
              disabled={isSubmitting || authLoading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSubmitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    </PublicLayout>
  )
}
