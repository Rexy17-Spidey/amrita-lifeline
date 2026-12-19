import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResendEmailProvider } from '../../supabase/functions/_shared/emailProvider.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

const emailPayload = {
  to: 'fictional.donor@am.amrita.edu',
  subject: 'Test',
  text: 'Fictional test email',
  idempotencyKey: 'notification:00000000-0000-4000-8000-000000000001',
}

describe('ResendEmailProvider', () => {
  it('sends configured sender, reply-to, and idempotency metadata', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ id: 'resend-message-1' })))
    vi.stubGlobal('fetch', fetchMock)

    const provider = new ResendEmailProvider(
      'test-api-key',
      'Amrita Lifeline <alerts@example.edu>',
      'support@example.edu',
    )
    const result = await provider.send(emailPayload)

    expect(result).toEqual({
      ok: true,
      providerName: 'resend',
      messageId: 'resend-message-1',
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBe(emailPayload.idempotencyKey)
    expect(JSON.parse(String(init?.body))).toMatchObject({
      from: 'Amrita Lifeline <alerts@example.edu>',
      reply_to: 'support@example.edu',
      to: [emailPayload.to],
      subject: emailPayload.subject,
    })
  })

  it('retries transient provider failures with the same idempotency key', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'resend-message-2' })))
    vi.stubGlobal('fetch', fetchMock)

    const provider = new ResendEmailProvider('test-api-key', 'alerts@example.edu')
    const result = await provider.send(emailPayload)

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('Idempotency-Key')).toBe(
      emailPayload.idempotencyKey,
    )
    expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get('Idempotency-Key')).toBe(
      emailPayload.idempotencyKey,
    )
  })

  it('does not expose provider response text or retry permanent failures', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Rejected recipient fictional.donor@example.org' }), {
        status: 422,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const provider = new ResendEmailProvider('test-api-key', 'alerts@example.edu')
    const result = await provider.send(emailPayload)

    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('resend_http_422')
    expect(result.error).not.toContain('fictional.donor@example.org')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('requires an idempotency key before contacting Resend', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    const provider = new ResendEmailProvider('test-api-key', 'alerts@example.edu')
    const { idempotencyKey: _idempotencyKey, ...payload } = emailPayload
    const result = await provider.send(payload)

    expect(result.errorCode).toBe('idempotency_key_required')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
