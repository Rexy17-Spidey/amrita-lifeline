# Amrita Lifeline Email Configuration

## Email ownership and provider map

| Message | System that sends it | Configuration to check |
|---|---|---|
| Donor verification code | Application Edge Function → Resend | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, optional `RESEND_REPLY_TO` |
| Request contact verification code | Application Edge Function → Resend | Same Resend settings |
| Matching donor alert | Application Edge Function → Resend | Same Resend settings; notification mode and donor consent also apply |
| Donor opt-out verification code | Application Edge Function → Resend | Same Resend settings |
| Coordinator invitation | Supabase Auth | Auth email/SMTP provider, invitation template and redirect URLs |
| Password recovery | Supabase Auth | Auth email/SMTP provider, recovery template and redirect URLs |
| Coordinator test notification | Application Edge Function → Resend | Same Resend settings plus server-side `DEMO_TEST_EMAIL` allowlist |

Supabase Auth messages are initiated by Supabase Auth. They do not use the application's `RESEND_API_KEY` unless the project separately configures Resend as its Auth SMTP provider. Application OTPs and donor notifications use the explicit Resend API integration.

Coordinator invitation responses distinguish an Auth invitation request accepted by Supabase from a failed request and from a coordinator membership insert that could not be confirmed. An accepted API request does not prove mailbox delivery; check Auth SMTP/logs. If membership insertion is ambiguous, check the coordinator list and use **Add Existing Auth Account** to reconcile without sending another invitation. The system never deletes an Auth user as compensation.

## Required and optional Edge Function settings

Set secrets in the correct Supabase project using the Dashboard's Edge Function secrets interface or an approved secret-management process. Do not put them in Vercel variables, frontend `.env`, source control or command logs.

| Name | Required | Purpose |
|---|---:|---|
| `RESEND_API_KEY` | For application email | Resend API credential. |
| `RESEND_FROM_EMAIL` | For application email | Verified sender, for example `Amrita Lifeline <alerts@your-verified-domain.edu>`. |
| `RESEND_REPLY_TO` | Optional | Reply destination; defaults to `amritalifeline.support@gmail.com`. |
| `OTP_HMAC_SECRET` | Yes for OTP flows | Dedicated random secret used to HMAC OTPs. It must not be the service-role key. |
| `WEBHOOK_SECRET` | Yes for database webhook dispatch | Shared secret checked on notification webhook calls. |
| `PUBLIC_SITE_URL` | Optional | Canonical site URL used for email links and CORS; defaults to `https://amrita-lifeline.vercel.app`. |
| `ALLOWED_ORIGINS` | Optional | Comma-separated additional exact origins for CORS. The production origin and localhost development origins are already included. CORS is not authentication. |
| `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` | Optional | Comma-separated exact allowed donor email domains; defaults to the Amrita domains in the shared security utility. |
| `DEMO_TEST_EMAIL` | Only for test-send feature | A mailbox controlled by the project operators. Test sends are restricted to this server-side recipient. Never use a student's address. |

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Do not copy the service-role key into Vercel or frontend settings.

## Configure or change the Resend sender

1. Verify the sending domain and sender address with Resend and complete its DNS requirements.
2. Create/rotate a restricted Resend API key appropriate for this project.
3. Set `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and (if needed) `RESEND_REPLY_TO` in Supabase Edge Function secrets.
4. Confirm the reply-to mailbox is monitored and accessible to the support team.
5. Test through staging using a mailbox controlled by the operators. Do not run a production send against real students as a configuration test.
6. Check a controlled delivery and safe Edge Function logs. Never log the full API key, recipient payload, OTP or unsubscribe token.

Resend calls have a 10-second timeout, at most three bounded attempts for transient/network failures, and use an idempotency key. Permanent errors are not retried. A failed result is recorded as failed, not as sent.

## Supabase Auth email configuration

Configure invitation and password-recovery SMTP, templates, sender identity and rate limits under the Supabase project's Auth settings. Configure the production recovery redirect to `https://amrita-lifeline.vercel.app/update-password` and add approved staging/local redirect URLs only when needed. Test invitations and password recovery with operator-controlled Auth accounts. Changing the application's Resend sender does not change Supabase Auth email settings.

## Local frontend and Vercel settings

The frontend needs only the public `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` values from [`.env.example`](.env.example). Set those in Vercel for the appropriate deployment environments. The anon key is public by design and relies on RLS; never set service-role or Resend credentials as `VITE_*` variables.

Changing Edge Function secrets does not require a Vercel redeploy. Changing frontend public variables does. Verify the Vercel Preview and Production scopes separately.
