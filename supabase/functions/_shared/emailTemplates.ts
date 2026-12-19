export type VerificationEmailKind = 'donor' | 'request' | 'opt_out'

const templates: Record<
  VerificationEmailKind,
  { subject: string; introduction: string; securityNote: string }
> = {
  donor: {
    subject: 'AMRITA LIFELINE | Donor Institutional Email Verification',
    introduction: 'Your Amrita Lifeline institutional email verification code is:',
    securityNote:
      'Unverified email addresses are not included in automated donor alerts. If you did not submit a donor registration, please ignore this email.',
  },
  request: {
    subject: 'AMRITA LIFELINE | Request Contact Verification Code',
    introduction: 'Your Amrita Lifeline blood request email verification code is:',
    securityNote:
      'Verifying your email confirms email ownership only. Your phone number is not disclosed unless separately verified.',
  },
  opt_out: {
    subject: 'AMRITA LIFELINE | Opt-Out Verification Code',
    introduction:
      'Use this verification code to withdraw your consent for automated Amrita Lifeline blood request alerts:',
    securityNote:
      'If you did not request this, you can safely ignore this email.',
  },
}

export function buildVerificationCodeEmail(
  kind: VerificationEmailKind,
  code: string,
): { subject: string; text: string } {
  const template = templates[kind]
  return {
    subject: template.subject,
    text: [
      template.introduction,
      '',
      code,
      '',
      'This code expires in 15 minutes.',
      template.securityNote,
    ].join('\n'),
  }
}
