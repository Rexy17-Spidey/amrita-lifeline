export interface OutboundEmailPayload {
  to: string
  subject: string
  text: string
}

export interface ChannelSendResult {
  ok: boolean
  providerName: string
  messageId?: string
  error?: string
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

  constructor(apiKey: string, fromEmail: string) {
    this.apiKey = apiKey.trim()
    this.fromEmail = fromEmail.trim()
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0 && this.fromEmail.length > 0
  }

  async send(payload: OutboundEmailPayload): Promise<ChannelSendResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerName: this.providerName,
        error:
          'Email provider is not configured on the server (missing RESEND_API_KEY or RESEND_FROM_EMAIL).',
      }
    }

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.fromEmail,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
        }),
      })

      const body = (await response.json().catch(() => ({}))) as {
        id?: string
        message?: string
        error?: { message?: string }
      }

      if (!response.ok) {
        return {
          ok: false,
          providerName: this.providerName,
          error:
            body.error?.message ||
            body.message ||
            `Email provider rejected request with HTTP ${response.status}.`,
        }
      }

      return {
        ok: true,
        providerName: this.providerName,
        messageId: body.id,
      }
    } catch (err) {
      return {
        ok: false,
        providerName: this.providerName,
        error: err instanceof Error ? err.message : 'Network error calling email provider.',
      }
    }
  }
}

export function createEmailProvider(env: {
  RESEND_API_KEY?: string
  RESEND_FROM_EMAIL?: string
}): NotificationChannel {
  return new ResendEmailProvider(
    env.RESEND_API_KEY ?? '',
    env.RESEND_FROM_EMAIL ?? '',
  )
}
