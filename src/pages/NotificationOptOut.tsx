import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BellOff, CheckCircle2, Loader2 } from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { StatusAlert } from '../components/StatusAlert'
import {
  BackendNotConfiguredError,
  confirmOptOutCode,
  requestOptOutCode,
  withdrawConsentByToken,
} from '../lib/api'
import { isSupabaseConfigured } from '../lib/supabase'
import { isValidEmail } from '../lib/validation'

const HEX_TOKEN_REGEX = /^[0-9a-f]{64}$/i

export function NotificationOptOut() {
  const [searchParams] = useSearchParams()
  const tokenParam = searchParams.get('token')?.trim() ?? ''
  const hasTokenParam = tokenParam.length > 0
  const hasValidTokenFormat = HEX_TOKEN_REGEX.test(tokenParam)

  const [email, setEmail] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [completed, setCompleted] = useState(false)

  useEffect(() => {
    setError(null)
    setInfoMessage(null)
    setCompleted(false)
    setCodeSent(false)
    setCode('')
  }, [tokenParam])

  async function handleTokenOptOut() {
    if (!hasValidTokenFormat || loading) return
    setLoading(true)
    setError(null)
    try {
      const res = await withdrawConsentByToken(tokenParam)
      if (!res.ok) {
        setError(res.message || 'This opt-out link is invalid or has already been used.')
      } else {
        setCompleted(true)
      }
    } catch (err) {
      setError(
        err instanceof BackendNotConfiguredError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to process opt-out.',
      )
    } finally {
      setLoading(false)
    }
  }

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault()
    if (loading) return
    setError(null)
    setInfoMessage(null)

    if (!isValidEmail(email)) {
      setError('Please enter your registered institutional email address.')
      return
    }

    setLoading(true)
    try {
      const res = await requestOptOutCode(email.trim().toLowerCase())
      if (res.ok) {
        setCodeSent(true)
        setInfoMessage(res.message)
      } else {
        setError(res.message)
      }
    } catch (err) {
      setError(
        err instanceof BackendNotConfiguredError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to process opt-out request.',
      )
    } finally {
      setLoading(false)
    }
  }

  async function handleConfirmOtp(e: FormEvent) {
    e.preventDefault()
    if (loading) return
    setError(null)

    if (!/^\d{6}$/.test(code.trim())) {
      setError('Please enter the 6-digit verification code sent to your email.')
      return
    }

    setLoading(true)
    try {
      const res = await confirmOptOutCode(email.trim().toLowerCase(), code.trim())
      if (res.ok) {
        setCompleted(true)
      } else {
        setError(res.message)
      }
    } catch (err) {
      setError(
        err instanceof BackendNotConfiguredError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to confirm opt-out.',
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <PublicLayout>
      <div className="mx-auto max-w-xl px-4 py-12 sm:px-6 sm:py-16">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B7280] transition-colors hover:text-[#202124]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>

        <div className="card-surface mt-6 rounded-2xl p-6 sm:p-8">
          {completed ? (
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Notification consent withdrawn
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">
                Automated blood request email alerts have been disabled for this registration.
              </p>
              <div className="mt-6">
                <Link
                  to="/"
                  className="inline-flex items-center justify-center rounded-xl bg-[#B52F3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#842632]"
                >
                  Return to Home
                </Link>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#842632]">
                <BellOff className="h-5 w-5" />
              </div>
              <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
                Manage Notification Consent
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
                Withdraw your consent to stop receiving automated blood request email alerts from
                Amrita Lifeline.
              </p>

              {!isSupabaseConfigured && (
                <div className="mt-5">
                  <StatusAlert variant="warning" title="Database not connected in preview">
                    Connect Supabase in <code>.env</code> and deploy the{' '}
                    <code>donor-opt-out</code> Edge Function to process live consent withdrawals.
                  </StatusAlert>
                </div>
              )}

              {hasTokenParam ? (
                hasValidTokenFormat ? (
                  <div className="mt-6 space-y-4">
                    <p className="rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-4 text-xs leading-relaxed text-[#6B7280]">
                      Confirm below to withdraw automated blood request notification consent for
                      this email link. No donor details are displayed on this page.
                    </p>
                    {error && <StatusAlert variant="error">{error}</StatusAlert>}
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleTokenOptOut()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
                    >
                      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                      Withdraw Notification Consent
                    </button>
                  </div>
                ) : (
                  <div className="mt-6 space-y-4">
                    <StatusAlert variant="error">
                      This opt-out link format is invalid. Use the email verification form below
                      or open the full link from an alert email.
                    </StatusAlert>
                  </div>
                )
              ) : !codeSent ? (
                <form onSubmit={handleRequestOtp} noValidate className="mt-6 space-y-4">
                  <p className="text-xs leading-relaxed text-[#6B7280]">
                    For security, withdrawing alerts requires confirming ownership of your
                    registered institutional email address via a 6-digit verification code. This
                    page never reveals whether a person is registered.
                  </p>
                  <div>
                    <label
                      htmlFor="optout-email"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Registered institutional email
                    </label>
                    <input
                      id="optout-email"
                      type="email"
                      required
                      placeholder="name@am.amrita.edu"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                    />
                  </div>
                  {error && <StatusAlert variant="error">{error}</StatusAlert>}
                  <button
                    type="submit"
                    disabled={loading}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
                  >
                    {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                    Send Opt-Out Verification Code
                  </button>
                </form>
              ) : (
                <form onSubmit={handleConfirmOtp} noValidate className="mt-6 space-y-4">
                  {infoMessage && <StatusAlert variant="info">{infoMessage}</StatusAlert>}
                  <div>
                    <label
                      htmlFor="optout-code"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      6-digit verification code
                    </label>
                    <input
                      id="optout-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      placeholder="Enter 6-digit code"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                    />
                  </div>
                  {error && <StatusAlert variant="error">{error}</StatusAlert>}
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <button
                      type="submit"
                      disabled={loading}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
                    >
                      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                      Confirm &amp; Withdraw Consent
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setCodeSent(false)
                        setCode('')
                        setError(null)
                      }}
                      className="rounded-xl border border-[#E8E8E8] bg-white px-4 py-3 text-sm font-medium text-[#202124] hover:bg-[#FAFAF8]"
                    >
                      Change Email
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </PublicLayout>
  )
}
