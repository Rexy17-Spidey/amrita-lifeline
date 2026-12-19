# Amrita Lifeline — Initial Coordinator Account Setup (`ADMIN_SETUP.md`)

This guide explains how to authorise your first campus coordinator account securely using Supabase Authentication and the `public.coordinators` allowlist table.

> **Security Notes**
> - Coordinator privileges are verified exclusively in the database via `public.coordinators` and `public.is_authorised_coordinator()`.
> - Never hardcode an admin password, create a backdoor login, expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code, or grant coordinator access via user-editable metadata.
> - Disable public self-signup in Supabase (`Authentication > Providers > Email`) so visitors cannot create arbitrary accounts.

---

## Step-by-Step First Coordinator Setup

1. **Open Supabase Dashboard**
   - Sign in to [Supabase Dashboard](https://supabase.com/dashboard) and select your Amrita Lifeline project.
   - Ensure you have already executed [`supabase/schema.sql`](supabase/schema.sql) (or the incremental migrations in `supabase/migrations/`) in **SQL Editor**.

2. **Navigate to `Authentication > Users`**
   - In the left sidebar, open **Authentication** → **Users**.

3. **Add Your Institutional Email Using `Send Invitation`**
   - Click **Add user** → **Send invitation** (or **Invite user**).
   - Enter your institutional email address (e.g., `<your-institutional-email>`) and send the invitation.

4. **Accept the Invitation and Set Your Own Password**
   - Open the invitation email in your institutional inbox, follow the verification link, and set your own strong password.
   - *(If your project does not have a custom redirect page configured for invitation links, you can also set or reset your password from **Authentication > Users** via **Send password recovery** after configuring your Auth Site URL.)*

5. **Copy Your Supabase Auth User UUID**
   - Return to **Authentication** → **Users** in the Supabase Dashboard.
   - Locate your email row and copy the **User UID** (UUID, e.g. `00000000-0000-0000-0000-000000000000`).

6. **Add This UUID to `public.coordinators` as the Initial Owner**
   - Open **SQL Editor** in the Supabase Dashboard and run [`supabase/migrations/20261218_coordinator_roles.sql`](supabase/migrations/20261218_coordinator_roles.sql) if upgrading an existing database, then ensure your initial owner record exists:

   ```sql
   insert into public.coordinators (user_id, email, full_name, role, is_active)
   values (
     '<YOUR_SUPABASE_AUTH_USER_UUID>',
     '<YOUR_INSTITUTIONAL_EMAIL>',
     '<YOUR_FULL_NAME>',
     'owner',
     true
   );
   ```

   *(Exact table columns in `public.coordinators`: `user_id uuid primary key`, `email text not null unique`, `full_name text`, `role text not null default 'coordinator'`, `is_active boolean not null default true`, `created_at timestamptz not null default now()`.)*

7. **Confirm That Your Account Is Active**
   - Run this query in **SQL Editor** to confirm your row exists, `role = 'owner'`, and `is_active = true`:

   ```sql
   select user_id, email, full_name, role, is_active, created_at
   from public.coordinators
   where user_id = '<YOUR_SUPABASE_AUTH_USER_UUID>';
   ```

8. **Open `/coordinator/login` and Sign In**
   - Ensure your frontend `.env` file has your project's `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (copied from `.env.example`).
   - In Supabase Dashboard → **Authentication** → **URL Configuration** → **Redirect URLs**, include `https://amrita-lifeline.vercel.app/update-password` so coordinator **Forgot password?** recovery emails redirect cleanly.
   - Start the app (`npm run dev`) or open your deployed site and visit `/coordinator/login`.
   - Sign in using your institutional email and the password you set in Step 4.

---

## Verifying Coordinator Access & Security Boundaries

1. **Authorised Login Succeeds:** Signing in at `/coordinator/login` redirects to `/coordinator`, displays your email at the top of the Coordinator Dashboard, and loads Donor Registrations, Blood Requests, Search & Blood-Group Filters, Notification Settings, and Demo Controls (`Run Demo` / `Clear Demo Data`).
2. **Unauthorised Authenticated Users Are Blocked:** If an authenticated Supabase user exists in `auth.users` without an active row (`is_active = true`) in `public.coordinators`, `verifyCurrentCoordinator()` returns `null`, signs them out on `/coordinator/login`, and all RLS policies (`public.is_authorised_coordinator()`) deny `SELECT`/`UPDATE`/`DELETE` access on `donors`, `blood_requests`, `notification_settings`, and `notification_deliveries`.
3. **Public Visitors Cannot Access Private Data:** Unauthenticated visitors accessing `/coordinator` are redirected to `/coordinator/login`, and Supabase RLS blocks public `SELECT` queries on `donors` and `blood_requests`.
4. **No Self-Promotion:** `public.coordinators` has RLS enabled with `SELECT` restricted to `user_id = auth.uid()` and **zero** client `INSERT`, `UPDATE`, or `DELETE` policies, preventing users from promoting themselves to coordinators.

## Ongoing Coordinator Administration

After the initial owner is active, use **Coordinator Dashboard → Manage Coordinators** to invite a new coordinator, add an existing Supabase Auth account, deactivate/reactivate a membership, or review the membership list. The management Edge Function independently validates the caller's Supabase JWT and checks the caller's current active `owner` membership on every request. Do not add coordinators by editing `user_metadata`, and do not give coordinator accounts direct SQL access.

Deactivation updates the membership in `public.coordinators`; privileged Edge Function and RLS checks consult that active membership, so a still-valid Auth session does not preserve coordinator access. The last active owner cannot be deactivated or demoted. Keep at least two active owners if operationally feasible; if the only owner account is lost, restore ownership through an authenticated database administrator using a reviewed, audited recovery procedure.

The initial owner email is `rahulvinaykumar68@gmail.com`. It is not a hard-coded application privilege: the authoritative permission is the active `owner` row linked to that user's Supabase Auth UUID. After applying `20261220_last_active_owner_delete_guard.sql`, database triggers serialize owner deactivation, demotion and deletion checks; deleting an Auth user that would cascade away the final active owner is rejected too.

## Applying Incremental Migrations

For an existing database, inspect the deployed schema and migration history first. Execute only migrations that are not already represented in that database, in the order documented in the root [README](README.md). Apply `20261219_notification_reliability.sql`, then `20261220_last_active_owner_delete_guard.sql`, after the existing coordinator migrations and before deploying code that depends on them. The migrations are not run by the deployment workflow. Take/verify a backup and test the SQL against a staging project first; never paste them into production without a change window and rollback plan.

Do not use `schema.sql` as an upgrade script on a populated project. It describes the expected full schema for a fresh installation; incremental migrations are the supported upgrade path.
