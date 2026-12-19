import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEmailProvider } from '../_shared/emailProvider.ts'
import { buildVerificationCodeEmail } from '../_shared/emailTemplates.ts'
import {
  createEdgeHandler,
  jsonResponse,
  logEvent,
  readJsonObject,
} from '../_shared/http.ts'
import {
  consumeRateLimit,
  createRateLimitStore,
  generateSixDigitCode,
  getHashedClientIp,
  hmacSha256Hex,
  type RateLimitStore,
} from '../_shared/security.ts'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODE_EXPIRY_MS = 15 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000
const MAX_SENDS = 5
Deno.serve(createEdgeHandler('verify-request-contact', async (req: Request) => {
    const response = await (async (): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok')
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim()
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
  const hmacSecret = (Deno.env.get('OTP_HMAC_SECRET') ?? '').trim()
  if (!supabaseUrl || !serviceRoleKey || !hmacSecret) {
    logEvent('verify-request-contact', 'configuration_error', { code: 'missing_required_secret' })
    return jsonResponse({ error: 'Server configuration is incomplete.' }, 500)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  const rateStore: RateLimitStore = createRateLimitStore(
    (bucketKey, maxHits, windowSeconds) =>
      adminClient.rpc('consume_rate_limit', {
        p_bucket_key: bucketKey,
        p_max_hits: maxHits,
        p_window_seconds: windowSeconds,
      }),
  )

  const ipHash = await getHashedClientIp(req)
  const ipLimit = await consumeRateLimit(rateStore, `req_verify_ip:${ipHash}`, 20, 900)
  if (!ipLimit.allowed) {
    logEvent('verify-request-contact', 'rate_limit_rejected', {
      operation: 'ip_limit',
      outcome: 'rejected',
    })
    return jsonResponse(
      {
        sent: false,
        verified: false,
        message: `Too many requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      },
      429,
    )
  }

  const body = await readJsonObject(req)
  if (!body) {
    return jsonResponse({ error: 'Invalid or oversized JSON request body.' }, 400)
  }

  const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : ''
  if (!UUID_REGEX.test(requestId)) {
    return jsonResponse({ sent: false, verified: false, message: 'Invalid request reference.' }, 400)
  }

  if (body.action === 'send') {
    const email = typeof body.requesterEmail === 'string'
      ? body.requesterEmail.trim().toLowerCase()
      : ''
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ sent: false, message: 'Valid requester email is required.' }, 400)
    }

    const { data: reqRow, error: requestError } = await adminClient
      .from('blood_requests')
      .select('id, requester_email, email_verified')
      .eq('id', requestId)
      .maybeSingle()
    if (requestError) throw new Error('Request verification lookup failed.')

    if (!reqRow || reqRow.requester_email !== email || reqRow.email_verified) {
      return jsonResponse(
        { sent: false, message: 'Unable to initiate verification for this request.' },
        400,
      )
    }

    const { data: existingVer, error: verificationError } = await adminClient
      .from('request_verifications')
      .select('send_count, last_sent_at, verified_at')
      .eq('request_id', requestId)
      .maybeSingle()
    if (verificationError) throw new Error('Request verification state lookup failed.')

    if (existingVer?.verified_at) {
      return jsonResponse({ sent: false, message: 'Request email is already verified.' }, 400)
    }

    if (existingVer) {
      if ((existingVer.send_count ?? 0) >= MAX_SENDS) {
        return jsonResponse(
          {
            sent: false,
            message: 'Maximum verification code requests reached. Please contact a coordinator.',
          },
          429,
        )
      }
      const elapsed = Date.now() - new Date(existingVer.last_sent_at).getTime()
      if (elapsed < RESEND_COOLDOWN_MS) {
        const wait = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000)
        return jsonResponse(
          { sent: false, message: `Please wait ${wait} seconds before requesting another code.` },
          429,
        )
      }
    }

    const targetLimit = await consumeRateLimit(
      rateStore,
      `request_verify_target:${requestId}`,
      MAX_SENDS,
      3600,
    )
    if (!targetLimit.allowed) {
      return jsonResponse(
        {
          sent: false,
          message: `Maximum verification code requests reached. Please try again in ${targetLimit.retryAfterSeconds} seconds.`,
        },
        429,
      )
    }

    const cooldownLimit = await consumeRateLimit(
      rateStore,
      `request_verify_cooldown:${requestId}`,
      1,
      RESEND_COOLDOWN_MS / 1000,
    )
    if (!cooldownLimit.allowed) {
      return jsonResponse(
        {
          sent: false,
          message: `Please wait ${cooldownLimit.retryAfterSeconds} seconds before requesting another code.`,
        },
        429,
      )
    }

    const emailProvider = createEmailProvider({
      RESEND_API_KEY: Deno.env.get('RESEND_API_KEY'),
      RESEND_FROM_EMAIL: Deno.env.get('RESEND_FROM_EMAIL'),
      RESEND_REPLY_TO: Deno.env.get('RESEND_REPLY_TO'),
    })

    if (!emailProvider.isConfigured()) {
      return jsonResponse(
        {
          sent: false,
          message:
            'Email verification provider is not configured on the server. An authorised coordinator will verify your request directly.',
        },
        200,
      )
    }

    const code = generateSixDigitCode()
    const codeHash = await hmacSha256Hex(hmacSecret, `req:${requestId}:${code}`)
    const nowIso = new Date().toISOString()
    const expiresAt = new Date(Date.now() + CODE_EXPIRY_MS).toISOString()
    const nextSendCount = existingVer ? (existingVer.send_count ?? 1) + 1 : 1

    const { error: saveVerificationError } = await adminClient.from('request_verifications').upsert({
      request_id: requestId,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempt_count: 0,
      send_count: nextSendCount,
      last_sent_at: nowIso,
      verified_at: null,
    })
    if (saveVerificationError) throw new Error('Request verification state could not be saved.')

    const rendered = buildVerificationCodeEmail('request', code)
    const sendRes = await emailProvider.send({
      to: email,
      ...rendered,
      idempotencyKey: `request-verification:${requestId}:${nextSendCount}`,
    })

    if (!sendRes.ok) {
      logEvent('verify-request-contact', 'email_delivery_failed', {
        operation: 'send_code',
        code: sendRes.errorCode ?? 'provider_error',
      })
      return jsonResponse(
        { sent: false, message: 'Unable to send verification email. Please try again later.' },
        200,
      )
    }

    logEvent('verify-request-contact', 'email_delivery_succeeded', {
      operation: 'send_code',
      outcome: 'sent',
    })
    return jsonResponse({
      sent: true,
      message: `A 6-digit verification code was sent to ${email}.`,
    })
  }

  if (body.action === 'confirm') {
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    if (!/^\d{6}$/.test(code)) {
      return jsonResponse(
        { verified: false, message: 'Please enter the 6-digit verification code.' },
        400,
      )
    }

    const candidateHash = await hmacSha256Hex(hmacSecret, `req:${requestId}:${code}`)
    const { data: confirmationStatus, error: confirmationError } = await adminClient.rpc(
      'confirm_request_email_verification',
      { p_request_id: requestId, p_candidate_hash: candidateHash },
    )
    if (confirmationError) throw new Error('Request verification could not be completed.')

    if (confirmationStatus === 'incorrect') {
      logEvent('verify-request-contact', 'verification_failed', {
        operation: 'confirm_code',
        outcome: 'incorrect_code',
      })
      return jsonResponse(
        { verified: false, message: 'Incorrect verification code. Please try again.' },
        400,
      )
    }
    if (confirmationStatus === 'attempts_exceeded') {
      return jsonResponse(
        { verified: false, message: 'Too many incorrect attempts. Please contact a campus coordinator.' },
        429,
      )
    }
    if (confirmationStatus === 'expired') {
      return jsonResponse({ verified: false, message: 'Verification code has expired.' }, 400)
    }
    if (confirmationStatus !== 'verified') {
      return jsonResponse(
        { verified: false, message: 'Verification request not found, completed, or unavailable.' },
        400,
      )
    }

    logEvent('verify-request-contact', 'verification_succeeded', {
      operation: 'confirm_code',
      outcome: 'verified',
    })
    return jsonResponse({
      verified: true,
      status: 'verified',
      message:
        'Your contact email has been verified. Note: your phone number remains private until phone verification by a coordinator.',
    })
  }

  return jsonResponse({ error: 'Invalid action.' }, 400)
    })()
    return response
  }, {
    publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL'),
    allowedOrigins: Deno.env.get('ALLOWED_ORIGINS'),
  }))
