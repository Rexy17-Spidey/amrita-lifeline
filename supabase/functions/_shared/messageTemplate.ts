export interface BloodRequestTemplateInput {
  bloodGroup: string
  hospitalName: string
  hospitalLocation: string
  unitsRequired: number
  requiredDate: string
  contactConsent: boolean
  phoneVerified: boolean
  emailVerified: boolean
  requesterPhone: string
  requesterEmail: string | null
  coordinatorContactNotice: string
  optOutUrl: string
}

export interface RenderedEmailMessage {
  subject: string
  text: string
}

export const REQUEST_EMAIL_SUBJECT = 'AMRITA LIFELINE | Blood Donation Request'

/**
 * Resolves the safe contact disclosure line for donor notification emails.
 * Strictly requires BOTH explicit requester consent AND verified ownership
 * of the specific contact channel being disclosed. Email verification is never
 * treated as phone verification.
 */
export function resolveDisclosedContactLine(input: {
  contactConsent: boolean
  phoneVerified: boolean
  emailVerified: boolean
  requesterPhone: string
  requesterEmail: string | null
  coordinatorContactNotice: string
}): string {
  if (input.contactConsent) {
    if (input.phoneVerified && input.requesterPhone.trim() !== '') {
      return `Requester contact (verified phone): ${input.requesterPhone.trim()}`
    }
    if (input.emailVerified && input.requesterEmail && input.requesterEmail.trim() !== '') {
      return `Requester contact (verified email): ${input.requesterEmail.trim()}`
    }
  }
  return `Coordinator-mediated contact: ${input.coordinatorContactNotice}`
}

/**
 * Builds the deterministic blood-request notification email strictly from verified
 * database fields. Never includes donor roll numbers, other donors' emails,
 * or unverified/unconsented requester contact channels.
 */
export function buildBloodRequestEmail(
  input: BloodRequestTemplateInput,
): RenderedEmailMessage {
  const contactLine = resolveDisclosedContactLine(input)

  const text = [
    `A blood donation request has been received for ${input.bloodGroup}.`,
    '',
    `Hospital: ${input.hospitalName}`,
    `Location: ${input.hospitalLocation}`,
    `Units required: ${input.unitsRequired}`,
    `Required by: ${input.requiredDate}`,
    '',
    contactLine,
    '',
    'Please contact the requester only if you are willing and able to help.',
    '',
    'Final donor eligibility and compatibility will be determined by the hospital blood bank.',
    '',
    'You are receiving this because you opted in to Amrita Lifeline blood request alerts. You may withdraw consent at any time:',
    input.optOutUrl,
  ].join('\n')

  return {
    subject: REQUEST_EMAIL_SUBJECT,
    text,
  }
}
