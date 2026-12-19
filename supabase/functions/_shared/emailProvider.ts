export interface OutboundEmailPayload {
  to: string
  subject: string
  text: string
  idempotencyKey?: string
}

export interface ChannelSendResult {
  ok: boolean
  providerName: string
  messageId?: string
  error?: string
  errorCode?: string
}

/**
 * Modular channel interface so SMS or official WhatsApp Business adapters
 * can be added alongside EmailProvider without changing the dispatch engine.
 */
export interface NotificationChannel {
  readonly channel: 'email' | 'sms' | 'whatsapp'
  readonly providerName: string
  isConfigured(): boolean
  send(payload: OutboundEmailPayload): Promise<ChannelSendResult>
}

export class ResendEmailProvider implements NotificationChannel {
  readonly channel = 'email' as const
  readonly providerName = 'resend'
  private readonly apiKey: string
  private readonly fromEmail: string
  private readonly replyTo: string
  private readonly timeoutMs: number

  constructor(
    apiKey: string,
    fromEmail: string,
    replyTo = 'amritalifeline.support@gmail.com',
    timeoutMs = 10_000,
  ) {
    this.apiKey = apiKey.trim()
    this.fromEmail = fromEmail.trim()
    this.replyTo = replyTo.trim()
    this.timeoutMs = timeoutMs
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0 && this.fromEmail.length > 0
  }

  async send(payload: OutboundEmailPayload): Promise<ChannelSendResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerName: this.providerName,
        errorCode: 'provider_not_configured',
        error:
          'Email provider is not configured on the server (missing RESEND_API_KEY or RESEND_FROM_EMAIL).',
      }
    }

    if (!payload.idempotencyKey || payload.idempotencyKey.length > 256) {
      return {
        ok: false,
        providerName: this.providerName,
        errorCode: 'idempotency_key_required',
        error: 'Email request is missing a valid idempotency key.',
      }
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs)

      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': payload.idempotencyKey,
          },
          body: JSON.stringify({
            from: this.fromEmail,
            to: [payload.to],
            subject: payload.subject,
            text: payload.text,
            reply_to: this.replyTo,
          }),
        })

        const body = (await response.json().catch(() => ({}))) as { id?: string }
        if (response.ok) {
          return {
            ok: true,
            providerName: this.providerName,
            messageId: body.id,
          }
        }

        const retryable = response.status === 408 || response.status === 429 || response.status >= 500
        if (!retryable || attempt === 2) {
          return {
            ok: false,
            providerName: this.providerName,
            errorCode: `resend_http_${response.status}`,
            error: `Email provider rejected the request (HTTP ${response.status}).`,
          }
        }
      } catch {
        if (attempt === 2) {
          return {
            ok: false,
            providerName: this.providerName,
            errorCode: 'resend_network_or_timeout',
            error: 'Email provider request failed due to a network or timeout error.',
          }
        }
      } finally {
        clearTimeout(timeout)
      }

      await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt))
    }

    return {
      ok: false,
      providerName: this.providerName,
      errorCode: 'resend_retries_exhausted',
      error: 'Email provider request failed after safe retries.',
    }
  }
}

export function createEmailProvider(env: {
  RESEND_API_KEY?: string
  RESEND_FROM_EMAIL?: string
  RESEND_REPLY_TO?: string
}): NotificationChannel {
  return new ResendEmailProvider(
    env.RESEND_API_KEY ?? '',
    env.RESEND_FROM_EMAIL ?? '',
    env.RESEND_REPLY_TO ?? 'amritalifeline.support@gmail.com',
  )
}
