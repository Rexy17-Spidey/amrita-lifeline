import { INITIAL_DEPARTMENTS } from './constants'
import { isSupabaseConfigured, supabase } from './supabase'
import type {
  ApprovalStatus,
  BloodRequestRecord,
  BloodRequestSubmission,
  CoordinatorRecord,
  DonorRecord,
  DonorSubmission,
  ManagedCoordinatorView,
  NotificationDeliveryRecord,
  NotificationMode,
  NotificationSettingsRecord,
  NotifyResultSummary,
  RequestStatus,
} from '../types/database'

export class BackendNotConfiguredError extends Error {
  constructor() {
    super(
      'Database connection is not configured yet. Please add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file to enable permanent storage.',
    )
    this.name = 'BackendNotConfiguredError'
  }
}

export class DuplicateRollNumberError extends Error {
  constructor() {
    super(
      'A student registration with this University Roll Number already exists in the directory.',
    )
    this.name = 'DuplicateRollNumberError'
  }
}

function getClient() {
  if (!isSupabaseConfigured || !supabase) {
    throw new BackendNotConfiguredError()
  }
  return supabase
}

export async function fetchActiveDepartments(): Promise<string[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...INITIAL_DEPARTMENTS]
  }
  const { data, error } = await supabase
    .from('departments')
    .select('name')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error || !data || data.length === 0) {
    return [...INITIAL_DEPARTMENTS]
  }

  return data.map((row) => row.name as string)
}

export async function submitDonorRegistration(payload: DonorSubmission): Promise<void> {
  const client = getClient()
  const { error } = await client.from('donors').insert([payload])
  if (error) {
    if (
      error.code === '23505' ||
      error.message.toLowerCase().includes('idx_donors_roll_number_unique')
    ) {
      throw new DuplicateRollNumberError()
    }
    throw new Error(error.message || 'Unable to submit donor registration.')
  }
}

export async function sendDonorVerificationCode(
  donorId: string,
  institutionalEmail: string,
): Promise<{ sent: boolean; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('verify-donor-email', {
    body: {
      action: 'send',
      donorId,
      institutionalEmail,
    },
  })

  if (error) {
    throw new Error(error.message || 'Unable to send donor verification code.')
  }

  return data as { sent: boolean; message: string }
}

export async function confirmDonorVerificationCode(
  donorId: string,
  code: string,
): Promise<{ verified: boolean; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('verify-donor-email', {
    body: {
      action: 'confirm',
      donorId,
      code,
    },
  })

  if (error) {
    throw new Error(error.message || 'Unable to verify email code.')
  }

  return data as { verified: boolean; message: string }
}

export async function submitBloodRequest(payload: BloodRequestSubmission): Promise<void> {
  const client = getClient()
  const { error } = await client.from('blood_requests').insert([payload])
  if (error) {
    throw new Error(error.message || 'Unable to submit blood request.')
  }
}

export async function sendRequestVerificationCode(
  requestId: string,
  requesterEmail: string,
): Promise<{ sent: boolean; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('verify-request-contact', {
    body: {
      action: 'send',
      requestId,
      requesterEmail,
    },
  })

  if (error) {
    throw new Error(error.message || 'Unable to send verification code.')
  }

  return data as { sent: boolean; message: string }
}

export async function confirmRequestVerificationCode(
  requestId: string,
  code: string,
): Promise<{ verified: boolean; status: RequestStatus; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('verify-request-contact', {
    body: {
      action: 'confirm',
      requestId,
      code,
    },
  })

  if (error) {
    throw new Error(error.message || 'Unable to verify confirmation code.')
  }

  return data as { verified: boolean; status: RequestStatus; message: string }
}

export async function withdrawConsentByToken(
  token: string,
): Promise<{ ok: boolean; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('donor-opt-out', {
    body: {
      action: 'token',
      token,
    },
  })
  if (error) {
    throw new Error(error.message || 'Unable to withdraw notification consent.')
  }
  return data as { ok: boolean; message: string }
}

export async function requestOptOutCode(
  email: string,
): Promise<{ ok: boolean; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('donor-opt-out', {
    body: {
      action: 'request_code',
      email,
    },
  })
  if (error) {
    throw new Error(error.message || 'Unable to process opt-out code request.')
  }
  return data as { ok: boolean; message: string }
}

export async function confirmOptOutCode(
  email: string,
  code: string,
): Promise<{ ok: boolean; message: string }> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('donor-opt-out', {
    body: {
      action: 'confirm_code',
      email,
      code,
    },
  })
  if (error) {
    throw new Error(error.message || 'Unable to confirm opt-out code.')
  }
  return data as { ok: boolean; message: string }
}

