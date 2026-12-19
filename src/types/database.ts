export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-'

export type Affiliation = 'Student' | 'Faculty' | 'Staff'

export type ApprovalStatus = 'pending' | 'approved'

export type RequestStatus =
  | 'pending_verification'
  | 'verified'
  | 'notifications_sent'
  | 'closed'
  | 'rejected'

export type VerificationMethod = 'pending' | 'email_otp' | 'coordinator'

export type NotificationMode = 'automatic' | 'manual' | 'paused'

export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'skipped'

export interface DonorRecord {
  id: string
  full_name: string
  institutional_email: string
  email_verified_at: string | null
  phone: string
  blood_group: BloodGroup
  department: string
  other_department: string | null
  year_of_study: string | null
  roll_number: string | null
  affiliation: Affiliation
  consent: boolean
  notification_consent: boolean
  notification_consent_at: string | null
  notification_opt_out_at: string | null
  approval_status: ApprovalStatus
  created_at: string
}

export interface DonorSubmission {
  id: string
  full_name: string
  institutional_email: string
  phone: string
  blood_group: BloodGroup
  department: string
  other_department: string | null
  year_of_study: string | null
  roll_number: string | null
  affiliation: Affiliation
  consent: true
  notification_consent: boolean
  approval_status: 'pending'
}

export interface BloodRequestRecord {
  id: string
  requester_name: string
  requester_phone: string
  requester_email: string | null
  blood_group: BloodGroup
  units_required: number
  hospital_name: string
  hospital_location: string
  required_date: string
  additional_information: string | null
  contact_consent: boolean
  contact_consent_at: string | null
  contact_verified: boolean
  contact_verified_at: string | null
  email_verified: boolean
  email_verified_at: string | null
  phone_verified: boolean
  phone_verified_at: string | null
  verification_method: VerificationMethod
  status: RequestStatus
  created_at: string
}

export interface BloodRequestSubmission {
  id: string
  requester_name: string
  requester_phone: string
  requester_email: string | null
  blood_group: BloodGroup
  units_required: number
  hospital_name: string
  hospital_location: string
  required_date: string
  additional_information: string | null
  contact_consent: boolean
  contact_verified: false
  email_verified: false
  phone_verified: false
  verification_method: 'pending'
  status: 'pending_verification'
}

export interface NotificationSettingsRecord {
  id: number
  mode: NotificationMode
  coordinator_contact_notice: string
  updated_at: string
}

export interface NotificationDeliveryRecord {
  id: string
  request_id: string
  donor_id: string
  channel: 'email' | 'sms' | 'whatsapp'
  status: DeliveryStatus
  provider_name: string | null
  provider_message_id: string | null
  error_message: string | null
  attempt_count: number
  sent_at: string | null
  created_at: string
}

export interface NotifyResultSummary {
  outcome:
    | 'sent'
    | 'delivery_failed'
    | 'paused'
    | 'manual_approval_required'
    | 'not_verified'
    | 'no_matching_donors'
  matchedCount: number
  sentCount: number
  failedCount: number
  skippedCount: number
  message: string
}

export type CoordinatorRole = 'owner' | 'coordinator'

export type CoordinatorActivationStatus = 'active' | 'invited_pending' | 'deactivated'

export interface CoordinatorRecord {
  user_id: string
  email: string
  full_name: string | null
  role: CoordinatorRole
  is_active: boolean
}

export interface ManagedCoordinatorView extends CoordinatorRecord {
  created_at: string
  activation_status: CoordinatorActivationStatus
}
