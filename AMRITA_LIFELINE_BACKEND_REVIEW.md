# Amrita Lifeline Backend Review

## Scope and evidence

This review covers the repository implementation, including `supabase/schema.sql`, the incremental SQL migrations, all Supabase Edge Functions and shared utilities, the frontend Supabase/API boundary, types, tests, and deployment workflow. It is a code review, not a penetration test or a live Supabase/Vercel/Resend audit. Hosted RLS policies, production secrets, Auth settings, database state, backups, SMTP, and provider delivery were not independently queried.

The recommendations in this report are reflected in the current working tree where indicated. **The SQL migration has not been applied, functions have not been deployed, and no real email has been sent.** Existing local changes were retained.

## 1. Current backend architecture

```text
React/Vite frontend
  ├─ Supabase Auth (coordinator sign-in, recovery and invitations)
  ├─ Supabase client using public anon key
  │    └─ PostgREST → PostgreSQL tables, constrained by grants + RLS
  └─ Supabase Edge Function calls
       ├─ verify-donor-email ── Resend OTP
       ├─ verify-request-contact ── Resend OTP
       ├─ donor-opt-out ── opaque unsubscribe token or Resend OTP
       ├─ notify-matching-donors ── database webhook secret OR coordinator JWT
       │    └─ notification engine → atomic delivery claim → Resend → delivery record
       ├─ manage-coordinators ── verified caller JWT + active owner lookup
       │    └─ Supabase Auth Admin invitation + coordinator membership
       └─ send-test-notification ── verified coordinator + server allowlisted test recipient
```

The frontend stores only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. The service-role key and provider credentials are server-side Edge Function secrets. Supabase Auth sends password-recovery and invitation messages; Resend sends donor/request verification, donor notifications, and donor opt-out verification messages. The test-notification function sends only to the server-configured `DEMO_TEST_EMAIL`.

Shared function code now groups HTTP/CORS/body-size handling and safe logs in `supabase/functions/_shared/http.ts`, HMAC/rate-limit helpers in `security.ts`, email rendering in `emailTemplates.ts` and `messageTemplate.ts`, provider calls in `emailProvider.ts`, and notification policy/dispatch in `notificationEngine.ts`.

## 2. Current database architecture

| Table | Purpose and controls |
|---|---|
| `departments` | Small active/sortable department lookup. |
| `donors` | Registration, institutional email verification, consent/opt-out, blood group and contact details. Checks constrain blood groups, affiliation, consent and core lengths; roll numbers have a normalized partial unique index. |
| `blood_requests` | Requester contact, requested blood group/units, verification state, contact consent and lifecycle status. Status and verification values are constrained. |
| `coordinators` | Auth-user-linked allowlist, role `owner`/`coordinator`, and active flag. The last active owner guard serializes updates and protects deletion, including Auth-user cascades. |
| `notification_settings` | Singleton notification mode (`automatic`, `manual`, `paused`) and coordinator contact notice. |
| `notification_deliveries` | Unique request/donor/channel delivery record, provider metadata, outcome, attempts and timestamps. |
| `test_notification_deliveries` | Isolated test-send audit and duplicate-prevention records. |
| `donor_email_verifications`, `request_verifications`, `opt_out_verifications` | Server-side HMAC digests, expiry and attempt/send counters; not intended for client access. |
| `rate_limits` | Hashed/opaque bucket keys and counters, accessed through the service-only atomic RPC. |

Important database behavior is implemented with field-normalization triggers, role-check helper functions, RLS policies, unique constraints, a donor eligibility partial index, and service-only `SECURITY DEFINER` RPCs. The new RPCs pin `search_path` and are granted only to `service_role`. `schema.sql` is the fresh-install reference; it is not a production upgrade script.

## 3. Security assessment

The local design is sound in several important areas:

- Anonymous and ordinary authenticated users have no intended policy path to private donor/request rows. Active coordinators receive permitted operational access through RLS; verification tables are service-only.
- Coordinator membership and role changes are not client-controlled. `manage-coordinators` verifies the JWT server-side and checks that the current caller is an active owner on each request. Coordinators cannot manage memberships.
- Donor alerts are gated on verified requester contact and exact blood group, verified donor email, active consent, and not-opted-out state.
- Service-role access stays in Edge Functions; secrets are not placed in frontend source.
- Public OTP endpoints have HMAC-backed codes, expiry/attempt/send limits and rate limits. The OTP HMAC secret is now mandatory rather than falling back to the service-role key.
- The notification webhook uses a dedicated secret check; CORS is origin-scoped but is not treated as authentication.
- SQL parameters use Supabase query/RPC APIs rather than dynamically assembled SQL.

These are source-level conclusions only. Hosted RLS, grants and actual deployment configuration remain unverified. Do not treat passing local tests as proof of production authorization.

