-- Amrita Lifeline Security Audit Hardening Migration
-- Addresses:
-- 1. Donor institutional email verification (email_verified_at + donor_email_verifications)
-- 2. Opt-out security (256-bit random unsubscribe_token, remove unverified contact opt-out RPC)
-- 3. Channel-specific requester contact verification (email_verified vs phone_verified)
-- 4. Server-side rate limiting & verification attempt caps
-- 5. Function search_path & execution privilege hardening

create extension if not exists pgcrypto;

-- 1. Donors: add email_verified_at and upgrade unsubscribe_token to 256-bit random hex
alter table public.donors
  add column if not exists email_verified_at timestamptz;

do $$
declare
  v_data_type text;
begin
  select data_type into v_data_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'donors'
    and column_name = 'unsubscribe_token';

  if v_data_type is null then
    raise exception 'public.donors.unsubscribe_token is missing.';
  end if;

  if v_data_type not in ('text', 'character varying') then
    alter table public.donors
      alter column unsubscribe_token drop default;
    alter table public.donors
      alter column unsubscribe_token type text
      using encode(gen_random_bytes(32), 'hex');
  end if;

  update public.donors
  set unsubscribe_token = encode(gen_random_bytes(32), 'hex')
  where unsubscribe_token !~ '^[0-9a-f]{64}$';
end $$;

alter table public.donors
  alter column unsubscribe_token set default encode(gen_random_bytes(32), 'hex');

-- 2. Blood Requests: distinguish email_verified vs phone_verified explicitly
alter table public.blood_requests
  add column if not exists email_verified boolean not null default false,
  add column if not exists email_verified_at timestamptz,
  add column if not exists phone_verified boolean not null default false,
  add column if not exists phone_verified_at timestamptz;

-- Backfill existing verified rows accurately based on verification_method
update public.blood_requests
set
  email_verified = (verification_method = 'email_otp' and contact_verified = true),
  email_verified_at = case
    when verification_method = 'email_otp' and contact_verified = true then contact_verified_at
    else null
  end,
  phone_verified = (verification_method = 'coordinator' and contact_verified = true),
  phone_verified_at = case
    when verification_method = 'coordinator' and contact_verified = true then contact_verified_at
    else null
  end
where contact_verified = true
  and email_verified = false
  and email_verified_at is null
  and phone_verified = false
  and phone_verified_at is null;

-- 3. Verification & Rate-Limit tables (service_role only)
create table if not exists public.donor_email_verifications (
  donor_id uuid primary key references public.donors(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempt_count integer not null default 0,
  send_count integer not null default 1,
  last_sent_at timestamptz not null default now(),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.request_verifications
  add column if not exists send_count integer not null default 1,
  add column if not exists last_sent_at timestamptz not null default now();

create table if not exists public.opt_out_verifications (
  email_key text primary key,
  code_hash text not null,
  expires_at timestamptz not null,
  attempt_count integer not null default 0,
  send_count integer not null default 1,
  last_sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.rate_limits (
  bucket_key text primary key,
  hit_count integer not null default 1,
  window_started_at timestamptz not null default now()
);

alter table public.donor_email_verifications enable row level security;
alter table public.opt_out_verifications enable row level security;
alter table public.rate_limits enable row level security;

-- 4. Revoke & drop public opt-out RPCs (replaced by rate-limited & OTP-verified Edge Function)
drop function if exists public.withdraw_notification_consent_by_contact(text, text);
drop function if exists public.withdraw_notification_consent_by_token(uuid);

-- 5. Restrict coordinator helper function execution and pin search_path on triggers
revoke all on function public.is_authorised_coordinator() from public;
grant execute on function public.is_authorised_coordinator() to authenticated;

alter function public.normalise_donor_fields() set search_path = public;
alter function public.normalise_blood_request_fields() set search_path = public;

-- 6. Strengthen public INSERT RLS policies
drop policy if exists "Public can submit donor registration" on public.donors;
create policy "Public can submit donor registration"
  on public.donors
  for insert
  to anon, authenticated
  with check (
    consent = true
    and approval_status = 'pending'
    and email_verified_at is null
    and notification_opt_out_at is null
  );

drop policy if exists "Public can submit blood request" on public.blood_requests;
create policy "Public can submit blood request"
  on public.blood_requests
  for insert
  to anon, authenticated
  with check (
    units_required between 1 and 20
    and contact_verified = false
    and email_verified = false
    and phone_verified = false
    and verification_method = 'pending'
    and status = 'pending_verification'
  );
