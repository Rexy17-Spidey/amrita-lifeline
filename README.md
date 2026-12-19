# Amrita Lifeline

**Campus Blood Donor Directory — Amrita Vishwa Vidyapeetham, Amritapuri, Kerala**  
**Initial Pilot:** School of Biotechnology

> **Prototype & Governance Notice:** Amrita Lifeline is currently an independent student project prototype and is not an officially endorsed university service unless formal institutional approval is granted. Do not deploy live collection of actual student or staff donor details until the relevant institutional coordinator has approved the project and its privacy arrangements.

---

## Overview

Amrita Lifeline provides a simple, privacy-first blood donor directory exclusively for the Amritapuri campus community:

- **Public visitors & campus members** can view the homepage, submit a voluntary donor registration (including student University Roll Number and optional alert opt-in), submit a blood request, or withdraw notification consent at `/notifications/opt-out`.
- **Public visitors cannot** browse any donor directory, view names, roll numbers, phone numbers, institutional emails, or access private requests.
- **Authorised coordinators** sign in through a protected login page to search registered donors (by name, blood group, and department), view private roll numbers, manage request verification/statuses, configure alert modes (`Automatic`, `Manual Approval`, or `Pause Notifications`), and trigger or review notifications.

---

## Project Structure

```text
src/
  components/       Reusable UI components (Navbar, Footer, BrandMark, BloodGroupSelector, Modal, etc.)
  hooks/            Coordinator authentication hook (useCoordinatorAuth)
  layouts/          Public page shell (PublicLayout)
  lib/              Supabase client, API helpers, validation, constants
  pages/            Home, DonorRegistration, RequestBlood, NotificationOptOut, CoordinatorLogin, CoordinatorDashboard
  styles/           Tailwind CSS & design tokens
  types/            TypeScript interfaces for database records
  __tests__/        Automated Vitest suite covering roll numbers, consent, notification modes & privacy rules
supabase/
  schema.sql                                    Full schema + RLS for fresh installs
  migrations/20261217_roll_number_and_notifications.sql  Incremental migration for existing databases
  functions/
    _shared/                                   Shared security, HTTP, email and delivery utilities
    verify-donor-email/                         Donor OTP verification (Resend)
    verify-request-contact/                     Requester OTP verification (Resend)
    donor-opt-out/                              One-click and email OTP consent withdrawal
    notify-matching-donors/index.ts             Edge Function for webhook + manual coordinator dispatch
    manage-coordinators/                        Owner-only coordinator membership management
    send-test-notification/                     Coordinator-only allowlisted test delivery
.env.example                                    Frontend public environment template
```

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure frontend environment variables:**
   Copy `.env.example` to `.env`:
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```
   > Never place `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, or `WEBHOOK_SECRET` in `.env` or any frontend file.

3. **Run development server, tests, and production build:**
   ```bash
   npm run dev
   npm run test
   npm run build
   ```

---

## Database Migration Instructions

- **Fresh Supabase project:** Run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor.
- **Existing database:** Review the files in [`supabase/migrations/`](supabase/migrations/) against the schema currently deployed. For an installation that needs these upgrades, apply in order: `20261217_roll_number_and_notifications.sql`, `20261217_security_audit_hardening.sql`, `20261217_test_email_deliveries.sql`, `20261218_coordinator_roles.sql`, `20261218_coordinator_rls_verify.sql`, `20261218_service_role_coordinators_grant.sql`, `20261219_notification_reliability.sql`, then `20261220_last_active_owner_delete_guard.sql`. Some files are historical upgrades from older schemas; do not blindly rerun them against an unknown schema. The reliability and owner-guard migrations must be applied before deploying the matching Edge Function changes.

Database migrations are **manual only**. GitHub Actions and Vercel do not execute SQL. Back up the project and verify current hosted schema/grants before applying any migration. Do not run these SQL files automatically against production.

The schema includes:
- `donors.roll_number` with a case-insensitive trimmed unique index (`idx_donors_roll_number_unique`), `donors.email_verified_at`, `notification_consent`, timestamps, and a 256-bit `unsubscribe_token`.
- `blood_requests.contact_consent`, `contact_verified`, `email_verified`, `phone_verified`, `verification_method`, and `status`.
- `donor_email_verifications`, `request_verifications`, `opt_out_verifications`, `rate_limits`, `notification_settings`, `notification_deliveries`, and `test_notification_deliveries` tables with strict RLS policies.

---

## Edge Functions & Email Provider Configuration

1. **Set Supabase Edge Function secrets** (server-side only, via Supabase CLI or Dashboard → **Edge Functions** → **Secrets**):
   ```bash
   supabase secrets set \
     RESEND_API_KEY=re_xxxxxxxxx \
     RESEND_FROM_EMAIL="Amrita Lifeline <alerts@your-verified-domain.edu>" \
     RESEND_REPLY_TO=amritalifeline.support@gmail.com \
     WEBHOOK_SECRET=replace-with-at-least-16-char-random-secret \
     OTP_HMAC_SECRET=replace-with-32-byte-random-secret \
     ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS="am.amrita.edu,am.students.amrita.edu,amrita.edu" \
     DEMO_TEST_EMAIL=your-own-verified-institutional-email@am.amrita.edu \
     PUBLIC_SITE_URL=https://your-deployed-app-url.example
   ```
   *(Note: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by Supabase Edge Functions. Never place `DEMO_TEST_EMAIL` in frontend `.env` or browser code.)*

