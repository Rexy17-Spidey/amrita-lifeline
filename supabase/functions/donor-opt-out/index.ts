import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEmailProvider } from '../_shared/emailProvider.ts'
import {
  consumeRateLimit,
  generateHexToken,
  generateSixDigitCode,
  getHashedClientIp,
  hmacSha256Hex,
  timingSafeStringEqual,
  type RateLimitStore,
} from '../_shared/security.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const HEX_TOKEN_REGEX = /^[0-9a-f]{64}$/i
const CODE_EXPIRY_MS = 15 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000
const MAX_SENDS = 5
const MAX_ATTEMPTS = 5

const GENERIC_OTP_SENT_MSG =
  'If an active registration with alert consent matches that email, a 6-digit opt-out confirmation code has been sent.'

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const hmacSecret = Deno.env.get('OTP_HMAC_SECRET') || serviceRoleKey
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server Supabase configuration is incomplete.' }, 500)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const rateStore: RateLimitStore = {
    async getBucket(bucketKey) {
      const { data } = await adminClient
        .from('rate_limits')
        .select('hit_count, window_started_at')
        .eq('bucket_key', bucketKey)
        .maybeSingle()
      return data as { hit_count: number; window_started_at: string } | null
    },
    async upsertBucket(bucketKey, hitCount, windowStartedAt) {
      await adminClient.from('rate_limits').upsert({
        bucket_key: bucketKey,
        hit_count: hitCount,
        window_started_at: windowStartedAt,
      })
    },
  }

  const ipHash = await getHashedClientIp(req)
  const ipLimit = await consumeRateLimit(rateStore, `optout_ip:${ipHash}`, 15, 900)
  if (!ipLimit.allowed) {
    return jsonResponse(
      {
        ok: false,
        message: `Too many requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      },
      429,
    )
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'token' | 'request_code' | 'confirm_code'
    token?: string
    email?: string
    code?: string
  }

  // 1. Unpredictable 256-bit email link token opt-out
  if (body.action === 'token') {
    const token = (body.token ?? '').trim().toLowerCase()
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

    return jsonResponse({
      ok: true,
      message: 'You have been unsubscribed from automated blood request notifications.',
    })
  }

  // 2. Contact-based opt-out step A: require email inbox ownership via OTP without enumerating users
  if (body.action === 'request_code') {
    const email = (body.email ?? '').trim().toLowerCase()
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
    const { data: matchingDonor } = await adminClient
      .from('donors')
      .select('id')
      .eq('institutional_email', email)
      .eq('notification_consent', true)
      .is('notification_opt_out_at', null)
      .limit(1)
      .maybeSingle()

    if (!matchingDonor) {
      return jsonResponse({ ok: true, message: GENERIC_OTP_SENT_MSG }, 200)
    }

    const { data: existingVer } = await adminClient
      .from('opt_out_verifications')
      .select('send_count, last_sent_at')
      .eq('email_key', emailKey)
      .maybeSingle()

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

    await adminClient.from('opt_out_verifications').upsert({
      email_key: emailKey,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempt_count: 0,
      send_count: existingVer ? (existingVer.send_count ?? 1) + 1 : 1,
      last_sent_at: nowIso,
    })

    await emailProvider.send({
      to: email,
      subject: 'AMRITA LIFELINE | Opt-Out Verification Code',
      text: [
        'Use the verification code below to withdraw your consent for automated Amrita Lifeline blood request alerts:',
        '',
        code,
        '',
        'This code expires in 15 minutes. If you did not request this, you can safely ignore this email.',
      ].join('\n'),
    })

    return jsonResponse({ ok: true, message: GENERIC_OTP_SENT_MSG }, 200)
  }

  // 3. Contact-based opt-out step B: confirm OTP before mutating donor consent
  if (body.action === 'confirm_code') {
    const email = (body.email ?? '').trim().toLowerCase()
    const code = (body.code ?? '').trim()

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) {
      return jsonResponse(
        { ok: false, message: 'Invalid email or 6-digit confirmation code.' },
        400,
      )
    }

    const emailKey = await hmacSha256Hex(hmacSecret, `optout_key:${email}`)
    const { data: verRow } = await adminClient
      .from('opt_out_verifications')
      .select('code_hash, expires_at, attempt_count')
      .eq('email_key', emailKey)
      .maybeSingle()

    if (!verRow) {
      return jsonResponse(
        { ok: false, message: 'Invalid or expired opt-out confirmation code.' },
        400,
      )
    }

    if (verRow.attempt_count >= MAX_ATTEMPTS) {
      return jsonResponse(
        { ok: false, message: 'Too many incorrect attempts. Please request a new code.' },
        429,
      )
    }

    if (new Date(verRow.expires_at).getTime() < Date.now()) {
      return jsonResponse(
        { ok: false, message: 'Confirmation code has expired. Please request a new one.' },
        400,
      )
    }

    const candidateHash = await hmacSha256Hex(hmacSecret, `optout_otp:${email}:${code}`)
    const match = await timingSafeStringEqual(candidateHash, verRow.code_hash)
    if (!match) {
      await adminClient
        .from('opt_out_verifications')
        .update({ attempt_count: verRow.attempt_count + 1 })
        .eq('email_key', emailKey)

      return jsonResponse(
        { ok: false, message: 'Incorrect confirmation code. Please try again.' },
        400,
      )
    }

    const nowIso = new Date().toISOString()
    await adminClient
      .from('donors')
      .update({
        notification_consent: false,
        notification_opt_out_at: nowIso,
        unsubscribe_token: generateHexToken(32),
      })
      .eq('institutional_email', email)

    await adminClient.from('opt_out_verifications').delete().eq('email_key', emailKey)

    return jsonResponse({
      ok: true,
      message: 'Automated blood request notification consent has been withdrawn.',
    })
  }

  return jsonResponse({ error: 'Invalid action.' }, 400)
})
