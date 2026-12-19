import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  createEdgeHandler,
  jsonResponse,
  logEvent,
  readJsonObject,
} from '../_shared/http.ts'
import {
  handleManageCoordinatorsHttp,
  type AuthAdminAdapter,
  type AuthUserSummary,
  type CoordinatorManagerStore,
  type ManagedCoordinatorRow,
} from '../_shared/coordinatorManager.ts'

function throwDbError(operation: string, error: { code?: string; message?: string } | null): never {
  logEvent('manage-coordinators', 'database_error', {
    operation,
    code: error?.code ?? 'unknown',
  })
  throw new Error(`Database operation failed: ${operation}.`)
}

Deno.serve(createEdgeHandler('manage-coordinators', async (req: Request) => {
    const response = await (async (): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok')
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim()
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim()
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
  const siteBaseUrl = (Deno.env.get('PUBLIC_SITE_URL') ?? 'https://amrita-lifeline.vercel.app').replace(
    /\/+$/,
    '',
  )

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    logEvent('manage-coordinators', 'configuration_error', { code: 'missing_supabase_config' })
    return jsonResponse({ error: 'Server configuration is incomplete.' }, 500)
  }

  // Dedicated caller-auth client: validates the caller's JWT only.
  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  // Separate server-side service-role client: strictly for administrative DB & Auth Admin operations.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  const rawBody = await readJsonObject(req)

  const store: CoordinatorManagerStore = {
    async getCoordinatorByUserId(userId) {
      const { data, error } = await adminClient
        .from('coordinators')
        .select('user_id, email, full_name, role, is_active, created_at')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throwDbError('getCoordinatorByUserId', error)
      return data as ManagedCoordinatorRow | null
    },

    async getCoordinatorByEmail(email) {
      const { data, error } = await adminClient
        .from('coordinators')
        .select('user_id, email, full_name, role, is_active, created_at')
        .ilike('email', email.trim().toLowerCase())
        .maybeSingle()
      if (error) throwDbError('getCoordinatorByEmail', error)
      return data as ManagedCoordinatorRow | null
    },

    async listCoordinators() {
      const { data, error } = await adminClient
        .from('coordinators')
        .select('user_id, email, full_name, role, is_active, created_at')
        .order('created_at', { ascending: true })
      if (error) throwDbError('listCoordinators', error)
      return (data ?? []) as ManagedCoordinatorRow[]
    },

    async countActiveOwners() {
      const { count, error } = await adminClient
        .from('coordinators')
        .select('user_id', { count: 'exact', head: true })
        .eq('role', 'owner')
        .eq('is_active', true)
      if (error) throwDbError('countActiveOwners', error)
      return count ?? 0
    },

    async insertCoordinator(row) {
      const { data, error } = await adminClient
        .from('coordinators')
        .insert(row)
        .select('user_id, email, full_name, role, is_active, created_at')
        .single()
      if (error || !data) {
        throwDbError('insertCoordinator', error ?? { message: 'Failed to save coordinator record.' })
      }
      return data as ManagedCoordinatorRow
    },

    async setCoordinatorActive(userId, isActive, fullName) {
      const updates: { is_active: boolean; full_name?: string } = { is_active: isActive }
      if (fullName !== undefined) {
        updates.full_name = fullName
      }
      const { data, error } = await adminClient
        .from('coordinators')
        .update(updates)
        .eq('user_id', userId)
        .select('user_id, email, full_name, role, is_active, created_at')
        .single()
      if (error || !data) {
        throwDbError('setCoordinatorActive', error ?? { message: 'Failed to update coordinator status.' })
      }
      return data as ManagedCoordinatorRow
    },
  }

  async function fetchAllAuthUsers(): Promise<AuthUserSummary[]> {
    const collected: AuthUserSummary[] = []
    let page = 1
    const perPage = 200
    while (page <= 20) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage })
      if (error) {
        logEvent('manage-coordinators', 'auth_admin_error', {
          operation: 'list_users',
          code: error.status ? String(error.status) : 'unknown',
        })
        throw new Error('Coordinator account lookup failed.')
      }
      const batch = data?.users ?? []
      for (const u of batch) {
        if (u.email) {
          collected.push({
            id: u.id,
            email: u.email.toLowerCase(),
            email_confirmed_at: u.email_confirmed_at ?? null,
            last_sign_in_at: u.last_sign_in_at ?? null,
          })
        }
      }
      if (batch.length < perPage) break
      page += 1
    }
    return collected
  }

  const authAdmin: AuthAdminAdapter = {
    async listAllUsers() {
      return fetchAllAuthUsers()
    },

    async findUserByEmail(email) {
      const target = email.trim().toLowerCase()
      const all = await fetchAllAuthUsers()
      return all.find((u) => u.email === target) ?? null
    },

    async inviteUserByEmail(email, fullName) {
      const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
        redirectTo: `${siteBaseUrl}/update-password`,
      })

      if (error || !data?.user) {
        logEvent('manage-coordinators', 'auth_admin_error', {
          operation: 'invite',
          code: error?.status ? String(error.status) : 'unknown',
        })
        return {
          ok: false,
          error: 'supabase_auth_invitation_failed',
        }
      }

      return {
        ok: true,
        user: {
          id: data.user.id,
          email: (data.user.email ?? email).toLowerCase(),
          email_confirmed_at: data.user.email_confirmed_at ?? null,
          last_sign_in_at: data.user.last_sign_in_at ?? null,
        },
      }
    },
  }

  const result = await handleManageCoordinatorsHttp({
    authorizationHeader: req.headers.get('Authorization'),
    async verifyCallerJwt(jwt) {
      const {
        data: { user },
        error,
      } = await authClient.auth.getUser(jwt)
      if (error || !user) return null
      return user.id
    },
    rawBody,
    store,
    authAdmin,
  })

  const rawAction = rawBody && typeof rawBody.action === 'string' ? rawBody.action : ''
  const action = ['list', 'invite', 'add_existing', 'deactivate', 'reactivate'].includes(rawAction)
    ? rawAction
    : 'invalid'
  logEvent('manage-coordinators', 'management_request_completed', {
    operation: action,
    status: result.status,
    outcome: result.status < 400 ? 'success' : 'rejected',
  })
  return jsonResponse(result.body, result.status)
    })()
    return response
  }, {
    publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL'),
    allowedOrigins: Deno.env.get('ALLOWED_ORIGINS'),
  }))
