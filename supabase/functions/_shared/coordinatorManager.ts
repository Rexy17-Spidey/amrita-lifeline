import { logEvent } from './http.ts'

export type CoordinatorRole = 'owner' | 'coordinator'

export type ActivationStatus = 'active' | 'invited_pending' | 'deactivated'

export interface ManagedCoordinatorRow {
  user_id: string
  email: string
  full_name: string | null
  role: CoordinatorRole
  is_active: boolean
  created_at: string
}

export interface ManagedCoordinatorView extends ManagedCoordinatorRow {
  activation_status: ActivationStatus
}

export interface AuthUserSummary {
  id: string
  email: string
  email_confirmed_at: string | null
  last_sign_in_at: string | null
}

export interface CoordinatorManagerStore {
  getCoordinatorByUserId(userId: string): Promise<ManagedCoordinatorRow | null>
  getCoordinatorByEmail(email: string): Promise<ManagedCoordinatorRow | null>
  listCoordinators(): Promise<ManagedCoordinatorRow[]>
  countActiveOwners(): Promise<number>
  insertCoordinator(row: {
    user_id: string
    email: string
    full_name: string
    role: 'coordinator'
    is_active: true
  }): Promise<ManagedCoordinatorRow>
  setCoordinatorActive(userId: string, isActive: boolean, fullName?: string): Promise<ManagedCoordinatorRow>
}

export interface AuthAdminAdapter {
  findUserByEmail(email: string): Promise<AuthUserSummary | null>
  listAllUsers(): Promise<AuthUserSummary[]>
  inviteUserByEmail(
    email: string,
    fullName: string,
  ): Promise<{ ok: true; user: AuthUserSummary } | { ok: false; error: string }>
}

export class CoordinatorActionError extends Error {
  readonly status: number
  readonly details?: Record<string, unknown>
  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.details = details
    this.name = 'CoordinatorActionError'
  }
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ManageCoordinatorAction =
  | { action: 'list' }
  | { action: 'invite'; email: string; fullName: string }
  | { action: 'add_existing'; email: string; fullName: string }
  | { action: 'deactivate'; userId: string }
  | { action: 'reactivate'; userId: string }

function parseManageCoordinatorAction(value: unknown): ManageCoordinatorAction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.action === 'list') return { action: 'list' }
  if (
    record.action === 'invite' &&
    typeof record.email === 'string' &&
    typeof record.fullName === 'string'
  ) {
    return { action: 'invite', email: record.email, fullName: record.fullName }
  }
  if (
    record.action === 'add_existing' &&
    typeof record.email === 'string' &&
    typeof record.fullName === 'string'
  ) {
    return { action: 'add_existing', email: record.email, fullName: record.fullName }
  }
  if (
    (record.action === 'deactivate' || record.action === 'reactivate') &&
    typeof record.userId === 'string'
  ) {
    return { action: record.action, userId: record.userId }
  }
  return null
}

function resolveActivationStatus(
  row: ManagedCoordinatorRow,
  authUser: AuthUserSummary | undefined,
): ActivationStatus {
  if (!row.is_active) return 'deactivated'
  if (authUser && !authUser.email_confirmed_at && !authUser.last_sign_in_at) {
    return 'invited_pending'
  }
  return 'active'
}

function validateCoordinatorInputs(rawEmail: string, rawName: string): {
  email: string
  fullName: string
} {
  const email = rawEmail.trim().toLowerCase()
  const fullName = rawName.trim()

  if (!EMAIL_REGEX.test(email) || email.length > 160) {
    throw new CoordinatorActionError(400, 'Please enter a valid coordinator email address.')
  }
  if (fullName.length < 2 || fullName.length > 120) {
    throw new CoordinatorActionError(400, 'Full name must be between 2 and 120 characters.')
  }
  return { email, fullName }
}

/**
 * Executes owner-only coordinator management actions.
 * Enforces:
 * - Active owner role verification (rejects anonymous, inactive, or regular coordinators)
 * - No duplicate Auth accounts or duplicate invitations
 * - Honest Auth SMTP failure reporting
 * - Last active owner deactivation protection
 * - New/added coordinators always receive role = 'coordinator'
 */
export async function executeManageCoordinatorAction(
  store: CoordinatorManagerStore,
  authAdmin: AuthAdminAdapter,
  callerUserId: string | null,
  payload: ManageCoordinatorAction,
): Promise<
  | { coordinators: ManagedCoordinatorView[] }
  | {
    coordinator: ManagedCoordinatorView
    message: string
    invitationStatus?: 'accepted'
    membershipStatus?: 'created'
  }