export async function verifyCurrentCoordinator(
  userIdOverride?: string,
): Promise<CoordinatorRecord | null> {
  if (!isSupabaseConfigured || !supabase) {
    return null
  }

  let targetUserId = userIdOverride
  if (!targetUserId) {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError) {
      if (import.meta.env.DEV) {
        console.warn('[Amrita Lifeline] Auth user lookup failed:', userError.message)
      }
      throw new Error(`Authentication verification failed: ${userError.message}`)
    }
    if (!user) {
      return null
    }
    targetUserId = user.id
  }

  const { data, error } = await supabase
    .from('coordinators')
    .select('user_id, email, full_name, role, is_active')
    .eq('user_id', targetUserId)
    .eq('is_active', true)
    .maybeSingle()

  if (error) {
    if (import.meta.env.DEV) {
      console.warn('[Amrita Lifeline] Coordinator lookup error:', {
        code: error.code,
        message: error.message,
      })
    }
    throw new Error(
      `Unable to verify coordinator status${error.code ? ` (${error.code})` : ''}: ${error.message}`,
    )
  }

  if (!data) {
    if (import.meta.env.DEV) {
      console.warn('[Amrita Lifeline] No active coordinator row returned for auth.uid()', {
        userId: targetUserId,
      })
    }
    return null
  }

  return data as CoordinatorRecord
}

export async function fetchDonors(): Promise<DonorRecord[]> {
  const client = getClient()
  const { data, error } = await client
    .from('donors')
    .select(
      'id, full_name, institutional_email, email_verified_at, phone, blood_group, department, other_department, year_of_study, roll_number, affiliation, consent, notification_consent, notification_consent_at, notification_opt_out_at, approval_status, created_at',
    )
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message || 'Unable to load donor records.')
  }

  return (data ?? []) as DonorRecord[]
}

export async function updateDonorApproval(
  id: string,
  approval_status: ApprovalStatus,
): Promise<void> {
  const client = getClient()
  const { error } = await client
    .from('donors')
    .update({ approval_status })
    .eq('id', id)

  if (error) {
    throw new Error(error.message || 'Unable to update donor verification status.')
  }
}

export async function updateDonorNotificationConsent(
  id: string,
  notification_consent: boolean,
): Promise<void> {
  const client = getClient()
  const { error } = await client
    .from('donors')
    .update({
      notification_consent,
      notification_opt_out_at: notification_consent ? null : new Date().toISOString(),
    })
    .eq('id', id)

  if (error) {
    throw new Error(error.message || 'Unable to update donor notification consent.')
  }
}

export async function deleteDonor(id: string): Promise<void> {
  const client = getClient()
  const { error } = await client.from('donors').delete().eq('id', id)
  if (error) {
    throw new Error(error.message || 'Unable to remove donor registration.')
  }
}

export async function fetchBloodRequests(): Promise<BloodRequestRecord[]> {
  const client = getClient()
  const { data, error } = await client
    .from('blood_requests')
    .select(
      'id, requester_name, requester_phone, requester_email, blood_group, units_required, hospital_name, hospital_location, required_date, additional_information, contact_consent, contact_consent_at, contact_verified, contact_verified_at, email_verified, email_verified_at, phone_verified, phone_verified_at, verification_method, status, created_at',
    )
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message || 'Unable to load blood requests.')
  }

  return (data ?? []) as BloodRequestRecord[]
}

export async function updateBloodRequestStatus(
  id: string,
  updates: {
    status: RequestStatus
    contact_verified?: boolean
    phone_verified?: boolean
    phone_verified_at?: string | null
    verification_method?: 'pending' | 'email_otp' | 'coordinator'
    contact_verified_at?: string | null
  },
): Promise<void> {
  const client = getClient()
  const { error } = await client.from('blood_requests').update(updates).eq('id', id)
  if (error) {
    throw new Error(error.message || 'Unable to update blood request status.')
  }
}

export async function deleteBloodRequest(id: string): Promise<void> {
  const client = getClient()
  const { error } = await client.from('blood_requests').delete().eq('id', id)
  if (error) {
    throw new Error(error.message || 'Unable to remove blood request.')
  }
}

export async function fetchNotificationSettings(): Promise<NotificationSettingsRecord> {
  const client = getClient()
  const { data, error } = await client
    .from('notification_settings')
    .select('id, mode, coordinator_contact_notice, updated_at')
    .eq('id', 1)
    .single()

  if (error || !data) {
    throw new Error(error?.message || 'Unable to load notification settings.')
  }

  return data as NotificationSettingsRecord
}

