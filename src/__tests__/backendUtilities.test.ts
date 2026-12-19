import { describe, expect, it, vi } from 'vitest'
import { readJsonObject, withCors } from '../../supabase/functions/_shared/http.ts'
import {
  consumeRateLimit,
  createRateLimitStore,
} from '../../supabase/functions/_shared/security.ts'

function createPromiseLike<T>(value: T): PromiseLike<T> {
  return {
    then<TResult1 = T, TResult2 = never>(
      onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): PromiseLike<TResult1 | TResult2> {
      return Promise.resolve(value).then(onfulfilled, onrejected)
    },
  }
}

describe('shared Edge Function utilities', () => {
  it('accepts a PostgREST-style PromiseLike result from the atomic rate-limit RPC', async () => {
    const response = {
      data: [{ allowed: true, retry_after_seconds: 0 }],
      error: null,
    }
    const store = createRateLimitStore(async () => createPromiseLike(response))

    await expect(consumeRateLimit(store, 'hashed-target', 5, 60)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    })
  })

  it('uses the database atomic rate-limit result and fails closed on RPC errors', async () => {
    const consume = vi.fn(async () => ({
      data: [{ allowed: false, retry_after_seconds: 17 }],
      error: null,
    }))
    const store = createRateLimitStore(consume)

    await expect(consumeRateLimit(store, 'hashed-target', 5, 60)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 17,
    })
    expect(consume).toHaveBeenCalledWith('hashed-target', 5, 60)

    const failedStore = createRateLimitStore(async () => ({
      data: null,
      error: { code: '42501', message: 'do not expose this detail' },
    }))
    await expect(consumeRateLimit(failedStore, 'hashed-target', 5, 60)).rejects.toThrow(
      'Rate-limit operation failed (42501).',
    )
  })

  it('honors one shared atomic rate-limit budget across concurrent callers', async () => {
    let accepted = 0
    const store = createRateLimitStore(async () => {
      const allowed = accepted < 3
      if (allowed) accepted += 1
      return createPromiseLike({
        data: [{ allowed, retry_after_seconds: allowed ? 0 : 30 }],
        error: null,
      })
    })

    const decisions = await Promise.all(
      Array.from({ length: 12 }, () => consumeRateLimit(store, 'shared-bucket', 3, 60)),
    )
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(3)
    expect(accepted).toBe(3)
  })

  it('allows only configured CORS origins, while supporting the deployed and local app origins', () => {
    const allowed = withCors(
      new Request('https://edge.example.test', {
        headers: { Origin: 'https://amrita-lifeline.vercel.app' },
      }),
      new Response('ok'),
    )
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://amrita-lifeline.vercel.app',
    )

    const denied = withCors(
      new Request('https://edge.example.test', {
        headers: { Origin: 'https://attacker.example' },
      }),
      new Response('ok'),
    )
    expect(denied.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('rejects malformed, array, and oversized JSON request bodies', async () => {
    const malformed = new Request('https://edge.example.test', {
      method: 'POST',
      body: '{',
    })
    const array = new Request('https://edge.example.test', {
      method: 'POST',
      body: '[]',
    })
    const oversized = new Request('https://edge.example.test', {
      method: 'POST',
      body: JSON.stringify({ value: '0123456789' }),
    })

    await expect(readJsonObject(malformed)).resolves.toBeNull()
    await expect(readJsonObject(array)).resolves.toBeNull()
    await expect(readJsonObject(oversized, 8)).resolves.toBeNull()
  })
})