2. **Configure your Email Provider (Resend):**
   - Create an account at Resend, verify your sending domain, and generate an API key for `RESEND_API_KEY`.
   - Set `RESEND_FROM_EMAIL` to an address on that verified domain.
   - To add SMS or official WhatsApp Business later, implement the `NotificationChannel` interface in [`supabase/functions/_shared/emailProvider.ts`](supabase/functions/_shared/emailProvider.ts).

3. **Deploy the Edge Functions:**
   ```bash
   supabase functions deploy notify-matching-donors --project-ref "$SUPABASE_PROJECT_REF" --use-api --no-verify-jwt --yes
   supabase functions deploy verify-donor-email --project-ref "$SUPABASE_PROJECT_REF" --use-api --no-verify-jwt --yes
   supabase functions deploy verify-request-contact --project-ref "$SUPABASE_PROJECT_REF" --use-api --no-verify-jwt --yes
   supabase functions deploy donor-opt-out --project-ref "$SUPABASE_PROJECT_REF" --use-api --no-verify-jwt --yes
   supabase functions deploy manage-coordinators --project-ref "$SUPABASE_PROJECT_REF" --use-api --yes
   supabase functions deploy send-test-notification --project-ref "$SUPABASE_PROJECT_REF" --use-api --yes
   ```
   Gateway JWT verification remains enabled on `manage-coordinators` and `send-test-notification`; these functions additionally validate the caller and active coordinator membership (and owner role for management).

   The staging-only GitHub Actions workflow first checks all six Edge Function entry points with Deno, then deploys all six functions using staging-environment credentials and the same verification settings. It requires explicit staging confirmation, rejects the known production project reference, and never runs database migrations.

4. **Restricted test notification (`DEMO_TEST_EMAIL`):**
   - Configure this only for a mailbox controlled by the project operators. Never use a student's address or real student records to test email delivery.
   - Test in a staging project with fictional records and an operator-controlled mailbox. The function only permits the server-configured recipient, and records the result in `public.test_notification_deliveries`.
   - Do not treat a mocked/unit test as an actual provider delivery. This feature sends a real email when invoked with a configured Resend account; do not invoke it during development unless a deliberate controlled delivery is approved.

4. **Configure the Supabase Database Webhook (for Automatic Mode):**
   - In Supabase Dashboard → **Database** → **Webhooks** → **Create a new hook**:
     - **Table:** `public.blood_requests`
     - **Events:** `UPDATE` (and optionally `INSERT`)
     - **URL:** `https://<your-project-id>.supabase.co/functions/v1/notify-matching-donors`
     - **HTTP Headers:** `x-webhook-secret: <same WEBHOOK_SECRET value>`

---

## Vercel & GitHub Deployment

1. **Create a private GitHub repository** named `amrita-lifeline` and push the codebase (`.gitignore` excludes `.env`, `.env.*`, `node_modules/`, `dist/`, and `*.tsbuildinfo`).
2. **Import the repository in Vercel:**
   - **Framework Preset:** Vite
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - SPA routing for `/donate`, `/request`, `/coordinator/login`, `/coordinator/forgot-password`, `/update-password`, `/coordinator`, and `/notifications/opt-out` is configured in [`vercel.json`](vercel.json) so direct visits and page refreshes do not return `404`.
3. **Configure Vercel Environment Variables** (Project → **Settings** → **Environment Variables**):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   > Only these two public frontend variables belong in Vercel. Never add `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `WEBHOOK_SECRET`, `OTP_HMAC_SECRET`, or `DEMO_TEST_EMAIL` to Vercel frontend variables.
4. **Update Post-Deploy URLs in Supabase:**
   - In Supabase Dashboard → **Authentication** → **URL Configuration**, set **Site URL** to `https://amrita-lifeline.vercel.app` and add `https://amrita-lifeline.vercel.app/update-password` (and `https://amrita-lifeline.vercel.app/**` if desired) to **Redirect URLs** so coordinator password recovery links work in production.
   - Update `PUBLIC_SITE_URL` in Supabase Edge Function secrets to match your Vercel URL.

---

## Coordinator Account Setup

1. Bootstrap the initial owner using the procedure in [`ADMIN_SETUP.md`](ADMIN_SETUP.md). The expected initial owner is `rahulvinaykumar68@gmail.com`; confirm the Auth user UUID before creating the owner membership.
2. After an active owner exists, add or invite coordinators through **Coordinator Dashboard → Manage Coordinators**. Deactivate/reactivate memberships there as well. Do not use direct SQL or user-editable Auth metadata for ongoing membership changes.

---

## Privacy & Medical Disclaimer

- **No cross-group inference:** Automated alerts match exact self-reported blood groups only (`O+` matches `O+`, etc.).
- **Not medical eligibility:** Registered blood groups do not establish medical eligibility or compatibility; all clinical screening and cross-matching belong to the treating hospital or licensed blood bank.
- **Data minimisation:** Notification emails never include student roll numbers, donor institutional emails of other donors, or unconsented requester phone numbers.
