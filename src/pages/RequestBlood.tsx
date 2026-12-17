import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Info, Loader2, MailCheck } from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { BloodGroupSelector } from '../components/BloodGroupSelector'
import { StatusAlert } from '../components/StatusAlert'
import {
  BackendNotConfiguredError,
  confirmRequestVerificationCode,
  sendRequestVerificationCode,
  submitBloodRequest,
} from '../lib/api'
import { isSupabaseConfigured } from '../lib/supabase'
import {
  checkSubmissionCooldown,
  createClientUuid,
  getTodayIsoDate,
  isValidEmail,
  isValidPhone,
  markSubmissionTime,
} from '../lib/validation'
import type { BloodGroup } from '../types/database'

interface RequestErrors {
  requesterName?: string
  requesterPhone?: string
  requesterEmail?: string
  bloodGroup?: string
  unitsRequired?: string
  hospitalName?: string
  hospitalLocation?: string
  requiredDate?: string
}

export function RequestBlood() {
  const today = getTodayIsoDate()

  const [requesterName, setRequesterName] = useState('')
  const [requesterPhone, setRequesterPhone] = useState('')
  const [requesterEmail, setRequesterEmail] = useState('')
  const [bloodGroup, setBloodGroup] = useState<BloodGroup | ''>('')
  const [unitsRequired, setUnitsRequired] = useState('1')
  const [hospitalName, setHospitalName] = useState('')
  const [hospitalLocation, setHospitalLocation] = useState('')
  const [requiredDate, setRequiredDate] = useState(today)
  const [additionalInformation, setAdditionalInformation] = useState('')
  const [contactConsent, setContactConsent] = useState(false)
  const [honeypot, setHoneypot] = useState('')

  const [errors, setErrors] = useState<RequestErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submittedRequest, setSubmittedRequest] = useState<{
    id: string
    name: string
    bloodGroup: BloodGroup
    email: string | null
    contactConsent: boolean
  } | null>(null)

  // Optional requester email contact verification after submission
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpError, setOtpError] = useState<string | null>(null)
  const [otpVerified, setOtpVerified] = useState(false)
  const [otpMessage, setOtpMessage] = useState<string | null>(null)

  function validate(): RequestErrors {
    const next: RequestErrors = {}
    if (requesterName.trim().length < 2) {
      next.requesterName = "Please enter the requester's full name."
    }
    if (!isValidPhone(requesterPhone)) {
      next.requesterPhone = 'Please enter a valid contact number (10 to 15 digits).'
    }
    if (requesterEmail.trim() !== '' && !isValidEmail(requesterEmail)) {
      next.requesterEmail = 'Please enter a valid email address or leave this field blank.'
    }
    if (!bloodGroup) {
      next.bloodGroup = 'Please select the required blood group.'
    }
    const units = Number(unitsRequired)
    if (!Number.isInteger(units) || units < 1 || units > 20) {
      next.unitsRequired = 'Enter a whole number of units between 1 and 20.'
    }
    if (hospitalName.trim().length < 2) {
      next.hospitalName = 'Please enter the hospital name.'
    }
    if (hospitalLocation.trim().length < 2) {
      next.hospitalLocation = 'Please enter the hospital location or city.'
    }
    if (!requiredDate) {
      next.requiredDate = 'Please select the required date.'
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

    const cooldownSeconds = checkSubmissionCooldown('request')
    if (cooldownSeconds > 0) {
      setSubmitError(`Please wait ${cooldownSeconds} seconds before submitting again.`)
      return
    }

    const validationErrors = validate()
    setErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) {
      return
    }

    const requestId = createClientUuid()
    const cleanEmail = requesterEmail.trim() ? requesterEmail.trim().toLowerCase() : null

    setIsSubmitting(true)
    try {
      await submitBloodRequest({
        id: requestId,
        requester_name: requesterName.trim(),
        requester_phone: requesterPhone.trim(),
        requester_email: cleanEmail,
        blood_group: bloodGroup as BloodGroup,
        units_required: Number(unitsRequired),
        hospital_name: hospitalName.trim(),
        hospital_location: hospitalLocation.trim(),
        required_date: requiredDate,
        additional_information: additionalInformation.trim() || null,
        contact_consent: contactConsent,
        contact_verified: false,
        email_verified: false,
        phone_verified: false,
        verification_method: 'pending',
        status: 'pending_verification',
      })
      markSubmissionTime('request')
      setSubmittedRequest({
        id: requestId,
        name: requesterName.trim(),
        bloodGroup: bloodGroup as BloodGroup,
        email: cleanEmail,
        contactConsent,
      })
    } catch (err) {
      if (err instanceof BackendNotConfiguredError) {
        setSubmitError(err.message)
      } else {
        setSubmitError(
          err instanceof Error ? err.message : 'Unable to submit request. Please try again.',
        )
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleSendOtp() {
    if (!submittedRequest?.email || otpLoading) return
    setOtpLoading(true)
    setOtpError(null)
    setOtpMessage(null)
    try {
      const res = await sendRequestVerificationCode(submittedRequest.id, submittedRequest.email)
      if (res.sent) {
        setOtpSent(true)
        setOtpMessage(res.message)
      } else {
        setOtpError(res.message)
      }
    } catch (err) {
      setOtpError(
        err instanceof Error ? err.message : 'Unable to send email verification code.',
      )
    } finally {
      setOtpLoading(false)
    }
  }

  async function handleConfirmOtp(e: FormEvent) {
    e.preventDefault()
    if (!submittedRequest || otpLoading) return
    if (otpCode.trim().length < 4) {
      setOtpError('Please enter the verification code sent to your email.')
      return
    }
    setOtpLoading(true)
    setOtpError(null)
    try {
      const res = await confirmRequestVerificationCode(submittedRequest.id, otpCode.trim())
      if (res.verified) {
        setOtpVerified(true)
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
    setRequesterName('')
    setRequesterPhone('')
    setRequesterEmail('')
    setBloodGroup('')
    setUnitsRequired('1')
    setHospitalName('')
    setHospitalLocation('')
    setRequiredDate(today)
    setAdditionalInformation('')
    setContactConsent(false)
    setErrors({})
    setSubmitError(null)
    setSubmittedRequest(null)
    setOtpSent(false)
    setOtpCode('')
    setOtpError(null)
    setOtpVerified(false)
    setOtpMessage(null)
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

        {submittedRequest ? (
          <div className="card-surface mt-6 rounded-2xl p-8 sm:p-10">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-bold text-[#202124]">
              Blood request submitted
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#6B7280] sm:text-base">
              Thank you, <span className="font-medium text-[#202124]">{submittedRequest.name}</span>.
              Your request for{' '}
              <span className="font-semibold text-[#842632]">{submittedRequest.bloodGroup}</span>{' '}
              has been recorded with status{' '}
              <span className="font-medium text-[#202124]">
                {otpVerified ? 'Verified' : 'Pending verification'}
              </span>
              .
            </p>

            {/* Contact verification block */}
            {submittedRequest.email && !otpVerified && (
              <div className="mt-6 rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-5">
                <div className="flex items-start gap-3">
                  <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#B52F3B]" />
                  <div className="flex-1 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-[#202124]">
                        Verify your contact email
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                        Before automated alerts can be sent to potentially matching registered
                        donors, your contact must be verified. You can verify via email code right
                        now or wait for an authorised coordinator to verify your request.
                      </p>
                    </div>

                    {!otpSent ? (
                      <button
                        type="button"
                        disabled={otpLoading}
                        onClick={() => void handleSendOtp()}
                        className="inline-flex items-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-xs font-semibold text-[#202124] hover:border-[#D9B7BA] hover:bg-white disabled:opacity-60"
                      >
                        {otpLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Send verification code to {submittedRequest.email}
                      </button>
                    ) : (
                      <form onSubmit={handleConfirmOtp} className="flex flex-col gap-2.5 sm:flex-row">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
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
                          Confirm Verification
                        </button>
                      </form>
                    )}

                    {otpMessage && <StatusAlert variant="success">{otpMessage}</StatusAlert>}
                    {otpError && <StatusAlert variant="error">{otpError}</StatusAlert>}
                  </div>
                </div>
              </div>
            )}

            {otpVerified && otpMessage && (
              <div className="mt-6">
                <StatusAlert variant="success" title="Contact verified">
                  {otpMessage}
                </StatusAlert>
              </div>
            )}

            <div className="mt-6">
              <StatusAlert variant="info" title="What happens next">
                Submitting a request does not guarantee donor availability. Registered donor phone
                numbers are never automatically exposed to requesters.{' '}
                {submittedRequest.contactConsent
                  ? 'Only a verified contact channel (your phone once verified by a coordinator, or your email once verified by code) may be shared with opted-in potentially matching registered donors.'
                  : 'Because you chose not to share your personal contact number directly, any notifications will use a coordinator-mediated contact method.'}{' '}
                Please continue working with the hospital or licensed blood bank in parallel.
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
                Submit another request
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <div className="mb-8">
              <span className="inline-block rounded-full bg-[#F8E9EA] px-3 py-1 text-xs font-semibold text-[#842632]">
                Public Request Form
              </span>
              <h1 className="mt-3 font-display text-2xl font-bold text-[#202124] sm:text-3xl">
                Request Blood
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#6B7280] sm:text-base">
                Submit a blood requirement to authorised Amritapuri coordinators. Request details
                remain private and are never published publicly.
              </p>
            </div>

            {!isSupabaseConfigured && (
              <div className="mb-6">
                <StatusAlert variant="warning" title="Database not connected in preview">
                  Supabase credentials are not configured in <code>.env</code>. You can inspect
                  and validate this form here, and connect Supabase using <code>.env.example</code>{' '}
                  and <code>supabase/schema.sql</code> to store requests permanently.
                </StatusAlert>
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              noValidate
              className="card-surface space-y-8 rounded-2xl p-6 sm:p-8"
            >
              {/* Hidden honeypot field */}
              <div className="hidden" aria-hidden="true">
                <label htmlFor="request-website">Website</label>
                <input
                  id="request-website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {/* Section 1: Requester Contact */}
              <div className="space-y-5">
                <div className="border-b border-[#E8E8E8] pb-3">
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    1. Requester Contact Details
                  </h2>
                </div>

                <div>
                  <label
                    htmlFor="requester-name"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Requester&apos;s full name <span className="text-[#B52F3B]">*</span>
                  </label>
                  <input
                    id="requester-name"
                    type="text"
                    required
                    maxLength={120}
                    placeholder="Enter full name"
                    value={requesterName}
                    onChange={(e) => {
                      setRequesterName(e.target.value)
                      if (errors.requesterName)
                        setErrors((prev) => ({ ...prev, requesterName: undefined }))
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                  {errors.requesterName && (
                    <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                      {errors.requesterName}
                    </p>
                  )}
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="requester-phone"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Contact number <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="requester-phone"
                      type="tel"
                      required
                      maxLength={20}
                      placeholder="+91 98765 43210"
                      value={requesterPhone}
                      onChange={(e) => {
                        setRequesterPhone(e.target.value)
                        if (errors.requesterPhone)
                          setErrors((prev) => ({ ...prev, requesterPhone: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                    />
                    {errors.requesterPhone && (
                      <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.requesterPhone}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="requester-email"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Email address{' '}
                      <span className="text-xs font-normal text-[#6B7280]">(optional)</span>
                    </label>
                    <input
                      id="requester-email"
                      type="email"
                      maxLength={160}
                      placeholder="name@example.com"
                      value={requesterEmail}
                      onChange={(e) => {
                        setRequesterEmail(e.target.value)
                        if (errors.requesterEmail)
                          setErrors((prev) => ({ ...prev, requesterEmail: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                    />
                    <p className="mt-1 text-xs text-[#6B7280]">
                      Enables instant verification code confirmation after submission.
                    </p>
                    {errors.requesterEmail && (
                      <p className="mt-1 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.requesterEmail}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Blood Requirement */}
              <div className="space-y-5">
                <div className="border-b border-[#E8E8E8] pb-3">
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    2. Blood Requirement
                  </h2>
                </div>

                <BloodGroupSelector
                  value={bloodGroup}
                  onChange={(group) => {
                    setBloodGroup(group)
                    if (errors.bloodGroup) setErrors((prev) => ({ ...prev, bloodGroup: undefined }))
                  }}
                  error={errors.bloodGroup}
                  label="Required blood group"
                />

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="units-required"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Number of units <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="units-required"
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      required
                      value={unitsRequired}
                      onChange={(e) => {
                        setUnitsRequired(e.target.value)
                        if (errors.unitsRequired)
                          setErrors((prev) => ({ ...prev, unitsRequired: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                    />
                    {errors.unitsRequired && (
                      <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.unitsRequired}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="required-date"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Required date <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="required-date"
                      type="date"
                      min={today}
                      required
                      value={requiredDate}
                      onChange={(e) => {
                        setRequiredDate(e.target.value)
                        if (errors.requiredDate)
                          setErrors((prev) => ({ ...prev, requiredDate: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                    />
                    {errors.requiredDate && (
                      <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.requiredDate}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 3: Hospital Details */}
              <div className="space-y-5">
                <div className="border-b border-[#E8E8E8] pb-3">
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    3. Hospital Details
                  </h2>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="hospital-name"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Hospital name <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="hospital-name"
                      type="text"
                      required
                      maxLength={160}
                      placeholder="Enter hospital name"
                      value={hospitalName}
                      onChange={(e) => {
                        setHospitalName(e.target.value)
                        if (errors.hospitalName)
                          setErrors((prev) => ({ ...prev, hospitalName: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                    />
                    {errors.hospitalName && (
                      <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.hospitalName}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="hospital-location"
                      className="mb-1.5 block text-sm font-medium text-[#202124]"
                    >
                      Hospital location <span className="text-[#B52F3B]">*</span>
                    </label>
                    <input
                      id="hospital-location"
                      type="text"
                      required
                      maxLength={160}
                      placeholder="e.g. Karunagappally, Kollam"
                      value={hospitalLocation}
                      onChange={(e) => {
                        setHospitalLocation(e.target.value)
                        if (errors.hospitalLocation)
                          setErrors((prev) => ({ ...prev, hospitalLocation: undefined }))
                      }}
                      className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                    />
                    {errors.hospitalLocation && (
                      <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                        {errors.hospitalLocation}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="additional-info"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Additional information{' '}
                    <span className="text-xs font-normal text-[#6B7280]">(optional)</span>
                  </label>
                  <textarea
                    id="additional-info"
                    rows={3}
                    maxLength={1000}
                    placeholder="Ward details, blood bank reference, or helpful notes for the coordinator"
                    value={additionalInformation}
                    onChange={(e) => setAdditionalInformation(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                  />
                </div>
              </div>

              {/* Section 4: Contact Sharing Consent & Note */}
              <div className="space-y-4">
                <div className="rounded-xl border border-[#E8E8E8] bg-white p-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={contactConsent}
                      onChange={(e) => setContactConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#E8E8E8] accent-[#B52F3B]"
                    />
                    <span className="space-y-1 text-sm leading-relaxed text-[#202124]">
                      <span>
                        I agree to share my contact details with registered donors who receive this
                        blood request notification.
                      </span>
                      <span className="block text-xs text-[#6B7280]">
                        If unchecked, your personal phone number will not be included in automated
                        alerts; a coordinator-mediated contact method will be used instead.
                      </span>
                    </span>
                  </label>
                </div>

                <div className="rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-4">
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[#6B7280]">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#B52F3B]" />
                    <p>
                      Submitting a request does not guarantee donor availability. An authorised
                      coordinator may contact you to verify the request. Registered donor numbers
                      are never automatically shared with requesters.
                    </p>
                  </div>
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
                  {isSubmitting ? 'Submitting request...' : 'Submit Blood Request'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </PublicLayout>
  )
}