> {
  if (!callerUserId || !UUID_REGEX.test(callerUserId)) {
    throw new CoordinatorActionError(401, 'Authentication required.')
  }

  const caller = await store.getCoordinatorByUserId(callerUserId)
  if (!caller || !caller.is_active) {
    throw new CoordinatorActionError(403, 'Forbidden: active coordinator account required.')
  }
  if (caller.role !== 'owner') {
    throw new CoordinatorActionError(
      403,
      'Forbidden: only active coordinator owners can manage coordinators.',
    )
  }

  if (payload.action === 'list') {
    const [rows, authUsers] = await Promise.all([
      store.listCoordinators(),
      authAdmin.listAllUsers(),
    ])
    const authById = new Map(authUsers.map((u) => [u.id, u]))
    return {
      coordinators: rows.map((row) => ({
        ...row,
        activation_status: resolveActivationStatus(row, authById.get(row.user_id)),
      })),
    }
  }

  if (payload.action === 'invite') {
    const { email, fullName } = validateCoordinatorInputs(payload.email, payload.fullName)

    const existingMembership = await store.getCoordinatorByEmail(email)
    if (existingMembership) {
      if (existingMembership.is_active) {
        throw new CoordinatorActionError(
          409,
          'An active coordinator membership already exists for this email address.',
        )
      }
      throw new CoordinatorActionError(
        409,
        'A deactivated coordinator membership already exists for this email. Reactivate it from the list instead of sending a duplicate invitation.',
      )
    }

    const existingAuthUser = await authAdmin.findUserByEmail(email)
    if (existingAuthUser) {
      throw new CoordinatorActionError(
        409,
        'A Supabase Auth account already exists for this email. Use "Add Existing Auth Account" instead of sending a duplicate invitation.',
      )
    }

    const inviteRes = await authAdmin.inviteUserByEmail(email, fullName)
    if (!inviteRes.ok) {
      throw new CoordinatorActionError(
        502,
        'Invitation could not be sent. Check Supabase Auth email configuration and function logs; no coordinator record was created.',
        { invitationStatus: 'failed', membershipStatus: 'not_created' },
      )
    }

    let inserted: ManagedCoordinatorRow
    try {
      inserted = await store.insertCoordinator({
        user_id: inviteRes.user.id,
        email,
        full_name: fullName,
        role: 'coordinator',
        is_active: true,
      })
    } catch {
      logEvent('manage-coordinators', 'invitation_membership_failed', {
        operation: 'invite',
        outcome: 'reconciliation_required',
      })
      throw new CoordinatorActionError(
        502,
        'Supabase Auth accepted the invitation request, but coordinator membership could not be confirmed. The Auth account was not deleted. Check the coordinator list; if no membership exists, use Add Existing Auth Account to reconcile without sending another invitation.',
        {
          invitationStatus: 'accepted',
          membershipStatus: 'unknown',
          reconciliationAction: 'add_existing',
        },
      )
    }

    return {
      coordinator: {
        ...inserted,
        activation_status: resolveActivationStatus(inserted, inviteRes.user),
      },
      message: `Supabase Auth accepted the invitation request and coordinator membership was created for ${email}. Email delivery depends on Supabase Auth configuration.`,
      invitationStatus: 'accepted',
      membershipStatus: 'created',
    }
  }

  if (payload.action === 'add_existing') {
    const { email, fullName } = validateCoordinatorInputs(payload.email, payload.fullName)

    const existingAuthUser = await authAdmin.findUserByEmail(email)
    if (!existingAuthUser) {
      throw new CoordinatorActionError(
        404,
        'No existing Supabase Auth account was found for that email. Use "Send Invitation" for new users.',
      )
    }

    const existingById = await store.getCoordinatorByUserId(existingAuthUser.id)
    const existingByEmail = existingById ?? (await store.getCoordinatorByEmail(email))

    if (existingByEmail) {
      if (existingByEmail.is_active) {
        throw new CoordinatorActionError(
          409,
          'This existing Auth user is already an active coordinator.',
        )
      }
      const reactivated = await store.setCoordinatorActive(
        existingByEmail.user_id,
        true,
        fullName,
      )
      return {
        coordinator: {
          ...reactivated,
          activation_status: resolveActivationStatus(reactivated, existingAuthUser),
        },
        message: `Existing Auth user ${email} reactivated as a coordinator.`,
      }
    }

    const inserted = await store.insertCoordinator({
      user_id: existingAuthUser.id,
      email,
      full_name: fullName,
      role: 'coordinator',
      is_active: true,
    })

    return {
      coordinator: {
        ...inserted,
        activation_status: resolveActivationStatus(inserted, existingAuthUser),
      },
      message: `Existing Auth user ${email} added as a coordinator without creating a duplicate Auth account.`,
    }
  }

  if (payload.action === 'deactivate') {
    const userId = (payload.userId ?? '').trim()
    if (!UUID_REGEX.test(userId)) {
      throw new CoordinatorActionError(400, 'Invalid coordinator user ID.')
    }

    const target = await store.getCoordinatorByUserId(userId)
    if (!target) {
      throw new CoordinatorActionError(404, 'Coordinator record not found.')
    }
    if (!target.is_active) {
      throw new CoordinatorActionError(400, 'Coordinator is already deactivated.')
    }
    if (target.role === 'owner') {
      const activeOwners = await store.countActiveOwners()
      if (activeOwners <= 1) {
        throw new CoordinatorActionError(
          400,
          'Cannot deactivate the last active coordinator owner.',
        )
      }
    }

    const updated = await store.setCoordinatorActive(userId, false)
    return {
      coordinator: {
        ...updated,
        activation_status: 'deactivated',
      },
      message: `${updated.email} has been deactivated and no longer has coordinator access.`,
    }
  }

  if (payload.action === 'reactivate') {
    const userId = (payload.userId ?? '').trim()
    if (!UUID_REGEX.test(userId)) {
      throw new CoordinatorActionError(400, 'Invalid coordinator user ID.')
    }

    const target = await store.getCoordinatorByUserId(userId)
    if (!target) {
      throw new CoordinatorActionError(404, 'Coordinator record not found.')
    }
    if (target.is_active) {
      throw new CoordinatorActionError(400, 'Coordinator is already active.')
    }

    const updated = await store.setCoordinatorActive(userId, true)
    const authUser = await authAdmin.findUserByEmail(updated.email)
    return {
      coordinator: {
        ...updated,
        activation_status: resolveActivationStatus(updated, authUser ?? undefined),
      },
      message: `${updated.email} has been reactivated.`,
    }
  }

  throw new CoordinatorActionError(400, 'Unsupported coordinator management action.')
}