## 4. Edge Function assessment

| Function | Assessment |
|---|---|
| `verify-donor-email` | Public registration verification; validates payload/domain, applies send/attempt/rate controls, stores HMAC digests, and now confirms the donor atomically. |
| `verify-request-contact` | Public request verification; validates request ownership/contact and confirms request state atomically before notification eligibility. |
| `donor-opt-out` | Supports opaque unsubscribe link and email ownership verification; consumes OTP and revokes consent atomically. |
| `notify-matching-donors` | Accepts authenticated coordinator dispatch or webhook-secret dispatch; checks request state/settings and matching consent; claims unique delivery slots before sending. |
| `manage-coordinators` | Requires a valid caller JWT and active owner membership; actions are allowlisted and input-validated; reports invitation acceptance separately from membership creation and provides a no-resend reconciliation path. |
| `send-test-notification` | Requires a coordinator, confines recipient selection to `DEMO_TEST_EMAIL`, and records test sends separately. Gateway JWT verification remains enabled for this and coordinator management. |

Shared HTTP helpers enforce POST/OPTIONS behavior, consistent JSON responses, a bounded JSON body, origin allowlisting and structured logs. Provider errors returned to clients/database are sanitized. Resend sends use a stable idempotency key and bounded retries for transient errors/timeouts. Database claim RPCs cap delivery attempts and recover stale pending claims; no separate queue infrastructure was added.

## 5. Email workflow assessment

| Workflow | Delivery mechanism |
|---|---|
| Donor email verification | Resend from `verify-donor-email`. |
| Requester email verification | Resend from `verify-request-contact`. |
| Blood donor alerts | Resend from `notify-matching-donors`; only verified, exact-match, consented, non-opted-out donors. |
| Coordinator invitations | Supabase Auth Admin invitation; Auth SMTP/template settings apply, not Resend. |
| Password recovery | Supabase Auth recovery flow; Auth SMTP/template and redirect configuration apply, not Resend. |
| Donor unsubscribe verification | Resend from `donor-opt-out`; token-based opt-out itself sends no email. |
| Test notifications | Resend from `send-test-notification`, limited to a server-side allowlisted test mailbox. |

The implementation records delivery outcomes and does not report a provider failure as a successful send. Provider idempotency reduces duplicate sends on retry; it cannot guarantee exactly-once delivery across all crash windows or provider behavior. The current scale does not justify a separate queue, but failures and stuck pending claims need operational monitoring.

## 6. Coordinator permission assessment

The two-role model remains sufficient for this campus application. Role membership is in `public.coordinators`, not user-editable Auth metadata. Management actions are owner-only in both the UI and function; only the server-side service client changes membership. Deactivation is checked against current database membership on subsequent privileged calls and RLS queries. The last-active-owner safeguard is implemented both in application logic and, by the new migration, as a database trigger with transaction serialization.

Invitation through Supabase Auth and coordinator-row creation are separate systems and cannot be one PostgreSQL transaction. If Auth accepts the invitation and the subsequent database insert fails or has an ambiguous result, the function preserves the Auth user, reports an unknown membership result, and directs the owner to check the list then link the existing Auth account if needed. No compensation deletes Auth users.

## 7. Reliability, performance and maintainability

- Atomic RPCs remove the prior race window in rate-limit increments, OTP consumption and notification delivery claims.
- The partial donor eligibility index supports blood-group matching without indexing ineligible rows.
- Resend attempts are bounded; stable keys prevent straightforward duplicate sends on retried provider calls.
- The current system remains synchronous. For the present scale, this is simpler than introducing a queue, but a notification run may still be interrupted between claim and final status; stale claim recovery is bounded to five minutes.
- Runtime structured logs contain service/event/status/count metadata, not request payloads, OTPs, full unsubscribe tokens or provider response bodies. They are operational diagnostics, not durable audit records.
- `rate_limits`, delivery records and application personal data have no documented retention/cleanup automation. Define institutional retention/erasure rules before scaling.
- Internal Edge Function APIs do not currently need public API versioning. Migration ordering and staging-vs-production discipline are more urgent.

## 8. Testing and quality

The repository has Vitest tests with mocked Supabase adapters, fake email channels, and schema/source assertions. The new focused tests cover response/CORS/body parsing, rate-limit RPC behavior, Resend payload/idempotency/error sanitization, and delivery failure outcomes. Coordinator tests cover role and action behavior in local fakes.

These are simulated/local tests and static SQL assertions. **No hosted Supabase integration, production RLS, real Auth email, real Resend delivery, or deployed Edge Function test was run.** Deno type-checks are run locally and in the new workflow validation job. Before production rollout, use staging with fictional records to test authorization, verification outcomes, consent filtering, duplicate claims, owner concurrency and recovery paths.

