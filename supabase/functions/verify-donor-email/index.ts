import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEmailProvider } from '../_shared/emailProvider.ts'
import {
  consumeRateLimit,
  generateSixDigitCode,
  getHashedClientIp,
  hmacSha256Hex,
  isConfirmedInstitutionalEmail,
  parseAllowedInstitutionalDomains,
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
  const allowedDomains = parseAllowedInstitutionalDomains(
    Deno.env.get('ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS'),
  )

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
  const ipLimit = await consumeRateLimit(rateStore, `donor_verify_ip:${ipHash}`, 20, 900)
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
    donorId?: string
    institutionalEmail?: string
    code?: string
  }

  const donorId = (body.donorId ?? '').trim()
  if (!UUID_REGEX.test(donorId)) {
    return jsonResponse({ sent: false, verified: false, message: 'Invalid donor reference.' }, 400)
  }

  if (body.action === 'send') {
    const email = (body.institutionalEmail ?? '').trim().toLowerCase()
    if (!isConfirmedInstitutionalEmail(email, allowedDomains)) {
      return jsonResponse(
        {
          sent: false,
          message: `Only confirmed Amrita institutional email domains (${allowedDomains.join(', ')}) can be verified for automated alerts.`,
        },
        400,
      )
    }

    const { data: donorRow } = await adminClient
      .from('donors')
      .select('id, institutional_email, email_verified_at')
      .eq('id', donorId)
      .maybeSingle()

    if (!donorRow || donorRow.institutional_email !== email || donorRow.email_verified_at) {
      return jsonResponse(
        { sent: false, message: 'Unable to initiate email verification for this registration.' },
        400,
      )
    }

    const { data: existingVer } = await adminClient
      .from('donor_email_verifications')
      .select('send_count, last_sent_at, verified_at')
      .eq('donor_id', donorId)
      .maybeSingle()

    if (existingVer?.verified_at) {
      return jsonResponse({ sent: false, message: 'Institutional email is already verified.' }, 400)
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
          {
            sent: false,
            message: `Please wait ${wait} seconds before requesting another verification code.`,
          },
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
            'Email verification provider is not configured on the server. Automated alerts require verified institutional emails.',
        },
        200,
      )
    }

    const code = generateSixDigitCode()
    const codeHash = await hmacSha256Hex(hmacSecret, `donor:${donorId}:${code}`)
    const nowIso = new Date().toISOString()
    const expiresAt = new Date(Date.now() + CODE_EXPIRY_MS).toISOString()

    await adminClient.from('donor_email_verifications').upsert({
      donor_id: donorId,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempt_count: 0,
      send_count: existingVer ? (existingVer.send_count ?? 1) + 1 : 1,
      last_sent_at: nowIso,
      verified_at: null,
    })

    const sendRes = await emailProvider.send({
      to: email,
      subject: 'AMRITA LIFELINE | Donor Institutional Email Verification',
      text: [
        'Your Amrita Lifeline institutional email verification code is:',
        '',
        code,
        '',
        'This code expires in 15 minutes. Unverified email addresses are not included in automated donor alerts.',
        'If you did not submit a donor registration, please ignore this email.',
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
      .from('donor_email_verifications')
      .select('donor_id, code_hash, expires_at, attempt_count, verified_at')
      .eq('donor_id', donorId)
      .maybeSingle()

    if (!verRow || verRow.verified_at) {
      return jsonResponse(
        { verified: false, message: 'Verification record not found or already completed.' },
        400,
      )
    }

    if (verRow.attempt_count >= MAX_ATTEMPTS) {
      return jsonResponse(
        {
          verified: false,
          message: 'Too many incorrect attempts. Please request a new code or contact a coordinator.',
        },
        429,
      )
    }

    if (new Date(verRow.expires_at).getTime() < Date.now()) {
      return jsonResponse(
        { verified: false, message: 'Verification code has expired. Please request a new code.' },
        400,
      )
    }

    const candidateHash = await hmacSha256Hex(hmacSecret, `donor:${donorId}:${code}`)
    const match = await timingSafeStringEqual(candidateHash, verRow.code_hash)
    if (!match) {
      await adminClient
        .from('donor_email_verifications')
        .update({ attempt_count: verRow.attempt_count + 1 })
        .eq('donor_id', donorId)

      return jsonResponse(
        { verified: false, message: 'Incorrect verification code. Please try again.' },
        400,
      )
    }

    const nowIso = new Date().toISOString()
    await adminClient
      .from('donor_email_verifications')
      .update({ verified_at: nowIso })
      .eq('donor_id', donorId)

    await adminClient
      .from('donors')
      .update({ email_verified_at: nowIso })
      .eq('id', donorId)

    return jsonResponse({
      verified: true,
      message: 'Your institutional email has been verified.',
    })
  }

  return jsonResponse({ error: 'Invalid action.' }, 400)
})
