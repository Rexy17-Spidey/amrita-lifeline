import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  isConfirmedInstitutionalEmail,
  normaliseRollNumber,
  validateRollNumber,
} from '../lib/validation'
import { buildBloodRequestEmail } from '../../supabase/functions/_shared/messageTemplate.ts'
import {
  createEmailProvider,
  type NotificationChannel,
} from '../../supabase/functions/_shared/emailProvider.ts'
import {
  consumeRateLimit,
  hmacSha256Hex,
  isConfirmedInstitutionalEmail as serverCheckInstitutionalEmail,
  parseAllowedInstitutionalDomains,
  timingSafeStringEqual,
  type RateLimitStore,
} from '../../supabase/functions/_shared/security.ts'
import {
  processBloodRequestNotifications,
  type EngineBloodRequest,
  type EngineMatchingDonor,
  type EngineSettings,
  type NotificationStore,
} from '../../supabase/functions/_shared/notificationEngine.ts'

/**
 * In-memory test store using strictly fictional donor and requester records.
 */
function createInMemoryStore(initial: {
  request: EngineBloodRequest
  settings: EngineSettings
  donors: Array<
    EngineMatchingDonor & {
      affiliation: 'Student' | 'Faculty' | 'Staff'
      roll_number: string | null
    }
  >
}) {
  const deliveries = new Map<
    string,
    {
      id: string
      request_id: string
      donor_id: string
      channel: 'email'
      status: 'pending' | 'sent' | 'failed' | 'skipped'
      attempt_count: number
      error_message?: string
      provider_message_id?: string
    }
  >()

  let seq = 1
  const request = { ...initial.request }
  const settings = { ...initial.settings }
  const donors = initial.donors.map((d) => ({ ...d }))

  const store: NotificationStore = {
    async getRequest(id) {
      return id === request.id ? { ...request } : null
    },
    async getSettings() {
      return { ...settings }
    },
    async getOptedInExactMatchingDonors(bloodGroup) {
      return donors.filter(
        (d) =>
          d.blood_group === bloodGroup &&
          d.email_verified_at !== null &&
          d.notification_consent === true &&
          d.notification_opt_out_at === null,
      )
    },
    async claimDeliverySlot(requestId, donorId, channel) {
      const key = `${requestId}:${donorId}:${channel}`
      const existing = deliveries.get(key)
      if (existing) {
        if (existing.status === 'sent' || existing.status === 'pending') {
          return { claimed: false, attemptCount: existing.attempt_count }
        }
        existing.status = 'pending'
        existing.attempt_count += 1
        existing.error_message = undefined
        return {
          claimed: true,
          deliveryId: existing.id,
          attemptCount: existing.attempt_count,
        }
      }
      const id = `del-${seq++}`
      deliveries.set(key, {
        id,
        request_id: requestId,
        donor_id: donorId,
        channel,
        status: 'pending',
        attempt_count: 1,
      })
      return { claimed: true, deliveryId: id, attemptCount: 1 }
    },
    async markDeliverySent(deliveryId, _providerName, messageId) {
      for (const row of deliveries.values()) {
        if (row.id === deliveryId) {
          row.status = 'sent'
          row.provider_message_id = messageId
        }
      }
    },
    async markDeliveryFailed(deliveryId, _providerName, errorMessage) {
      for (const row of deliveries.values()) {
        if (row.id === deliveryId) {
          row.status = 'failed'
          row.error_message = errorMessage
        }
      }
    },
    async markRequestNotificationsSent(requestId) {
      if (request.id === requestId && request.status === 'verified') {
        request.status = 'notifications_sent'
      }
    },
  }

  return { store, request, settings, donors, deliveries }
}

