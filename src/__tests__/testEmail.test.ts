import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { NotificationChannel } from '../../supabase/functions/_shared/emailProvider.ts'
import type {
  EngineBloodRequest,
  EngineMatchingDonor,
  NotificationStore,
} from '../../supabase/functions/_shared/notificationEngine.ts'
import {
  createAllowlistedTestChannel,
  processRestrictedTestNotification,
  validateDemoTestEmail,
} from '../../supabase/functions/_shared/testEmailEngine.ts'

function collectTsFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      results.push(...collectTsFiles(full))
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full)
    }
  }
  return results
}

function createTestStore(initial: {
  request: EngineBloodRequest
  donors: EngineMatchingDonor[]
}) {
  const testDeliveries = new Map<
    string,
    { id: string; status: 'pending' | 'sent' | 'failed' | 'skipped'; attempt_count: number }
  >()
  let seq = 1
  const request = { ...initial.request }

  const store: NotificationStore = {
    async getRequest(id) {
      return id === request.id ? { ...request } : null
    },
    async getSettings() {
      return {
        mode: 'manual',
        coordinator_contact_notice: 'Coordinator placeholder: lifeline-coordinator@am.amrita.edu',
      }
    },
    async getOptedInExactMatchingDonors(bloodGroup) {
      return initial.donors.filter(
        (d) =>
          d.blood_group === bloodGroup &&
          d.email_verified_at !== null &&
          d.notification_consent === true &&
          d.notification_opt_out_at === null,
      )
    },
    async claimDeliverySlot(requestId, donorId, channel) {
      const key = `${requestId}:${donorId}:${channel}`
      const existing = testDeliveries.get(key)
      if (existing) {
        if (existing.status === 'sent' || existing.status === 'pending') {
          return { claimed: false, attemptCount: existing.attempt_count }
        }
        existing.status = 'pending'
        existing.attempt_count += 1
        return { claimed: true, deliveryId: existing.id, attemptCount: existing.attempt_count }
      }
      const id = `test-del-${seq++}`
      testDeliveries.set(key, { id, status: 'pending', attempt_count: 1 })
      return { claimed: true, deliveryId: id, attemptCount: 1 }
    },
    async markDeliverySent(deliveryId) {
      for (const row of testDeliveries.values()) {
        if (row.id === deliveryId) row.status = 'sent'
      }
    },
    async markDeliveryFailed(deliveryId) {
      for (const row of testDeliveries.values()) {
        if (row.id === deliveryId) row.status = 'failed'
      }
    },
    async markRequestNotificationsSent() {
      throw new Error('Regular request status must not be mutated by test email dispatch')
    },
  }

  return { store, request, testDeliveries }
}

const VERIFIED_AB_POS_REQUEST: EngineBloodRequest = {
  id: 'req-ab-001',
  blood_group: 'AB+',
  units_required: 1,
  hospital_name: 'Amritapuri Test Hospital',
  hospital_location: 'Kollam',
  required_date: '2026-12-22',
  requester_phone: '+91 90000 33333',
  requester_email: 'presenter@am.amrita.edu',
  contact_consent: true,
  contact_verified: true,
  email_verified: true,
  phone_verified: false,
  status: 'verified',
}

