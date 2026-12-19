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
  generateHexToken,
  generateSixDigitCode,
  getHashedClientIp,
  hmacSha256Hex,
  type RateLimitStore,
} from '../_shared/security.ts'

const HEX_TOKEN_REGEX = /^[0-9a-f]{64}$/i
const CODE_EXPIRY_MS = 15 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000
const MAX_SENDS = 5
const GENERIC_OTP_SENT_MSG =
  'If an active registration with alert consent matches that email, a 6-digit opt-out confirmation code has been sent.'

Deno.serve(createEdgeHandler('donor-opt-out', async (req: Request) => {
    const response = await (async (): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok')
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim()
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
  const hmacSecret = (Deno.env.get('OTP_HMAC_SECRET') ?? '').trim()
  if (!supabaseUrl || !serviceRoleKey || !hmacSecret) {
    logEvent('donor-opt-out', 'configuration_error', { code: 'missing_required_secret' })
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
  const ipLimit = await consumeRateLimit(rateStore, `optout_ip:${ipHash}`, 15, 900)
  if (!ipLimit.allowed) {
    logEvent('donor-opt-out', 'rate_limit_rejected', {
      operation: 'ip_limit',
      outcome: 'rejected',
    })
    return jsonResponse(
      {
        ok: false,
        message: `Too many requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      },
      429,
    )
  }

  const body = await readJsonObject(req)
  if (!body) {
    return jsonResponse({ error: 'Invalid or oversized JSON request body.' }, 400)
  }

  // 1. Unpredictable 256-bit email link token opt-out
  if (body.action === 'token') {
    const token = typeof body.token === 'string' ? body.token.trim().toLowerCase() : ''
    if (!HEX_TOKEN_REGEX.test(token)) {
      return jsonResponse(
        { ok: false, message: 'This opt-out link is invalid or has expired.' },
        400,
      )
    }

    const nowIso = new Date().toISOString()
    const rotatedToken = generateHexToken(32)
    const { data, error } = await adminClient
      .from('donors')
      .update({
        notification_consent: false,
        notification_opt_out_at: nowIso,
        unsubscribe_token: rotatedToken,
      })
      .eq('unsubscribe_token', token)
      .select('id')
      .maybeSingle()

    if (error || !data) {
      return jsonResponse(
        { ok: false, message: 'This opt-out link is invalid or has already been used.' },
        400,
      )
    }

    logEvent('donor-opt-out', 'consent_withdrawn', {
      operation: 'unsubscribe_token',
      outcome: 'success',
    })
    return jsonResponse({
      ok: true,
      message: 'You have been unsubscribed from automated blood request notifications.',
    })
  }

  // 2. Contact-based opt-out step A: require email inbox ownership via OTP without enumerating users
  if (body.action === 'request_code') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse(
        { ok: false, message: 'Please enter a valid institutional email address.' },
        400,
      )
    }

    const emailKey = await hmacSha256Hex(hmacSecret, `optout_key:${email}`)
    const targetLimit = await consumeRateLimit(rateStore, `optout_email:${emailKey}`, 5, 3600)
    if (!targetLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          message: `Too many requests for this email. Please wait ${targetLimit.retryAfterSeconds} seconds.`,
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
          ok: false,
          message:
            'Email verification provider is not configured on the server. Please contact a campus coordinator to withdraw alerts.',
        },
        200,
      )
    }

    // Check donor existence silently; never leak whether email is registered
    const { data: matchingDonor, error: donorLookupError } = await adminClient
      .from('donors')
      .select('id')
      .eq('institutional_email', email)
      .eq('notification_consent', true)
      .is('notification_opt_out_at', null)
      .limit(1)
      .maybeSingle()
    if (donorLookupError) throw new Error('Opt-out donor lookup failed.')

    if (!matchingDonor) {
      return jsonResponse({ ok: true, message: GENERIC_OTP_SENT_MSG }, 200)
    }

    const cooldownLimit = await consumeRateLimit(
      rateStore,
      `optout_cooldown:${emailKey}`,
      1,
      RESEND_COOLDOWN_MS / 1000,
    )
    if (!cooldownLimit.allowed) {
      return jsonResponse({ ok: true, message: GENERIC_OTP_SENT_MSG }, 200)
    }

    const { data: existingVer, error: verificationError } = await adminClient
      .from('opt_out_verifications')
      .select('send_count, last_sent_at')
      .eq('email_key', emailKey)
      .maybeSingle()
    if (verificationError) throw new Error('Opt-out verification lookup failed.')

    if (existingVer) {
      const elapsed = Date.now() - new Date(existingVer.last_sent_at).getTime()
      if ((existingVer.send_count ?? 0) >= MAX_SENDS || elapsed < RESEND_COOLDOWN_MS) {
        return jsonResponse({ ok: true, message: GENERIC_OTP_SENT_MSG }, 200)
      }
    }

    const code = generateSixDigitCode()
    const codeHash = await hmacSha256Hex(hmacSecret, `optout_otp:${email}:${code}`)
    const nowIso = new Date().toISOString()
    const expiresAt = new Date(Date.now() + CODE_EXPIRY_MS).toISOString()
    const nextSendCount = existingVer ? (existingVer.send_count ?? 1) + 1 : 1

    const { error: saveVerificationError } = await adminClient.from('opt_out_verifications').upsert({
      email_key: emailKey,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempt_count: 0,
      send_count: nextSendCount,
      last_sent_at: nowIso,
    })
    if (saveVerificationError) throw new Error('Opt-out verification state could not be saved.')

    const rendered = buildVerificationCodeEmail('opt_out', code)
    const sendResult = await emailProvider.send({
      to: email,
      ...rendered,
      idempotencyKey: `opt-out-verification:${emailKey}:${nextSendCount}`,
    })
    if (!sendResult.ok) {
      logEvent('donor-opt-out', 'email_delivery_failed', {
        operation: 'send_code',
        code: sendResult.errorCode ?? 'provider_error',
      })
    } else {
      logEvent('donor-opt-out', 'email_delivery_succeeded', {
        operation: 'send_code',
        outcome: 'sent',
      })
    }

    return jsonResponse({ ok: true, message: GENERIC_OTP_SENT_MSG }, 200)
  }

  // 3. Contact-based opt-out step B: confirm OTP before mutating donor consent
  if (body.action === 'confirm_code') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const code = typeof body.code === 'string' ? body.code.trim() : ''

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) {
      return jsonResponse(
        { ok: false, message: 'Invalid email or 6-digit confirmation code.' },
        400,
      )
    }

    const emailKey = await hmacSha256Hex(hmacSecret, `optout_key:${email}`)
    const candidateHash = await hmacSha256Hex(hmacSecret, `optout_otp:${email}:${code}`)
    const { data: confirmationStatus, error: confirmationError } = await adminClient.rpc(
      'confirm_donor_opt_out',
      {
        p_email_key: emailKey,
        p_email: email,
        p_candidate_hash: candidateHash,
      },
    )
    if (confirmationError) throw new Error('Opt-out confirmation could not be completed.')

    if (confirmationStatus === 'attempts_exceeded') {
      return jsonResponse(
        { ok: false, message: 'Too many incorrect attempts. Please request a new code.' },
        429,
      )
    }
    if (confirmationStatus === 'expired') {
      return jsonResponse(
        { ok: false, message: 'Confirmation code has expired. Please request a new one.' },
        400,
      )
    }
    if (confirmationStatus === 'incorrect') {
      logEvent('donor-opt-out', 'verification_failed', {
        operation: 'confirm_code',
        outcome: 'incorrect_code',
      })
      return jsonResponse(
        { ok: false, message: 'Incorrect confirmation code. Please try again.' },
        400,
      )
    }
    if (confirmationStatus !== 'opt_out_complete') {
      return jsonResponse(
        { ok: false, message: 'Invalid or expired opt-out confirmation code.' },
        400,
      )
    }

    logEvent('donor-opt-out', 'consent_withdrawn', {
      operation: 'email_otp',
      outcome: 'success',
    })
    return jsonResponse({
      ok: true,
      message: 'Automated blood request notification consent has been withdrawn.',
    })
  }

  return jsonResponse({ error: 'Invalid action.' }, 400)
    })()
    return response
  }, {
    publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL'),
    allowedOrigins: Deno.env.get('ALLOWED_ORIGINS'),
  }))
