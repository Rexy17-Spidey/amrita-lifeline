# Amrita Lifeline — Administrator & Maintenance Guide

Written for a student project owner maintaining **Amrita Lifeline** (`https://amrita-lifeline.vercel.app`) independently without modifying core architecture unnecessarily.

**Reference Coordinates:**
- **GitHub Repository:** `https://github.com/Rexy17-Spidey/amrita-lifeline` (`main`)
- **Vercel URL:** `https://amrita-lifeline.vercel.app`
- **Supabase Project Ref:** `pjoeqzjfvuxefzoqvlol`
- **Supabase SQL Editor:** `https://supabase.com/dashboard/project/pjoeqzjfvuxefzoqvlol/sql`
- **Supabase Edge Functions & Secrets:** `https://supabase.com/dashboard/project/pjoeqzjfvuxefzoqvlol/functions`
- **Current Primary Owner:** `rahulvinaykumar68@gmail.com`
- **Current Support Email:** `amritalifeline.support@gmail.com`

---

## Quick Decision Matrix: Which Deployment Applies?

| What You Changed | GitHub Push Needed? | Vercel Redeploy Needed? | Edge Function Redeploy Needed? | Database Migration Needed? |
| :--- | :--- | :--- | :--- | :--- |
| React UI / `src/lib/constants.ts` | Yes (`main`) | Yes (auto on push) | No | No |
| Edge Function code (`supabase/functions/...`) | Yes (approved staging branch) | No | Yes (protected staging GitHub Actions workflow) | No |
| Supabase Secret (`RESEND_API_KEY`, etc.) | No | No | Optional (redeploy if warm instances cache) | No |
| Vercel Env Var (`VITE_SUPABASE_*`) | No | Yes (manual Redeploy) | No | No |
| Database table / RLS / grant SQL | Optional (commit `.sql` for history) | No | No | Yes (run manually in SQL Editor) |
| Notification mode / coordinator status via UI | No | No | No | No |

---

## Step-by-Step Maintenance Runbooks (1–25)

