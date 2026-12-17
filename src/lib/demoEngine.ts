import type { NotificationChannel } from '../../supabase/functions/_shared/emailProvider.ts'
import {
  processBloodRequestNotifications,
  type EngineBloodRequest,
  type EngineMatchingDonor,
  type NotificationEngineResult,
  type NotificationStore,
} from '../../supabase/functions/_shared/notificationEngine.ts'
import type { BloodRequestRecord, DonorRecord } from '../types/database'

export interface DemoInboxMessage {
  id: string
  toLabel: string
  toEmail: string
  subject: string
  text: string
  createdAt: string
  requestId: string
  donorId: string
}

export interface DemoDeliverySlot {
  id: string
  requestId: string
  donorId: string
  channel: 'email' | 'sms' | 'whatsapp'
  status: 'pending' | 'sent' | 'failed' | 'skipped'
  attemptCount: number
  sentAt: string | null
}

export interface DemoState {
  active: boolean
  donors: DonorRecord[]
  requests: BloodRequestRecord[]
  deliveries: DemoDeliverySlot[]
  inbox: DemoInboxMessage[]
  lastRunResult: NotificationEngineResult | null
}

export const DEMO_DONOR_ID = 'demo-donor-001'
export const DEMO_REQUEST_ID = 'demo-request-001'

const DEMO_COORDINATOR_NOTICE =
  'Demo coordinator placeholder: lifeline-coordinator@am.amrita.edu'

export function createEmptyDemoState(): DemoState {
  return {
    active: false,
    donors: [],
    requests: [],
    deliveries: [],
    inbox: [],
    lastRunResult: null,
  }
}

export function createDemoDonorFixture(nowIso: string): DonorRecord {
  return {
    id: DEMO_DONOR_ID,
    full_name: 'Demo Donor',
    institutional_email: 'demo.donor@am.students.amrita.edu',
    email_verified_at: nowIso,
    phone: '+91 90000 00000',
    blood_group: 'AB+',
    department: 'School of Biotechnology',
    other_department: null,
    year_of_study: '3rd Year',
    roll_number: 'DEMO-BT-001',
    affiliation: 'Student',
    consent: true,
    notification_consent: true,
    notification_consent_at: nowIso,
    notification_opt_out_at: null,
    approval_status: 'approved',
    created_at: nowIso,
  }
}

export function createDemoRequestFixture(nowIso: string): BloodRequestRecord {
  return {
    id: DEMO_REQUEST_ID,
    requester_name: 'Demo Requester',
    requester_phone: '+91 90000 00001',
    requester_email: null,
    blood_group: 'AB+',
    units_required: 1,
    hospital_name: 'Demo General Hospital',
    hospital_location: 'Kollam',
    required_date: nowIso.slice(0, 10),
    additional_information: 'DEMO DATA — Simulated presentation request',
    contact_consent: true,
    contact_consent_at: nowIso,
    contact_verified: true,
    contact_verified_at: nowIso,
    email_verified: false,
    email_verified_at: null,
    phone_verified: true,
    phone_verified_at: nowIso,
    verification_method: 'coordinator',
    status: 'verified',
    created_at: nowIso,
  }
}

/**
 * Runs the isolated demonstration workflow without touching Supabase tables
 * or sending real emails through Resend.
 * Reuses `processBloodRequestNotifications` and `buildBloodRequestEmail` directly.
 */
