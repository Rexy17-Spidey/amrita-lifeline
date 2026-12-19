const DEFAULT_SITE_URL = 'https://amrita-lifeline.vercel.app'

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function withCors(
  req: Request,
  response: Response,
  publicSiteUrl?: string,
  configuredOrigins?: string,
): Response {
  const toOrigin = (value: string): string | null => {
    try {
      return new URL(value.trim()).origin
    } catch {
      return null
    }
  }
  const siteOrigin = toOrigin(publicSiteUrl?.trim() || DEFAULT_SITE_URL) ?? DEFAULT_SITE_URL
  const allowedOrigins = new Set<string>([
    siteOrigin,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...(configuredOrigins ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
      .map(toOrigin)
      .filter((origin): origin is string => origin !== null),
  ])
  const headers = new Headers(response.headers)
  headers.set('Vary', 'Origin')
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
  headers.set(
    'Access-Control-Allow-Headers',
    'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  )
  headers.set('Access-Control-Max-Age', '86400')

  const requestOrigin = req.headers.get('Origin')
  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    headers.set('Access-Control-Allow-Origin', requestOrigin)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function createEdgeHandler(
  service: string,
  handler: (req: Request) => Promise<Response>,
  corsConfig?: { publicSiteUrl?: string; allowedOrigins?: string },
): (req: Request) => Promise<Response> {
  return async (req) => {
    let response: Response
    try {
      response = await handler(req)
    } catch {
      logEvent(service, 'request_failed', { code: 'internal_error' })
      response = jsonResponse({ error: 'Unable to process this request. Please try again later.' }, 500)
    }
    return withCors(
      req,
      response,
      corsConfig?.publicSiteUrl,
      corsConfig?.allowedOrigins,
    )
  }
}

export async function readJsonObject(
  req: Request,
  maxBytes = 16_384,
): Promise<Record<string, unknown> | null> {
  const declaredLength = Number(req.headers.get('content-length') ?? 0)
  if (declaredLength > maxBytes) return null

  try {
    const raw = await req.text()
    if (new TextEncoder().encode(raw).byteLength > maxBytes) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

export interface SafeLogFields {
  operation?: string
  outcome?: string
  status?: number
  code?: string
  count?: number
  durationMs?: number
}

export function logEvent(service: string, event: string, fields: SafeLogFields = {}): void {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      service,
      event,
      ...fields,
    }),
  )
}