### 1. Changing the Support Email
- **Where:** [src/lib/constants.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/constants.ts#L92-L94)
- **What to change:** Edit `SUPPORT_EMAIL` (currently `'amritalifeline.support@gmail.com'`) and optionally `COORDINATOR_CONTACT_PLACEHOLDER`.
- **Format:** Valid email string (rendered as `mailto:` in [Footer.tsx](file:///c:/Users/rahul/Desktop/blood/src/components/Footer.tsx#L13)).
- **Deploys:** GitHub push to `main` -> **Vercel auto-redeploys**. No Edge Function deploy or SQL migration.
- **Verify:** Open footer on `https://amrita-lifeline.vercel.app` and click **Contact Support** to confirm the new address and subject (`Amrita Lifeline - Support Request`).
- **Rollback:** Revert [src/lib/constants.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/constants.ts) and push to `main`.

### 2. Changing the Resend Sender Address (`RESEND_FROM_EMAIL`)
- **Where:** Supabase Dashboard -> Project `pjoeqzjfvuxefzoqvlol` -> **Edge Functions -> Secrets**.
- **What to change:** Edit secret `RESEND_FROM_EMAIL`.
- **Format:** Either `'onboarding@resend.dev'` (testing only) or `'Amrita Lifeline <noreply@your-verified-domain>'` after verifying DNS (SPF + DKIM) in Resend Dashboard -> Domains.
- **Deploys:** No GitHub push, no Vercel redeploy, no SQL migration. (Re-run GitHub Actions workflow if you want fresh worker instances immediately.)
- **Verify in staging only:** Use fictional records and an operator-controlled `DEMO_TEST_EMAIL` mailbox. Keep notification mode paused; do not use student records or student addresses. The restricted test function sends a real email when Resend is configured, so do not invoke it unless a controlled delivery is explicitly intended.
- **Rollback:** Set `RESEND_FROM_EMAIL` back to the prior verified address in Supabase Secrets.

### 3. Changing Allowed Institutional Email Domains
- **Where (both must stay aligned):**
  1. **Backend (authoritative):** Supabase Dashboard -> **Edge Functions -> Secrets** -> `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` (read by `verify-donor-email` via `security.ts`).
  2. **Frontend UI check:** [src/lib/constants.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/constants.ts#L42-L46) (`CONFIRMED_INSTITUTIONAL_DOMAINS`).
- **Format:** Backend uses comma-separated exact domain names without `@` (e.g., `am.amrita.edu,am.students.amrita.edu,amrita.edu`).
- **Deploys:** Secret update takes effect server-side; editing `constants.ts` requires GitHub push -> **Vercel auto-redeploy**. No SQL migration.
- **Verify:** Open `/donate` and confirm form validation accepts the newly allowed domain and rejects non-institutional domains.
- **Rollback:** Restore the previous comma-separated domain string in Supabase Secrets and revert `constants.ts`.

### 4. Rotating the Resend API Key
- **Where:** Resend Dashboard -> **API Keys** -> Create new key -> then Supabase Dashboard -> **Edge Functions -> Secrets** -> `RESEND_API_KEY`.
- **Format:** Starts with `re_...` (exact key copied once from Resend).
- **Deploys:** No GitHub push, no Vercel redeploy, no SQL migration.
- **Verify:** Send a restricted test OTP to `amritalifeline.support@gmail.com` and confirm delivery succeeds before deleting the old key in Resend.
- **Rollback:** Re-enter the previous key (while still active in Resend) in Supabase Secrets.

### 5. Rotating the Webhook Secret (`WEBHOOK_SECRET`)
- **Where (two places that MUST match):**
  1. Supabase Dashboard -> **Edge Functions -> Secrets** -> `WEBHOOK_SECRET`.
  2. Supabase Dashboard -> **Database -> Webhooks** -> edit the `public.blood_requests` `UPDATE` webhook -> HTTP header `x-webhook-secret`.
- **Format:** Random alphanumeric/hex string, minimum `16` characters (`32+` characters recommended).
- **Deploys:** No GitHub push, no Vercel redeploy, no SQL migration.
- **Verify:** Inspect Edge Function logs (`notify-matching-donors`) after a test `verified` update in Automatic Mode (ensure no `401` rejections).
- **Rollback:** Revert both `WEBHOOK_SECRET` secret and webhook `x-webhook-secret` header to the previous value.

### 6. Rotating the OTP HMAC Secret (`OTP_HMAC_SECRET`)
- **Where:** Supabase Dashboard -> **Edge Functions -> Secrets** -> `OTP_HMAC_SECRET`.
- **Format:** Random 32-byte hex/base64 secret string.
- **Deploys:** No GitHub push, no Vercel redeploy, no SQL migration. *(Active unverified 15-minute OTP codes generated right before rotation will fail verification; users simply click Send Verification Code again.)*
- **Verify:** Request a fresh OTP and confirm verification succeeds.
- **Rollback:** Restore the prior secret value if needed.

### 7. Changing the Website URL (`PUBLIC_SITE_URL` & Password Recovery Redirect)
- **Where:**
  1. Supabase Dashboard -> **Edge Functions -> Secrets** -> `PUBLIC_SITE_URL` (used for `/notifications/opt-out?token=...` and `/update-password` links).
  2. [src/lib/constants.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/constants.ts#L95) (`PASSWORD_RECOVERY_REDIRECT_URL`).
  3. Vercel Dashboard -> **Settings -> Domains** (custom domain).
- **Format:** `https://your-domain` without a trailing slash.
- **Deploys:** Changing `constants.ts` requires GitHub push -> **Vercel auto-redeploy**. Updating `PUBLIC_SITE_URL` requires only updating Supabase Secrets. No SQL migration.
- **Verify:** Request a forgot-password email and verify the email redirect points to the new domain's `/update-password`.
- **Rollback:** Restore the old domain in Vercel, `PUBLIC_SITE_URL`, and `constants.ts`.

### 8. Changing Supabase Auth Redirect URLs
- **Where:** Supabase Dashboard -> **Authentication -> URL Configuration**.
- **What to change:** Update **Site URL** (e.g., `https://amrita-lifeline.vercel.app`) and **Redirect URLs** (`https://amrita-lifeline.vercel.app/update-password` or `https://amrita-lifeline.vercel.app/**`).
- **Deploys:** None (takes effect immediately in Supabase Auth).
- **Verify:** Test `/coordinator/forgot-password` and ensure Supabase does not fall back to a mismatch error or localhost URL.
- **Rollback:** Re-add the previous URL in **URL Configuration**.

### 9. Adding a New Coordinator (Owner Only)
- **Where:** Sign in as `owner` at `https://amrita-lifeline.vercel.app/coordinator` -> click **Manage Coordinators**.
- **Steps:**
  - **New user (requires Auth SMTP):** Select **Send Invitation**, enter **Full name** (`2–120` chars) and **Email address**, click **Send Invitation**.
  - **Existing Supabase Auth user (no SMTP required):** Select **Add Existing Auth Account**, enter their **Full name** and existing Auth **Email address**, click **Add Existing Coordinator**.
- **Deploys:** None. All new coordinators receive `role = 'coordinator'`.
- **Verify:** New row appears in the Manage Coordinators table with status `Invited (Pending)` or `Active`.
- **Rollback:** Click **Deactivate** on their row.

### 10. Removing or Deactivating a Coordinator (Owner Only)
- **Where:** Coordinator Dashboard -> **Manage Coordinators** tab.
- **Steps:** Click **Deactivate** next to the coordinator (cannot deactivate the last active `owner`). Confirm in the modal.
- **Deploys:** None. Sets `is_active = false`; RLS (`is_authorised_coordinator()`) immediately blocks all donor/request access.
- **Verify:** Status badge shows `Deactivated`, and signing in with that account rejects access.
- **Rollback:** Click **Reactivate** on the same row.

### 11. Promoting a Coordinator to Owner Safely (SQL Only — Deliberately Not in UI)
- **Where:** Supabase Dashboard -> **SQL Editor**.
- **SQL (inspect UUID/email first; target must already be `is_active = true`):**
  ```sql
  update public.coordinators
  set role = 'owner'
  where user_id = '<TARGET_COORDINATOR_UUID>'
    and is_active = true;
  ```
- **Deploys:** None.
- **Verify:** `select user_id, email, role, is_active from public.coordinators;` shows `role = 'owner'`.
- **Rollback:** Set `role = 'coordinator'` for that `user_id` (while ensuring at least one active owner remains).

### 12. Resetting the Owner Password
- **Where:** `https://amrita-lifeline.vercel.app/coordinator/forgot-password` (or Supabase Dashboard -> **Authentication -> Users** -> **Send password recovery**).
- **Steps:** Enter `rahulvinaykumar68@gmail.com`, submit, open email link -> lands on `/update-password` -> enter and confirm new password (`>= 8` characters).
- **Deploys:** None. Does not modify `public.coordinators` role or `is_active`.
- **Verify:** Sign out and sign back in on `/coordinator/login` with the new password.
- **Rollback:** Run forgot-password again if needed.

### 13. Changing the Notification Mode (`Automatic` vs `Manual` vs `Paused`)
- **Where:** Coordinator Dashboard -> **Notification Settings** tab ([CoordinatorDashboard.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/CoordinatorDashboard.tsx#L1068-L1183)).
- **Options:** Select **Automatic Mode** (`automatic`), **Manual Approval Mode** (`manual`), or **Pause Notifications** (`paused`), optionally update the coordinator fallback notice, and click **Save Notification Settings**.
- **Deploys:** None (updates `public.notification_settings` singleton row `id = 1`).
- **Verify:** Header badge updates to `Alert Mode: <selected mode>`.
- **Rollback:** Select the prior mode and click **Save Notification Settings**.

### 14. Enabling or Pausing Notifications Quickly
- **Where:** Coordinator Dashboard header pill (`Alert Mode: ...`) -> jumps directly to **Notification Settings** -> choose **Pause Notifications** -> click **Save Notification Settings**.
- **Deploys:** None. Both automatic webhook triggers and manual `Send Donor Notifications` buttons immediately stop sending emails while paused.
- **Rollback:** Switch back to **Manual Approval Mode** or **Automatic Mode** and save.

### 15. Testing Donor Verification Emails Safely
- **Where:** Public `/donate` form ([DonorRegistration.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/DonorRegistration.tsx)).
- **Prerequisite:** While using `onboarding@resend.dev`, only `amritalifeline.support@gmail.com` can receive real test emails (and `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` must temporarily include `gmail.com`, or wait until a verified institutional domain is configured for `@am.amrita.edu`).
- **Safe Check:** Submit registration -> click **Send Verification Code** -> check Edge Function logs (`verify-donor-email`) -> remove test donor row afterward in **Dashboard -> Donors -> Remove**.

### 16. Testing Request Verification Emails Safely
- **Where:** Public `/request` form ([RequestBlood.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/RequestBlood.tsx)).
- **Steps:** Keep Notification Mode in **Manual Approval Mode** or **Paused** before testing so real donors are never notified. Include `amritalifeline.support@gmail.com` in optional Email field -> submit -> click **Send Verification Code** -> confirm OTP -> delete the test blood request row in **Dashboard -> Blood Requests -> Trash**.

### 17. Inspecting Failed Email Deliveries
- **Where:**
  1. Coordinator Dashboard -> **Blood Requests** tab (shows `X sent, Y failed` under Status).
  2. Supabase Dashboard -> **Table Editor -> `notification_deliveries`** (inspect `status`, `error_message`, `attempt_count`, `provider_name`) and **`test_notification_deliveries`**.
  3. Resend Dashboard -> **Logs**.
- **Action:** Fix root cause (e.g., Resend sender domain or API key), then click **Send Donor Notifications** again on the request—atomic retry only retries `'failed'` rows and never duplicates `'sent'` rows.

### 18. Inspecting Edge Function Logs
- **Where:** Supabase Dashboard -> Project `pjoeqzjfvuxefzoqvlol` -> **Edge Functions** -> select one (`verify-donor-email`, `verify-request-contact`, `notify-matching-donors`, `donor-opt-out`, `manage-coordinators`) -> **Logs**.
- **What to look for:** HTTP status (`200`, `401`, `403`, `429`, `502`, `500`) and structured console logs such as `[manage-coordinators] Database error`.

### 19. Applying a Database Migration
- **Where:** Supabase Dashboard -> **SQL Editor -> New query**.
- **Steps:**
  1. Copy exact SQL from `supabase/migrations/<filename>.sql` (for example [20261218_service_role_coordinators_grant.sql](file:///c:/Users/rahul/Desktop/blood/supabase/migrations/20261218_service_role_coordinators_grant.sql)).
  2. Review `GRANT`, `REVOKE`, and `CREATE POLICY` lines carefully (never disable RLS).
  3. Click **Run** -> verify `Success`.
- **Deploys:** Manual SQL only (Git push does NOT run migrations).
- **Rollback:** Execute the inverse SQL (documented per migration or restore from database backup).

### 20. Redeploying the Frontend (Vercel)
- **Automatic:** Push committed changes to `origin main`.
- **Manual (e.g., after editing `VITE_*` env vars):** Vercel Dashboard -> **Deployments** -> `...` on latest deployment -> **Redeploy** (uncheck build cache if env vars changed).
- **Verify:** Open `https://amrita-lifeline.vercel.app` and hard-refresh (`Ctrl+Shift+R`).

### 21. Redeploying Edge Functions (GitHub Actions)
- **Where:** GitHub Repo (`Rexy17-Spidey/amrita-lifeline`) -> **Actions** tab -> **Deploy Staging Supabase Edge Functions**.
- **Prerequisites:** The protected `staging` Environment has required reviewers and staging-only secret `SUPABASE_STAGING_ACCESS_TOKEN` and variable `SUPABASE_STAGING_PROJECT_REF`.
- **Steps:** Choose an approved staging branch, set `confirm_staging` to `true`, verify the target is staging, then run the workflow.
- **Verify:** Deno validation and all 6 `Deploy <function>` steps plus `Verify deployed functions` (`supabase functions list`) succeed. This workflow refuses the known production project reference and never runs migrations.

### 22. Restoring a Previous Vercel Deployment
- **Where:** Vercel Dashboard -> Project -> **Deployments**.
- **Steps:** Locate the previous working deployment -> click `...` -> **Promote to Production**.
- **Deploys:** Instantaneous CDN cutover; no Git push required.

### 23. Clearing Demo Data
- **Where:** Coordinator Dashboard top toolbar -> click **Clear Demo Data**.
- **Note:** Demo records (`DEMO-BT-001` / `Demo Donor` / `Demo Requester`) live solely in browser component state via [demoEngine.ts](file:///c:/Users/rahul/Desktop/blood/src/lib/demoEngine.ts) and never touch real Supabase tables. Reloading the page also clears demo state.

### 24. Backing Up the Database
- **Where:** Supabase Dashboard -> Project `pjoeqzjfvuxefzoqvlol` -> **Database -> Backups** (automatic daily backups if on Pro plan) or export critical tables manually as CSV/SQL from **Table Editor** (`donors`, `blood_requests`, `coordinators`, `notification_settings`, `notification_deliveries`).
- **Best Practice:** Export before running any destructive SQL migration or manual cleanup.

### 25. Handling a Security Incident or Leaked Credential
1. **Pause notifications immediately** in **Coordinator Dashboard -> Notification Settings -> Pause Notifications**.
2. **Revoke & rotate the leaked secret immediately:**
   - Leaked `RESEND_API_KEY` -> delete key in Resend -> generate new key -> update Supabase Secret.
   - Leaked `WEBHOOK_SECRET` -> update both Supabase Secret and DB Webhook header `x-webhook-secret`.
   - Leaked `OTP_HMAC_SECRET` -> update Supabase Secret.
   - Leaked `SUPABASE_STAGING_ACCESS_TOKEN` -> revoke in Supabase Account Tokens -> update the GitHub `staging` Environment secret.
   - Leaked `SUPABASE_SERVICE_ROLE_KEY` -> rotate JWT/API keys in **Supabase Dashboard -> Project Settings -> API** (also requires updating any manual references).
   - Compromised coordinator password -> **Manage Coordinators -> Deactivate** that coordinator (or revoke their Auth sessions & reset password in Supabase Auth -> Users).
3. **Audit logs:** Inspect Supabase Edge Function Logs, `notification_deliveries`, and `coordinators` rows (`select * from public.coordinators;`) for unauthorized activity.
4. **If committed to Git:** Never leave secrets in `git`; remove from tracking (`git rm --cached`), rotate the exposed key immediately (Git history retains old commits unless purged), and verify `npm.cmd run build` + bundle scan before pushing.
