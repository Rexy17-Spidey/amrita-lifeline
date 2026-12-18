import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  CoordinatorActionError,
  executeManageCoordinatorAction,
  type AuthAdminAdapter,
  type AuthUserSummary,
  type CoordinatorManagerStore,
  type ManageCoordinatorAction,
  type ManagedCoordinatorRow,
} from '../_shared/coordinatorManager.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const siteBaseUrl = (Deno.env.get('PUBLIC_SITE_URL') ?? 'https://amrita-lifeline.vercel.app').replace(
    /\/+$/,
    '',
  )

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server Supabase configuration is incomplete.' }, 500)
  }

  const authHeader = req.headers.get('Authorization') ?? ''
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!jwt) {
    return jsonResponse({ error: 'Authentication required.' }, 401)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const {
    data: { user: callerUser },
    error: callerAuthError,
  } = await adminClient.auth.getUser(jwt)

  if (callerAuthError || !callerUser) {
    return jsonResponse({ error: 'Invalid or expired authentication session.' }, 401)
  }

  const rawBody = (await req.json().catch(() => ({}))) as Partial<ManageCoordinatorAction>
  if (!rawBody || typeof rawBody.action !== 'string') {
    return jsonResponse({ error: 'Missing action.' }, 400)
  }

  const store: CoordinatorManagerStore = {
    async getCoordinatorByUserId(userId) {
      const { data, error } = await adminClient
        .from('coordinators')
        .select('user_id, email, full_name, role, is_active, created_at')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data as ManagedCoordinatorRow | null
    },

    async getCoordinatorByEmail(email) {
      const { data, error } = await adminClient
        .from('coordinators')
        .select('user_id, email, full_name, role, is_active, created_at')
        .ilike('email', email.trim().toLowerCase())
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data as ManagedCoordinatorRow | null
    },

    async listCoordinators() {
      const { data, error } = await adminClient
        .from('coordinators')
        .select('user_id, email, full_name, role, is_active, created_at')
        .order('created_at', { ascending: true })
      if (error) throw new Error(error.message)
      return (data ?? []) as ManagedCoordinatorRow[]
    },

    async countActiveOwners() {
      const { count, error } = await adminClient
        .from('coordinators')
        .select('user_id', { count: 'exact', head: true })
        .eq('role', 'owner')
        .eq('is_active', true)
      if (error) throw new Error(error.message)
      return count ?? 0
    },

    async insertCoordinator(row) {
      const { data, error } = await adminClient
        .from('coordinators')
        .insert(row)
        .select('user_id, email, full_name, role, is_active, created_at')
        .single()
      if (error || !data) {
        throw new Error(error?.message || 'Failed to save coordinator record.')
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
        throw new Error(error?.message || 'Failed to update coordinator status.')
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
      if (error) throw new Error(error.message)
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
        return {
          ok: false,
          error: error?.message || 'Invitation email delivery failed.',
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

  try {
    const result = await executeManageCoordinatorAction(
      store,
      authAdmin,
      callerUser.id,
      rawBody as ManageCoordinatorAction,
    )
    return jsonResponse(result, 200)
  } catch (err) {
    if (err instanceof CoordinatorActionError) {
      return jsonResponse({ error: err.message }, err.status)
    }
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Coordinator management error.' },
      500,
    )
  }
})
