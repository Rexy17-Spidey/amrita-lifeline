import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEmailProvider } from '../_shared/emailProvider.ts'
import {
  consumeRateLimit,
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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODE_EXPIRY_MS = 15 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000
const MAX_SENDS = 5
const MAX_ATTEMPTS = 5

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
  const ipLimit = await consumeRateLimit(rateStore, `req_verify_ip:${ipHash}`, 20, 900)
  if (!ipLimit.allowed) {
    return jsonResponse(
      {
        sent: false,
        verified: false,
        message: `Too many requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      },
      429,
    )
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'send' | 'confirm'
    requestId?: string
    requesterEmail?: string
    code?: string
  }

  const requestId = (body.requestId ?? '').trim()
  if (!UUID_REGEX.test(requestId)) {
    return jsonResponse({ sent: false, verified: false, message: 'Invalid request reference.' }, 400)
  }

  if (body.action === 'send') {
    const email = (body.requesterEmail ?? '').trim().toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ sent: false, message: 'Valid requester email is required.' }, 400)
    }

    const { data: reqRow } = await adminClient
      .from('blood_requests')
      .select('id, requester_email, email_verified')
      .eq('id', requestId)
      .maybeSingle()

    if (!reqRow || reqRow.requester_email !== email || reqRow.email_verified) {
      return jsonResponse(
        { sent: false, message: 'Unable to initiate verification for this request.' },
        400,
      )
    }

    const { data: existingVer } = await adminClient
      .from('request_verifications')
      .select('send_count, last_sent_at, verified_at')
      .eq('request_id', requestId)
      .maybeSingle()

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

    const emailProvider = createEmailProvider({
      RESEND_API_KEY: Deno.env.get('RESEND_API_KEY'),
      RESEND_FROM_EMAIL: Deno.env.get('RESEND_FROM_EMAIL'),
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

    await adminClient.from('request_verifications').upsert({
      request_id: requestId,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempt_count: 0,
      send_count: existingVer ? (existingVer.send_count ?? 1) + 1 : 1,
      last_sent_at: nowIso,
      verified_at: null,
    })

    const sendRes = await emailProvider.send({
      to: email,
      subject: 'AMRITA LIFELINE | Request Contact Verification Code',
      text: [
        'Your Amrita Lifeline blood request email verification code is:',
        '',
        code,
        '',
        'This code expires in 15 minutes. Note: verifying your email confirms email ownership only; your phone number is not disclosed unless verified by a coordinator.',
      ].join('\n'),
    })

    if (!sendRes.ok) {
      return jsonResponse(
        { sent: false, message: sendRes.error || 'Unable to send verification email.' },
        200,
      )
    }

    return jsonResponse({
      sent: true,
      message: `A 6-digit verification code was sent to ${email}.`,
    })
  }

  if (body.action === 'confirm') {
    const code = (body.code ?? '').trim()
    if (!/^\d{6}$/.test(code)) {
      return jsonResponse(
        { verified: false, message: 'Please enter the 6-digit verification code.' },
        400,
      )
    }

    const { data: verRow } = await adminClient
      .from('request_verifications')
      .select('request_id, code_hash, expires_at, attempt_count, verified_at')
      .eq('request_id', requestId)
      .maybeSingle()

    if (!verRow || verRow.verified_at) {
      return jsonResponse(
        { verified: false, message: 'Verification request not found or already completed.' },
        400,
      )
    }

    if (verRow.attempt_count >= MAX_ATTEMPTS) {
      return jsonResponse(
        {
          verified: false,
          message: 'Too many incorrect attempts. Please contact a campus coordinator.',
        },
        429,
      )
    }

    if (new Date(verRow.expires_at).getTime() < Date.now()) {
      return jsonResponse(
        { verified: false, message: 'Verification code has expired.' },
        400,
      )
    }

    const candidateHash = await hmacSha256Hex(hmacSecret, `req:${requestId}:${code}`)
    const match = await timingSafeStringEqual(candidateHash, verRow.code_hash)
    if (!match) {
      await adminClient
        .from('request_verifications')
        .update({ attempt_count: verRow.attempt_count + 1 })
        .eq('request_id', requestId)

      return jsonResponse(
        { verified: false, message: 'Incorrect verification code. Please try again.' },
        400,
      )
    }

    const nowIso = new Date().toISOString()
    await adminClient
      .from('request_verifications')
      .update({ verified_at: nowIso })
      .eq('request_id', requestId)

    // Email OTP verifies email ownership ONLY — leaves phone_verified = false
    await adminClient
      .from('blood_requests')
      .update({
        contact_verified: true,
        contact_verified_at: nowIso,
        email_verified: true,
        email_verified_at: nowIso,
        verification_method: 'email_otp',
        status: 'verified',
      })
      .eq('id', requestId)
      .eq('status', 'pending_verification')

    return jsonResponse({
      verified: true,
      status: 'verified',
      message:
        'Your contact email has been verified. Note: your phone number remains private until phone verification by a coordinator.',
    })
  }

  return jsonResponse({ error: 'Invalid action.' }, 400)
})
