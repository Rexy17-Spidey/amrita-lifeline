import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEmailProvider } from '../_shared/emailProvider.ts'
import {
  createEdgeHandler,
  jsonResponse,
  logEvent,
  readJsonObject,
} from '../_shared/http.ts'
import {
  processBloodRequestNotifications,
  type DispatchSource,
  type EngineBloodRequest,
  type EngineMatchingDonor,
  type EngineSettings,
  type NotificationStore,
} from '../_shared/notificationEngine.ts'
import { timingSafeStringEqual } from '../_shared/security.ts'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(createEdgeHandler('notify-matching-donors', async (req: Request) => {
    const response = await (async (): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok')

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim()
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
  const webhookSecret = (Deno.env.get('WEBHOOK_SECRET') ?? '').trim()
  const siteBaseUrl = (Deno.env.get('PUBLIC_SITE_URL') ?? 'https://amrita-lifeline.vercel.app').trim()

  if (!supabaseUrl || !serviceRoleKey) {
    logEvent('notify-matching-donors', 'configuration_error', { code: 'missing_supabase_config' })
    return jsonResponse({ error: 'Server configuration is incomplete.' }, 500)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const rawBody = await readJsonObject(req)
  if (!rawBody) {
    return jsonResponse({ error: 'Invalid or oversized JSON request body.' }, 400)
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
      logEvent('notify-matching-donors', 'authentication_failed', {
        operation: 'coordinator_dispatch',
        code: 'missing_token',
      })
      return jsonResponse({ error: 'Authorisation required.' }, 401)
    }

    const {
      data: { user },
      error: userError,
    } = await adminClient.auth.getUser(jwt)

    if (userError || !user) {
      logEvent('notify-matching-donors', 'authentication_failed', {
        operation: 'coordinator_dispatch',
        code: 'invalid_token',
      })
      return jsonResponse({ error: 'Invalid coordinator session.' }, 401)
    }

    const { data: coord, error: coordinatorError } = await adminClient
      .from('coordinators')
      .select('user_id')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .maybeSingle()

    if (coordinatorError) throw new Error('Coordinator access lookup failed.')
    if (!coord) {
      logEvent('notify-matching-donors', 'authorization_failed', {
        operation: 'coordinator_dispatch',
        code: 'inactive_or_missing_membership',
      })
      return jsonResponse({ error: 'Forbidden: coordinator access required.' }, 403)
    }
  }

  const record = rawBody.record
  const nestedRequestId =
    record && typeof record === 'object' && !Array.isArray(record) && 'id' in record
      ? record.id
      : undefined
  const requestId =
    (typeof rawBody.requestId === 'string' ? rawBody.requestId : '') ||
    (typeof nestedRequestId === 'string' ? nestedRequestId : '')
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
      const { data, error } = await adminClient.rpc('claim_notification_delivery', {
        p_request_id: reqId,
        p_donor_id: donorId,
        p_channel: ch,
      })
      if (error) throw new Error('Notification delivery claim failed.')

      const claim = Array.isArray(data) ? data[0] : null
      if (!claim || typeof claim.delivery_id !== 'string') {
        return { claimed: false, attemptCount: 0 }
      }
      return {
        claimed: true,
        deliveryId: claim.delivery_id,
        attemptCount: Number(claim.attempt_count),
      }
    },

    async markDeliverySent(deliveryId, providerName, messageId) {
      const { error } = await adminClient
        .from('notification_deliveries')
        .update({
          status: 'sent',
          provider_name: providerName,
          provider_message_id: messageId ?? null,
          error_message: null,
          sent_at: new Date().toISOString(),
        })
        .eq('id', deliveryId)
      if (error) throw new Error('Notification delivery success could not be recorded.')
    },

    async markDeliveryFailed(deliveryId, providerName, errorMessage) {
      const { error } = await adminClient
        .from('notification_deliveries')
        .update({
          status: 'failed',
          provider_name: providerName,
          error_message: errorMessage,
        })
        .eq('id', deliveryId)
      if (error) throw new Error('Notification delivery failure could not be recorded.')
    },

    async markRequestNotificationsSent(reqId) {
      const { error } = await adminClient
        .from('blood_requests')
        .update({ status: 'notifications_sent' })
        .eq('id', reqId)
        .eq('status', 'verified')
      if (error) throw new Error('Request notification status could not be updated.')
    },
  }

  const emailProvider = createEmailProvider({
    RESEND_API_KEY: Deno.env.get('RESEND_API_KEY'),
    RESEND_FROM_EMAIL: Deno.env.get('RESEND_FROM_EMAIL'),
    RESEND_REPLY_TO: Deno.env.get('RESEND_REPLY_TO'),
  })

  try {
    const result = await processBloodRequestNotifications(store, emailProvider, {
      requestId,
      source,
      siteBaseUrl,
    })
    logEvent('notify-matching-donors', 'dispatch_completed', {
      operation: source,
      outcome: result.outcome,
      count: result.sentCount,
    })
    return jsonResponse(result, 200)
  } catch {
    logEvent('notify-matching-donors', 'dispatch_failed', { code: 'internal_error' })
    return jsonResponse({ error: 'Notification dispatch failed.' }, 500)
  }
    })()
    return response
  }, {
    publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL'),
    allowedOrigins: Deno.env.get('ALLOWED_ORIGINS'),
  }))
