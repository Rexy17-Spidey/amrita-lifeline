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
  isConfirmedInstitutionalEmail,
  parseAllowedInstitutionalDomains,
  type RateLimitStore,
} from '../_shared/security.ts'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODE_EXPIRY_MS = 15 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000
const MAX_SENDS = 5

Deno.serve(createEdgeHandler('verify-donor-email', async (req: Request) => {
    const response = await (async (): Promise<Response> => {
      if (req.method === 'OPTIONS') {
        return new Response('ok')
      }
      if (req.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405)
      }

      const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim()
      const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
      const hmacSecret = (Deno.env.get('OTP_HMAC_SECRET') ?? '').trim()
      const allowedDomains = parseAllowedInstitutionalDomains(
        Deno.env.get('ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS'),
      )

      if (!supabaseUrl || !serviceRoleKey || !hmacSecret) {
        logEvent('verify-donor-email', 'configuration_error', { code: 'missing_required_secret' })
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
      const ipLimit = await consumeRateLimit(rateStore, `donor_verify_ip:${ipHash}`, 20, 900)
      if (!ipLimit.allowed) {
        logEvent('verify-donor-email', 'rate_limit_rejected', {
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

      const donorId = typeof body.donorId === 'string' ? body.donorId.trim() : ''
      if (!UUID_REGEX.test(donorId)) {
        return jsonResponse({ sent: false, verified: false, message: 'Invalid donor reference.' }, 400)
      }

      if (body.action === 'send') {
        const email = typeof body.institutionalEmail === 'string'
          ? body.institutionalEmail.trim().toLowerCase()
          : ''
        if (!isConfirmedInstitutionalEmail(email, allowedDomains)) {
          return jsonResponse(
            {
              sent: false,
              message: `Only confirmed Amrita institutional email domains (${allowedDomains.join(', ')}) can be verified for automated alerts.`,
            },
            400,
          )
        }

        const { data: donorRow, error: donorError } = await adminClient
      .from('donors')
      .select('id, institutional_email, email_verified_at')
      .eq('id', donorId)
      .maybeSingle()

        if (donorError) throw new Error('Donor verification lookup failed.')
    if (!donorRow || donorRow.institutional_email !== email || donorRow.email_verified_at) {
      return jsonResponse(
        { sent: false, message: 'Unable to initiate email verification for this registration.' },
        400,
      )
    }

        const { data: existingVer, error: verificationError } = await adminClient
      .from('donor_email_verifications')
      .select('send_count, last_sent_at, verified_at')
      .eq('donor_id', donorId)
      .maybeSingle()

        if (verificationError) throw new Error('Donor verification state lookup failed.')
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

    const targetLimit = await consumeRateLimit(
      rateStore,
      `donor_verify_target:${donorId}`,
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
      `donor_verify_cooldown:${donorId}`,
      1,
      RESEND_COOLDOWN_MS / 1000,
    )
    if (!cooldownLimit.allowed) {
      return jsonResponse(
        {
          sent: false,
          message: `Please wait ${cooldownLimit.retryAfterSeconds} seconds before requesting another verification code.`,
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
            'Email verification provider is not configured on the server. Automated alerts require verified institutional emails.',
        },
        200,
      )
    }

        const code = generateSixDigitCode()
    const codeHash = await hmacSha256Hex(hmacSecret, `donor:${donorId}:${code}`)
    const nowIso = new Date().toISOString()
    const expiresAt = new Date(Date.now() + CODE_EXPIRY_MS).toISOString()
        const nextSendCount = existingVer ? (existingVer.send_count ?? 1) + 1 : 1

        const { error: saveVerificationError } = await adminClient.from('donor_email_verifications').upsert({
      donor_id: donorId,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempt_count: 0,
      send_count: nextSendCount,
      last_sent_at: nowIso,
      verified_at: null,
    })
        if (saveVerificationError) throw new Error('Donor verification state could not be saved.')

        const rendered = buildVerificationCodeEmail('donor', code)
        const sendRes = await emailProvider.send({
      to: email,
          ...rendered,
          idempotencyKey: `donor-verification:${donorId}:${nextSendCount}`,
    })

    if (!sendRes.ok) {
          logEvent('verify-donor-email', 'email_delivery_failed', {
            operation: 'send_code',
            code: sendRes.errorCode ?? 'provider_error',
          })
      return jsonResponse(
            { sent: false, message: 'Unable to send verification email. Please try again later.' },
        200,
      )
    }

        logEvent('verify-donor-email', 'email_delivery_succeeded', {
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

        const candidateHash = await hmacSha256Hex(hmacSecret, `donor:${donorId}:${code}`)
        const { data: confirmationStatus, error: confirmationError } = await adminClient.rpc(
          'confirm_donor_email_verification',
          { p_donor_id: donorId, p_candidate_hash: candidateHash },
        )
        if (confirmationError) throw new Error('Donor verification could not be completed.')

        if (confirmationStatus === 'incorrect') {
          logEvent('verify-donor-email', 'verification_failed', {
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
            {
              verified: false,
              message: 'Too many incorrect attempts. Please request a new code or contact a coordinator.',
            },
            429,
          )
        }
        if (confirmationStatus === 'expired') {
          return jsonResponse(
            { verified: false, message: 'Verification code has expired. Please request a new code.' },
            400,
          )
        }
        if (confirmationStatus !== 'verified') {
          return jsonResponse(
            { verified: false, message: 'Verification record not found or already completed.' },
            400,
          )
        }

        logEvent('verify-donor-email', 'verification_succeeded', {
          operation: 'confirm_code',
          outcome: 'verified',
        })
    return jsonResponse({
      verified: true,
      message: 'Your institutional email has been verified.',
    })
      }

      return jsonResponse({ error: 'Invalid action.' }, 400)
    })()
    return response
  }, {
    publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL'),
    allowedOrigins: Deno.env.get('ALLOWED_ORIGINS'),
  }))
