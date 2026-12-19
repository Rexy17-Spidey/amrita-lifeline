import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  CoordinatorActionError,
  executeManageCoordinatorAction,
  handleManageCoordinatorsHttp,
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

function createInMemoryCoordinatorEnv(options?: {
  smtpConfigured?: boolean
  membershipInsertFails?: boolean
}) {
  const smtpConfigured = options?.smtpConfigured ?? true
  let membershipInsertFails = options?.membershipInsertFails ?? false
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
      if (membershipInsertFails) {
        throw new Error('fictional database insert failure')
      }
      if (
        coordinators.has(row.user_id) ||
        Array.from(coordinators.values()).some(
          (existing) => existing.email.toLowerCase() === row.email.toLowerCase(),
        )
      ) {
        throw new Error('fictional unique coordinator membership conflict')
      }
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
      if (Array.from(authUsers.values()).some((user) => user.email === email.toLowerCase())) {
        return { ok: false, error: 'Auth account already exists' }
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
    setMembershipInsertFails: (fails: boolean) => {
      membershipInsertFails = fails
    },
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
      expect(inviteRes.invitationStatus).toBe('accepted')
      expect(inviteRes.membershipStatus).toBe('created')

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

    const inviteFailure = executeManageCoordinatorAction(
      env.store,
      env.authAdmin,
      env.ownerId,
      {
        action: 'invite',
        email: 'smtp.test@am.amrita.edu',
        fullName: 'SMTP Test User',
      },
    )
    await expect(inviteFailure).rejects.toMatchObject({
      status: 502,
      details: { invitationStatus: 'failed', membershipStatus: 'not_created' },
    })

    expect(await env.store.getCoordinatorByEmail('smtp.test@am.amrita.edu')).toBeNull()
    expect(await env.authAdmin.findUserByEmail('smtp.test@am.amrita.edu')).toBeNull()
  })

  it('keeps accepted Auth invitations and reconciles failed membership inserts without re-inviting', async () => {
    const env = createInMemoryCoordinatorEnv({ membershipInsertFails: true })
    const action = {
      action: 'invite' as const,
      email: 'orphan.invite@am.amrita.edu',
      fullName: 'Fictional Orphan Invite',
    }

    await expect(
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, {
        ...action,
      }),
    ).rejects.toMatchObject({
      status: 502,
      details: {
        invitationStatus: 'accepted',
        membershipStatus: 'unknown',
        reconciliationAction: 'add_existing',
      },
    })

    const orphanAuthUser = await env.authAdmin.findUserByEmail(action.email)
    expect(orphanAuthUser).not.toBeNull()
    expect(await env.store.getCoordinatorByEmail(action.email)).toBeNull()
    expect(env.getInviteCallCount()).toBe(1)

    env.setMembershipInsertFails(false)
    const reconciled = await executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, {
      action: 'add_existing',
      email: action.email,
      fullName: action.fullName,
    })
    expect('coordinator' in reconciled).toBe(true)
    if ('coordinator' in reconciled) {
      expect(reconciled.coordinator.user_id).toBe(orphanAuthUser?.id)
      expect(reconciled.coordinator.role).toBe('coordinator')
    }
    expect(env.getInviteCallCount()).toBe(1)
  })

  it('does not create duplicate coordinator memberships for concurrent invitations', async () => {
    const env = createInMemoryCoordinatorEnv()
    const action = {
      action: 'invite' as const,
      email: 'concurrent.invite@am.amrita.edu',
      fullName: 'Fictional Concurrent Invite',
    }

    const outcomes = await Promise.allSettled([
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, action),
      executeManageCoordinatorAction(env.store, env.authAdmin, env.ownerId, action),
    ])

    const memberships = Array.from(env.coordinators.values()).filter(
      (row) => row.email === action.email,
    )
    expect(memberships).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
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

  it('HTTP handler & service_role separation: active owner 200 (list/add_existing/deactivate), regular coord 403, inactive owner 403, unauthenticated 401, narrow service_role grant', async () => {
    const env = createInMemoryCoordinatorEnv()
    const inactiveOwnerId = '00000000-0000-4000-8000-000000000009'
    env.coordinators.set(inactiveOwnerId, {
      user_id: inactiveOwnerId,
      email: 'inactive.owner@am.amrita.edu',
      full_name: 'Inactive Owner',
      role: 'owner',
      is_active: false,
      created_at: '2026-12-17T07:00:00Z',
    })

    const jwtToUser: Record<string, string> = {
      'jwt-active-owner': env.ownerId,
      'jwt-regular-coord': env.regularCoordId,
      'jwt-inactive-owner': inactiveOwnerId,
      'jwt-regular-user': env.nonCoordAuthId,
    }
    const verifyCallerJwt = async (jwt: string) => jwtToUser[jwt] ?? null

    // 1. Active owner can list coordinators (HTTP 200)
    const listRes = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer jwt-active-owner',
      verifyCallerJwt,
      rawBody: { action: 'list' },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(listRes.status).toBe(200)
    expect(Array.isArray(listRes.body.coordinators)).toBe(true)

    // 2. Active owner can add an existing Auth account (HTTP 200)
    const addRes = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer jwt-active-owner',
      verifyCallerJwt,
      rawBody: {
        action: 'add_existing',
        email: 'existing.staff@am.amrita.edu',
        fullName: 'Existing Staff',
      },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(addRes.status).toBe(200)

    // 3. Active owner can deactivate a coordinator (HTTP 200)
    const deactRes = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer jwt-active-owner',
      verifyCallerJwt,
      rawBody: { action: 'deactivate', userId: env.regularCoordId },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(deactRes.status).toBe(200)

    // 4. Regular coordinator receives HTTP 403
    const coordRes = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer jwt-regular-coord',
      verifyCallerJwt,
      rawBody: { action: 'list' },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(coordRes.status).toBe(403)

    // 5. Unauthenticated / invalid JWT user receives HTTP 401
    const unauthMissing = await handleManageCoordinatorsHttp({
      authorizationHeader: null,
      verifyCallerJwt,
      rawBody: { action: 'list' },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(unauthMissing.status).toBe(401)

    const unauthBad = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer bad-token',
      verifyCallerJwt,
      rawBody: { action: 'list' },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(unauthBad.status).toBe(401)

    // 6. Inactive owner receives HTTP 403
    const inactiveOwnerRes = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer jwt-inactive-owner',
      verifyCallerJwt,
      rawBody: { action: 'list' },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(inactiveOwnerRes.status).toBe(403)

    // Regular authenticated non-coordinator receives HTTP 403
    const nonCoordRes = await handleManageCoordinatorsHttp({
      authorizationHeader: 'Bearer jwt-regular-user',
      verifyCallerJwt,
      rawBody: { action: 'list' },
      store: env.store,
      authAdmin: env.authAdmin,
    })
    expect(nonCoordRes.status).toBe(403)

    // 7-8. Migration & schema enforce narrow service_role grant only, keeping anon denied and authenticated self-only
    const grantMigration = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261218_service_role_coordinators_grant.sql'),
      'utf8',
    )
    expect(grantMigration).toContain('grant usage on schema public to service_role;')
    expect(grantMigration).toContain(
      'grant select, insert, update, delete on table public.coordinators to service_role;',
    )
    expect(grantMigration).not.toMatch(/grant .* to (anon|authenticated|public)/i)

    const schemaSql = readFileSync(resolve(process.cwd(), 'supabase/schema.sql'), 'utf8')
    expect(schemaSql).toContain('using (user_id = auth.uid());')
    expect(schemaSql).toContain(
      'grant select, insert, update, delete on table public.coordinators to service_role;',
    )

    // Edge function uses separate authClient and adminClient
    const fnSrc = readFileSync(
      resolve(process.cwd(), 'supabase/functions/manage-coordinators/index.ts'),
      'utf8',
    )
    expect(fnSrc).toContain('const authClient = createClient(')
    expect(fnSrc).toContain('const adminClient = createClient(')
    expect(fnSrc).toContain('authClient.auth.getUser(jwt)')
  })
})
