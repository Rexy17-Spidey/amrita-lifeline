import type { NotificationChannel } from './emailProvider.ts'
import {
  processBloodRequestNotifications,
  type NotificationEngineResult,
  type NotificationStore,
} from './notificationEngine.ts'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const RESERVED_FICTIONAL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'example.edu',
])

const RESERVED_FICTIONAL_TLDS = ['.example', '.local', '.invalid', '.test']

export function validateDemoTestEmail(
  rawEmail?: string,
): { ok: true; email: string } | { ok: false; error: string } {
  const email = (rawEmail ?? '').trim().toLowerCase()
  if (!email) {
    return {
      ok: false,
      error: 'DEMO_TEST_EMAIL is not configured on the server.',
    }
  }
  if (!EMAIL_REGEX.test(email)) {
    return {
      ok: false,
      error: 'DEMO_TEST_EMAIL on the server is not a valid email address.',
    }
  }

  const domain = email.slice(email.lastIndexOf('@') + 1)
  if (
    RESERVED_FICTIONAL_DOMAINS.has(domain) ||
    RESERVED_FICTIONAL_TLDS.some((tld) => domain.endsWith(tld))
  ) {
    return {
      ok: false,
      error:
        'DEMO_TEST_EMAIL cannot use a fictional or reserved domain. Configure a real email address you control.',
    }
  }

  return { ok: true, email }
}

/**
 * Defense-in-depth wrapper around NotificationChannel that strictly refuses
 * to pass any recipient other than the single server-configured DEMO_TEST_EMAIL.
 */
export function createAllowlistedTestChannel(
  innerChannel: NotificationChannel,
  allowedEmail: string,
): NotificationChannel {
  const normalizedAllowed = allowedEmail.trim().toLowerCase()
  return {
    channel: innerChannel.channel,
    providerName: innerChannel.providerName,
    isConfigured: () => innerChannel.isConfigured(),
    async send(payload) {
      if (payload.to.trim().toLowerCase() !== normalizedAllowed) {
        return {
          ok: false,
          providerName: innerChannel.providerName,
          error: 'Blocked: recipient is not the configured server-side DEMO_TEST_EMAIL.',
        }
      }
      return innerChannel.send(payload)
    },
  }
}

/**
 * Executes a restricted live test dispatch reusing the exact notification
 * matching engine and message template while:
 * - Requiring DEMO_TEST_EMAIL to be configured server-side
 * - Requiring verified requester contact and verified opted-in donor record
 * - Excluding every donor except the single allowlisted DEMO_TEST_EMAIL
 * - Recording results in the isolated test delivery store without altering regular request status
 */
export async function processRestrictedTestNotification(
  testStore: NotificationStore,
  innerChannel: NotificationChannel,
  params: {
    requestId: string
    demoTestEmail?: string
    siteBaseUrl: string
  },
): Promise<NotificationEngineResult> {
  const emailCheck = validateDemoTestEmail(params.demoTestEmail)
  if (!emailCheck.ok) {
    throw new Error(emailCheck.error)
  }

  if (!innerChannel.isConfigured()) {
    throw new Error(
      'Email provider is not configured on the server (missing RESEND_API_KEY or RESEND_FROM_EMAIL).',
    )
  }

  const allowedEmail = emailCheck.email

  const scopedStore: NotificationStore = {
    getRequest: (id) => testStore.getRequest(id),
    getSettings: () => testStore.getSettings(),
    async getOptedInExactMatchingDonors(bloodGroup) {
      const candidates = await testStore.getOptedInExactMatchingDonors(bloodGroup)
      // Strictly exclude all other donors; allow only the verified, opted-in DEMO_TEST_EMAIL donor
      return candidates.filter(
        (d) =>
          d.institutional_email.trim().toLowerCase() === allowedEmail &&
          d.email_verified_at !== null &&
          d.notification_consent === true &&
          d.notification_opt_out_at === null,
      )
    },
    claimDeliverySlot: (reqId, donorId, ch) =>
      testStore.claimDeliverySlot(reqId, donorId, ch),
    markDeliverySent: (deliveryId, providerName, messageId) =>
      testStore.markDeliverySent(deliveryId, providerName, messageId),
    markDeliveryFailed: (deliveryId, providerName, errMsg) =>
      testStore.markDeliveryFailed(deliveryId, providerName, errMsg),
    // Do not mutate regular blood_requests.status during an isolated test dispatch
    async markRequestNotificationsSent() {},
  }

  const guardedChannel = createAllowlistedTestChannel(innerChannel, allowedEmail)

  const result = await processBloodRequestNotifications(scopedStore, guardedChannel, {
    requestId: params.requestId,
    source: 'coordinator',
    siteBaseUrl: params.siteBaseUrl,
  })

  if (result.outcome === 'no_matching_donors') {
    return {
      ...result,
      message:
        'No email-verified, opted-in matching donor found for the configured server test recipient.',
    }
  }

  if (result.outcome === 'sent') {
    if (result.sentCount > 0) {
      return {
        ...result,
        message: 'TEST EMAIL sent to the configured server test recipient.',
      }
    }
    if (result.skippedCount > 0 && result.failedCount === 0) {
      return {
        ...result,
        message:
          'TEST EMAIL was already delivered to the configured test recipient for this request.',
      }
    }
  }

  return result
}
