export const DEFAULT_ALLOWED_INSTITUTIONAL_DOMAINS: readonly string[] = [
  'am.amrita.edu',
  'am.students.amrita.edu',
  'amrita.edu',
] as const

export function parseAllowedInstitutionalDomains(raw?: string): string[] {
  if (!raw || raw.trim() === '') {
    return [...DEFAULT_ALLOWED_INSTITUTIONAL_DOMAINS]
  }
  const parsed = raw
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d.length > 0 && d.includes('.'))
  return parsed.length > 0 ? parsed : [...DEFAULT_ALLOWED_INSTITUTIONAL_DOMAINS]
}

/**
 * Checks whether an email belongs strictly to a confirmed institutional domain.
 * Exact domain match only (no arbitrary third-party or unconfirmed domains).
 */
export function isConfirmedInstitutionalEmail(
  email: string,
  allowedDomains: readonly string[],
): boolean {
  const clean = email.trim().toLowerCase()
  const atIndex = clean.lastIndexOf('@')
  if (atIndex <= 0 || atIndex === clean.length - 1) return false
  const domain = clean.slice(atIndex + 1)
  return allowedDomains.includes(domain)
}

export async function sha256Bytes(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return new Uint8Array(digest)
}

/**
 * Constant-time string comparison via fixed-length SHA-256 digests.
 */
export async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256Bytes(a), sha256Bytes(b)])
  let diff = 0
  for (let i = 0; i < da.length; i++) {
    diff |= da[i] ^ db[i]
  }
  return diff === 0
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function generateSixDigitCode(): string {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  return String(100000 + (arr[0] % 900000))
}

export function generateHexToken(byteLength = 32): string {
  const arr = new Uint8Array(byteLength)
  crypto.getRandomValues(arr)
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function getHashedClientIp(req: Request): Promise<string> {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  const rawIp = cfIp || forwarded || 'unknown'
  const digest = await sha256Bytes(`ip:${rawIp}`)
  return Array.from(digest.slice(0, 12))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export interface RateLimitStore {
  getBucket(bucketKey: string): Promise<{ hit_count: number; window_started_at: string } | null>
  upsertBucket(bucketKey: string, hitCount: number, windowStartedAt: string): Promise<void>
  consumeBucket?(
    bucketKey: string,
    maxHits: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }>
}

interface RateLimitRpcResult {
  data: unknown
  error: { code?: string; message?: string } | null
}

export function createRateLimitStore(
  consume: (
    bucketKey: string,
    maxHits: number,
    windowSeconds: number,
  ) => PromiseLike<RateLimitRpcResult>,
): RateLimitStore {
  return {
    async getBucket() {
      throw new Error('Atomic rate-limit RPC is required for production requests.')
    },
    async upsertBucket() {
      throw new Error('Atomic rate-limit RPC is required for production requests.')
    },
    async consumeBucket(bucketKey, maxHits, windowSeconds) {
      const { data, error } = await consume(bucketKey, maxHits, windowSeconds)
      if (error) {
        throw new Error(`Rate-limit operation failed (${error.code ?? 'unknown'}).`)
      }

      const result = Array.isArray(data) ? data[0] : data
      if (
        !result ||
        typeof result !== 'object' ||
        !('allowed' in result) ||
        !('retry_after_seconds' in result)
      ) {
        throw new Error('Rate-limit operation returned an invalid response.')
      }

      const row = result as { allowed: unknown; retry_after_seconds: unknown }
      if (typeof row.allowed !== 'boolean' || typeof row.retry_after_seconds !== 'number') {
        throw new Error('Rate-limit operation returned an invalid response.')
      }
      return {
        allowed: row.allowed,
        retryAfterSeconds: Math.max(0, Math.ceil(row.retry_after_seconds)),
      }
    },
  }
}

export async function consumeRateLimit(
  store: RateLimitStore,
  bucketKey: string,
  maxHits: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  if (store.consumeBucket) {
    return store.consumeBucket(bucketKey, maxHits, windowSeconds)
  }

  const nowMs = Date.now()
  const existing = await store.getBucket(bucketKey)

  if (!existing) {
    await store.upsertBucket(bucketKey, 1, new Date(nowMs).toISOString())
    return { allowed: true, retryAfterSeconds: 0 }
  }

  const windowStartMs = new Date(existing.window_started_at).getTime()
  const elapsedMs = nowMs - windowStartMs
  const windowMs = windowSeconds * 1000

  if (Number.isNaN(windowStartMs) || elapsedMs >= windowMs) {
    await store.upsertBucket(bucketKey, 1, new Date(nowMs).toISOString())
    return { allowed: true, retryAfterSeconds: 0 }
  }

  if (existing.hit_count >= maxHits) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - elapsedMs) / 1000))
    return { allowed: false, retryAfterSeconds }
  }

  await store.upsertBucket(bucketKey, existing.hit_count + 1, existing.window_started_at)
  return { allowed: true, retryAfterSeconds: 0 }
}
