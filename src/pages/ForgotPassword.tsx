import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, KeyRound, Loader2 } from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { StatusAlert } from '../components/StatusAlert'
import { PASSWORD_RECOVERY_REDIRECT_URL } from '../lib/constants'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { isValidEmail } from '../lib/validation'

export function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (isSubmitting) return

    setEmailError(null)
    setSubmitError(null)

    const cleanEmail = email.trim().toLowerCase()
    if (!isValidEmail(cleanEmail)) {
      setEmailError('Please enter your registered coordinator email address.')
      return
    }

    if (!isSupabaseConfigured || !supabase) {
      setSubmitError(
        'Supabase authentication is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file.',
      )
      return
    }

    setIsSubmitting(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: PASSWORD_RECOVERY_REDIRECT_URL,
      })

      if (error) {
        setSubmitError(error.message || 'Unable to send password recovery email.')
        return
      }

      setSubmitted(true)
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to send password recovery email.',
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
          {submitted ? (
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Recovery email requested
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-[#6B7280]">
                If an authorised coordinator account exists for{' '}
                <span className="font-medium text-[#202124]">{email.trim().toLowerCase()}</span>, a
                password recovery link has been sent. Open the link in that email to set a new
                password.
              </p>
              <div className="mt-6">
                <StatusAlert variant="info">
                  Recovery links expire automatically and do not create or elevate coordinator
                  accounts. Check your spam folder if you do not see the message within a few
                  minutes.
                </StatusAlert>
              </div>
              <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
                <Link
                  to="/coordinator/login"
                  className="inline-flex flex-1 items-center justify-center rounded-xl bg-[#B52F3B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#842632]"
                >
                  Return to Sign In
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setSubmitted(false)
                    setSubmitError(null)
                  }}
                  className="rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm font-medium text-[#202124] hover:bg-[#FAFAF8]"
                >
                  Try another email
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#842632]">
                <KeyRound className="h-5 w-5" />
              </div>

              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Reset Coordinator Password
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
                Enter your registered coordinator email address to receive a password recovery
                link.
              </p>

              {!isSupabaseConfigured && (
                <div className="mt-5">
                  <StatusAlert variant="warning" title="Authentication not configured">
                    Configure Supabase credentials in <code>.env</code> to send password recovery
                    emails.
                  </StatusAlert>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
                <div>
                  <label
                    htmlFor="recovery-email"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Coordinator Email
                  </label>
                  <input
                    id="recovery-email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder="coordinator@am.amrita.edu"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      if (emailError) setEmailError(null)
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                  {emailError && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {emailError}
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
                  {isSubmitting ? 'Sending recovery link...' : 'Send Recovery Link'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </PublicLayout>
  )
}
