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
    _shared/emailProvider.ts                    Modular EmailProvider (Resend) & channel interface
    _shared/messageTemplate.ts                  Deterministic email template (no AI, no roll numbers)
    _shared/notificationEngine.ts               Notification mode, verification, exact-match & dedupe engine
    notify-matching-donors/index.ts             Edge Function for webhook + manual coordinator dispatch
    verify-request-contact/index.ts             Edge Function for requester email OTP verification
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
- **Existing Amrita Lifeline database:** Run [`supabase/migrations/20261217_roll_number_and_notifications.sql`](supabase/migrations/20261217_roll_number_and_notifications.sql) (if upgrading from MVP), [`supabase/migrations/20261217_security_audit_hardening.sql`](supabase/migrations/20261217_security_audit_hardening.sql), [`supabase/migrations/20261217_test_email_deliveries.sql`](supabase/migrations/20261217_test_email_deliveries.sql), [`supabase/migrations/20261218_coordinator_rls_verify.sql`](supabase/migrations/20261218_coordinator_rls_verify.sql), and [`supabase/migrations/20261218_coordinator_roles.sql`](supabase/migrations/20261218_coordinator_roles.sql) in the Supabase SQL Editor.

This adds:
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
   supabase functions deploy notify-matching-donors --no-verify-jwt
   supabase functions deploy verify-donor-email --no-verify-jwt
   supabase functions deploy verify-request-contact --no-verify-jwt
   supabase functions deploy donor-opt-out --no-verify-jwt
   supabase functions deploy send-test-notification --use-api
   supabase functions deploy manage-coordinators --use-api
   ```
   *(Gateway JWT verification remains enabled on `send-test-notification` and `manage-coordinators`; `manage-coordinators` additionally validates the caller's JWT and active `role = 'owner'` in `public.coordinators`.)*

4. **Restricted Live Test-Email Demonstration (`DEMO_TEST_EMAIL`):**
   - Set `DEMO_TEST_EMAIL` as a server-side Supabase Edge Function secret pointing to your own real institutional email address.
   - Register yourself at `/donate` (e.g. `AB+`), verify your institutional email via the 6-digit code, and opt in to automated alerts.
   - Submit a separate `AB+` request at `/request` and verify its contact.
   - In the Coordinator Dashboard (**Blood Requests**), click **Send Test Email** (`TEST EMAIL - restricted to configured test recipient`). Only your verified, opted-in `DEMO_TEST_EMAIL` donor record receives the email, and the result is recorded in `public.test_notification_deliveries`.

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

1. In Supabase Dashboard → **Authentication** → **Users**, create authorised coordinator accounts and disable public self-signups under **Providers** → **Email**.
2. Add each coordinator's user UUID to `public.coordinators`:
   ```sql
   insert into public.coordinators (user_id, email, full_name, is_active)
   values ('<auth-user-uuid>', 'coordinator@am.amrita.edu', 'Campus Coordinator', true);
   ```

---

## Privacy & Medical Disclaimer

- **No cross-group inference:** Automated alerts match exact self-reported blood groups only (`O+` matches `O+`, etc.).
- **Not medical eligibility:** Registered blood groups do not establish medical eligibility or compatibility; all clinical screening and cross-matching belong to the treating hospital or licensed blood bank.
- **Data minimisation:** Notification emails never include student roll numbers, donor institutional emails of other donors, or unconsented requester phone numbers.