function createFakeEmailChannel(
  behavior: (to: string) => { ok: boolean; error?: string },
): {
  channel: NotificationChannel
  sentPayloads: Array<{ to: string; subject: string; text: string }>
} {
  const sentPayloads: Array<{ to: string; subject: string; text: string }> = []
  const channel: NotificationChannel = {
    channel: 'email',
    providerName: 'fake-test-provider',
    isConfigured: () => true,
    async send(payload) {
      const res = behavior(payload.to)
      if (!res.ok) {
        return { ok: false, providerName: 'fake-test-provider', error: res.error }
      }
      sentPayloads.push(payload)
      return {
        ok: true,
        providerName: 'fake-test-provider',
        messageId: `msg-${sentPayloads.length}`,
      }
    },
  }
  return { channel, sentPayloads }
}

const SAMPLE_VERIFIED_REQUEST: EngineBloodRequest = {
  id: 'req-001',
  blood_group: 'O+',
  units_required: 2,
  hospital_name: 'Fictional Care Hospital',
  hospital_location: 'Karunagappally',
  required_date: '2026-12-20',
  requester_phone: '+91 90000 11111',
  requester_email: 'requester@example.org',
  contact_consent: true,
  contact_verified: true,
  email_verified: false,
  phone_verified: true,
  status: 'verified',
}

describe('Audit 1: Donor Email Verification & Institutional Domain Rules', () => {
  it('enforces confirmed Amrita email domains on both frontend and Edge Function helpers', () => {
    const allowed = parseAllowedInstitutionalDomains(undefined)
    expect(isConfirmedInstitutionalEmail('fictional.student@am.students.amrita.edu')).toBe(true)
    expect(isConfirmedInstitutionalEmail('fictional.faculty@am.amrita.edu')).toBe(true)
    expect(serverCheckInstitutionalEmail('fictional.staff@amrita.edu', allowed)).toBe(true)

    // Reject unconfirmed or lookalike domains
    expect(isConfirmedInstitutionalEmail('someone@gmail.com')).toBe(false)
    expect(isConfirmedInstitutionalEmail('attacker@amrita.edu.evil.com')).toBe(false)
    expect(serverCheckInstitutionalEmail('attacker@fake-amrita.edu', allowed)).toBe(false)
  })

  it('normalises student roll numbers without hardcoded regex', () => {
    expect(normaliseRollNumber('  am.ls.u4bit21001  ')).toBe('AM.LS.U4BIT21001')
    expect(validateRollNumber('AM.LS.U4BIT21001')).toBeNull()
    expect(validateRollNumber('DEPT-2026-042')).toBeNull()
  })

  it('excludes unverified donors (email_verified_at = null) from automated notifications', async () => {
    const { store } = createInMemoryStore({
      request: SAMPLE_VERIFIED_REQUEST,
      settings: { mode: 'automatic', coordinator_contact_notice: 'Coordinator' },
      donors: [
        {
          id: 'd-unverified',
          institutional_email: 'unverified@am.amrita.edu',
          email_verified_at: null,
          blood_group: 'O+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-unverified',
          affiliation: 'Student',
          roll_number: 'AM.LS.U4BIT00001',
        },
        {
          id: 'd-verified',
          institutional_email: 'verified@am.amrita.edu',
          email_verified_at: '2026-12-17T08:00:00Z',
          blood_group: 'O+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-verified',
          affiliation: 'Student',
          roll_number: 'AM.LS.U4BIT00002',
        },
      ],
    })

    const { channel, sentPayloads } = createFakeEmailChannel(() => ({ ok: true }))
    const res = await processBloodRequestNotifications(store, channel, {
      requestId: 'req-001',
      source: 'webhook',
      siteBaseUrl: 'https://lifeline.example.edu',
    })

    expect(res.matchedCount).toBe(1)
    expect(res.sentCount).toBe(1)
    expect(sentPayloads).toHaveLength(1)
    expect(sentPayloads[0].to).toBe('verified@am.amrita.edu')
  })
})

