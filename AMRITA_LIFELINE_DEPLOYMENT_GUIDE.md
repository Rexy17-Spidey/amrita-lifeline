# Amrita Lifeline — Environment Variables, Webhook & Deployment Guide

**Production Frontend (Vercel):** `https://amrita-lifeline.vercel.app`  
**GitHub Repository:** `https://github.com/Rexy17-Spidey/amrita-lifeline` (`main`)  
**Supabase Project Ref:** `pjoeqzjfvuxefzoqvlol`  

---

## 1. Complete Environment Variables & Secrets Reference

### Why `VITE_*` Variables Are Public
Vite bundles every `import.meta.env.VITE_*` variable directly into static client-side JavaScript (`dist/assets/*.js`) served to every browser visitor. **Any variable prefixed with `VITE_` is public.**  
**Never** put `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `WEBHOOK_SECRET`, `OTP_HMAC_SECRET`, or `SUPABASE_STAGING_ACCESS_TOKEN` in `.env` with a `VITE_` prefix or in Vercel frontend variables.

### Variable Inventory

| Variable Name | Stored In | Read By | Public / Secret | Used For | Safe Change & Redeploy Required? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Vercel Project Env Vars (and local `.env`) | Browser (`src/lib/supabase.ts`) | **Public** | Supabase API URL (`https://pjoeqzjfvuxefzoqvlol.supabase.co`) | Update in Vercel -> Settings -> Environment Variables -> **Redeploy Vercel**. |
| `VITE_SUPABASE_ANON_KEY` | Vercel Project Env Vars (and local `.env`) | Browser (`src/lib/supabase.ts`) | **Public** | Supabase anonymous/publishable key enforcing RLS | Update in Vercel -> **Redeploy Vercel**. |
| `SUPABASE_URL` | Supabase Edge Runtime (auto-injected) | All Edge Functions | Public URL | Supabase API endpoint inside Deno | Managed automatically by Supabase. |
| `SUPABASE_ANON_KEY` | Supabase Edge Runtime (auto-injected) | `manage-coordinators` (`authClient`) | Public key | Validates caller JWT via `authClient.auth.getUser(jwt)` | Managed automatically by Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Runtime (auto-injected) | All 6 Edge Functions (`adminClient`) | **Critical Secret** | Bypasses RLS for server-side OTP, notifications, and Auth Admin | Managed by Supabase; never place in `src/` or Vercel. |
| `RESEND_API_KEY` | Supabase -> Edge Functions -> Secrets | `verify-donor-email`, `verify-request-contact`, `notify-matching-donors`, `donor-opt-out`, `send-test-notification` | **Secret** | Authenticates HTTPS requests to Resend API | Update in Supabase Secrets. Edge Function picks up new secret automatically (or redeploy to recycle warm workers). |
| `RESEND_FROM_EMAIL` | Supabase -> Edge Functions -> Secrets | All Resend-backed Edge Functions (`emailProvider.ts`) | Config | Sender address on a verified domain | Set explicitly for staging; the currently hosted value has not been verified. |
| `RESEND_REPLY_TO` | Supabase -> Edge Functions -> Secrets | All Resend-backed Edge Functions (`emailProvider.ts`) | Config | Reply destination; defaults to `amritalifeline.support@gmail.com` | Optional; update in Supabase Secrets. |
| `WEBHOOK_SECRET` | Supabase -> Edge Functions -> Secrets & DB Webhook header | `notify-matching-donors` | **Secret** | Constant-time validation of `x-webhook-secret` header on DB webhook `POST` | Must match **both** Supabase Secret and DB Webhook header `x-webhook-secret` simultaneously. |
| `OTP_HMAC_SECRET` | Supabase -> Edge Functions -> Secrets | `verify-donor-email`, `verify-request-contact`, `donor-opt-out` | **Secret** | HMAC-SHA256 signing key for 6-digit OTPs & opt-out email lookup keys | Update in Supabase Secrets (invalidates active 15-minute OTP codes issued before rotation). |
| `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` | Supabase -> Edge Functions -> Secrets | `verify-donor-email` (`security.ts`) | Config | Comma-separated domain allowlist (`am.amrita.edu,am.students.amrita.edu,amrita.edu` default) | Update in Supabase Secrets. Update `CONFIRMED_INSTITUTIONAL_DOMAINS` in `src/lib/constants.ts` + push if UI validation must match. |
| `PUBLIC_SITE_URL` | Supabase -> Edge Functions -> Secrets | All Edge Functions using shared CORS, plus notification and coordinator links | Config | Canonical URL for the current environment | Set the staging site URL explicitly in staging; code defaults to the production site URL. |
| `DEMO_TEST_EMAIL` | Supabase -> Edge Functions -> Secrets | `send-test-notification` (`testEmailEngine.ts`) | Restricted Config | Single allowlisted recipient for restricted live test email | Update in Supabase Secrets. |
| `SUPABASE_STAGING_ACCESS_TOKEN` | GitHub Environment `staging` -> Secrets | `.github/workflows/deploy-supabase-functions.yml` | **Secret** | Authenticates the staging Supabase CLI deployment | Rotate in Supabase Account -> Access Tokens -> update the staging Environment secret. |
| `SUPABASE_STAGING_PROJECT_REF` | GitHub Environment `staging` -> Variables | `.github/workflows/deploy-supabase-functions.yml` | Config | Target staging project; the workflow rejects the known production project reference | Update only after verifying the staging project reference. |

> [!WARNING]
> **Staging isolation:** Set `PUBLIC_SITE_URL` to the staging frontend URL. If omitted, functions use the production URL; staging emails could otherwise contain production links.

---

