import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Bell, CheckCircle2, Loader2, MailCheck, Shield } from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { BloodGroupSelector } from '../components/BloodGroupSelector'
import { StatusAlert } from '../components/StatusAlert'
import {
  AFFILIATIONS,
  CONFIRMED_INSTITUTIONAL_DOMAINS,
  INITIAL_DEPARTMENTS,
  ROLL_NUMBER_CONFIG,
  YEAR_OF_STUDY_OPTIONS,
} from '../lib/constants'
import {
  BackendNotConfiguredError,
  confirmDonorVerificationCode,
  DuplicateRollNumberError,
  fetchActiveDepartments,
  sendDonorVerificationCode,
  submitDonorRegistration,
} from '../lib/api'
import { isSupabaseConfigured } from '../lib/supabase'
import {
  checkSubmissionCooldown,
  createClientUuid,
  isConfirmedInstitutionalEmail,
  isValidPhone,
  markSubmissionTime,
  normaliseRollNumber,
  validateRollNumber,
} from '../lib/validation'
import type { Affiliation, BloodGroup } from '../types/database'

interface FormErrors {
  fullName?: string
  institutionalEmail?: string
  phone?: string
  bloodGroup?: string
  department?: string
  yearOfStudy?: string
  rollNumber?: string
  consent?: string
}

