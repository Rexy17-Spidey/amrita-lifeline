# Amrita Lifeline Backend Maintenance

This runbook describes routine operations for the current Supabase/Vercel/Resend backend. Perform changes in staging first, use fictional records, and do not send test messages to student addresses.

## Coordinator membership

1. Sign in with an active owner account and open **Coordinator Dashboard → Manage Coordinators**.
2. Choose **Invite Coordinator** to have Supabase Auth email an invitation, or **Add Existing Auth Account** for an account already present in Supabase Auth.
3. Confirm the account appears in the membership list with the expected active status.
4. To remove access, select **Deactivate** for the membership. To restore access, select **Reactivate**.

The function accepts only `list`, `invite`, `add_existing`, `deactivate`, and `reactivate` actions and verifies active-owner permission server-side on each request. Do not edit the coordinator row through the frontend or Auth user metadata.

If Supabase Auth accepts an invitation request but the membership insert cannot be confirmed, the function returns `invitationStatus: accepted`, `membershipStatus: unknown`, and `reconciliationAction: add_existing`. The invited Auth account is deliberately not deleted. Reload/list memberships first; if no row exists, use **Add Existing Auth Account** for that email to link the orphan without resending an invitation. If the row exists, do not repeat the operation. An Auth API success means the invitation request was accepted; actual mailbox delivery still depends on Auth SMTP.

If the Auth invitation request fails, the response states `invitationStatus: failed` and no coordinator membership is created. Do not report the failed request as an invitation sent.

## Pause and resume donor notifications

1. In the Coordinator Dashboard, set the notification mode to **Paused** to stop dispatches.
2. Before resuming, review recent delivery failures and confirm the provider, verified request data and consent settings are healthy.
3. Restore the approved operating mode:
   - **Automatic** permits webhook dispatch after request verification.
   - **Manual** requires a coordinator to explicitly dispatch.
   - **Paused** suppresses donor notifications.

Pause mode is a dispatch control, not a way to undo emails already accepted by Resend. If the dashboard is unavailable, an active coordinator can use the dashboard's notification settings only after normal RLS authorization; do not make a direct production SQL update without an approved incident procedure.

## Inspect delivery failures

In the coordinator dashboard, inspect the request's delivery results. For an authorized administrator using the Supabase SQL Editor, a minimal aggregate query is:

```sql
select status, channel, count(*) as deliveries, max(created_at) as latest
from public.notification_deliveries
group by status, channel
order by status, channel;
```

For recent failed rows, avoid selecting donor names, email, phone or roll number unless specifically required and authorized:

```sql
select request_id, channel, provider_name, error_message, attempt_count, created_at
from public.notification_deliveries
where status = 'failed'
order by created_at desc
limit 50;
```

Provider errors are sanitized in the application; they should contain an HTTP/error code or generic network reason, not the Resend response body or recipient data. A `pending` row older than five minutes may be reclaimed on a later dispatch, up to the five-attempt cap. Do not manually delete a delivery row to force a resend; inspect its history and use the normal retry path.

## Inspect Edge Function logs

1. Open the correct Supabase project in the Dashboard.
2. Open **Edge Functions → Logs** (or the function's log view).
3. Filter by function and time window. Search structured JSON fields `service`, `event`, `operation`, `outcome`, `status`, `code` and `count`.
4. Correlate with request/delivery timestamps; do not paste raw logs into public tickets or external tools.

Logs intentionally exclude OTPs, full unsubscribe tokens, passwords, service-role keys, webhook secrets and request bodies. They are operational diagnostics, not a durable audit history.

## Migration execution order

For an existing project, compare its actual schema and migration history first. If the corresponding earlier migrations are not already applied, apply them in this order:

1. `20261217_roll_number_and_notifications.sql`
2. `20261217_security_audit_hardening.sql`
3. `20261217_test_email_deliveries.sql`
4. `20261218_coordinator_roles.sql`
5. `20261218_coordinator_rls_verify.sql`
6. `20261218_service_role_coordinators_grant.sql`
7. `20261219_notification_reliability.sql`
8. `20261220_last_active_owner_delete_guard.sql`

The first files are historical upgrades for older project states. Do not assume this list substitutes for inspecting the deployed schema. `20261219_notification_reliability.sql` backfills only null `claimed_at` values and leaves existing claim timestamps/statuses untouched on rerun. `20261220_last_active_owner_delete_guard.sql` installs a delete trigger and updates the serialized owner guard; both are repeatable after confirming the deployed schema. **Apply both before deploying code that depends on them.**

Recommended process: verify a current backup/restore point; apply to staging in the Supabase SQL Editor; exercise representative fictional records and authorization; inspect RPC grants; then schedule the same reviewed migration for production. The workflow in `.github/workflows/deploy-supabase-functions.yml` deploys functions only; it never applies SQL.

## Deploy Edge Functions

1. Configure the GitHub `staging` Environment with required reviewers, allowed deployment branches, variable `SUPABASE_STAGING_PROJECT_REF`, and secret `SUPABASE_STAGING_ACCESS_TOKEN`.
2. Confirm required Edge Function secrets are set in Supabase (see [email configuration](AMRITA_LIFELINE_EMAIL_CONFIGURATION.md) and [security operations](AMRITA_LIFELINE_SECURITY_OPERATIONS.md)).
3. Confirm the production migration is applied and tested before the function change.
4. In GitHub Actions, manually run **Deploy Staging Supabase Edge Functions** from the approved staging branch and set `confirm_staging=true`. The workflow refuses the known production project reference.
5. Verify the run succeeded and all six expected functions are listed. Confirm the intended JWT setting: verification is disabled only for the four public/webhook-protected functions; `manage-coordinators` and `send-test-notification` retain gateway JWT verification.
6. Check safe function logs and a controlled test; do not use student addresses.

The workflow's `validate` job runs `deno check --no-lock` over each `supabase/functions/*/index.ts` entry point, resolving shared imports. The `deploy` job depends on successful validation, requires the protected `staging` Environment, and consumes staging-only credentials. Run this workflow manually (`workflow_dispatch`); it never executes SQL migrations.

To deploy manually, use the commands in [README.md](README.md) with the correct project reference and Supabase CLI. Never use `--no-verify-jwt` for coordinator management or test notification.

## Roll back safely

- For an application regression, pause notifications first if donor alerts may be affected. Prefer a reviewed forward fix or redeploy of the previous known-good function/frontend version.
- The new SQL is additive. Do not drop RPCs, columns, indexes or triggers while deployed functions may still depend on them, and do not delete delivery history to simulate a rollback.
- If a database change must be reversed, assess writes made since deployment and use a tested backup/restore or a separately reviewed compensating migration. Restore can discard newer data; obtain explicit operational approval.
- Verify authorization, verification and notification behavior after any rollback. Keep the migration and code deployment sequence recorded.

## Backup, recovery and retention

Confirm Supabase backup/PITR availability and run a restore exercise before real student data is used. Retention and deletion periods for donor/request PII, verification records, rate-limit buckets and delivery records are not yet automated; obtain an institutional retention decision before adding cleanup. Do not manually purge production rows without preserving required audit and recovery information.