export interface ManageCoordinatorsHttpResult {
  status: number
  body: Record<string, unknown>
}

/**
 * Pure HTTP-level coordinator management handler separating caller JWT
 * verification from the administrative service-role data/auth stores.
 */
export async function handleManageCoordinatorsHttp(params: {
  authorizationHeader: string | null
  verifyCallerJwt: (jwt: string) => Promise<string | null>
  rawBody: unknown
  store: CoordinatorManagerStore
  authAdmin: AuthAdminAdapter
}): Promise<ManageCoordinatorsHttpResult> {
  const jwt = (params.authorizationHeader ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!jwt) {
    logEvent('manage-coordinators', 'authentication_failed', {
      operation: 'owner_management',
      code: 'missing_token',
    })
    return { status: 401, body: { error: 'Authentication required.' } }
  }

  let callerUserId: string | null = null
  try {
    callerUserId = await params.verifyCallerJwt(jwt)
  } catch {
    callerUserId = null
  }

  if (!callerUserId) {
    logEvent('manage-coordinators', 'authentication_failed', {
      operation: 'owner_management',
      code: 'invalid_token',
    })
    return { status: 401, body: { error: 'Invalid or expired authentication session.' } }
  }

  const parsed = parseManageCoordinatorAction(params.rawBody)
  if (!parsed) {
    return { status: 400, body: { error: 'Invalid action or request fields.' } }
  }

  try {
    const result = await executeManageCoordinatorAction(
      params.store,
      params.authAdmin,
      callerUserId,
      parsed as ManageCoordinatorAction,
    )
    return { status: 200, body: result as Record<string, unknown> }
  } catch (err) {
    if (err instanceof CoordinatorActionError) {
      return {
        status: err.status,
        body: { error: err.message, ...err.details },
      }
    }
    logEvent('manage-coordinators', 'management_action_failed', { code: 'internal_error' })
    return { status: 500, body: { error: 'Coordinator management request failed.' } }
  }
}