## 9. Findings and recommended actions

| # | Severity | File or database object | Problem and impact | Recommended solution | Migration |
|---|---|---|---|---|---|
| 1 | 🔴 CRITICAL rollout gate | `supabase/migrations/20261219_notification_reliability.sql`; `consume_rate_limit`, `claim_notification_delivery`, `confirm_*` RPCs | The revised Edge Functions call RPCs and use `claimed_at`; deploying functions before applying the migration will fail affected operations. | Back up and apply the migration to staging, verify, then apply manually before function deployment. | Yes—required before code rollout. |
| 2 | 🟠 HIGH | `supabase/functions/_shared/security.ts`; public OTP functions | Deno type-check found that PostgREST RPC builders are PromiseLike, not Promise. | Accept PromiseLike and validate all entry points with Deno before deployment. This is fixed locally and covered by regression tests. | No. |
| 3 | 🟡 MEDIUM | `supabase/migrations/20261219_notification_reliability.sql` | Repeated backfill could overwrite active pending claim timestamps. | Backfill only null claim timestamps; the migration now preserves existing claims on rerun. | Yes—updated migration. |
| 4 | 🟡 MEDIUM | `public.coordinators`; `20261220_last_active_owner_delete_guard.sql` | An update-only guard did not protect deletion of the last active owner, including an Auth-user cascade. | A new trigger handles delete, deactivation and demotion under a transaction advisory lock; apply and concurrency-test in staging. | Yes. |
| 5 | 🟡 MEDIUM | `supabase/functions/_shared/coordinatorManager.ts` | Auth invitation acceptance and membership insertion are separate; an insert failure may leave an unlinked Auth user. | Preserve the Auth user, return explicit invitation/membership status, and reconcile through Add Existing after checking the membership list. | No. |
| 6 | 🟠 HIGH | Hosted Supabase project: RLS, grants, Auth settings, Edge secrets | Production state cannot be proved from source; hosted authorization and provider configuration remain unverified. | Run staging and production checks with separate anonymous, user, coordinator and owner principals; verify secrets, Auth email and deployed JWT settings. | Maybe, if hosted drift is found. |
| 7 | 🟡 MEDIUM | Local tests / hosted test environment | Mocks and static SQL assertions do not validate PostgreSQL migration execution, hosted RLS, Auth SMTP, Resend delivery or deployed JWT settings. | Use an isolated staging Supabase project and fictional records with an operator-controlled mailbox. | No, unless test support schema is needed. |
| 8 | 🟡 MEDIUM | `public.rate_limits`, delivery tables, donor/request rows | Retention and deletion periods are not defined or automated. | Approve a campus retention policy before adding cleanup jobs. | Likely if automation is approved. |
| 9 | 🟡 MEDIUM | Edge Function structured logs; `public.coordinators` | There is no durable audit record of membership or notification-setting changes. | Consider privacy-minimized append-only audit records if institutional accountability requires them. | Yes if implemented. |
| 10 | ⚪ LOW | `src/lib/api.ts`, Supabase RPC endpoints | Internal APIs are not versioned; coordinated deployments currently make this acceptable. | Introduce versions only if independent clients or incompatible API changes emerge. | No. |

No confirmed critical data-exposure or privilege-escalation vulnerability was established from the local source review. The CRITICAL item above is a deployment-order blocker, not a claim that a live exploit was found.

## 10. Proposed operating architecture

Continue using Vercel for the frontend, Supabase PostgreSQL/Auth/Edge Functions for backend services, Resend for application email, and GitHub Actions for explicit function deployment. Keep SQL migrations incremental and manually approved. Keep owner/coordinator authorization in the database and Edge Functions; keep service credentials server-side. Add a dedicated queue only if measured delivery volume or latency makes synchronous dispatch inadequate. Add durable audit/retention mechanisms only after requirements are approved.

## 11. Suggested implementation and rollout order

1. Review the working-tree diff and confirm the new SQL against the current staging schema.
2. Deploy migrations through `20261220_last_active_owner_delete_guard.sql` to staging; test migration reruns, OTP transitions, concurrent claims and owner delete/demotion/deactivation.
3. Configure and verify Edge Function secrets; test Resend only against an administrator-controlled mailbox.
4. Run Deno validation for all six entry points, then deploy all six functions to staging with intended gateway JWT settings; run the authorization, verification, notification, opt-out and Auth recovery matrix.
5. Apply the migration manually to production during an approved window; verify RPCs/grants and preserve a rollback/restore path.
6. Deploy functions using the documented workflow; verify function list/settings and safe logs.
7. Deploy the frontend through Vercel; verify recovery redirects, coordinator access, pause/resume and alert outcomes.
8. Monitor delivery failures and stale claims; document retention, partial invite reconciliation and incident contact ownership.
