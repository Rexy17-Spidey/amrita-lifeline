# Amrita Lifeline — Complete Security & Architecture Audit

**Application URL:** `https://amrita-lifeline.vercel.app`  
**GitHub Repository:** `https://github.com/Rexy17-Spidey/amrita-lifeline` (`main`)  
**Supabase Project Ref:** `pjoeqzjfvuxefzoqvlol`  
**Primary Owner:** `rahulvinaykumar68@gmail.com`  
**Audit Date:** 2026-12-20  

> [!IMPORTANT]
> **Verification Boundary**  
> Local validation now includes 57 Vitest tests (mocks/static assertions), a production Vite build, and Deno type checks of all six Edge Function entry points. These do not establish hosted PostgreSQL migration behavior, RLS/grant state, Auth SMTP, Resend delivery, webhook configuration, or deployed Edge Function settings. Those require staging verification.

---

## 1. Complete Project Inventory & Architecture Overview

### Frontend (`src/`)
- **Entry & Router ([App.tsx](file:///c:/Users/rahul/Desktop/blood/src/App.tsx)):**
  - `/` -> [Home.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/Home.tsx)
  - `/donate` -> [DonorRegistration.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/DonorRegistration.tsx)
  - `/request` -> [RequestBlood.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/RequestBlood.tsx)
  - `/notifications/opt-out` -> [NotificationOptOut.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/NotificationOptOut.tsx)
  - `/coordinator/login` -> [CoordinatorLogin.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/CoordinatorLogin.tsx)
  - `/coordinator/forgot-password` -> [ForgotPassword.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/ForgotPassword.tsx)
  - `/update-password` -> [UpdatePassword.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/UpdatePassword.tsx)
  - `/coordinator` -> [ProtectedCoordinatorRoute.tsx](file:///c:/Users/rahul/Desktop/blood/src/components/ProtectedCoordinatorRoute.tsx) wrapping [CoordinatorDashboard.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/CoordinatorDashboard.tsx)
- **Reusable Components ([src/components/](file:///c:/Users/rahul/Desktop/blood/src/components)):** `BloodGroupSelector.tsx`, `BrandMark.tsx`, `Footer.tsx`, `ManageCoordinatorsPanel.tsx`, `Modal.tsx`, `Navbar.tsx`, `ProtectedCoordinatorRoute.tsx`, `StatusAlert.tsx`.
- **Hooks, Client & Logic:**
  - [useCoordinatorAuth.ts](file:///c:/Users/rahul/Desktop/blood/src/hooks/useCoordinatorAuth.ts)
  - [supabase.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/supabase.ts) (creates browser client from `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` only)
  - [api.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/api.ts) (Supabase queries, coordinator lookup, Edge Function invocations)
  - [validation.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/validation.ts), [constants.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/constants.ts), [demoEngine.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/demoEngine.ts), [database.ts](file:///c:/Users/rahul/Desktop/blood/src/types/database.ts).

### Backend (`supabase/`)
- **Schema & Migrations:** [schema.sql](file:///c:/Users/rahul/Desktop/blood/supabase/schema.sql) and 8 incremental migrations in [supabase/migrations/](file:///c:/Users/rahul/Desktop/blood/supabase/migrations).
- **Edge Functions (`supabase/functions/`):**
  - `verify-donor-email` (`verify_jwt = false` in `config.toml`)
  - `verify-request-contact` (`verify_jwt = false` in `config.toml`)
  - `notify-matching-donors` (`verify_jwt = false` in `config.toml`)
  - `donor-opt-out` (`verify_jwt = false` in `config.toml`)
  - `manage-coordinators` (`verify_jwt = true` gateway default)
  - `send-test-notification` (`verify_jwt = true` gateway default; included in the manual deployment workflow)
- **Shared Edge Function Modules (`supabase/functions/_shared/`):** `coordinatorManager.ts`, `emailProvider.ts`, `messageTemplate.ts`, `notificationEngine.ts`, `security.ts`, `testEmailEngine.ts`.

### System Communication Flow
```
Browser (Vercel SPA: amrita-lifeline.vercel.app)
  |-- HTTPS (Anon Key / User JWT) --> Supabase PostgREST (RLS-enforced reads/writes)
  |-- HTTPS (User JWT)            --> Supabase Auth (Login, Forgot/Update Password)
  |-- HTTPS (Anon Key / User JWT) --> Supabase Edge Functions (OTP, Opt-Out, Notifications, Manage Coordinators)
                                        |-- Service Role Key --> PostgreSQL (public schema) & Auth Admin API
                                        |-- HTTPS Bearer Key --> Resend API (transactional/alert emails)
Supabase Database Webhook (public.blood_requests UPDATE)
  |-- HTTPS POST + x-webhook-secret --> notify-matching-donors Edge Function
GitHub (Rexy17-Spidey/amrita-lifeline, main branch)
  |-- Auto-deploy push -------------> Vercel (frontend SPA build only)
  |-- Manual workflow_dispatch -----> Deno validation -> GitHub Actions -> Supabase Edge Functions (6 functions)
```

### Inventory Observations (Unused / Unsynced Items Found)
- **`send-test-notification` Edge Function:** Included in [deploy-supabase-functions.yml](file:///c:/Users/rahul/Desktop/blood/.github/workflows/deploy-supabase-functions.yml), after Deno validation. Deployment itself and the hosted `DEMO_TEST_EMAIL` configuration remain unverified.
- **`tsconfig.app.tsbuildinfo` & `tsconfig.node.tsbuildinfo`:** Ignored by `.gitignore` and generated during `tsc -b`.
- **No unnecessary npm dependencies:** Production dependencies are minimal (`@supabase/supabase-js`, `lucide-react`, `react`, `react-dom`, `react-router-dom`).

---

## 2. Database Security Audit (`public` Schema)

All 11 tables in [schema.sql](file:///c:/Users/rahul/Desktop/blood/supabase/schema.sql) have `ENABLE ROW LEVEL SECURITY`.

| Table | RLS Enabled | `anon` Grants & Access | `authenticated` Grants & Access | `service_role` Grants (`schema.sql`) | Sensitive Columns & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `departments` | Yes | `SELECT` active rows (`is_active = true`) | `SELECT` active rows | Confirm project default privileges | None (`name`, `is_active`, `sort_order`). |
| `coordinators` | Yes | **None** (`REVOKE ALL`) | `SELECT` own row only (`user_id = auth.uid()`) | Explicit `SELECT, INSERT, UPDATE, DELETE` in schema and `20261218_service_role_coordinators_grant.sql` | `user_id`, `email`, `role`, `is_active`. Writes strictly via `manage-coordinators`. |
| `donors` | Yes | `INSERT` only (`consent = true`, `approval_status = 'pending'`, `email_verified_at is null`, `notification_opt_out_at is null`) | `SELECT, UPDATE, DELETE` only if `is_authorised_coordinator()` | Explicit server grant in schema and `20261219_notification_reliability.sql` | `full_name`, `institutional_email`, `phone`, `roll_number`, `unsubscribe_token`. Unique case-insensitive `roll_number` index. |
| `blood_requests` | Yes | `INSERT` only (`units_required 1..20`, `contact_verified = false`, `email_verified = false`, `phone_verified = false`, `verification_method = 'pending'`, `status = 'pending_verification'`) | `SELECT, UPDATE, DELETE` only if `is_authorised_coordinator()` | Explicit server grant in schema and `20261219_notification_reliability.sql` | `requester_name`, `requester_phone`, `requester_email`. |
| `notification_settings` | Yes | **None** | `SELECT, UPDATE` only if `is_authorised_coordinator()` | Explicit server grant in schema and `20261219_notification_reliability.sql` | Singleton (`check (id = 1)`). FK `updated_by -> auth.users(id)`. |
| `notification_deliveries` | Yes | **None** | `SELECT` only if `is_authorised_coordinator()` | Explicit server grant in schema and `20261219_notification_reliability.sql` | FKs `request_id`, `donor_id` (`ON DELETE CASCADE`); `UNIQUE (request_id, donor_id, channel)`. |
| `test_notification_deliveries` | Yes | **None** | `SELECT` only if `is_authorised_coordinator()` | Explicit server grant in schema and `20261219_notification_reliability.sql` | FKs `request_id`, `donor_id` (`ON DELETE CASCADE`); `UNIQUE (request_id, donor_id, channel)`. |
| `donor_email_verifications` | Yes | **None** | **None** (`REVOKE ALL`) | Explicit server grant in schema and `20261219_notification_reliability.sql` | `code_hash` (HMAC-SHA256), `attempt_count`, `send_count`. FK `donor_id -> donors(id)`. |
| `request_verifications` | Yes | **None** | **None** (`REVOKE ALL`) | Explicit server grant in schema and `20261219_notification_reliability.sql` | `code_hash` (HMAC-SHA256), `attempt_count`, `send_count`. FK `request_id -> blood_requests(id)`. |
| `opt_out_verifications` | Yes | **None** | **None** (`REVOKE ALL`) | Explicit server grant in schema and `20261219_notification_reliability.sql` | `email_key` (HMAC), `code_hash` (HMAC). |
| `rate_limits` | Yes | **None** | **None** (`REVOKE ALL`) | Explicit server grant in schema and `20261219_notification_reliability.sql` | `bucket_key` (hashed IP or email HMAC), `hit_count`. |

*\*Note on `service_role` Grants:* PostgreSQL checks table `GRANT` privileges before RLS. The fresh-install schema explicitly grants the required server-side table privileges. For upgrades, [20261218_service_role_coordinators_grant.sql](file:///c:/Users/rahul/Desktop/blood/supabase/migrations/20261218_service_role_coordinators_grant.sql) grants coordinator-table access and `20261219_notification_reliability.sql` grants the application tables used by Edge Functions. Verify effective grants in staging after applying the needed migrations; hosted privileges have not been independently inspected.

### Database Functions & Triggers Security
- **`public.is_authorised_coordinator()`**: `SECURITY DEFINER`, `STABLE`, `SET search_path = public`. Checks `c.user_id = auth.uid() AND c.is_active = true`. Execution revoked from `PUBLIC` and granted only to `authenticated`.
- **`public.is_coordinator_owner()`**: `SECURITY DEFINER`, `STABLE`, `SET search_path = public`. Checks `c.user_id = auth.uid() AND c.is_active = true AND c.role = 'owner'`. Execution revoked from `PUBLIC` and granted only to `authenticated`.
- **`public.normalise_donor_fields()` & `public.normalise_blood_request_fields()`**: `SET search_path = public`, trigger-only (`BEFORE INSERT OR UPDATE`).
- **Role escalation protection (`public.coordinators`):**
  - `role` check constraint permits only `'owner' | 'coordinator'`.
  - No `INSERT`, `UPDATE`, or `DELETE` grants exist for `anon` or `authenticated`.
  - Only `user_id = auth.uid()` `SELECT` policy exists for `authenticated` (prevents enumerating other coordinators).
  - Administrative writes occur exclusively through `manage-coordinators` after validating caller JWT and verifying active `role = 'owner'`.

### Data Retention Note
- Donor registrations, blood requests, delivery logs, and verification/rate-limit rows do not currently have automated TTL cleanup (`DELETE` cron). Expired verification rows (`expires_at`) and old `rate_limits` rows remain harmless in server-only tables until overwritten by subsequent requests or manually pruned.

---

## 3. Authentication & Edge Functions Security Audit

### Authentication Flows
- **Coordinator Login ([CoordinatorLogin.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/CoordinatorLogin.tsx)):** Calls `supabase.auth.signInWithPassword()`, then queries `verifyCurrentCoordinator()` (`user_id = auth.uid()` and `is_active = true`). Inactive or unlisted Auth accounts are immediately signed out via `supabase.auth.signOut()` and rejected.
- **Protected Route ([ProtectedCoordinatorRoute.tsx](file:///c:/Users/rahul/Desktop/blood/src/components/ProtectedCoordinatorRoute.tsx)):** Blocks `/coordinator` render until `useCoordinatorAuth()` confirms an active coordinator record; error states surface diagnostics without bypassing checks; missing sessions redirect to `/coordinator/login`.
- **Password Recovery ([ForgotPassword.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/ForgotPassword.tsx), [UpdatePassword.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/UpdatePassword.tsx)):** Calls `supabase.auth.resetPasswordForEmail(email, { redirectTo: 'https://amrita-lifeline.vercel.app/update-password' })`, listens for `PASSWORD_RECOVERY` / established recovery session, calls `supabase.auth.updateUser({ password })`, and re-verifies coordinator membership via `verifyCurrentCoordinator()`. Never inserts or modifies `public.coordinators`.
- **Auth Dashboard Settings (Requires Hosted Dashboard Verification):** In Supabase Dashboard -> **Authentication**, verify:
  - **Site URL:** `https://amrita-lifeline.vercel.app`
  - **Redirect URLs:** `https://amrita-lifeline.vercel.app/update-password` (and `http://localhost:5173/update-password` if testing locally)
  - **Public Signups:** Disable public Auth user signups ("Allow new users to sign up" = OFF) if only invited coordinators should have Auth accounts, since public donors/requesters do not use Supabase Auth.
  - **Custom SMTP:** Configure custom SMTP in Supabase Auth -> SMTP Settings for coordinator invitations & reliable password recovery (explained in `AMRITA_LIFELINE_EMAIL_WORKFLOW.md`).

### All Six Edge Function Deployment Targets

| Function | `verify_jwt` | Caller Auth Mechanism | Tables Accessed | Rate Limits / Anti-Abuse |
| :--- | :--- | :--- | :--- | :--- |
| `verify-donor-email` | `false` | Public (`donorId` UUID + matching unverified `donors` email + domain allowlist) | `rate_limits`, `donors`, `donor_email_verifications` | IP limit `20 / 15m`; `60s` resend cooldown; `5` sends max; `5` attempts max; `15m` OTP expiry; HMAC-SHA256 |
| `verify-request-contact` | `false` | Public (`requestId` UUID + matching `blood_requests` email) | `rate_limits`, `blood_requests`, `request_verifications` | IP limit `20 / 15m`; `60s` resend cooldown; `5` sends max; `5` attempts max; `15m` OTP expiry; HMAC-SHA256 |
| `notify-matching-donors` | `false` | Dual: constant-time `x-webhook-secret` header **OR** coordinator bearer JWT (`getUser(jwt)` + active `coordinators` row) | `coordinators`, `blood_requests`, `notification_settings`, `donors`, `notification_deliveries` | Atomic `notification_deliveries` slot claiming via `UNIQUE (request_id, donor_id, channel)` prevents duplicates |
| `donor-opt-out` | `false` | Public: 256-bit rotated `unsubscribe_token` **OR** email OTP verification (`opt_out_verifications`) | `rate_limits`, `donors`, `opt_out_verifications` | IP limit `15 / 15m`; per-email HMAC key `5 / 1h`; `60s` cooldown; `5` sends/attempts; non-enumerating generic responses |
| `manage-coordinators` | `true` | Gateway JWT + separate `authClient.auth.getUser(jwt)` + `adminClient` owner check (`role='owner'`, `is_active=true`) | `coordinators` (+ Auth Admin API via `adminClient`) | Gateway JWT + active owner check; blocks removing, demoting, or deactivating the last active owner |
| `send-test-notification` | `true` | Gateway JWT + `getUser(jwt)` + active `coordinators` row + server `DEMO_TEST_EMAIL` allowlist | `coordinators`, `blood_requests`, `notification_settings`, `donors`, `test_notification_deliveries` | Single server-configured test recipient only |

### CORS Assessment
- Shared Edge Function CORS reflects only the configured site origin, the built-in localhost development origins, and any explicitly configured `ALLOWED_ORIGINS`; unapproved origins receive no `Access-Control-Allow-Origin` response header. CORS is not authentication.

---

## 4. Findings, Resolved Fixes & Remaining Security Risks

### Resolved in the Local Worktree (Staging Migration and Deployment Still Required)
1. **Live Owner Error (`permission denied for table coordinators`):** Fixed locally via [20261218_service_role_coordinators_grant.sql](file:///c:/Users/rahul/Desktop/blood/supabase/migrations/20261218_service_role_coordinators_grant.sql), [schema.sql](file:///c:/Users/rahul/Desktop/blood/supabase/schema.sql), and separating `authClient` from `adminClient` in [manage-coordinators/index.ts](file:///c:/Users/rahul/Desktop/blood/supabase/functions/manage-coordinators/index.ts).

### Remaining Risks & Honest Limitations
1. **Direct PostgREST Public `INSERT` Rate Limiting (`donors` / `blood_requests`):** Client UI enforces a `10s` `sessionStorage` cooldown, while direct HTTP calls to PostgREST `INSERT` rely on RLS constraint checks (`with check (...)`) without per-IP rate limiting in Postgres. Adding Cloudflare/WAF or routing public submissions through a rate-limited Edge Function can mitigate automated spam later if needed.
2. **Hosted PostgreSQL Grants:** The schema and reliability migration declare explicit server-side grants, but effective staging privileges have not been verified. Check `service_role` access on the application tables and RPCs after migration.
3. **Regular Coordinator Can Update `notification_settings` & Donor Verification Fields:** RLS on `notification_settings` (`UPDATE`) and `donors` (`UPDATE`) uses `is_authorised_coordinator()` rather than `is_coordinator_owner()`. This matches the MVP design where active coordinators manage operational settings, but can be tightened to `is_coordinator_owner()` for `notification_settings` if desired.
4. **Hosted Email Configuration:** The actual Resend sender/domain and Supabase Auth SMTP configuration have not been verified. Real delivery requires approved, correctly configured providers.
5. **Staging Function Deployment:** The workflow includes all six functions, but no staging deployment has been run. Verify `send-test-notification` is configured only with an operator-controlled test mailbox.
6. **Hosted Webhook Not Locally Inspectable:** Must be checked manually in Supabase Dashboard -> **Database -> Webhooks**.

---

## 5. Verification Summary (`Verified Locally` vs `Not Verified Hosted`)

| Check | Status | Details |
| :--- | :--- | :--- |
| Automated unit & security test suite (`npm.cmd run test`) | **Verified locally** (`57/57` passed) | 9 test files; includes in-memory mocks and static migration/workflow assertions. No hosted database calls. |
| Production build (`npm.cmd run build`) | **Verified locally** | TypeScript `tsc -b` + Vite production bundle succeeds with zero errors. |
| Deno Edge Function check | **Verified locally** (6 entry points) | Deno 2.9.9 `deno check --no-lock` completed for all six entry points. |
| Bundle credential-pattern scan | **Verified locally** (no matches) | No matching service-role assignment, API secret, or JWT-shaped credential pattern found in the generated bundle. |
| Local UI & responsive audit (`1280x800` desktop & `390x844` mobile) | **Verified locally** (`http://127.0.0.1:4173`) | Checked `/`, `/donate`, `/request`, `/coordinator/login`, `/coordinator/forgot-password`, `/update-password`, `/notifications/opt-out` (`?token=invalid`), and `/coordinator` redirect: `0` console/page errors, `0` horizontal overflow, client-side validation & Faculty/Staff field hiding verified without backend calls. |
| Authenticated live Dashboard & Manage Coordinators browser session; hosted Database Webhook, Auth SMTP, Resend domain, Edge Function logs | **Not verified locally** | Requires direct inspection in live production / Supabase Dashboard / Resend Dashboard / Vercel Dashboard. |