describe('Audit 2: Opt-Out Rate Limiting & Cryptographic OTP Helpers', () => {
  it('enforces server-side rate-limit windows accurately', async () => {
    const buckets = new Map<string, { hit_count: number; window_started_at: string }>()
    const rateStore: RateLimitStore = {
      async getBucket(k) {
        return buckets.get(k) ?? null
      },
      async upsertBucket(k, hitCount, windowStartedAt) {
        buckets.set(k, { hit_count: hitCount, window_started_at: windowStartedAt })
      },
    }

    const r1 = await consumeRateLimit(rateStore, 'ip:abc', 2, 60)
    const r2 = await consumeRateLimit(rateStore, 'ip:abc', 2, 60)
    const r3 = await consumeRateLimit(rateStore, 'ip:abc', 2, 60)

    expect(r1.allowed).toBe(true)
    expect(r2.allowed).toBe(true)
    expect(r3.allowed).toBe(false)
    expect(r3.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('produces consistent HMAC-SHA256 hashes and performs constant-time comparisons', async () => {
    const h1 = await hmacSha256Hex('test-secret', 'donor:id-1:123456')
    const h2 = await hmacSha256Hex('test-secret', 'donor:id-1:123456')
    const h3 = await hmacSha256Hex('test-secret', 'donor:id-1:654321')

    expect(await timingSafeStringEqual(h1, h2)).toBe(true)
    expect(await timingSafeStringEqual(h1, h3)).toBe(false)
  })
})

describe('Audit 3: Requester Contact Privacy (Email Verification != Phone Verification)', () => {
  it('never discloses unverified phone number when only email was verified', () => {
    const rendered = buildBloodRequestEmail({
      bloodGroup: 'A+',
      hospitalName: 'Fictional Medical Centre',
      hospitalLocation: 'Kollam',
      unitsRequired: 1,
      requiredDate: '2026-12-21',
      contactConsent: true,
      phoneVerified: false,
      emailVerified: true,
      requesterPhone: '+91 90000 22222',
      requesterEmail: 'fictional.requester@example.org',
      coordinatorContactNotice: 'Coordinator email: lifeline-coordinator@am.amrita.edu',
      optOutUrl: 'https://lifeline.example.edu/notifications/opt-out?token=tok-1',
    })

    expect(rendered.text).not.toContain('+91 90000 22222')
    expect(rendered.text).toContain('Requester contact (verified email): fictional.requester@example.org')
  })

  it('discloses verified phone when phoneVerified = true and contactConsent = true', () => {
    const rendered = buildBloodRequestEmail({
      bloodGroup: 'A+',
      hospitalName: 'Fictional Medical Centre',
      hospitalLocation: 'Kollam',
      unitsRequired: 1,
      requiredDate: '2026-12-21',
      contactConsent: true,
      phoneVerified: true,
      emailVerified: false,
      requesterPhone: '+91 90000 22222',
      requesterEmail: null,
      coordinatorContactNotice: 'Coordinator email: lifeline-coordinator@am.amrita.edu',
      optOutUrl: 'https://lifeline.example.edu/notifications/opt-out?token=tok-1',
    })

    expect(rendered.text).toContain('Requester contact (verified phone): +91 90000 22222')
  })

  it('falls back to coordinator-mediated contact whenever contactConsent = false', () => {
    const rendered = buildBloodRequestEmail({
      bloodGroup: 'A+',
      hospitalName: 'Fictional Medical Centre',
      hospitalLocation: 'Kollam',
      unitsRequired: 1,
      requiredDate: '2026-12-21',
      contactConsent: false,
      phoneVerified: true,
      emailVerified: true,
      requesterPhone: '+91 90000 22222',
      requesterEmail: 'fictional.requester@example.org',
      coordinatorContactNotice: 'Coordinator email: lifeline-coordinator@am.amrita.edu',
      optOutUrl: 'https://lifeline.example.edu/notifications/opt-out?token=tok-1',
    })

    expect(rendered.text).not.toContain('+91 90000 22222')
    expect(rendered.text).not.toContain('fictional.requester@example.org')
    expect(rendered.text).toContain('Coordinator-mediated contact:')
  })
})

describe('Audit 6: Automation Logic & Consent Exclusion Scenarios', () => {
  const verifiedOptedInDonor: EngineMatchingDonor & {
    affiliation: 'Student'
    roll_number: string
  } = {
    id: 'd-1',
    institutional_email: 'verified.donor@am.amrita.edu',
    email_verified_at: '2026-12-17T08:00:00Z',
    blood_group: 'O+',
    notification_consent: true,
    notification_opt_out_at: null,
    unsubscribe_token: 'a'.repeat(64),
    affiliation: 'Student',
    roll_number: 'AM.LS.U4BIT00001',
  }

  it('excludes donor without consent and donor who withdrew consent', async () => {
    const { store } = createInMemoryStore({
      request: SAMPLE_VERIFIED_REQUEST,
      settings: { mode: 'automatic', coordinator_contact_notice: 'Coordinator' },
      donors: [
        verifiedOptedInDonor,
        {
          ...verifiedOptedInDonor,
          id: 'd-no-consent',
          institutional_email: 'noconsent@am.amrita.edu',
          notification_consent: false,
          unsubscribe_token: 'b'.repeat(64),
          roll_number: 'AM.LS.U4BIT00002',
        },
        {
          ...verifiedOptedInDonor,
          id: 'd-withdrawn',
          institutional_email: 'withdrawn@am.amrita.edu',
          notification_consent: true,
          notification_opt_out_at: '2026-12-17T09:00:00Z',
          unsubscribe_token: 'c'.repeat(64),
          roll_number: 'AM.LS.U4BIT00003',
        },
      ],
    })

    const { channel, sentPayloads } = createFakeEmailChannel(() => ({ ok: true }))
    const res = await processBloodRequestNotifications(store, channel, {
      requestId: 'req-001',
      source: 'webhook',
      siteBaseUrl: 'https://lifeline.example.edu',
    })

    expect(res.matchedCount).toBe(1)
    expect(res.sentCount).toBe(1)
    expect(sentPayloads[0].to).toBe('verified.donor@am.amrita.edu')
  })

  it('verifies Automatic, Manual Approval, Pause Notifications, and Duplicate Delivery Prevention', async () => {
    // Automatic mode
    const autoCtx = createInMemoryStore({
      request: SAMPLE_VERIFIED_REQUEST,
      settings: { mode: 'automatic', coordinator_contact_notice: 'Coordinator' },
      donors: [verifiedOptedInDonor],
    })
    const autoMail = createFakeEmailChannel(() => ({ ok: true }))
    const autoRes = await processBloodRequestNotifications(autoCtx.store, autoMail.channel, {
      requestId: 'req-001',
      source: 'webhook',
      siteBaseUrl: 'https://lifeline.example.edu',
    })
    expect(autoRes.sentCount).toBe(1)
    expect(autoCtx.request.status).toBe('notifications_sent')

    // Duplicate delivery prevented on repeat trigger
    const dupRes = await processBloodRequestNotifications(autoCtx.store, autoMail.channel, {
      requestId: 'req-001',
      source: 'webhook',
      siteBaseUrl: 'https://lifeline.example.edu',
    })
    expect(dupRes.sentCount).toBe(0)
    expect(dupRes.skippedCount).toBe(1)
    expect(autoMail.sentPayloads).toHaveLength(1)

    // Manual approval mode
    const manualCtx = createInMemoryStore({
      request: SAMPLE_VERIFIED_REQUEST,
      settings: { mode: 'manual', coordinator_contact_notice: 'Coordinator' },
      donors: [verifiedOptedInDonor],
    })
    const manualMail = createFakeEmailChannel(() => ({ ok: true }))
    const webhookSkip = await processBloodRequestNotifications(manualCtx.store, manualMail.channel, {
      requestId: 'req-001',
      source: 'webhook',
      siteBaseUrl: 'https://lifeline.example.edu',
    })
    expect(webhookSkip.outcome).toBe('manual_approval_required')
    expect(manualMail.sentPayloads).toHaveLength(0)

    const coordSend = await processBloodRequestNotifications(manualCtx.store, manualMail.channel, {
      requestId: 'req-001',
      source: 'coordinator',
      siteBaseUrl: 'https://lifeline.example.edu',
    })
    expect(coordSend.sentCount).toBe(1)

    // Pause notifications mode
    const pausedCtx = createInMemoryStore({
      request: SAMPLE_VERIFIED_REQUEST,
      settings: { mode: 'paused', coordinator_contact_notice: 'Coordinator' },
      donors: [verifiedOptedInDonor],
    })
    const pausedMail = createFakeEmailChannel(() => ({ ok: true }))
    const pausedRes = await processBloodRequestNotifications(pausedCtx.store, pausedMail.channel, {
      requestId: 'req-001',
      source: 'coordinator',
      siteBaseUrl: 'https://lifeline.example.edu',
    })
    expect(pausedRes.outcome).toBe('paused')
    expect(pausedMail.sentPayloads).toHaveLength(0)
  })

  it('handles unconfigured email provider without pretending delivery succeeded', async () => {
    const provider = createEmailProvider({})
    expect(provider.isConfigured()).toBe(false)
    const res = await provider.send({
      to: 'verified.donor@am.amrita.edu',
      subject: 'Test',
      text: 'Test',
    })
    expect(res.ok).toBe(false)

    const { store } = createInMemoryStore({
      request: SAMPLE_VERIFIED_REQUEST,
      settings: { mode: 'automatic', coordinator_contact_notice: 'Coordinator' },
      donors: [
        {
          id: 'd-provider-failure',
          institutional_email: 'fictional.donor@am.amrita.edu',
          email_verified_at: '2026-12-17T08:00:00Z',
          blood_group: 'O+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'd'.repeat(64),
          affiliation: 'Student',
          roll_number: 'AM.LS.U4BIT00004',
        },
      ],
    })
    const result = await processBloodRequestNotifications(store, provider, {
      requestId: 'req-001',
      source: 'coordinator',
      siteBaseUrl: 'https://lifeline.example.edu',
    })
    expect(result.outcome).toBe('delivery_failed')
    expect(result.sentCount).toBe(0)
    expect(result.failedCount).toBe(1)
  })
})

describe('Audit 5: Database RLS, Search Path & Public RPC Surface Checks', () => {
  it('enforces strict RLS, zero client verification policies, pinned search_path, and no public opt-out RPCs', () => {
    const schema = readFileSync(resolve(process.cwd(), 'supabase/schema.sql'), 'utf8')

    // All sensitive tables have RLS enabled
    for (const tbl of [
      'donors',
      'blood_requests',
      'donor_email_verifications',
      'request_verifications',
      'opt_out_verifications',
      'rate_limits',
      'notification_settings',
      'notification_deliveries',
    ]) {
      expect(schema).toContain(`alter table public.${tbl} enable row level security;`)
    }

    // No public SELECT on donors or blood_requests
    expect(schema).not.toMatch(/on public\.donors\s+for select\s+to anon/i)
    expect(schema).not.toMatch(/on public\.blood_requests\s+for select\s+to anon/i)

    // Public INSERT cannot forge email_verified_at or request verification flags
    expect(schema).toContain('and email_verified_at is null')
    expect(schema).toContain('and email_verified = false')
    expect(schema).toContain('and phone_verified = false')

    // Unverified public opt-out RPCs are removed
    expect(schema).not.toContain('withdraw_notification_consent_by_contact')
    expect(schema).not.toContain('withdraw_notification_consent_by_token')

    // Coordinator helper restricts execution and pins search_path
    expect(schema).toContain('revoke all on function public.is_authorised_coordinator() from public;')
    expect(schema).toContain('grant execute on function public.is_authorised_coordinator() to authenticated;')
    expect(schema).toContain('set search_path = public')

    // Coordinators table forbids client INSERT/UPDATE/DELETE (prevents self-promotion)
    expect(schema).toContain('alter table public.coordinators enable row level security;')
    expect(schema).not.toMatch(/on public\.coordinators\s+for insert/i)
    expect(schema).not.toMatch(/on public\.coordinators\s+for update/i)
    expect(schema).not.toMatch(/on public\.coordinators\s+for delete/i)
  })
})