export function DonorRegistration() {
  const [departments, setDepartments] = useState<string[]>([...INITIAL_DEPARTMENTS])
  const [fullName, setFullName] = useState('')
  const [institutionalEmail, setInstitutionalEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [bloodGroup, setBloodGroup] = useState<BloodGroup | ''>('')
  const [affiliation, setAffiliation] = useState<Affiliation>('Student')
  const [department, setDepartment] = useState<string>('')
  const [otherDepartment, setOtherDepartment] = useState('')
  const [yearOfStudy, setYearOfStudy] = useState('')
  const [rollNumber, setRollNumber] = useState('')
  const [consent, setConsent] = useState(false)
  const [notificationConsent, setNotificationConsent] = useState(false)
  const [honeypot, setHoneypot] = useState('')

  const [errors, setErrors] = useState<FormErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submittedInfo, setSubmittedInfo] = useState<{
    id: string
    name: string
    email: string
    optedInNotifications: boolean
  } | null>(null)

  // Post-registration institutional email verification
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpMessage, setOtpMessage] = useState<string | null>(null)
  const [otpError, setOtpError] = useState<string | null>(null)
  const [emailVerified, setEmailVerified] = useState(false)

  useEffect(() => {
    let active = true
    void fetchActiveDepartments().then((list) => {
      if (active && list.length > 0) {
        setDepartments(list)
      }
    })
    return () => {
      active = false
    }
  }, [])

  function validate(): FormErrors {
    const next: FormErrors = {}
    if (fullName.trim().length < 2) {
      next.fullName = 'Please enter your full name (at least 2 characters).'
    }
    if (!isConfirmedInstitutionalEmail(institutionalEmail)) {
      next.institutionalEmail = `Please use a confirmed Amrita institutional email (${CONFIRMED_INSTITUTIONAL_DOMAINS.join(', ')}).`
    }
    if (!isValidPhone(phone)) {
      next.phone = 'Please enter a valid mobile number (10 to 15 digits).'
    }
    if (!bloodGroup) {
      next.bloodGroup = 'Please select your blood group.'
    }
    if (!department && otherDepartment.trim().length < 2) {
      next.department =
        'Please select School of Biotechnology or enter your Amritapuri department below.'
    }
    if (affiliation === 'Student') {
      if (!yearOfStudy) {
        next.yearOfStudy = 'Please select your year of study.'
      }
      const rollErr = validateRollNumber(rollNumber)
      if (rollErr) {
        next.rollNumber = rollErr
      }
    }
    if (!consent) {
      next.consent = 'You must agree to the voluntary directory consent statement to register.'
    }
    return next
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (isSubmitting) return

    setSubmitError(null)

    if (honeypot.trim() !== '') {
      setSubmitError('Submission rejected by automated spam protection.')
      return
    }

    const cooldownSeconds = checkSubmissionCooldown('donor')
    if (cooldownSeconds > 0) {
      setSubmitError(`Please wait ${cooldownSeconds} seconds before submitting again.`)
      return
    }

    const validationErrors = validate()
    setErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) {
      return
    }

    const trimmedOtherDept = otherDepartment.trim()
    const resolvedDepartment = trimmedOtherDept
      ? department || trimmedOtherDept
      : department
    const donorId = createClientUuid()
    const cleanEmail = institutionalEmail.trim().toLowerCase()

    setIsSubmitting(true)
    try {
      await submitDonorRegistration({
        id: donorId,
        full_name: fullName.trim(),
        institutional_email: cleanEmail,
        phone: phone.trim(),
        blood_group: bloodGroup as BloodGroup,
        department: resolvedDepartment,
        other_department: trimmedOtherDept || null,
        year_of_study: affiliation === 'Student' ? yearOfStudy : null,
        roll_number: affiliation === 'Student' ? normaliseRollNumber(rollNumber) : null,
        affiliation,
        consent: true,
        notification_consent: notificationConsent,
        approval_status: 'pending',
      })
      markSubmissionTime('donor')
      setSubmittedInfo({
        id: donorId,
        name: fullName.trim(),
        email: cleanEmail,
        optedInNotifications: notificationConsent,
      })
    } catch (err) {
      if (
        err instanceof BackendNotConfiguredError ||
        err instanceof DuplicateRollNumberError
      ) {
        setSubmitError(err.message)
      } else {
        setSubmitError(
          err instanceof Error
            ? err.message
            : 'Unable to submit your registration. Please try again.',
        )
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleSendEmailCode() {
    if (!submittedInfo || otpLoading) return
    setOtpLoading(true)
    setOtpError(null)
    setOtpMessage(null)
    try {
      const res = await sendDonorVerificationCode(submittedInfo.id, submittedInfo.email)
      if (res.sent) {
        setOtpSent(true)
        setOtpMessage(res.message)
      } else {
        setOtpError(res.message)
      }
    } catch (err) {
      setOtpError(
        err instanceof Error ? err.message : 'Unable to send institutional verification code.',
      )
    } finally {
      setOtpLoading(false)
    }
  }

  async function handleConfirmEmailCode(e: FormEvent) {
    e.preventDefault()
    if (!submittedInfo || otpLoading) return
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setOtpError('Please enter the 6-digit verification code sent to your institutional email.')
      return
    }
    setOtpLoading(true)
    setOtpError(null)
    try {
      const res = await confirmDonorVerificationCode(submittedInfo.id, otpCode.trim())
      if (res.verified) {
        setEmailVerified(true)
        setOtpMessage(res.message)
      } else {
        setOtpError(res.message)
      }
    } catch (err) {
      setOtpError(
        err instanceof Error ? err.message : 'Unable to verify code. Please try again.',
      )
    } finally {
      setOtpLoading(false)
    }
  }

  function resetForm() {
    setFullName('')
    setInstitutionalEmail('')
    setPhone('')
    setBloodGroup('')
    setAffiliation('Student')
    setDepartment('')
    setOtherDepartment('')
    setYearOfStudy('')
    setRollNumber('')
    setConsent(false)
    setNotificationConsent(false)
    setErrors({})
    setSubmitError(null)
    setSubmittedInfo(null)
    setOtpSent(false)
    setOtpCode('')
    setOtpMessage(null)
    setOtpError(null)
    setEmailVerified(false)
  }

  return (
    <PublicLayout>
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-14">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B7280] transition-colors hover:text-[#202124]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>

        {submittedInfo ? (
          <div className="card-surface mt-6 rounded-2xl p-8 sm:p-10">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
              Registration received
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#6B7280] sm:text-base">
              Thank you, <span className="font-medium text-[#202124]">{submittedInfo.name}</span>.
              Your voluntary donor registration for Amrita Lifeline (Amritapuri campus) has been
              received.
            </p>

            {/* Donor Institutional Email Verification */}
            {!emailVerified ? (
              <div className="mt-6 rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-5">
                <div className="flex items-start gap-3">
                  <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#B52F3B]" />
                  <div className="flex-1 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-[#202124]">
                        Verify your institutional email
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                        {submittedInfo.optedInNotifications
                          ? 'Automated blood request alerts are sent only after you verify ownership of your institutional email address.'
                          : 'Confirming your institutional email helps campus coordinators review your registration. Unverified email addresses are excluded from automated alerts.'}
                      </p>
                    </div>

                    {!otpSent ? (
                      <button
                        type="button"
                        disabled={otpLoading}
                        onClick={() => void handleSendEmailCode()}
                        className="inline-flex items-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-xs font-semibold text-[#202124] hover:border-[#D9B7BA] disabled:opacity-60"
                      >
                        {otpLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Send verification code to {submittedInfo.email}
                      </button>
                    ) : (
                      <form
                        onSubmit={handleConfirmEmailCode}
                        className="flex flex-col gap-2.5 sm:flex-row"
                      >
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="Enter 6-digit code"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value)}
                          className="rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-2 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={otpLoading}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
                        >
                          {otpLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          Confirm Email
                        </button>
                      </form>
                    )}

                    {otpMessage && <StatusAlert variant="success">{otpMessage}</StatusAlert>}
                    {otpError && <StatusAlert variant="error">{otpError}</StatusAlert>}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-6">
                <StatusAlert variant="success" title="Institutional email verified">
                  {otpMessage}
                </StatusAlert>
              </div>
            )}

            {submittedInfo.optedInNotifications && (
              <p className="mt-4 text-sm leading-relaxed text-[#6B7280]">
                You opted in to receive automated email alerts for verified requests matching your
                registered blood group. You may{' '}
                <Link
                  to="/notifications/opt-out"
                  className="font-medium text-[#B52F3B] underline hover:text-[#842632]"
                >
                  withdraw notification consent
                </Link>{' '}
                at any time.
              </p>
            )}

            <div className="mt-6">
              <StatusAlert variant="info" title="Important note on verification">
                Submitting this form adds your entry to the private coordinator directory for
                administrative review. It does not certify or medically verify you as an eligible
                blood donor. Clinical eligibility and compatibility are always determined by a
                licensed blood bank or hospital at the time of donation.
              </StatusAlert>
            </div>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                to="/"
                className="inline-flex items-center justify-center rounded-xl bg-[#B52F3B] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632]"
              >
                Return to Home
              </Link>
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center justify-center rounded-xl border border-[#E8E8E8] bg-white px-5 py-3 text-sm font-semibold text-[#202124] transition-colors hover:bg-[#FAFAF8]"
              >
                Register another person
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <div className="mb-8">
              <span className="inline-block rounded-full bg-[#F8E9EA] px-3 py-1 text-xs font-semibold text-[#842632]">
                Amritapuri Campus Only
              </span>
              <h1 className="mt-3 font-display text-2xl font-bold text-[#202124] sm:text-3xl">
                Become a Voluntary Donor
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#6B7280] sm:text-base">
                Open to students, faculty, and staff of Amrita Vishwa Vidyapeetham, Amritapuri.
                Your contact information and roll number remain strictly private.
              </p>
            </div>

            {!isSupabaseConfigured && (
              <div className="mb-6">
                <StatusAlert variant="warning" title="Database not connected in preview">
                  Supabase credentials are not configured in <code>.env</code>. You can inspect
                  and validate the complete registration form here, and connect Supabase using{' '}
                  <code>.env.example</code> and <code>supabase/schema.sql</code> to store
                  submissions permanently.
                </StatusAlert>
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              noValidate
              className="card-surface space-y-8 rounded-2xl p-6 sm:p-8"
            >
              {/* Hidden honeypot field for spam prevention */}
              <div className="hidden" aria-hidden="true">
                <label htmlFor="donor-website">Website</label>
                <input
                  id="donor-website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {/* Section 1: Personal & Institutional Contact */}
              <div className="space-y-5">
                <div className="border-b border-[#E8E8E8] pb-3">
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    1. Personal &amp; Institutional Details
                  </h2>
                </div>

                <div>
                  <label
                    htmlFor="full-name"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Full name <span className="text-[#B52F3B]">*</span>
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    maxLength={120}
                    placeholder="Enter your full name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value)
                      if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: undefined }))
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                  {errors.fullName && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {errors.fullName}
                    </p>
                  )}
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="institutional-email"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Institutional email <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="institutional-email"
                      type="email"
                      required
                      maxLength={160}
                      placeholder="name@am.amrita.edu"
                      value={institutionalEmail}
                      onChange={(e) => {
                        setInstitutionalEmail(e.target.value)
                        if (errors.institutionalEmail)
                          setErrors((prev) => ({ ...prev, institutionalEmail: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                    />
                    <p className="mt-1 text-xs text-[#6B7280]">
                      Accepted domains: {CONFIRMED_INSTITUTIONAL_DOMAINS.join(', ')}.
                    </p>
                    {errors.institutionalEmail && (
                      <p className="mt-1 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.institutionalEmail}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="mobile-number"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Mobile number <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="mobile-number"
                      type="tel"
                      required
                      maxLength={20}
                      placeholder="+91 98765 43210"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value)
                        if (errors.phone) setErrors((prev) => ({ ...prev, phone: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                    />
                    {errors.phone && (
                      <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.phone}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Blood Group */}
              <div className="space-y-4">
                <div className="border-b border-[#E8E8E8] pb-3">
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    2. Blood Group
                  </h2>
                </div>
                <BloodGroupSelector
                  value={bloodGroup}
                  onChange={(group) => {
                    setBloodGroup(group)
                    if (errors.bloodGroup) setErrors((prev) => ({ ...prev, bloodGroup: undefined }))
                  }}
                  error={errors.bloodGroup}
                  label="Select your blood group"
                />
              </div>

              {/* Section 3: Campus Affiliation & Department */}
              <div className="space-y-5">
                <div className="border-b border-[#E8E8E8] pb-3">
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    3. Campus Affiliation &amp; Department
                  </h2>
                </div>

                <fieldset>
                  <legend className="mb-2 block text-sm font-medium text-[#202124]">
                    Affiliation <span className="text-[#B52F3B]">*</span>
                  </legend>
                  <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Affiliation">
                    {AFFILIATIONS.map((role) => {
                      const active = affiliation === role
                      return (
                        <button
                          key={role}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => {
                            setAffiliation(role)
                            if (role !== 'Student') {
                              setYearOfStudy('')
                              setRollNumber('')
                              setErrors((prev) => ({
                                ...prev,
                                yearOfStudy: undefined,
                                rollNumber: undefined,
                              }))
                            }
                          }}
                          className={[
                            'rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors',
                            active
                              ? 'border-[#B52F3B] bg-[#F8E9EA] text-[#842632]'
                              : 'border-[#E8E8E8] bg-white text-[#202124] hover:border-[#D9B7BA] hover:bg-[#FAFAF8]',
                          ].join(' ')}
                        >
                          {role}
                        </button>
                      )
                    })}
                  </div>
                </fieldset>

                <div>
                  <label
                    htmlFor="department"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Department <span className="text-[#B52F3B]">*</span>
                  </label>
                  <select
                    id="department"
                    value={department}
                    onChange={(e) => {
                      setDepartment(e.target.value)
                      if (errors.department) setErrors((prev) => ({ ...prev, department: undefined }))
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                  >
                    <option value="">Select department</option>
                    {departments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="other-department"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    If you belong to another department, enter your department here.
                  </label>
                  <input
                    id="other-department"
                    type="text"
                    maxLength={120}
                    placeholder="Optional — Amritapuri department name"
                    value={otherDepartment}
                    onChange={(e) => {
                      setOtherDepartment(e.target.value)
                      if (errors.department) setErrors((prev) => ({ ...prev, department: undefined }))
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                  {errors.department && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {errors.department}
                    </p>
                  )}
                </div>

                {affiliation === 'Student' && (
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="roll-number"
                        className="mb-1.5 block text-sm font-medium text-[#202124]"
                      >
                        University Roll Number <span className="text-[#B52F3B]">*</span>
                      </label>
                      <input
                        id="roll-number"
                        type="text"
                        required
                        maxLength={ROLL_NUMBER_CONFIG.maxLength}
                        placeholder={ROLL_NUMBER_CONFIG.placeholder}
                        value={rollNumber}
                        onChange={(e) => {
                          setRollNumber(e.target.value)
                          if (errors.rollNumber)
                            setErrors((prev) => ({ ...prev, rollNumber: undefined }))
                        }}
                        className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm uppercase text-[#202124] placeholder:normal-case placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                      />
                      <p className="mt-1 text-xs text-[#6B7280]">
                        Kept private for duplicate prevention and coordinator review only.
                      </p>
                      {errors.rollNumber && (
                        <p className="mt-1 text-xs font-medium text-[#B52F3B]" role="alert">
                          {errors.rollNumber}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="year-of-study"
                        className="mb-1.5 block text-sm font-medium text-[#202124]"
                      >
                        Year of study <span className="text-[#B52F3B]">*</span>
                      </label>
                      <select
                        id="year-of-study"
                        value={yearOfStudy}
                        onChange={(e) => {
                          setYearOfStudy(e.target.value)
                          if (errors.yearOfStudy)
                            setErrors((prev) => ({ ...prev, yearOfStudy: undefined }))
                        }}
                        className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                      >
                        <option value="">Select year of study</option>
                        {YEAR_OF_STUDY_OPTIONS.map((yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        ))}
                      </select>
                      {errors.yearOfStudy && (
                        <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                          {errors.yearOfStudy}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Section 4: Consent & Privacy */}
              <div className="space-y-4">
                <div className="rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-4">
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[#6B7280]">
                    <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#B52F3B]" />
                    <p>
                      <span className="font-semibold text-[#202124]">Privacy notice:</span> Your
                      details—including your University Roll Number—never appear on any public
                      webpage. Only authorised Amritapuri coordinators can view this record. Roll
                      numbers are not treated as standalone proof of identity, and automated alerts
                      require institutional email verification.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => {
                        setConsent(e.target.checked)
                        if (errors.consent) setErrors((prev) => ({ ...prev, consent: undefined }))
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#E8E8E8] accent-[#B52F3B]"
                    />
                    <span className="text-sm leading-relaxed text-[#202124]">
                      I voluntarily agree to share my registration details with authorised
                      Amritapuri coordinators so that they may contact me regarding blood donation
                      requests. <span className="text-[#B52F3B]">*</span>
                    </span>
                  </label>
                  {errors.consent && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {errors.consent}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-[#E8E8E8] bg-white p-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={notificationConsent}
                      onChange={(e) => setNotificationConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#E8E8E8] accent-[#B52F3B]"
                    />
                    <span className="space-y-1 text-sm leading-relaxed text-[#202124]">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Bell className="h-3.5 w-3.5 text-[#B52F3B]" />
                        Automated blood request alerts (optional opt-in)
                      </span>
                      <span className="block text-[#6B7280]">
                        I agree to receive notifications about blood donation requests matching my
                        registered blood group through my registered contact channel. I can opt out
                        at any time.
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {submitError && <StatusAlert variant="error">{submitError}</StatusAlert>}

              <div className="flex flex-col gap-3 border-t border-[#E8E8E8] pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[#6B7280]">
                  Fields marked <span className="text-[#B52F3B]">*</span> are required.
                </p>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#842632] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isSubmitting ? 'Submitting registration...' : 'Submit Registration'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </PublicLayout>
  )
}