describe('Restricted Live Test-Email Facility', () => {
  it('never exposes DEMO_TEST_EMAIL or any recipient allowlist in frontend src/ code', () => {
    const srcFiles = collectTsFiles(resolve(process.cwd(), 'src'))
    for (const file of srcFiles) {
      const contents = readFileSync(file, 'utf8')
      expect(contents).not.toContain('DEMO_TEST_EMAIL')
      expect(contents).not.toContain('RESEND_API_KEY')
    }
  })

  it('rejects unconfigured, invalid, or fictional DEMO_TEST_EMAIL domains', () => {
    expect(validateDemoTestEmail(undefined).ok).toBe(false)
    expect(validateDemoTestEmail('').ok).toBe(false)
    expect(validateDemoTestEmail('not-an-email').ok).toBe(false)
    expect(validateDemoTestEmail('fake@example.com').ok).toBe(false)
    expect(validateDemoTestEmail('fake@example.edu').ok).toBe(false)
    expect(validateDemoTestEmail('fake@demo.local').ok).toBe(false)
    expect(validateDemoTestEmail('presenter@am.amrita.edu')).toEqual({
      ok: true,
      email: 'presenter@am.amrita.edu',
    })
  })

  it('blocks any non-allowlisted recipient at the channel boundary', async () => {
    const sent: string[] = []
    const inner: NotificationChannel = {
      channel: 'email',
      providerName: 'fake-resend',
      isConfigured: () => true,
      async send(payload) {
        sent.push(payload.to)
        return { ok: true, providerName: 'fake-resend', messageId: 'id-1' }
      },
    }

    const guarded = createAllowlistedTestChannel(inner, 'presenter@am.amrita.edu')
    const blocked = await guarded.send({
      to: 'other.donor@am.amrita.edu',
      subject: 'Test',
      text: 'Body',
    })
    expect(blocked.ok).toBe(false)
    expect(sent).toHaveLength(0)

    const allowed = await guarded.send({
      to: 'presenter@am.amrita.edu',
      subject: 'Test',
      text: 'Body',
    })
    expect(allowed.ok).toBe(true)
    expect(sent).toEqual(['presenter@am.amrita.edu'])
  })

  it('sends ONLY to the verified, opted-in DEMO_TEST_EMAIL donor and excludes all other matching donors', async () => {
    const { store, request, testDeliveries } = createTestStore({
      request: VERIFIED_AB_POS_REQUEST,
      donors: [
        {
          id: 'donor-presenter',
          institutional_email: 'presenter@am.amrita.edu',
          email_verified_at: '2026-12-17T10:00:00Z',
          blood_group: 'AB+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-presenter',
        },
        {
          id: 'donor-other-1',
          institutional_email: 'other1@am.students.amrita.edu',
          email_verified_at: '2026-12-17T10:00:00Z',
          blood_group: 'AB+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-other-1',
        },
        {
          id: 'donor-other-2',
          institutional_email: 'other2@am.amrita.edu',
          email_verified_at: '2026-12-17T10:00:00Z',
          blood_group: 'AB+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-other-2',
        },
      ],
    })

    const sentPayloads: Array<{ to: string; subject: string; text: string }> = []
    const fakeResend: NotificationChannel = {
      channel: 'email',
      providerName: 'resend',
      isConfigured: () => true,
      async send(payload) {
        sentPayloads.push(payload)
        return { ok: true, providerName: 'resend', messageId: 'resend-msg-1' }
      },
    }

    const res = await processRestrictedTestNotification(store, fakeResend, {
      requestId: 'req-ab-001',
      demoTestEmail: 'presenter@am.amrita.edu',
      siteBaseUrl: 'https://lifeline.amrita.ac.in',
    })

    expect(res.matchedCount).toBe(1)
    expect(res.sentCount).toBe(1)
    expect(sentPayloads).toHaveLength(1)
    expect(sentPayloads[0].to).toBe('presenter@am.amrita.edu')
    expect(sentPayloads[0].subject).toBe('AMRITA LIFELINE | Blood Donation Request')
    expect(sentPayloads[0].text).toContain('AB+')
    // Regular request status remains untouched
    expect(request.status).toBe('verified')
    expect(testDeliveries.size).toBe(1)

    // Repeat click is deduplicated
    const second = await processRestrictedTestNotification(store, fakeResend, {
      requestId: 'req-ab-001',
      demoTestEmail: 'presenter@am.amrita.edu',
      siteBaseUrl: 'https://lifeline.amrita.ac.in',
    })
    expect(second.sentCount).toBe(0)
    expect(second.skippedCount).toBe(1)
    expect(sentPayloads).toHaveLength(1)
  })

  it('never bypasses donor verification, donor consent, or requester verification, and errors when Resend is unconfigured', async () => {
    const unconfiguredResend: NotificationChannel = {
      channel: 'email',
      providerName: 'resend',
      isConfigured: () => false,
      async send() {
        return { ok: false, providerName: 'resend', error: 'Unconfigured' }
      },
    }

    const { store: validStore } = createTestStore({
      request: VERIFIED_AB_POS_REQUEST,
      donors: [
        {
          id: 'donor-presenter',
          institutional_email: 'presenter@am.amrita.edu',
          email_verified_at: '2026-12-17T10:00:00Z',
          blood_group: 'AB+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-presenter',
        },
      ],
    })

    await expect(
      processRestrictedTestNotification(validStore, unconfiguredResend, {
        requestId: 'req-ab-001',
        demoTestEmail: 'presenter@am.amrita.edu',
        siteBaseUrl: 'https://lifeline.amrita.ac.in',
      }),
    ).rejects.toThrow(/Email provider is not configured/)

    // Donor unverified or missing consent must not match
    const { store: unverifiedDonorStore } = createTestStore({
      request: VERIFIED_AB_POS_REQUEST,
      donors: [
        {
          id: 'donor-presenter',
          institutional_email: 'presenter@am.amrita.edu',
          email_verified_at: null,
          blood_group: 'AB+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-presenter',
        },
      ],
    })

    const sent: string[] = []
    const okChannel: NotificationChannel = {
      channel: 'email',
      providerName: 'resend',
      isConfigured: () => true,
      async send(payload) {
        sent.push(payload.to)
        return { ok: true, providerName: 'resend', messageId: 'id-1' }
      },
    }

    const donorNotVerifiedRes = await processRestrictedTestNotification(
      unverifiedDonorStore,
      okChannel,
      {
        requestId: 'req-ab-001',
        demoTestEmail: 'presenter@am.amrita.edu',
        siteBaseUrl: 'https://lifeline.amrita.ac.in',
      },
    )
    expect(donorNotVerifiedRes.outcome).toBe('no_matching_donors')
    expect(sent).toHaveLength(0)

    // Unverified requester must be blocked
    const { store: unverifiedReqStore } = createTestStore({
      request: {
        ...VERIFIED_AB_POS_REQUEST,
        contact_verified: false,
        email_verified: false,
        phone_verified: false,
        status: 'pending_verification',
      },
      donors: [
        {
          id: 'donor-presenter',
          institutional_email: 'presenter@am.amrita.edu',
          email_verified_at: '2026-12-17T10:00:00Z',
          blood_group: 'AB+',
          notification_consent: true,
          notification_opt_out_at: null,
          unsubscribe_token: 'tok-presenter',
        },
      ],
    })

    const reqNotVerifiedRes = await processRestrictedTestNotification(
      unverifiedReqStore,
      okChannel,
      {
        requestId: 'req-ab-001',
        demoTestEmail: 'presenter@am.amrita.edu',
        siteBaseUrl: 'https://lifeline.amrita.ac.in',
      },
    )
    expect(reqNotVerifiedRes.outcome).toBe('not_verified')
    expect(sent).toHaveLength(0)
  })
})
