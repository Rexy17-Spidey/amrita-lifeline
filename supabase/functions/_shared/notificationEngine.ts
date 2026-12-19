import type { NotificationChannel } from './emailProvider.ts'
import { buildBloodRequestEmail } from './messageTemplate.ts'

export type DispatchSource = 'webhook' | 'coordinator'

export interface EngineBloodRequest {
  id: string
  blood_group: string
  units_required: number
  hospital_name: string
  hospital_location: string
  required_date: string
  requester_phone: string
  requester_email: string | null
  contact_consent: boolean
  contact_verified: boolean
  email_verified: boolean
  phone_verified: boolean
  status: 'pending_verification' | 'verified' | 'notifications_sent' | 'closed' | 'rejected'
}

export interface EngineMatchingDonor {
  id: string
  institutional_email: string
  email_verified_at: string | null
  blood_group: string
  notification_consent: boolean
  notification_opt_out_at: string | null
  unsubscribe_token: string
}

export interface EngineSettings {
  mode: 'automatic' | 'manual' | 'paused'
  coordinator_contact_notice: string
}

export interface NotificationStore {
  getRequest(requestId: string): Promise<EngineBloodRequest | null>
  getSettings(): Promise<EngineSettings>
  getOptedInExactMatchingDonors(bloodGroup: string): Promise<EngineMatchingDonor[]>
  claimDeliverySlot(
    requestId: string,
    donorId: string,
    channel: 'email' | 'sms' | 'whatsapp',
  ): Promise<{
    claimed: boolean
    deliveryId?: string
    attemptCount: number
  }>
  markDeliverySent(deliveryId: string, providerName: string, messageId?: string): Promise<void>
  markDeliveryFailed(deliveryId: string, providerName: string, errorMessage: string): Promise<void>
  markRequestNotificationsSent(requestId: string): Promise<void>
}

export interface NotificationEngineResult {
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

/**
 * Coordinates safe notification delivery to potentially matching registered donors.
 * - Enforces global notification mode (automatic / manual / paused)
 * - Enforces verified requester contact before distribution
 * - Enforces donor email verification (email_verified_at !== null)
 * - Enforces exact blood-group matching and active notification consent
 * - Discloses only verified + consented requester contact channel
 * - Prevents duplicate deliveries across webhook retries via atomic delivery slot claiming
 */
export async function processBloodRequestNotifications(
  store: NotificationStore,
  channel: NotificationChannel,
  params: {
    requestId: string
    source: DispatchSource
    siteBaseUrl: string
  },
): Promise<NotificationEngineResult> {
  const settings = await store.getSettings()
  if (settings.mode === 'paused') {
    return {
      outcome: 'paused',
      matchedCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      message: 'Outgoing donor notifications are currently paused by coordinator settings.',
    }
  }

  if (params.source === 'webhook' && settings.mode === 'manual') {
    return {
      outcome: 'manual_approval_required',
      matchedCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      message:
        'Manual Approval Mode is enabled. A coordinator must click "Send Donor Notifications".',
    }
  }

  const request = await store.getRequest(params.requestId)
  if (!request) {
    throw new Error('Blood request not found.')
  }

  if (
    !request.contact_verified ||
    (!request.email_verified && !request.phone_verified) ||
    (request.status !== 'verified' && request.status !== 'notifications_sent')
  ) {
    return {
      outcome: 'not_verified',
      matchedCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      message:
        'Requester contact must be verified before notifying potentially matching registered donors.',
    }
  }

  // Exact blood-group match + verified donor email + active opt-in + not opted out
  const candidates = await store.getOptedInExactMatchingDonors(request.blood_group)
  const eligibleDonors = candidates.filter(
    (d) =>
      d.blood_group === request.blood_group &&
      d.email_verified_at !== null &&
      d.notification_consent === true &&
      d.notification_opt_out_at === null,
  )

  if (eligibleDonors.length === 0) {
    return {
      outcome: 'no_matching_donors',
      matchedCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      message: `No email-verified, opted-in potentially matching registered donors found for ${request.blood_group}.`,
    }
  }

  if (!channel.isConfigured()) {
    for (const donor of eligibleDonors) {
      const slot = await store.claimDeliverySlot(request.id, donor.id, channel.channel)
      if (slot.claimed && slot.deliveryId) {
        await store.markDeliveryFailed(
          slot.deliveryId,
          channel.providerName,
          'Email provider credentials are not configured on the server.',
        )
      }
    }

    return {
      outcome: 'delivery_failed',
      matchedCount: eligibleDonors.length,
      sentCount: 0,
      failedCount: eligibleDonors.length,
      skippedCount: 0,
      message:
        'Email provider is not configured on the server. No notifications were sent.',
    }
  }

  const baseUrl = params.siteBaseUrl.replace(/\/+$/, '')
  let sentCount = 0
  let failedCount = 0
  let skippedCount = 0

  for (const donor of eligibleDonors) {
    const slot = await store.claimDeliverySlot(request.id, donor.id, channel.channel)
    if (!slot.claimed || !slot.deliveryId) {
      skippedCount += 1
      continue
    }

    const optOutUrl = `${baseUrl}/notifications/opt-out?token=${encodeURIComponent(
      donor.unsubscribe_token,
    )}`

    const rendered = buildBloodRequestEmail({
      bloodGroup: request.blood_group,
      hospitalName: request.hospital_name,
      hospitalLocation: request.hospital_location,
      unitsRequired: request.units_required,
      requiredDate: request.required_date,
      contactConsent: request.contact_consent,
      phoneVerified: request.phone_verified,
      emailVerified: request.email_verified,
      requesterPhone: request.requester_phone,
      requesterEmail: request.requester_email,
      coordinatorContactNotice: settings.coordinator_contact_notice,
      optOutUrl,
    })

    const result = await channel.send({
      to: donor.institutional_email,
      subject: rendered.subject,
      text: rendered.text,
      idempotencyKey: `blood-request:${slot.deliveryId}`,
    })

    if (result.ok) {
      await store.markDeliverySent(slot.deliveryId, result.providerName, result.messageId)
      sentCount += 1
    } else {
      await store.markDeliveryFailed(
        slot.deliveryId,
        result.providerName,
        result.error || 'Unknown provider failure.',
      )
      failedCount += 1
    }
  }

  if (sentCount > 0 && request.status === 'verified') {
    await store.markRequestNotificationsSent(request.id)
  }

  return {
    outcome: sentCount === 0 && failedCount > 0 ? 'delivery_failed' : 'sent',
    matchedCount: eligibleDonors.length,
    sentCount,
    failedCount,
    skippedCount,
    message:
      sentCount > 0
        ? `Processed ${eligibleDonors.length} potentially matching registered donor(s): ${sentCount} sent, ${skippedCount} already notified, ${failedCount} failed.`
        : failedCount > 0
          ? `Delivery failed for ${failedCount} donor(s). Check provider configuration or retry.`
          : `All ${skippedCount} potentially matching registered donor(s) were already notified.`,
  }
}
