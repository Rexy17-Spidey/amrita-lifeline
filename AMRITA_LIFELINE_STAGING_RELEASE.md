# Amrita Lifeline — Staging Release Checklist

**Status:** Preparation only. No commit, push, migration, deployment, or email send was performed for this checklist.

Use a separate staging Supabase project and Vercel Preview environment. This checklist does not establish that the hosted staging project, its migration history, or provider settings have been inspected.

## 1. Worktree provenance and commit manifest

The latest captured worktree had 20 modified tracked files and 16 untracked files, with no staged changes. This release checklist is one additional untracked file. Git cannot identify who created untracked files or separate prior edits from later edits without a clean baseline.

The earlier status capture identified these as already-modified before the final reliability pass:

- `src/__tests__/coordinatorManagement.test.ts`
- `supabase/functions/_shared/coordinatorManager.ts`
- `supabase/functions/manage-coordinators/index.ts`
- `supabase/schema.sql`
- `supabase/migrations/20261218_service_role_coordinators_grant.sql` (untracked)

An earlier checkpoint also noted that some standalone guides were already untracked but did not preserve their exact filenames. Review those files before staging. Do not discard or overwrite user changes.

### Candidate files for the complete backend release

Include the relevant changes from this complete set in the release commit after reviewing the known pre-existing content:

**Modified tracked files**

- `.github/workflows/deploy-supabase-functions.yml`
- `ADMIN_SETUP.md`
- `README.md`
- `src/__tests__/coordinatorManagement.test.ts`
- `src/__tests__/lifeline.test.ts`
- `src/lib/api.ts`
- `src/types/database.ts`
- `supabase/functions/_shared/coordinatorManager.ts`
- `supabase/functions/_shared/emailProvider.ts`
- `supabase/functions/_shared/notificationEngine.ts`
- `supabase/functions/_shared/security.ts`
- `supabase/functions/donor-opt-out/index.ts`
- `supabase/functions/manage-coordinators/index.ts`
- `supabase/functions/notify-matching-donors/index.ts`
- `supabase/functions/send-test-notification/index.ts`
- `supabase/functions/verify-donor-email/index.ts`
- `supabase/functions/verify-request-contact/index.ts`
- `supabase/migrations/20261217_roll_number_and_notifications.sql`
- `supabase/migrations/20261217_security_audit_hardening.sql`
- `supabase/schema.sql`

**Untracked implementation, test, migration, and documentation files**

- `AMRITA_LIFELINE_ADMIN_AND_MAINTENANCE_GUIDE.md`
- `AMRITA_LIFELINE_BACKEND_MAINTENANCE.md`
- `AMRITA_LIFELINE_BACKEND_REVIEW.md`
- `AMRITA_LIFELINE_DEPLOYMENT_GUIDE.md`
- `AMRITA_LIFELINE_EMAIL_CONFIGURATION.md`
- `AMRITA_LIFELINE_EMAIL_WORKFLOW.md`
- `AMRITA_LIFELINE_SECURITY_AUDIT.md`
- `AMRITA_LIFELINE_SECURITY_OPERATIONS.md`
- `AMRITA_LIFELINE_STAGING_RELEASE.md`
- `src/__tests__/backendReliability.test.ts`
- `src/__tests__/backendUtilities.test.ts`
- `src/__tests__/emailProvider.test.ts`
- `supabase/functions/_shared/emailTemplates.ts`
- `supabase/functions/_shared/http.ts`
- `supabase/migrations/20261218_service_role_coordinators_grant.sql`
- `supabase/migrations/20261219_notification_reliability.sql`
- `supabase/migrations/20261220_last_active_owner_delete_guard.sql`

This is a candidate file manifest, not authorization to commit. Existing files in the manifest may contain changes that predate this implementation; review the diff before staging. Do not include generated `dist/` output.

## 2. Staging database and migration order

First determine whether staging is a fresh project or an existing database. Compare its schema and migration history before applying SQL.

For an existing database requiring the full upgrade path, apply only migrations not already represented, in this order:

1. `supabase/migrations/20261217_roll_number_and_notifications.sql`
2. `supabase/migrations/20261217_security_audit_hardening.sql`
3. `supabase/migrations/20261217_test_email_deliveries.sql`
4. `supabase/migrations/20261218_coordinator_roles.sql`
5. `supabase/migrations/20261218_coordinator_rls_verify.sql`
6. `supabase/migrations/20261218_service_role_coordinators_grant.sql`
7. `supabase/migrations/20261219_notification_reliability.sql`
8. `supabase/migrations/20261220_last_active_owner_delete_guard.sql`

The reliability release requires the effects of migrations 7 and 8 before deploying functions that call their RPCs or depend on the owner guard. The service-role grant migration at step 6 is required if those grants are not already present.

For a genuinely fresh staging database, use `supabase/schema.sql` once as the full current schema. Do not blindly run the historical upgrade sequence on top of it. Verify the resulting schema, grants, RLS, functions, and triggers before deploying application functions.

### Historical migration changes and forward migrations

No additional forward migration is identified as necessary for the historical-file edits, provided the documented migration sequence is complete:

- The changes in `20261217_security_audit_hardening.sql` make its token conversion and verification backfill safer on reruns; they do not represent a new schema feature to apply to a database where the migration has already completed.
- `20261217_roll_number_and_notifications.sql` now revokes execution on legacy opt-out RPCs. The subsequent security-hardening migration drops those RPCs. If a staging database has not applied the security-hardening migration, apply it if compatible with that schema; do not rely on editing a migration version already recorded as applied.
- If inspection finds either legacy RPC still present or executable after the full security migration, stop and prepare a reviewed forward remediation for that actual schema state. Do not replay old migrations to force convergence.

The two new incremental migrations are `20261219_notification_reliability.sql` and `20261220_last_active_owner_delete_guard.sql`. Neither is run automatically by CI or the Edge Function workflow. Take a staging backup/restore point and execute SQL manually only after the staging schema check.

### Fresh-schema parity review

The current `supabase/schema.sql` represents the final schema after the documented eight-migration sequence; no schema edit was needed:

| Migration(s) | Result represented in `schema.sql` |
|---|---|
| `20261217_roll_number_and_notifications.sql` | Roll-number/consent fields, request states, verification and notification tables, normalization triggers, and delivery uniqueness. |
| `20261217_security_audit_hardening.sql` | Hex-text unsubscribe tokens, channel-specific request verification, server-only verification/rate-limit tables, hardened insert policies, pinned trigger search paths, and no legacy opt-out RPCs. |
| `20261217_test_email_deliveries.sql` | Isolated test-delivery table and coordinator-only read policy. |
| `20261218_coordinator_roles.sql` and `20261218_coordinator_rls_verify.sql` | Owner/coordinator role constraint and helpers, restricted coordinator grants, and own-row authenticated lookup. |
| `20261218_service_role_coordinators_grant.sql` | Explicit coordinator-table privileges for server-side `service_role`. |
| `20261219_notification_reliability.sql` | `claimed_at` fields/defaults, eligibility index, atomic RPCs, service-role grants, and update-side owner guard. |
| `20261220_last_active_owner_delete_guard.sql` | Final shared owner guard plus the coordinator DELETE trigger and function privilege revocation. |

Expected differences are migration mechanics, not final-schema drift: the earliest roll-number migration temporarily declares `unsubscribe_token` as UUID before the security migration converts it to hex text; the reliability migration backfills `claimed_at` on existing rows; and the coordinator-role migration promotes an existing owner by email. A fresh schema cannot link an owner until an Auth UUID exists, so create the staging Auth owner and owner membership manually using `ADMIN_SETUP.md`. Do not replay old migrations on a database merely to make its history resemble this schema.

## 3. Edge Functions and deployment workflow

The six functions in the manual deployment workflow are:

| Function | Gateway JWT |
|---|---|
| `verify-donor-email` | Disabled; public OTP, rate-limit and attempt checks apply |
| `verify-request-contact` | Disabled; public OTP, rate-limit and attempt checks apply |
| `notify-matching-donors` | Disabled; webhook secret or server-validated coordinator JWT required |
| `donor-opt-out` | Disabled; unsubscribe token or OTP checks apply |
| `manage-coordinators` | **Enabled** |
| `send-test-notification` | **Enabled** |

`supabase/config.toml` disables gateway JWT verification only for the first four functions. The deployment commands for `manage-coordinators` and `send-test-notification` omit `--no-verify-jwt`, so gateway JWT verification remains enabled.

`.github/workflows/deploy-supabase-functions.yml` is `workflow_dispatch` only. Its Ubuntu validation job installs Deno with `denoland/setup-deno@v2`, checks each `supabase/functions/*/index.ts`, and the deploy job has `needs: validate`. A failed check blocks deployment. The deploy job uses the `staging` GitHub Environment and staging-specific credentials, requires an explicit confirmation input, rejects the known production project reference, deploys all six functions, and contains no database migration command.

Before dispatching for staging:

- Use the approved staging branch.
- Create/configure the GitHub Environment named `staging`; require a reviewer and restrict allowed deployment branches before dispatching.
- Set environment variable `SUPABASE_STAGING_PROJECT_REF` to the staging project reference.
- Set environment secret `SUPABASE_STAGING_ACCESS_TOKEN` to the approved deployment token.
- In the dispatch form, set `confirm_staging` to `true`.
- Review the workflow run target before clicking **Run workflow**.
- The workflow refuses the known production project reference. Do not remove that guard or configure staging variables with production values.

For the Vercel Preview, use staging-only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. These are public client settings. Never put service-role, Resend, webhook, OTP-HMAC, or Supabase access-token secrets in Vercel or any `VITE_*` setting. A push to `main` may trigger the existing production Vercel integration; do not use `main` for staging preparation.

## 4. Required staging configuration

