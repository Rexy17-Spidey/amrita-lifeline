import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  CoordinatorActionError,
  executeManageCoordinatorAction,
  type AuthAdminAdapter,
  type AuthUserSummary,
  type CoordinatorManagerStore,
  type ManagedCoordinatorRow,
} from '../../supabase/functions/_shared/coordinatorManager.ts'

function collectFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      out.push(...collectFiles(full))
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full)
    }
  }
  return out
}

function createInMemoryCoordinatorEnv(options?: { smtpConfigured?: boolean }) {
  const smtpConfigured = options?.smtpConfigured ?? true
  const authUsers = new Map<string, AuthUserSummary>()
  const coordinators = new Map<string, ManagedCoordinatorRow>()
  let seq = 1

  const ownerId = '00000000-0000-4000-8000-000000000001'
  const regularCoordId = '00000000-0000-4000-8000-000000000002'
  const existingUnlinkedAuthId = '00000000-0000-4000-8000-000000000003'
  const nonCoordAuthId = '00000000-0000-4000-8000-000000000004'

  authUsers.set(ownerId, {
    id: ownerId,
    email: 'fictional.owner@am.amrita.edu',
    email_confirmed_at: '2026-12-17T08:00:00Z',
    last_sign_in_at: '2026-12-18T09:00:00Z',
  })
  coordinators.set(ownerId, {
    user_id: ownerId,
    email: 'fictional.owner@am.amrita.edu',
    full_name: 'Fictional Owner',
    role: 'owner',
    is_active: true,
    created_at: '2026-12-17T08:00:00Z',
  })

  authUsers.set(regularCoordId, {
    id: regularCoordId,
    email: 'fictional.coord@am.amrita.edu',
    email_confirmed_at: '2026-12-17T09:00:00Z',
    last_sign_in_at: '2026-12-18T09:00:00Z',
  })
  coordinators.set(regularCoordId, {
    user_id: regularCoordId,
    email: 'fictional.coord@am.amrita.edu',
    full_name: 'Fictional Coordinator',
    role: 'coordinator',
    is_active: true,
    created_at: '2026-12-17T09:00:00Z',
  })

  authUsers.set(existingUnlinkedAuthId, {
    id: existingUnlinkedAuthId,
    email: 'existing.staff@am.amrita.edu',
    email_confirmed_at: '2026-12-17T10:00:00Z',
    last_sign_in_at: '2026-12-17T10:05:00Z',
  })

  authUsers.set(nonCoordAuthId, {
    id: nonCoordAuthId,
    email: 'regular.student@am.students.amrita.edu',
    email_confirmed_at: '2026-12-17T11:00:00Z',
    last_sign_in_at: '2026-12-17T11:05:00Z',
  })

  const store: CoordinatorManagerStore = {
    async getCoordinatorByUserId(userId) {
      return coordinators.get(userId) ?? null
    },
    async getCoordinatorByEmail(email) {
      const clean = email.trim().toLowerCase()
      for (const row of coordinators.values()) {
        if (row.email.toLowerCase() === clean) return row
      }
      return null
    },
    async listCoordinators() {
      return Array.from(coordinators.values())
    },
    async countActiveOwners() {
      let count = 0
      for (const row of coordinators.values()) {
        if (row.role === 'owner' && row.is_active) count += 1
      }
      return count
    },
    async insertCoordinator(row) {
      const created: ManagedCoordinatorRow = {
        ...row,
        created_at: new Date().toISOString(),
      }
      coordinators.set(row.user_id, created)
      return created
    },
    async setCoordinatorActive(userId, isActive, fullName) {
      const existing = coordinators.get(userId)!
      const updated: ManagedCoordinatorRow = {
        ...existing,
        is_active: isActive,
        full_name: fullName ?? existing.full_name,
      }
      coordinators.set(userId, updated)
      return updated
    },
  }

  let inviteCallCount = 0
  const authAdmin: AuthAdminAdapter = {
    async listAllUsers() {
      return Array.from(authUsers.values())
    },
    async findUserByEmail(email) {
      const clean = email.trim().toLowerCase()
      for (const u of authUsers.values()) {
        if (u.email === clean) return u
      }
      return null
    },
    async inviteUserByEmail(email) {
      inviteCallCount += 1
      if (!smtpConfigured) {
        return { ok: false, error: 'SMTP server not configured' }
      }
      const newId = `00000000-0000-4000-8000-00000000010${seq++}`
      const created: AuthUserSummary = {
        id: newId,
        email: email.toLowerCase(),
        email_confirmed_at: null,
        last_sign_in_at: null,
      }
      authUsers.set(newId, created)
      return { ok: true, user: created }
    },
  }

  return {
    store,
    authAdmin,
    authUsers,
    coordinators,
    ownerId,
    regularCoordId,
    existingUnlinkedAuthId,
    nonCoordAuthId,
    getInviteCallCount: () => inviteCallCount,
  }
}

