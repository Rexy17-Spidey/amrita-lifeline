import { describe, expect, it, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const mockGetUser = vi.fn()
const mockMaybeSingle = vi.fn()
const mockEqActive = vi.fn(() => ({ maybeSingle: mockMaybeSingle }))
const mockEqUserId = vi.fn(() => ({ eq: mockEqActive }))
const mockSelect = vi.fn(() => ({ eq: mockEqUserId }))
const mockFrom = vi.fn(() => ({ select: mockSelect }))

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getUser: () => mockGetUser(),
    },
    from: () => mockFrom(),
  },
}))

import { verifyCurrentCoordinator } from '../lib/api'

describe('Coordinator Authentication & Error Propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('throws explicit diagnostic error instead of returning null when coordinators query fails (e.g. RLS 42501)', async () => {
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'permission denied for table coordinators' },
    })

    await expect(verifyCurrentCoordinator('00000000-0000-4000-8000-000000000001')).rejects.toThrow(
      /Unable to verify coordinator status \(42501\): permission denied for table coordinators/,
    )
  })

  it('throws explicit error when auth.getUser() fails', async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'JWT expired' },
    })

    await expect(verifyCurrentCoordinator()).rejects.toThrow(
      /Authentication verification failed: JWT expired/,
    )
  })

  it('returns null only when user is verified and zero active coordinator rows match', async () => {
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    })

    const res = await verifyCurrentCoordinator('00000000-0000-4000-8000-000000000001')
    expect(res).toBeNull()
  })

  it('returns coordinator record when active row matches auth user', async () => {
    const sampleRecord = {
      user_id: '00000000-0000-4000-8000-000000000001',
      email: 'fictional.coord@am.amrita.edu',
      full_name: 'Fictional Coordinator',
      is_active: true,
    }
    mockMaybeSingle.mockResolvedValueOnce({
      data: sampleRecord,
      error: null,
    })

    const res = await verifyCurrentCoordinator('00000000-0000-4000-8000-000000000001')
    expect(res).toEqual(sampleRecord)
    expect(mockEqUserId).toHaveBeenCalledWith('user_id', '00000000-0000-4000-8000-000000000001')
    expect(mockEqActive).toHaveBeenCalledWith('is_active', true)
  })

  it('enforces narrowest secure RLS policy and grants on public.coordinators', () => {
    const migrationSql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261218_coordinator_rls_verify.sql'),
      'utf8',
    )
    expect(migrationSql).toContain('alter table public.coordinators enable row level security;')
    expect(migrationSql).toContain('revoke all on table public.coordinators from anon;')
    expect(migrationSql).toContain('grant select on table public.coordinators to authenticated;')
    expect(migrationSql).toContain('using (user_id = auth.uid());')
    expect(migrationSql).not.toMatch(/to anon\s+using\s*\(true\)/i)
  })
})
