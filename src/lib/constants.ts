import type { Affiliation, BloodGroup, NotificationMode, RequestStatus } from '../types/database'

export const BLOOD_GROUPS: readonly BloodGroup[] = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
] as const

export const AFFILIATIONS: readonly Affiliation[] = [
  'Student',
  'Faculty',
  'Staff',
] as const

/**
 * Initial pilot department list.
 * Additional Amritapuri departments can be loaded from the Supabase `departments`
 * table or added here once confirmed, without changing the database schema.
 */
export const INITIAL_DEPARTMENTS: readonly string[] = [
  'School of Biotechnology',
] as const

export const YEAR_OF_STUDY_OPTIONS: readonly string[] = [
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
  '5th Year',
  'Postgraduate / PhD',
] as const

/**
 * Confirmed Amrita institutional email domains for Amritapuri donor registration.
 * Must match the server-side ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS allowlist.
 */
export const CONFIRMED_INSTITUTIONAL_DOMAINS: readonly string[] = [
  'am.amrita.edu',
  'am.students.amrita.edu',
  'amrita.edu',
] as const

/**
 * Configurable student roll-number validation parameters.
 * Kept format-agnostic (pattern: null by default) so other Amritapuri departments
 * with differing roll-number conventions can register without friction.
 */
export const ROLL_NUMBER_CONFIG = {
  placeholder: 'AM.LS.U4BITxxxxx',
  minLength: 4,
  maxLength: 40,
  pattern: null as RegExp | null,
} as const

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending_verification: 'Pending verification',
  verified: 'Verified',
  notifications_sent: 'Notifications sent',
  closed: 'Closed',
  rejected: 'Rejected',
}

export const NOTIFICATION_MODE_META: Record<
  NotificationMode,
  { title: string; description: string }
> = {
  automatic: {
    title: 'Automatic Mode',
    description:
      'Verified requests automatically email email-verified, potentially matching registered donors who opted in.',
  },
  manual: {
    title: 'Manual Approval Mode',
    description:
      'Requests are saved and verified, but alerts are sent only when an authorised coordinator clicks "Send Donor Notifications".',
  },
  paused: {
    title: 'Pause Notifications',
    description:
      'Temporarily stop all outgoing automated and manual donor notifications.',
  },
}

export const INSTITUTION_NAME = 'Amrita Vishwa Vidyapeetham'
export const CAMPUS_NAME = 'Amritapuri, Kerala'
export const PILOT_SCHOOL = 'School of Biotechnology'
export const COORDINATOR_CONTACT_PLACEHOLDER = 'rahulvinaykumar68@gmail.com'
export const SUPPORT_EMAIL = 'amritalifeline.support@gmail.com'
export const SUPPORT_MAILTO_SUBJECT = 'Amrita Lifeline - Support Request'
export const PASSWORD_RECOVERY_REDIRECT_URL = 'https://amrita-lifeline.vercel.app/update-password'