export async function runIsolatedDemo(
  currentState: DemoState,
  siteBaseUrl = 'https://amrita-lifeline.demo.local',
): Promise<DemoState> {
  const nowIso = new Date().toISOString()

  const donors: DonorRecord[] =
    currentState.donors.length > 0
      ? currentState.donors.map((d) => ({ ...d }))
      : [createDemoDonorFixture(nowIso)]

  const requests: BloodRequestRecord[] =
    currentState.requests.length > 0
      ? currentState.requests.map((r) => ({ ...r }))
      : [createDemoRequestFixture(nowIso)]

  const deliveries: DemoDeliverySlot[] = currentState.deliveries.map((d) => ({ ...d }))
  const inbox: DemoInboxMessage[] = currentState.inbox.map((m) => ({ ...m }))

  let seq = deliveries.length + 1

  const demoStore: NotificationStore = {
    async getRequest(requestId) {
      const found = requests.find((r) => r.id === requestId)
      if (!found) return null
      const engineReq: EngineBloodRequest = {
        id: found.id,
        blood_group: found.blood_group,
        units_required: found.units_required,
        hospital_name: found.hospital_name,
        hospital_location: found.hospital_location,
        required_date: found.required_date,
        requester_phone: found.requester_phone,
        requester_email: found.requester_email,
        contact_consent: found.contact_consent,
        contact_verified: found.contact_verified,
        email_verified: found.email_verified,
        phone_verified: found.phone_verified,
        status: found.status,
      }
      return engineReq
    },

    async getSettings() {
      return {
        mode: 'automatic',
        coordinator_contact_notice: DEMO_COORDINATOR_NOTICE,
      }
    },

    async getOptedInExactMatchingDonors(bloodGroup) {
      return donors
        .filter(
          (d) =>
            d.blood_group === bloodGroup &&
            d.email_verified_at !== null &&
            d.notification_consent === true &&
            d.notification_opt_out_at === null,
        )
        .map(
          (d): EngineMatchingDonor => ({
            id: d.id,
            institutional_email: d.institutional_email,
            email_verified_at: d.email_verified_at,
            blood_group: d.blood_group,
            notification_consent: d.notification_consent,
            notification_opt_out_at: d.notification_opt_out_at,
            unsubscribe_token: 'demo-unsubscribe-token-placeholder',
          }),
        )
    },

    async claimDeliverySlot(requestId, donorId, channel) {
      const existing = deliveries.find(
        (slot) =>
          slot.requestId === requestId &&
          slot.donorId === donorId &&
          slot.channel === channel,
      )
      if (existing) {
        if (existing.status === 'sent' || existing.status === 'pending') {
          return { claimed: false, attemptCount: existing.attemptCount }
        }
        existing.status = 'pending'
        existing.attemptCount += 1
        return {
          claimed: true,
          deliveryId: existing.id,
          attemptCount: existing.attemptCount,
        }
      }

      const id = `demo-del-${seq++}`
      deliveries.push({
        id,
        requestId,
        donorId,
        channel,
        status: 'pending',
        attemptCount: 1,
        sentAt: null,
      })
      return { claimed: true, deliveryId: id, attemptCount: 1 }
    },

    async markDeliverySent(deliveryId) {
      const slot = deliveries.find((d) => d.id === deliveryId)
      if (slot) {
        slot.status = 'sent'
        slot.sentAt = new Date().toISOString()
      }
    },

    async markDeliveryFailed(deliveryId) {
      const slot = deliveries.find((d) => d.id === deliveryId)
      if (slot) {
        slot.status = 'failed'
      }
    },

    async markRequestNotificationsSent(requestId) {
      const req = requests.find((r) => r.id === requestId)
      if (req && req.status === 'verified') {
        req.status = 'notifications_sent'
      }
    },
  }

  // Simulated local demo channel: captures message into demo inbox without calling Resend
  const simulatedDemoChannel: NotificationChannel = {
    channel: 'email',
    providerName: 'demo-simulated-inbox',
    isConfigured: () => true,
    async send(payload) {
      const matchedDonor = donors.find((d) => d.institutional_email === payload.to)
      inbox.push({
        id: `demo-msg-${inbox.length + 1}`,
        toLabel: matchedDonor ? matchedDonor.full_name : 'Demo Donor',
        toEmail: payload.to,
        subject: payload.subject,
        text: payload.text,
        createdAt: new Date().toISOString(),
        requestId: DEMO_REQUEST_ID,
        donorId: matchedDonor?.id ?? DEMO_DONOR_ID,
      })
      return {
        ok: true,
        providerName: 'demo-simulated-inbox',
        messageId: `demo-msg-${inbox.length}`,
      }
    },
  }

  const lastRunResult = await processBloodRequestNotifications(
    demoStore,
    simulatedDemoChannel,
    {
      requestId: DEMO_REQUEST_ID,
      source: 'webhook',
      siteBaseUrl,
    },
  )

  return {
    active: true,
    donors,
    requests,
    deliveries,
    inbox,
    lastRunResult,
  }
}
