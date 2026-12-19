# Amrita Lifeline — Complete Email System & Workflow Guide

**Transational/Alert Email Provider:** Resend (`https://api.resend.com/emails`)  
**Resend Account:** `amritalifeline.support@gmail.com`  
**Hosted `RESEND_FROM_EMAIL`:** Not verified locally; check Supabase Edge Function secrets before staging or production use.  
**Support Contact (`Footer.tsx`):** `amritalifeline.support@gmail.com`  
**Authentication Email System:** Supabase Auth (GoTrue) — **separate from Edge Function Resend calls**

---

## 1. Critical Distinction: Resend Edge Functions vs. Supabase Auth Emails

A common mistake is assuming that setting `RESEND_API_KEY` in **Supabase Edge Function Secrets** configures **Supabase Auth** emails. **They are two separate pipelines:**

| Email Type | Sender Mechanism | Where Credentials Live | Status Today |
| :--- | :--- | :--- | :--- |
| Donor Email Verification OTP | `verify-donor-email` Edge Function -> `emailProvider.ts` -> Resend API | Supabase Edge Function Secrets (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`, optional `RESEND_REPLY_TO`) | Active code; actual sender configuration must be checked in Supabase |
| Requester Email Verification OTP | `verify-request-contact` Edge Function -> `emailProvider.ts` -> Resend API | Supabase Edge Function Secrets | Active code; actual sender configuration must be checked in Supabase |
| Donor Blood Request Alert | `notify-matching-donors` Edge Function -> `emailProvider.ts` -> Resend API | Supabase Edge Function Secrets | Active code; triggers only for email-verified, consented donors & verified requests |
| Donor Opt-Out OTP | `donor-opt-out` Edge Function -> `emailProvider.ts` -> Resend API | Supabase Edge Function Secrets | Active code; actual sender configuration must be checked in Supabase |
| Restricted Live Test Email | `send-test-notification` Edge Function -> `testEmailEngine.ts` -> Resend API | Supabase Edge Function Secrets (`DEMO_TEST_EMAIL`) | Included in the six-function manual deployment workflow; validation runs first |
| Coordinator Invitation Email | `manage-coordinators` Edge Function -> `adminClient.auth.admin.inviteUserByEmail()` | **Supabase Dashboard -> Authentication -> SMTP Settings** | Uses Supabase Auth mailer (default built-in mailer is heavily rate-limited; configure Custom SMTP for production) |
| Coordinator Password Recovery | `ForgotPassword.tsx` -> `supabase.auth.resetPasswordForEmail()` | **Supabase Dashboard -> Authentication -> SMTP Settings** | Uses Supabase Auth mailer -> redirects to `https://amrita-lifeline.vercel.app/update-password` |

---

## 2. Email Workflow Map

### A. Donor Institutional Email Verification (`verify-donor-email`)
1. Donor submits registration on `/donate` ([DonorRegistration.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/DonorRegistration.tsx)).
2. Record is inserted into `public.donors` with `approval_status = 'pending'`, `email_verified_at = NULL`, and unique 64-hex-char `unsubscribe_token`.
3. Donor clicks **Send Verification Code** on the confirmation screen -> calls Edge Function `verify-donor-email` (`action: 'send'`).
4. Server checks:
   - Per-IP rate limit (`rate_limits`, `20` hits / `15` min).
   - Institutional domain matches `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` (defaults to `am.amrita.edu, am.students.amrita.edu, amrita.edu`).
   - Matching unverified `donors` row exists.
   - Resend cooldown (`60s`) and max send cap (`5`).
5. Server requires the dedicated `OTP_HMAC_SECRET`, generates a cryptographically random 6-digit code (`generateSixDigitCode()`), hashes `donor:${donorId}:${code}` with `HMAC-SHA256`, stores `code_hash` in `public.donor_email_verifications` (`expires_at = +15m`), and sends the code via Resend.
6. Donor enters the 6-digit code -> calls `verify-donor-email` (`action: 'confirm'`).
7. Server enforces max attempts (`5`), expiry (`15m`), and constant-time digest comparison (`timingSafeStringEqual`), then sets `verified_at` and updates `public.donors.email_verified_at`.
8. Unverified donors (`email_verified_at IS NULL`) are **always excluded** from automated notifications.

### B. Requester Contact Email Verification (`verify-request-contact`)
1. Visitor submits `/request` ([RequestBlood.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/RequestBlood.tsx)). Row begins with `status = 'pending_verification'`, `contact_verified = false`, `email_verified = false`, `phone_verified = false`, `verification_method = 'pending'`.
2. If an optional email was provided, requester may click to verify email -> `verify-request-contact` (`action: 'send'`).
3. Server enforces IP limit (`20 / 15m`), cooldown (`60s`), max sends (`5`), and stores HMAC-SHA256 hash (`req:${requestId}:${code}`) in `public.request_verifications`.
4. Upon `action: 'confirm'`, server verifies OTP (`5` attempt cap, `15m` expiry) and sets:
   - `email_verified = true`, `email_verified_at = now()`, `contact_verified = true`, `verification_method = 'email_otp'`, `status = 'verified'`.
   - **`phone_verified` intentionally remains `false`**. Email verification **never** authorizes disclosing `requester_phone` in donor emails ([messageTemplate.ts](file:///c:/Users/rahul/Desktop/blood/supabase/functions/_shared/messageTemplate.ts#L29-L46)). Phone disclosure requires `contact_consent = true` **and** `phone_verified = true` (which only an authorised coordinator can set after verifying the caller's phone).

### C. Automated Blood Request Notifications (`notify-matching-donors`)
Verified implementation in [notify-matching-donors/index.ts](file:///c:/Users/rahul/Desktop/blood/supabase/functions/notify-matching-donors/index.ts) and [notificationEngine.ts](file:///c:/Users/rahul/Desktop/blood/supabase/functions/_shared/notificationEngine.ts):
1. Triggered either by **Supabase Database Webhook** (`POST` with valid constant-time `x-webhook-secret` on `public.blood_requests` update) or manually by an **Authorised Coordinator** (JWT verified against active `public.coordinators`).
2. Checks `public.notification_settings` (`id = 1`):
   - `paused` -> aborts immediately, returns `outcome: 'paused'`.
   - `manual` + webhook source -> returns `outcome: 'manual_approval_required'` without emailing.
   - `automatic` (or coordinator manual trigger) -> proceeds.
3. Confirms `blood_requests` row has `contact_verified = true`, `(email_verified = true OR phone_verified = true)`, and `status IN ('verified', 'notifications_sent')`.
4. Queries `public.donors` for **exact** `blood_group` matches where:
   - `email_verified_at IS NOT NULL`
   - `notification_consent = true`
   - `notification_opt_out_at IS NULL`
5. Claims an idempotent delivery slot in `public.notification_deliveries` (`UNIQUE (request_id, donor_id, channel)`); sent slots are skipped. Failed slots and stale pending claims (older than five minutes) may be retried, up to five attempts.
6. Formats deterministic plain-text email ([messageTemplate.ts](file:///c:/Users/rahul/Desktop/blood/supabase/functions/_shared/messageTemplate.ts)):
   - Subject: `AMRITA LIFELINE | Blood Donation Request`
   - Never includes roll numbers, other donors' data, or unverified/unconsented phone numbers.
   - Includes single-use per-donor opt-out URL (`${PUBLIC_SITE_URL}/notifications/opt-out?token=<64-hex>`).
7. Sends via `ResendEmailProvider` (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`), marks `notification_deliveries` as `sent` (with `provider_message_id`) or `failed` (with `error_message`), and transitions `blood_requests.status` from `'verified'` to `'notifications_sent'` when `sentCount > 0`.

### D. Donor Opt-Out (`donor-opt-out`)
- **One-click link (`action: 'token'`):** Matches 64-hex `unsubscribe_token`, sets `notification_consent = false`, `notification_opt_out_at = now()`, and **immediately rotates `unsubscribe_token`** to a new random 256-bit hex value so used links cannot be replayed.
- **Email OTP withdrawal (`action: 'request_code'` & `'confirm_code'`):** Rate-limited (`15 / 15m` IP, `5 / 1h` email HMAC key). Always returns a generic non-enumerating success message on `request_code` so attackers cannot probe whether an email is registered. Confirming the 6-digit OTP revokes consent, records timestamp, rotates `unsubscribe_token`, and deletes the verification record.

### E. Coordinator Invitations & F. Password Recovery
- **Coordinator invitations ([manage-coordinators/index.ts](file:///c:/Users/rahul/Desktop/blood/supabase/functions/manage-coordinators/index.ts)):** Calls `adminClient.auth.admin.inviteUserByEmail(email, { redirectTo: '${siteBaseUrl}/update-password' })`. Sent by **Supabase Auth**, **not** Resend Edge Function code. If the Auth invite request fails, no coordinator membership is created. If Auth accepts the invitation but membership insertion cannot be confirmed, the response reports that split state; the owner checks the list and uses **Add Existing Auth Account** to reconcile. The Auth user is never deleted as compensation.
- **Password recovery ([ForgotPassword.tsx](file:///c:/Users/rahul/Desktop/blood/src/pages/ForgotPassword.tsx)):** Calls `supabase.auth.resetPasswordForEmail()` redirecting to `https://amrita-lifeline.vercel.app/update-password`. Sent by **Supabase Auth**.

---

## 3. Resend Sender Requirements & Production Readiness

> [!WARNING]
> **Sender configuration must be verified**  
> This repository does not establish which sender is currently configured in the hosted Supabase project. Verify the Resend sender/domain and test only with an operator-controlled mailbox; do not assume a sandbox sender can deliver to arbitrary recipients.

### Recommended Path to Real Campus-Wide Email Delivery
1. **Explore University Infrastructure First (No Domain Purchase Needed):**
   - Ask Amrita Vishwa Vidyapeetham / Amritapuri campus IT whether the project can either:
     - Use an institutional subdomain delegated with DNS TXT/MX/CNAME records (for example `alerts.lifeline.amrita.edu` or similar approved subdomain) verified in Resend, **or**
     - Route **Supabase Auth SMTP** through an approved Amrita mail relay / custom SMTP server.
2. **If Using an Approved Subdomain or Project Domain in Resend:**
   - In **Resend Dashboard -> Domains -> Add Domain**, add the domain/subdomain.
   - Publish the DNS records Resend provides:
     - **DKIM** (`TXT` / `CNAME` records generated by Resend) — cryptographically signs outgoing mail.
     - **SPF** (`TXT` record on the return-path/bounce subdomain provided by Resend).
     - **DMARC recommendation:** Add `_dmarc.<yourdomain>` `TXT`: `v=DMARC1; p=quarantine; rua=mailto:amritalifeline.support@gmail.com` (start with `p=none` during initial testing, then move to `p=quarantine` or `p=reject`).
   - Update Supabase Edge Function secret `RESEND_FROM_EMAIL` to your verified sender (e.g., `Amrita Lifeline <noreply@your-verified-domain>`).
   - Set optional `RESEND_REPLY_TO` in Supabase secrets if replies should route to a monitored support mailbox. The provider includes it in the Resend payload.
3. **Configure Supabase Auth Custom SMTP (Separate Step for Invitations & Password Resets):**
   - Resend provides SMTP credentials (`smtp.resend.com`, port `465`/`587`, username `resend`, password = your Resend API key) once a domain is verified in Resend.
   - Enter those in **Supabase Dashboard -> Authentication -> SMTP Settings** so coordinator invitations and password resets do not hit Supabase's default ~2–4 emails/hour built-in limit and work reliably in production.