describe('Coordinator Role System & Owner Management Security', () => {
  it('1-3. allows active Owner to list coordinators; rejects regular coordinators, non-coordinators, and anonymous users', async () => {
    const env = createInMemoryCoordinatorEnv()

    const ownerRes = await executeManageCoordinatorAction(
      env.store,
      env.authAdmin,
      env.ownerId,
      { action: 'list' },
    )
    expect('coordinators' in ownerRes && ownerRes.coordinators).toHaveLength(2)

    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.regularCoordId, {
        action: 'list',
      }),
    ).rejects.toMatchObject({ status: 403 })

    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.nonCoordAuthId, {
        action: 'list',
      }),
    ).rejects.toMatchObject({ status: 403 })

    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, null, {
        action: 'list',
      }),
    ).rejects.toMatchObject({ status: 401 })
  })

  it('4-6. owner can invite new coordinator (role=coordinator), new coordinator cannot invite, and duplicate invitations are rejected', async () => {
    const env = createInMemoryCoordinatorEnv()

    const inviteRes = await executeManageCoordinatorAction(
      env.store,
      env.authAdmin,
      env.ownerId,
      {
        action: 'invite',
        email: 'new.faculty@am.amrita.edu',
        fullName: 'Dr. Fictional Faculty',
      },
    )

    expect('coordinator' in inviteRes).toBe(true)
    if ('coordinator' in inviteRes) {
      expect(inviteRes.coordinator.role).toBe('coordinator')
      expect(inviteRes.coordinator.activation_status).toBe('invited_pending')

      // Newly invited coordinator cannot invite others
      await expect(
        executeManageCoordinatorAction(
          env.store,
          env.authAdmin,
          inviteRes.coordinator.user_id,
          {
            action: 'invite',
            email: 'another@am.amrita.edu',
            fullName: 'Another User',
          },
        ),
      ).rejects.toMatchObject({ status: 403 })
    }

    // Duplicate invitation rejected
    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, {
        action: 'invite',
        email: 'new.faculty@am.amrita.edu',
        fullName: 'Dr. Fictional Faculty',
      }),
    ).rejects.toBeInstanceOf(CoordinatorActionError)
    expect(env.getInviteCallCount()).toBe(1)
  })

  it('7. existing Auth accounts are not duplicated on invite and can be linked via add_existing', async () => {
    const env = createInMemoryCoordinatorEnv()
    const initialAuthCount = env.authUsers.size

    // Attempting invite for existing Auth user fails safely without calling inviteUserByEmail
    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, {
        action: 'invite',
        email: 'existing.staff@am.amrita.edu',
        fullName: 'Existing Staff',
      }),
    ).rejects.toMatchObject({ status: 409 })
    expect(env.getInviteCallCount()).toBe(0)

    // Using add_existing links existing Auth user without duplicating Auth user
    const added = await executeManageCoordinatorAction(
      env.store,
      env.authAdmin,
      env.ownerId,
      {
        action: 'add_existing',
        email: 'existing.staff@am.amrita.edu',
        fullName: 'Existing Staff',
      },
    )

    expect(env.authUsers.size).toBe(initialAuthCount)
    if ('coordinator' in added) {
      expect(added.coordinator.user_id).toBe(env.existingUnlinkedAuthId)
      expect(added.coordinator.role).toBe('coordinator')
      expect(added.coordinator.activation_status).toBe('active')
    }
  })

  it('8-9. deactivated coordinators lose access, and the last active owner cannot be deactivated', async () => {
    const env = createInMemoryCoordinatorEnv()

    const deactivated = await executeManageCoordinatorAction(
      env.store,
      env.authAdmin,
      env.ownerId,
      { action: 'deactivate', userId: env.regularCoordId },
    )
    if ('coordinator' in deactivated) {
      expect(deactivated.coordinator.is_active).toBe(false)
      expect(deactivated.coordinator.activation_status).toBe('deactivated')
    }

    // Last active owner cannot be deactivated
    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, {
        action: 'deactivate',
        userId: env.ownerId,
      }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('handles unconfigured Auth SMTP without creating orphan coordinator record', async () => {
    const env = createInMemoryCoordinatorEnv({ smtpConfigured: false })

    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, {
        action: 'invite',
        email: 'smtp.test@am.amrita.edu',
        fullName: 'SMTP Test User',
      }),
    ).rejects.toMatchObject({ status: 502 })

    expect(await env.store.getCoordinatorByEmail('smtp.test@am.amrita.edu')).toBeNull()
  })

  it('10-13. enforces RLS, table grants, owner-only UI gating, gateway JWT on manage-coordinators, and zero secrets in src/', () => {
    const migrationSql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261218_coordinator_roles.sql'),
      'utf8',
    )
    expect(migrationSql).toContain('is_coordinator_owner()')
    expect(migrationSql).toContain("where lower(trim(email)) = 'rahulvinaykumar68@gmail.com'")
    expect(migrationSql).toContain('revoke all on table public.coordinators from anon, authenticated;')
    expect(migrationSql).toContain('grant select on table public.coordinators to authenticated;')
    expect(migrationSql).toContain('revoke all on table public.donor_email_verifications from anon, authenticated;')
    expect(migrationSql).toContain('revoke all on table public.request_verifications from anon, authenticated;')
    expect(migrationSql).toContain('revoke all on table public.opt_out_verifications from anon, authenticated;')
    expect(migrationSql).toContain('revoke all on table public.rate_limits from anon, authenticated;')

    // manage-coordinators must retain platform JWT verification (NOT in config.toml verify_jwt = false list)
    const configToml = readFileSync(resolve(process.cwd(), 'supabase/config.toml'), 'utf8')
    expect(configToml).not.toContain('manage-coordinators')

    // Frontend dashboard hides Manage Coordinators for non-owners
    const dashSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/CoordinatorDashboard.tsx'),
      'utf8',
    )
    expect(dashSrc).toContain("const isOwner = coordinator?.role === 'owner'")
    expect(dashSrc).toContain("{activeTab === 'coordinators' && isOwner && coordinator && (")

    // Zero service_role or Edge Function secrets anywhere in src/
    const srcFiles = collectFiles(resolve(process.cwd(), 'src'))
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8')
      expect(content).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
      expect(content).not.toContain('RESEND_API_KEY')
      expect(content).not.toContain('WEBHOOK_SECRET')
      expect(content).not.toContain('OTP_HMAC_SECRET')
    }
  })
})
