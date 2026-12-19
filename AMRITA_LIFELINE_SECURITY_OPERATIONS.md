# Amrita Lifeline Security Operations

## Access and role administration

- Use the owner-only **Manage Coordinators** dashboard for membership changes.
- Keep the initial owner membership linked to the intended Supabase Auth UUID and email. The active `owner` row—not email text or editable user metadata—is the permission source.
- Keep at least two active owners if possible. After applying `20261220_last_active_owner_delete_guard.sql`, the database serializes attempts to delete, deactivate or demote an active owner and rejects changes that would leave none. The DELETE trigger also covers an Auth-user deletion cascade.
- Disable coordinator membership promptly when access is no longer needed. Revoke Auth sessions as part of offboarding if the identity itself is compromised.
- Do not share service-role credentials with coordinators or put them in the frontend.

## Change allowed institutional email domains

1. Confirm the full domain(s) with the institution; use exact domains, not wildcard suffixes.
2. In Supabase Edge Function secrets, set `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` to a comma-separated list such as `am.amrita.edu,am.students.amrita.edu`.
3. If the setting is omitted, the current built-in Amrita domain list is used. If the supplied value contains no valid dot-separated domains, the parser falls back to defaults; verify configuration carefully rather than assuming an invalid value blocks signups.
4. Test donor registration with fictional addresses in staging: one accepted exact domain and one rejected domain. This setting governs donor email registration validation; it does not grant coordinator access.

## Rotate credentials

Rotate one credential at a time where possible, record the change in the approved secret inventory, and verify the function before removing any old credential.

- **Resend API key:** create a replacement in Resend, update `RESEND_API_KEY` in Supabase, send a controlled staging test, then revoke the old key.
- **Webhook secret:** coordinate the Supabase database webhook configuration and `WEBHOOK_SECRET`. The function accepts one configured secret, so schedule a short coordinated change to avoid a window where webhook requests fail. Never log or paste the secret into issue trackers.
- **OTP HMAC secret:** generate an independent high-entropy secret and update `OTP_HMAC_SECRET`. Existing outstanding OTP hashes will no longer match; users must request a fresh code. Perform the change during a quiet window and verify new donor/request/opt-out verification.
- **Supabase service-role key:** rotate through Supabase's supported project key-management process. Confirm Edge Function runtime credentials and any approved server-side integrations are updated; never rotate by editing frontend environment variables. Verify RLS is not being bypassed by any client.
- **Supabase Auth SMTP credentials:** rotate in the Auth SMTP configuration and test invitation and password recovery separately from application Resend OTPs.
- **GitHub staging deployment token:** create a replacement Supabase access token, update the `staging` Environment secret `SUPABASE_STAGING_ACCESS_TOKEN`, verify an approved staging deployment, then revoke the prior token.

Do not expose secret values in shell history, screenshots, logs or support requests. Never commit secrets, even temporarily.

## Pause notifications and inspect incidents

Set notification mode to **Paused** in the coordinator dashboard. This stops further dispatch but cannot retract messages already accepted by Resend. Inspect only the minimum delivery metadata needed, correlate timestamps with Supabase Edge Function logs, and retain relevant evidence according to institutional policy. See [the maintenance runbook](AMRITA_LIFELINE_BACKEND_MAINTENANCE.md).

## Respond to a leaked secret

1. Treat the credential as compromised immediately; do not wait to confirm misuse.
2. Pause donor notifications if the affected credential could authorize dispatch or send mail. For a service-role leak, also assess database exposure and disable affected integrations promptly.
3. Revoke/rotate the affected credential at its issuer: Resend, Supabase, or GitHub as applicable. Rotate coordinated webhook config on both ends.
4. Update only the intended Supabase Edge Function or GitHub secret store. Do not copy the replacement into Vercel unless it is a public frontend setting (secrets should not be Vercel frontend variables).
5. Review Supabase Auth, database logs, Edge Function logs, Resend activity and GitHub Actions for unexpected use during the exposure window. Preserve evidence; avoid exporting personal data unnecessarily.
6. Re-test using an operator-controlled mailbox and fictional database records. Confirm coordinator authorization, RLS behavior and safe logs.
7. Notify the institutional security/privacy contact and affected stakeholders according to campus policy. Document scope, timestamps, rotation and recovery actions without recording the secret value.

If a service-role credential or donor/request data was exposed, treat it as a potential data incident, not merely a routine key rotation.

## Migration and deployment controls

- Review and test incremental SQL in staging; inspect backup/restore capability before a production change.
- Apply `20261219_notification_reliability.sql` before deploying functions that call its RPCs.
- Then apply `20261220_last_active_owner_delete_guard.sql` to protect owner deletion as well as deactivation/demotion.
- The staging-only GitHub Actions workflow requires a confirmed dispatch, the protected `staging` Environment, and staging-specific credentials. Its `validate` job runs Deno checks for all six entry points; deployment requires validation success. The workflow rejects the known production project reference. Only the four public/webhook-protected functions disable gateway JWT verification; coordinator management and test notification retain it.
- The workflow does not migrate the database. Do not deploy frontend/service changes that require an unapplied migration.
- Use a forward fix or reviewed restore procedure rather than dropping migration objects while current code depends on them.

## Known verification limits

Local tests use mocks and do not establish hosted RLS, production secrets, Supabase Auth SMTP, Resend delivery, backups, deployed function configuration or live webhook behavior. Run the security test matrix in staging and independently verify the production project after deployment.