Supabase Edge Function runtime credentials such as `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase. Confirm the staging project has its own runtime values.

Configure these in the **staging Supabase project only**:

- `OTP_HMAC_SECRET` — dedicated high-entropy secret for OTP hashes.
- `WEBHOOK_SECRET` — staging-only secret; configure the staging database webhook header to match.
- `PUBLIC_SITE_URL` — **set explicitly to the staging frontend URL**. If unset, application code defaults to the production site URL.
- `ALLOWED_ORIGINS` — include only the staging frontend origin and any intentionally required local origin.
- `ALLOWED_INSTITUTIONAL_EMAIL_DOMAINS` — configure only if the staging test requires domain-specific validation.
- `RESEND_API_KEY` and `RESEND_FROM_EMAIL` — required only for a deliberate controlled provider test. Use staging/test credentials and a verified sender appropriate to the test.
- `RESEND_REPLY_TO` — optional; defaults to the support address.
- `DEMO_TEST_EMAIL` — optional; only set to a mailbox controlled by the project operators.

Configure Supabase Auth SMTP and redirect URLs separately if testing Auth invitations or password recovery. Use only operator-controlled staging Auth accounts and staging URLs. Do not reuse production provider secrets or production webhook configuration.

## 5. Controlled email test safety gate

Automated Vitest tests use mocks/static assertions; they do not call Resend or Supabase Auth. Keep `RESEND_API_KEY` unset during automated and ordinary staging verification.

The restricted `send-test-notification` function can send a **real** email when Resend is configured and the request, donor, and notification settings meet its checks. It restricts delivery to `DEMO_TEST_EMAIL`, but it cannot determine whether an operator mistakenly configured that address to a student's mailbox. The general notification function can send to every eligible matching donor in its database.

To prevent student contact during staging:

1. Do not copy production donors, requests, addresses, or provider secrets into staging. Use synthetic records only.
2. Keep notification mode **Paused** and do not enable a database webhook until a specific staging test is approved.
3. Leave Resend unconfigured for code, schema, authz, and workflow tests.
4. If a provider integration test is explicitly approved, configure a staging Resend credential, set `DEMO_TEST_EMAIL` to an operator-controlled mailbox, and create only the matching synthetic test donor. Verify the recipient and staging URL before invoking the test function.
5. Test Auth invitations/recovery only with operator-controlled Auth accounts. Do not use student addresses.
6. Check that logs and responses contain no OTPs, full unsubscribe tokens, passwords, API keys, or student data.

The “no student email” guarantee depends on these staging controls; it is not an unconditional property if production data/secrets or a student's address is deliberately configured.

## 6. Staging acceptance criteria

- [ ] Correct staging Supabase project, schema and migration history identified; backup/restore point confirmed.
- [ ] Required missing migrations applied manually in order; no production database used.
- [ ] RLS and table/function grants verified for `anon`, `authenticated`, and `service_role`.
- [ ] Public donor/request reads are denied; public submissions remain constrained.
- [ ] Active coordinator access works; inactive/non-coordinator access is denied.
- [ ] Only an active owner can manage coordinators; coordinator self-promotion is denied.
- [ ] Removing, demoting, or deactivating the last active owner is rejected; test concurrent owner changes against PostgreSQL.
- [ ] OTP expiry/attempt/send limits and atomic rate limits work against staging PostgreSQL.
- [ ] Only verified requests and verified, consented, non-opted-out exact blood-group matches can receive notifications.
- [ ] Duplicate and stale-claim behavior is verified; delivery attempts/statuses are recorded.
- [ ] The database webhook secret is staging-specific and requests with an invalid secret are rejected.
- [ ] `manage-coordinators` and `send-test-notification` retain gateway JWT verification.
- [ ] Deno validation succeeds before the six-function staging deployment; no migrations are run by the workflow.
- [ ] No student records/recipients exist in staging; Resend is absent unless the controlled test gate is approved.
- [ ] Resend sender/reply-to, Auth SMTP, redirects, CORS origins, and log safety are verified in staging.

Do not treat passing unit tests or Deno checks as evidence that hosted RLS, PostgreSQL concurrency, Auth SMTP, or Resend delivery works.

## 7. Rollback and recovery

1. If staging dispatch behavior is unexpected, set notification mode to **Paused** and disable the staging webhook. This does not retract messages already accepted by a provider.
2. Roll back application code by redeploying the previous known-good staging branch/revision through the validated workflow. Keep gateway JWT settings unchanged.
3. Do not drop columns, functions, grants, constraints, or triggers as an ad hoc rollback while deployed functions may depend on them. Prefer a reviewed forward fix.
4. If schema restoration is needed, assess writes since the migration and use the tested staging backup/restore procedure. A restore may discard newer staging data.
5. Verify the staging target again before any later production deployment. Do not change production secrets or run production migrations as part of staging rollback.

## 8. Local validation recorded for this release

- `npm.cmd run test`: 9 files, 58 tests passed. Mocked/static tests; not hosted integration tests.
- `npm.cmd run build`: passed.
- Deno 2.9.9 `deno check --no-lock`: passed for all six Edge Function entry points.
- Workflow YAML parsed successfully; workflow regression assertions passed.
- `git diff --check`: passed; Windows line-ending conversion warnings were reported.
- No migration, deployment, real email, commit, or push was performed.