## 2. Database Webhook Audit (`public.blood_requests` -> `notify-matching-donors`)

> [!NOTE]
> Live hosted webhook configuration inside Supabase Dashboard is **NOT VERIFIED** locally. Inspect **Supabase Dashboard -> Database -> Webhooks** to confirm every field below matches production.

| Setting | Expected Value | Why & Verification Check |
| :--- | :--- | :--- |
| **Table / Schema** | `public.blood_requests` | Fires only on blood request changes. |
| **Event** | `UPDATE` only | New requests always start `pending_verification`; alerts only trigger after verification updates `status` to `'verified'`. |
| **Method** | `POST` | Required by `notify-matching-donors` (`405` on non-POST). |
| **Endpoint URL** | `https://pjoeqzjfvuxefzoqvlol.supabase.co/functions/v1/notify-matching-donors` | Invokes the notification dispatcher. |
| **HTTP Header** | `x-webhook-secret: <exact value of WEBHOOK_SECRET>` | Validated using constant-time digest comparison (`timingSafeStringEqual`) in `notify-matching-donors/index.ts`. |
| **Unrelated updates safety** | Guaranteed in Edge Function logic | Even if webhook fires on `'closed'`/`'rejected'` or `pending_verification`, `notificationEngine.ts` aborts unless `contact_verified = true`, `(email_verified OR phone_verified)`, `status IN ('verified', 'notifications_sent')`, and `mode = 'automatic'`. |
| **Duplicate protection** | Guaranteed in PostgreSQL | `notification_deliveries` enforces `UNIQUE (request_id, donor_id, channel)`. Atomic `claimDeliverySlot()` skips any `'pending'` or `'sent'` row. |

### How to Safely Update or Replace the Webhook
1. Generate a new random secret (>= 32 characters).
2. First decide the order carefully: update **both** Supabase Edge Function secret `WEBHOOK_SECRET` and the Webhook `x-webhook-secret` header in the same maintenance window (while paused or during low traffic).
3. In **Supabase Dashboard -> Database -> Webhooks**, edit the existing webhook (or create the replacement webhook first, verify `200` logs in **Edge Functions -> notify-matching-donors -> Logs**, then delete the old webhook).

---

## 3. GitHub, Vercel & Supabase Deployment Pipeline

### Clear Separation of Deployments
1. **Frontend -> Vercel (Automatic on `git push origin main`):**
   - Vercel watches `Rexy17-Spidey/amrita-lifeline` branch `main`.
   - Every push to `main` builds `npm run build` (`tsc -b && vite build`), injects `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, and applies [vercel.json](file:///c:/Users/rahul/Desktop/blood/vercel.json) SPA rewrite (`/(.*) -> /index.html`) and security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`).
2. **Edge Functions -> Supabase (Manual GitHub Actions `workflow_dispatch`):**
   - Pushing to `main` does **NOT** automatically deploy Supabase Edge Functions.
   - [deploy-supabase-functions.yml](file:///c:/Users/rahul/Desktop/blood/.github/workflows/deploy-supabase-functions.yml) is staging-only and runs on `ubuntu-latest` only when manually triggered (**GitHub -> Actions -> Deploy Staging Supabase Edge Functions -> Run workflow**).
   - Configure the GitHub `staging` Environment with required reviewers, allowed deployment branches, secret `SUPABASE_STAGING_ACCESS_TOKEN`, and variable `SUPABASE_STAGING_PROJECT_REF`. The dispatch form also requires `confirm_staging=true`; the workflow rejects the known production project reference.
   - It first runs a separate Deno validation job over all function entry points. The deploy job requires validation success, deploys **all 6** functions individually with `--use-api --yes`, and never uses `--prune`:
     - `verify-donor-email` (`verify_jwt = false`)
     - `verify-request-contact` (`verify_jwt = false`)
     - `notify-matching-donors` (`verify_jwt = false`)
     - `donor-opt-out` (`verify_jwt = false`)
     - `manage-coordinators` (`verify_jwt = true`)
     - `send-test-notification` (`verify_jwt = true`)
3. **Database Schema & Migrations -> Supabase SQL Editor (Manual Only):**
   - Pushing to `main` or running GitHub Actions **never** executes SQL migrations automatically.
   - All `.sql` files in `supabase/migrations/` must be reviewed and run manually in **Supabase Dashboard -> SQL Editor**.

### Operational Quick Actions
- **Roll back Frontend (Vercel):** Vercel Dashboard -> **Deployments** -> open `...` menu on last known good deployment -> **Promote to Production** (instant rollback without Git rewrite).
- **Deploy to staging:** Use an approved staging branch -> GitHub Actions -> **Deploy Staging Supabase Edge Functions** -> confirm `confirm_staging` and the staging project target -> **Run workflow**. Do not use this workflow for production.
- **Staging email safety:** Use fictional staging records, keep notifications paused, and set `DEMO_TEST_EMAIL` only to an operator-controlled mailbox. Do not copy production contact data or production email secrets into staging.
- **Rotate `SUPABASE_STAGING_ACCESS_TOKEN`:** Supabase Account (`supabase.com/dashboard/account/tokens`) -> generate a staging deployment token -> GitHub Repo -> **Settings -> Environments -> staging -> Secrets** -> update `SUPABASE_STAGING_ACCESS_TOKEN` -> revoke the old token in Supabase.
- **Check Failed Builds:** Vercel Dashboard -> **Deployments -> Build Logs** (frontend); GitHub -> **Actions -> failed workflow run** (Edge Function deploy).
- **Inspect Edge Function Logs:** Supabase Dashboard -> Project `pjoeqzjfvuxefzoqvlol` -> **Edge Functions** -> select function -> **Logs / Invocations**.