export async function updateNotificationSettings(
  mode: NotificationMode,
  coordinatorContactNotice: string,
): Promise<NotificationSettingsRecord> {
  const client = getClient()
  const {
    data: { user },
  } = await client.auth.getUser()

  const { data, error } = await client
    .from('notification_settings')
    .update({
      mode,
      coordinator_contact_notice: coordinatorContactNotice.trim(),
      updated_at: new Date().toISOString(),
      updated_by: user?.id ?? null,
    })
    .eq('id', 1)
    .select('id, mode, coordinator_contact_notice, updated_at')
    .single()

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update notification settings.')
  }

  return data as NotificationSettingsRecord
}

export async function fetchNotificationDeliveries(): Promise<NotificationDeliveryRecord[]> {
  const client = getClient()
  const { data, error } = await client
    .from('notification_deliveries')
    .select(
      'id, request_id, donor_id, channel, status, provider_name, provider_message_id, error_message, attempt_count, sent_at, created_at',
    )
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message || 'Unable to load notification delivery logs.')
  }

  return (data ?? []) as NotificationDeliveryRecord[]
}

export async function triggerManualDonorNotifications(
  requestId: string,
): Promise<NotifyResultSummary> {
  const client = getClient()
  const { data, error } = await client.functions.invoke('notify-matching-donors', {
    body: {
      requestId,
      source: 'coordinator',
    },
  })

  if (error) {
    throw new Error(error.message || 'Unable to trigger donor notifications.')
  }

  return data as NotifyResultSummary
}

export async function fetchTestNotificationDeliveries(): Promise<NotificationDeliveryRecord[]> {
  const client = getClient()
  const { data, error } = await client
    .from('test_notification_deliveries')
    .select(
      'id, request_id, donor_id, channel, status, provider_name, provider_message_id, error_message, attempt_count, sent_at, created_at',
    )
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message || 'Unable to load test email delivery records.')
  }

  return (data ?? []) as NotificationDeliveryRecord[]
}

async function invokeEdgeFunctionWithError<T>(
  functionName: string,
  body: Record<string, unknown>,
  fallbackError: string,
): Promise<T> {
  const client = getClient()
  const { data, error } = await client.functions.invoke(functionName, { body })

  if (error) {
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      const payload = (await context.json().catch(() => null)) as { error?: string } | null
      if (payload?.error) {
        throw new Error(payload.error)
      }
    }
    throw new Error(error.message || fallbackError)
  }

  return data as T
}

export async function triggerTestDonorNotification(
  requestId: string,
): Promise<NotifyResultSummary> {
  return invokeEdgeFunctionWithError<NotifyResultSummary>(
    'send-test-notification',
    { requestId },
    'Unable to send restricted test email.',
  )
}

export async function fetchManagedCoordinators(): Promise<ManagedCoordinatorView[]> {
  const res = await invokeEdgeFunctionWithError<{ coordinators: ManagedCoordinatorView[] }>(
    'manage-coordinators',
    { action: 'list' },
    'Unable to load coordinators.',
  )
  return res.coordinators ?? []
}

export async function inviteCoordinator(
  email: string,
  fullName: string,
): Promise<{
  coordinator: ManagedCoordinatorView
  message: string
  invitationStatus: 'accepted'
  membershipStatus: 'created'
}> {
  return invokeEdgeFunctionWithError<{
    coordinator: ManagedCoordinatorView
    message: string
    invitationStatus: 'accepted'
    membershipStatus: 'created'
  }>(
    'manage-coordinators',
    { action: 'invite', email, fullName },
    'Unable to send coordinator invitation.',
  )
}

export async function addExistingCoordinator(
  email: string,
  fullName: string,
): Promise<{ coordinator: ManagedCoordinatorView; message: string }> {
  return invokeEdgeFunctionWithError<{ coordinator: ManagedCoordinatorView; message: string }>(
    'manage-coordinators',
    { action: 'add_existing', email, fullName },
    'Unable to add existing Auth account as coordinator.',
  )
}

export async function deactivateCoordinator(
  userId: string,
): Promise<{ coordinator: ManagedCoordinatorView; message: string }> {
  return invokeEdgeFunctionWithError<{ coordinator: ManagedCoordinatorView; message: string }>(
    'manage-coordinators',
    { action: 'deactivate', userId },
    'Unable to deactivate coordinator.',
  )
}

export async function reactivateCoordinator(
  userId: string,
): Promise<{ coordinator: ManagedCoordinatorView; message: string }> {
  return invokeEdgeFunctionWithError<{ coordinator: ManagedCoordinatorView; message: string }>(
    'manage-coordinators',
    { action: 'reactivate', userId },
    'Unable to reactivate coordinator.',
  )
}
