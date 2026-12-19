import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()

describe('backend reliability and deployment contracts', () => {
  it('backfills claim timestamps only when missing and preserves delivery states', () => {
    const migration = readFileSync(
      resolve(root, 'supabase/migrations/20261219_notification_reliability.sql'),
      'utf8',
    )

    expect(migration).toMatch(
      /update public\.notification_deliveries\s+set claimed_at = created_at\s+where claimed_at is null;/i,
    )
    expect(migration).toMatch(
      /update public\.test_notification_deliveries\s+set claimed_at = created_at\s+where claimed_at is null;/i,
    )
    expect(migration).not.toMatch(/set claimed_at = created_at\s+where status = 'pending'/i)
    expect(migration).not.toMatch(/update public\.(notification_deliveries|test_notification_deliveries)\s+set status/i)
    expect(migration).not.toMatch(/drop table/i)
  })

  it('does not rotate valid unsubscribe tokens or rewrite already verified request fields on rerun', () => {
    const migration = readFileSync(
      resolve(root, 'supabase/migrations/20261217_security_audit_hardening.sql'),
      'utf8',
    )

    expect(migration).toMatch(
      /if v_data_type not in \('text', 'character varying'\) then[\s\S]*?alter column unsubscribe_token type text/i,
    )
    expect(migration).toMatch(
      /where unsubscribe_token !~ '\^\[0-9a-f\]\{64\}\$'/i,
    )
    expect(migration).toMatch(
      /where contact_verified = true\s+and email_verified = false\s+and email_verified_at is null\s+and phone_verified = false\s+and phone_verified_at is null;/i,
    )
  })

  it('does not re-grant the historical public opt-out RPCs when an old migration is rerun', () => {
    const migration = readFileSync(
      resolve(root, 'supabase/migrations/20261217_roll_number_and_notifications.sql'),
      'utf8',
    )
    expect(migration).toMatch(
      /revoke all on function public\.withdraw_notification_consent_by_token\(uuid\) from public, anon, authenticated/i,
    )
    expect(migration).toMatch(
      /revoke all on function public\.withdraw_notification_consent_by_contact\(text, text\) from public, anon, authenticated/i,
    )
    expect(migration).not.toMatch(/grant execute on function public\.withdraw_notification_consent_by_(token|contact)/i)
  })

  it('keeps the fresh-install schema at the final state of the migration sequence', () => {
    const schema = readFileSync(resolve(root, 'supabase/schema.sql'), 'utf8')
    expect(schema).toMatch(
      /unsubscribe_token text not null default encode\(gen_random_bytes\(32\), 'hex'\)/i,
    )
    expect(schema).toMatch(/email_verified boolean not null default false/i)
    expect(schema).toMatch(/phone_verified boolean not null default false/i)
    expect(schema).toMatch(/claimed_at timestamptz not null default now\(\)/i)
    expect(schema).toMatch(
      /create trigger trg_prevent_last_active_owner_delete\s+before delete on public\.coordinators/i,
    )
    expect(schema).toMatch(
      /grant select, insert, update, delete on table\s+public\.donors,[\s\S]*?to service_role;/i,
    )
    expect(schema).not.toMatch(
      /create or replace function public\.withdraw_notification_consent_by_(token|contact)/i,
    )
  })

  it('keeps notification claims atomic, unique, and bounded for concurrent dispatches', () => {
    const migration = readFileSync(
      resolve(root, 'supabase/migrations/20261219_notification_reliability.sql'),
      'utf8',
    )
    const schema = readFileSync(resolve(root, 'supabase/schema.sql'), 'utf8')

    expect(migration).toMatch(/on conflict \(request_id, donor_id, channel\)\s+do update/i)
    expect(migration).toMatch(/attempt_count < 5/)
    expect(migration).toMatch(/claimed_at < clock_timestamp\(\) - interval '5 minutes'/)
    expect(schema).toMatch(/unique \(request_id, donor_id, channel\)/)
  })

  it('guards owner deletion, demotion, and deactivation with a transaction advisory lock', () => {
    const migration = readFileSync(
      resolve(root, 'supabase/migrations/20261220_last_active_owner_delete_guard.sql'),
      'utf8',
    )
    const functionStart = migration.indexOf('create or replace function')
    const functionEnd = migration.indexOf('$$;', migration.indexOf('as $$', functionStart))
    const functionBody = migration.slice(functionStart, functionEnd)

    expect(functionBody).toContain("if tg_op = 'DELETE' then")
    expect(functionBody).toContain("new.role is distinct from 'owner'")
    expect(functionBody).toContain('new.is_active is distinct from true')
    expect(functionBody).toContain('pg_advisory_xact_lock')
    expect(functionBody).toContain('where c.user_id <> old.user_id')
    expect(migration).toMatch(/before delete on public\.coordinators/i)
    expect(migration).toMatch(/from public, anon, authenticated, service_role/i)
    const reliabilityMigration = readFileSync(
      resolve(root, 'supabase/migrations/20261219_notification_reliability.sql'),
      'utf8',
    )
    expect(reliabilityMigration).toMatch(
      /before update of role, is_active on public\.coordinators\s+for each row execute function public\.prevent_last_active_owner_deactivation\(\)/i,
    )
  })

  it('keeps public donor submissions insert-only and denies public donor reads', () => {
    const schema = readFileSync(resolve(root, 'supabase/schema.sql'), 'utf8')
    expect(schema).toContain('revoke all on table public.donors from anon, authenticated;')
    expect(schema).toContain('grant insert on table public.donors to anon, authenticated;')
    expect(schema).toContain('using (public.is_authorised_coordinator());')
  })

  it('validates every Edge Function entry point before deploying all six functions', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/deploy-supabase-functions.yml'),
      'utf8',
    )
    const functionsRoot = resolve(root, 'supabase/functions')
    const entryPoints = readdirSync(functionsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => existsSync(resolve(functionsRoot, name, 'index.ts')))
      .sort()

    expect(entryPoints).toEqual([
      'donor-opt-out',
      'manage-coordinators',
      'notify-matching-donors',
      'send-test-notification',
      'verify-donor-email',
      'verify-request-contact',
    ])
    expect(workflow).toContain('name: Deploy Staging Supabase Edge Functions')
    expect(workflow).toContain('confirm_staging')
    expect(workflow).toContain('environment:\n      name: staging')
    expect(workflow).toContain('secrets.SUPABASE_STAGING_ACCESS_TOKEN')
    expect(workflow).toContain('vars.SUPABASE_STAGING_PROJECT_REF')
    expect(workflow).toContain('pjoeqzjfvuxefzoqvlol')
    expect(workflow).toContain('cancel-in-progress: false')
    expect(workflow).toContain('uses: denoland/setup-deno@v2')
    expect(workflow).toContain('deno check --no-lock "$entrypoint"')
    expect(workflow).toMatch(/deploy:[\s\S]*?needs: validate/)
    expect(workflow).not.toMatch(/supabase db (push|reset|migration)/i)
    expect(workflow).toMatch(/Deploy manage-coordinators[\s\S]*?functions deploy manage-coordinators[^\\n]*--yes/)
    expect(workflow).toMatch(/Deploy send-test-notification[\s\S]*?functions deploy send-test-notification[^\\n]*--yes/)
    expect(workflow).toMatch(/functions deploy verify-donor-email[^\\n]*--no-verify-jwt/)
    expect(workflow).toMatch(/functions deploy verify-request-contact[^\\n]*--no-verify-jwt/)
    expect(workflow).toMatch(/functions deploy notify-matching-donors[^\\n]*--no-verify-jwt/)
    expect(workflow).toMatch(/functions deploy donor-opt-out[^\\n]*--no-verify-jwt/)
  })
})
