import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEmailProvider } from '../_shared/emailProvider.ts'
import {
  processBloodRequestNotifications,
  type DispatchSource,
  type EngineBloodRequest,
  type EngineMatchingDonor,
  type EngineSettings,
  type NotificationStore,
} from '../_shared/notificationEngine.ts'
import { timingSafeStringEqual } from '../_shared/security.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const webhookSecret = Deno.env.get('WEBHOOK_SECRET') ?? ''
  const siteBaseUrl = Deno.env.get('PUBLIC_SITE_URL') ?? 'http://localhost:5173'

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server Supabase configuration is incomplete.' }, 500)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const rawBody = (await req.json().catch(() => ({}))) as {
    requestId?: string
    source?: DispatchSource
    record?: { id?: string }
  }

  const incomingSecret = req.headers.get('x-webhook-secret') ?? ''
  const isWebhook =
    webhookSecret.length >= 16 &&
    incomingSecret.length > 0 &&
    (await timingSafeStringEqual(incomingSecret, webhookSecret))

  let source: DispatchSource = 'coordinator'
  if (isWebhook) {
    source = 'webhook'
  } else {
    const authHeader = req.headers.get('Authorization') ?? ''
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim()
    if (!jwt) {
      return jsonResponse({ error: 'Authorisation required.' }, 401)
    }

    const {
      data: { user },
      error: userError,
    } = await adminClient.auth.getUser(jwt)

    if (userError || !user) {
      return jsonResponse({ error: 'Invalid coordinator session.' }, 401)
    }

    const { data: coord } = await adminClient
      .from('coordinators')
      .select('user_id')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .maybeSingle()

    if (!coord) {
      return jsonResponse({ error: 'Forbidden: coordinator access required.' }, 403)
    }
  }

  const requestId = (rawBody.requestId ?? rawBody.record?.id ?? '').trim()
  if (!UUID_REGEX.test(requestId)) {
    return jsonResponse({ error: 'Invalid or missing requestId.' }, 400)
  }

  const store: NotificationStore = {
    async getRequest(id) {
      const { data, error } = await adminClient
        .from('blood_requests')
        .select(
          'id, blood_group, units_required, hospital_name, hospital_location, required_date, requester_phone, requester_email, contact_consent, contact_verified, email_verified, phone_verified, status',
        )
        .eq('id', id)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data as EngineBloodRequest | null
    },

    async getSettings() {
      const { data, error } = await adminClient
        .from('notification_settings')
        .select('mode, coordinator_contact_notice')
        .eq('id', 1)
        .single()
      if (error || !data) throw new Error(error?.message || 'Missing notification settings.')
      return data as EngineSettings
    },

    async getOptedInExactMatchingDonors(bloodGroup) {
      const { data, error } = await adminClient
        .from('donors')
        .select(
          'id, institutional_email, email_verified_at, blood_group, notification_consent, notification_opt_out_at, unsubscribe_token',
        )
        .eq('blood_group', bloodGroup)
        .not('email_verified_at', 'is', null)
        .eq('notification_consent', true)
        .is('notification_opt_out_at', null)

      if (error) throw new Error(error.message)
      return (data ?? []) as EngineMatchingDonor[]
    },

    async claimDeliverySlot(reqId, donorId, ch) {
      // Attempt atomic initial insert first (UNIQUE (request_id, donor_id, channel) guards races)
      const { data: inserted, error: insertErr } = await adminClient
        .from('notification_deliveries')
        .insert({
          request_id: reqId,
          donor_id: donorId,
          channel: ch,
          status: 'pending',
          attempt_count: 1,
        })
        .select('id, attempt_count')
        .single()

      if (!insertErr && inserted) {
        return {
          claimed: true,
          deliveryId: inserted.id as string,
          attemptCount: inserted.attempt_count as number,
        }
      }

      // Row already exists — only allow atomic retry if status is 'failed'
      const { data: existing } = await adminClient
        .from('notification_deliveries')
        .select('id, status, attempt_count')
        .eq('request_id', reqId)
        .eq('donor_id', donorId)
        .eq('channel', ch)
        .maybeSingle()

      if (!existing || existing.status !== 'failed') {
        return { claimed: false, attemptCount: existing?.attempt_count ?? 1 }
      }

      const nextAttempt = (existing.attempt_count ?? 1) + 1
      const { data: claimedRetry } = await adminClient
        .from('notification_deliveries')
        .update({
          status: 'pending',
          attempt_count: nextAttempt,
          error_message: null,
        })
        .eq('id', existing.id)
        .eq('status', 'failed')
        .select('id')
        .maybeSingle()

      if (!claimedRetry) {
        return { claimed: false, attemptCount: existing.attempt_count }
      }

      return {
        claimed: true,
        deliveryId: existing.id as string,
        attemptCount: nextAttempt,
      }
    },

    async markDeliverySent(deliveryId, providerName, messageId) {
      await adminClient
        .from('notification_deliveries')
        .update({
          status: 'sent',
          provider_name: providerName,
          provider_message_id: messageId ?? null,
          error_message: null,
          sent_at: new Date().toISOString(),
        })
        .eq('id', deliveryId)
    },

    async markDeliveryFailed(deliveryId, providerName, errorMessage) {
      await adminClient
        .from('notification_deliveries')
        .update({
          status: 'failed',
          provider_name: providerName,
          error_message: errorMessage,
        })
        .eq('id', deliveryId)
    },

    async markRequestNotificationsSent(reqId) {
      await adminClient
        .from('blood_requests')
        .update({ status: 'notifications_sent' })
        .eq('id', reqId)
        .eq('status', 'verified')
    },
  }

  const emailProvider = createEmailProvider({
    RESEND_API_KEY: Deno.env.get('RESEND_API_KEY'),
    RESEND_FROM_EMAIL: Deno.env.get('RESEND_FROM_EMAIL'),
  })

  try {
    const result = await processBloodRequestNotifications(store, emailProvider, {
      requestId,
      source,
      siteBaseUrl,
    })
    return jsonResponse(result, 200)
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Notification dispatch failed.' },
      500,
    )
  }
})
