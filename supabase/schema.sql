-- Amrita Lifeline — Supabase PostgreSQL Schema & Row Level Security Policies
-- Institution: Amrita Vishwa Vidyapeetham, Amritapuri, Kerala
-- Initial Pilot: School of Biotechnology
--
-- Run this script in your Supabase project's SQL Editor for fresh installs.
-- For existing databases, inspect and apply applicable incremental migrations
-- from supabase/migrations/ in order; do not replay this fresh-install schema.
-- Note: Never expose the Supabase service_role key in frontend code.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Departments Lookup Table (extensible for future Amritapuri departments)
-- ---------------------------------------------------------------------------
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

insert into public.departments (name, is_active, sort_order)
values ('School of Biotechnology', true, 1)
on conflict (name) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Authorised Coordinators Table
-- ---------------------------------------------------------------------------
create table if not exists public.coordinators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  role text not null default 'coordinator' check (role in ('owner', 'coordinator')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.is_authorised_coordinator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.coordinators c
    where c.user_id = auth.uid()
      and c.is_active = true
  );
$$;

revoke all on function public.is_authorised_coordinator() from public;
grant execute on function public.is_authorised_coordinator() to authenticated;

create or replace function public.is_coordinator_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.coordinators c
    where c.user_id = auth.uid()
      and c.is_active = true
      and c.role = 'owner'
  );
$$;

revoke all on function public.is_coordinator_owner() from public;
grant execute on function public.is_coordinator_owner() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Donors Table (private roll_number, email verification, notification consent)
-- ---------------------------------------------------------------------------
create table if not exists public.donors (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(trim(full_name)) between 2 and 120),
  institutional_email text not null check (
    char_length(trim(institutional_email)) between 5 and 160
    and institutional_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  email_verified_at timestamptz,
  phone text not null check (
    char_length(regexp_replace(phone, '[^0-9]', '', 'g')) between 10 and 15
  ),
  blood_group text not null check (
    blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
  ),
  department text not null check (char_length(trim(department)) between 2 and 120),
  other_department text check (
    other_department is null or char_length(trim(other_department)) <= 120
  ),
  year_of_study text check (
    (affiliation = 'Student' and year_of_study is not null and char_length(trim(year_of_study)) between 1 and 40)
    or (affiliation in ('Faculty', 'Staff') and (year_of_study is null or trim(year_of_study) = ''))
  ),
  roll_number text check (
    (affiliation = 'Student' and roll_number is not null and char_length(trim(roll_number)) between 4 and 40)
    or (affiliation in ('Faculty', 'Staff') and (roll_number is null or trim(roll_number) = ''))
  ),
  affiliation text not null check (affiliation in ('Student', 'Faculty', 'Staff')),
  consent boolean not null check (consent = true),
  notification_consent boolean not null default false,
  notification_consent_at timestamptz,
  notification_opt_out_at timestamptz,
  unsubscribe_token text not null default encode(gen_random_bytes(32), 'hex') unique,
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved')),
  created_at timestamptz not null default now()
);

create index if not exists idx_donors_blood_group on public.donors (blood_group);
create index if not exists idx_donors_department on public.donors (department);
create index if not exists idx_donors_created_at on public.donors (created_at desc);

-- Case-insensitive, trimmed uniqueness constraint for student roll numbers
create unique index if not exists idx_donors_roll_number_unique
  on public.donors (upper(trim(roll_number)))
  where roll_number is not null;

create index if not exists idx_donors_notification_eligible_blood_group
  on public.donors (blood_group)
  where email_verified_at is not null
    and notification_consent = true
    and notification_opt_out_at is null;

-- ---------------------------------------------------------------------------
-- 4. Blood Requests Table (channel-specific verification & contact consent)
-- ---------------------------------------------------------------------------
create table if not exists public.blood_requests (
  id uuid primary key default gen_random_uuid(),
  requester_name text not null check (char_length(trim(requester_name)) between 2 and 120),
  requester_phone text not null check (
    char_length(regexp_replace(requester_phone, '[^0-9]', '', 'g')) between 10 and 15
  ),
  requester_email text check (
    requester_email is null
    or trim(requester_email) = ''
    or (
      char_length(trim(requester_email)) <= 160
      and requester_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    )
  ),
  blood_group text not null check (
    blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
  ),
  units_required integer not null check (units_required between 1 and 20),
  hospital_name text not null check (char_length(trim(hospital_name)) between 2 and 160),
  hospital_location text not null check (char_length(trim(hospital_location)) between 2 and 160),
  required_date date not null,
  additional_information text check (
    additional_information is null or char_length(additional_information) <= 1000
  ),
  contact_consent boolean not null default false,
  contact_consent_at timestamptz,
  contact_verified boolean not null default false,
  contact_verified_at timestamptz,
  email_verified boolean not null default false,
  email_verified_at timestamptz,
  phone_verified boolean not null default false,
  phone_verified_at timestamptz,
  verification_method text not null default 'pending' check (
    verification_method in ('pending', 'email_otp', 'coordinator')
  ),
  status text not null default 'pending_verification' check (
    status in ('pending_verification', 'verified', 'notifications_sent', 'closed', 'rejected')
  ),
  created_at timestamptz not null default now()
);

create index if not exists idx_blood_requests_blood_group on public.blood_requests (blood_group);
create index if not exists idx_blood_requests_status on public.blood_requests (status);
create index if not exists idx_blood_requests_created_at on public.blood_requests (created_at desc);

-- ---------------------------------------------------------------------------
-- 5. Server-Side Verification & Rate-Limit Tables (service_role only)
-- ---------------------------------------------------------------------------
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

create table if not exists public.request_verifications (
  request_id uuid primary key references public.blood_requests(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempt_count integer not null default 0,
  send_count integer not null default 1,
  last_sent_at timestamptz not null default now(),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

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

-- ---------------------------------------------------------------------------
-- 6. Coordinator Notification Settings (singleton row id = 1)
-- ---------------------------------------------------------------------------
create table if not exists public.notification_settings (
  id integer primary key default 1 check (id = 1),
  mode text not null default 'manual' check (mode in ('automatic', 'manual', 'paused')),
  coordinator_contact_notice text not null default 'Please reply via the Amritapuri campus coordinator placeholder: lifeline-coordinator@am.amrita.edu',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

insert into public.notification_settings (id, mode)
values (1, 'manual')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 7. Notification Delivery Audit & Duplicate-Prevention Table
-- ---------------------------------------------------------------------------
create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  donor_id uuid not null references public.donors(id) on delete cascade,
  channel text not null default 'email' check (channel in ('email', 'sms', 'whatsapp')),
  status text not null check (status in ('pending', 'sent', 'failed', 'skipped')),
  provider_name text,
  provider_message_id text,
  error_message text,
  attempt_count integer not null default 1,
  sent_at timestamptz,
  claimed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (request_id, donor_id, channel)
);

create index if not exists idx_notification_deliveries_request_id
  on public.notification_deliveries (request_id);

-- Isolated Test-Email Delivery Audit Table (restricted to server-side DEMO_TEST_EMAIL)
create table if not exists public.test_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  donor_id uuid not null references public.donors(id) on delete cascade,
  channel text not null default 'email' check (channel in ('email')),
  status text not null check (status in ('pending', 'sent', 'failed', 'skipped')),
  provider_name text,
  provider_message_id text,
  error_message text,
  attempt_count integer not null default 1,
  sent_at timestamptz,
  claimed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (request_id, donor_id, channel)
);

create index if not exists idx_test_notification_deliveries_request_id
  on public.test_notification_deliveries (request_id);

-- ---------------------------------------------------------------------------
-- 8. Server-Side Input Normalisation Triggers
-- ---------------------------------------------------------------------------
create or replace function public.normalise_donor_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.full_name := trim(new.full_name);
  new.institutional_email := lower(trim(new.institutional_email));
  new.phone := trim(new.phone);
  new.department := trim(new.department);

  if new.other_department is not null and trim(new.other_department) = '' then
    new.other_department := null;
  elsif new.other_department is not null then
    new.other_department := trim(new.other_department);
  end if;

  if new.affiliation <> 'Student' then
    new.year_of_study := null;
    new.roll_number := null;
  else
    if new.year_of_study is not null then
      new.year_of_study := trim(new.year_of_study);
    end if;
    if new.roll_number is not null then
      new.roll_number := upper(regexp_replace(trim(new.roll_number), '\s+', ' ', 'g'));
    end if;
  end if;

  if new.notification_consent = true and new.notification_consent_at is null then
    new.notification_consent_at := now();
    new.notification_opt_out_at := null;
  elsif new.notification_consent = false then
    new.notification_consent_at := null;
    if tg_op = 'UPDATE' and old.notification_consent = true and new.notification_opt_out_at is null then
      new.notification_opt_out_at := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_normalise_donor_fields on public.donors;
create trigger trg_normalise_donor_fields
  before insert or update on public.donors
  for each row execute function public.normalise_donor_fields();

create or replace function public.normalise_blood_request_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.requester_name := trim(new.requester_name);
  new.requester_phone := trim(new.requester_phone);
  if new.requester_email is not null and trim(new.requester_email) = '' then
    new.requester_email := null;
  elsif new.requester_email is not null then
    new.requester_email := lower(trim(new.requester_email));
  end if;
  new.hospital_name := trim(new.hospital_name);
  new.hospital_location := trim(new.hospital_location);
  if new.additional_information is not null and trim(new.additional_information) = '' then
    new.additional_information := null;
  elsif new.additional_information is not null then
    new.additional_information := trim(new.additional_information);
  end if;

  if new.contact_consent = true and new.contact_consent_at is null then
    new.contact_consent_at := now();
  elsif new.contact_consent = false then
    new.contact_consent_at := null;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_normalise_blood_request_fields on public.blood_requests;
create trigger trg_normalise_blood_request_fields
  before insert or update on public.blood_requests
  for each row execute function public.normalise_blood_request_fields();

create or replace function public.consume_rate_limit(
  p_bucket_key text,
  p_max_hits integer,
  p_window_seconds integer
)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bucket public.rate_limits%rowtype;
  v_now timestamptz := clock_timestamp();
  v_window interval;
begin
  if p_bucket_key is null or char_length(p_bucket_key) not between 1 and 200
    or p_max_hits is null or p_max_hits < 1
    or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'Invalid rate limit parameters.' using errcode = '22023';
  end if;

  v_window := make_interval(secs => p_window_seconds);
  insert into public.rate_limits (bucket_key, hit_count, window_started_at)
  values (p_bucket_key, 0, v_now)
  on conflict (bucket_key) do nothing;

  select * into v_bucket
  from public.rate_limits
  where bucket_key = p_bucket_key
  for update;

  if v_bucket.window_started_at <= v_now - v_window then
    update public.rate_limits
    set hit_count = 1, window_started_at = v_now
    where bucket_key = p_bucket_key;
    return query select true, 0;
  elsif v_bucket.hit_count < p_max_hits then
    update public.rate_limits
    set hit_count = hit_count + 1
    where bucket_key = p_bucket_key;
    return query select true, 0;
  else
    return query
      select false, greatest(
        1,
        ceil(extract(epoch from (v_bucket.window_started_at + v_window - v_now)))::integer
      );
  end if;
end;
$$;

create or replace function public.claim_notification_delivery(
  p_request_id uuid,
  p_donor_id uuid,
  p_channel text
)
returns table (delivery_id uuid, attempt_count integer)
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.notification_deliveries (
    request_id, donor_id, channel, status, attempt_count, claimed_at
  )
  values (p_request_id, p_donor_id, p_channel, 'pending', 1, clock_timestamp())
  on conflict (request_id, donor_id, channel)
  do update set
    status = 'pending',
    attempt_count = public.notification_deliveries.attempt_count + 1,
    claimed_at = clock_timestamp(),
    error_message = null
  where public.notification_deliveries.attempt_count < 5
    and (
      public.notification_deliveries.status = 'failed'
      or (
        public.notification_deliveries.status = 'pending'
        and public.notification_deliveries.claimed_at < clock_timestamp() - interval '5 minutes'
      )
    )
  returning id, public.notification_deliveries.attempt_count;
$$;

create or replace function public.claim_test_notification_delivery(
  p_request_id uuid,
  p_donor_id uuid,
  p_channel text
)
returns table (delivery_id uuid, attempt_count integer)
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.test_notification_deliveries (
    request_id, donor_id, channel, status, attempt_count, claimed_at
  )
  values (p_request_id, p_donor_id, p_channel, 'pending', 1, clock_timestamp())
  on conflict (request_id, donor_id, channel)
  do update set
    status = 'pending',
    attempt_count = public.test_notification_deliveries.attempt_count + 1,
    claimed_at = clock_timestamp(),
    error_message = null
  where public.test_notification_deliveries.attempt_count < 5
    and (
      public.test_notification_deliveries.status = 'failed'
      or (
        public.test_notification_deliveries.status = 'pending'
        and public.test_notification_deliveries.claimed_at < clock_timestamp() - interval '5 minutes'
      )
    )
  returning id, public.test_notification_deliveries.attempt_count;
$$;

create or replace function public.confirm_donor_email_verification(
  p_donor_id uuid,
  p_candidate_hash text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_verification public.donor_email_verifications%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_verification
  from public.donor_email_verifications
  where donor_id = p_donor_id
  for update;

  if not found then return 'not_found'; end if;
  if v_verification.verified_at is not null then return 'already_verified'; end if;
  if v_verification.attempt_count >= 5 then return 'attempts_exceeded'; end if;
  if v_verification.expires_at <= v_now then return 'expired'; end if;

  if p_candidate_hash is null or v_verification.code_hash <> p_candidate_hash then
    update public.donor_email_verifications
    set attempt_count = attempt_count + 1
    where donor_id = p_donor_id;
    return 'incorrect';
  end if;

  update public.donors
  set email_verified_at = v_now
  where id = p_donor_id and email_verified_at is null;
  if not found then return 'already_verified'; end if;

  update public.donor_email_verifications
  set verified_at = v_now
  where donor_id = p_donor_id and verified_at is null;
  return 'verified';
end;
$$;

create or replace function public.confirm_request_email_verification(
  p_request_id uuid,
  p_candidate_hash text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_verification public.request_verifications%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_verification
  from public.request_verifications
  where request_id = p_request_id
  for update;

  if not found then return 'not_found'; end if;
  if v_verification.verified_at is not null then return 'already_verified'; end if;
  if v_verification.attempt_count >= 5 then return 'attempts_exceeded'; end if;
  if v_verification.expires_at <= v_now then return 'expired'; end if;

  if p_candidate_hash is null or v_verification.code_hash <> p_candidate_hash then
    update public.request_verifications
    set attempt_count = attempt_count + 1
    where request_id = p_request_id;
    return 'incorrect';
  end if;

  update public.blood_requests
  set
    contact_verified = true,
    contact_verified_at = v_now,
    email_verified = true,
    email_verified_at = v_now,
    verification_method = 'email_otp',
    status = 'verified'
  where id = p_request_id and status = 'pending_verification';
  if not found then return 'request_not_pending'; end if;

  update public.request_verifications
  set verified_at = v_now
  where request_id = p_request_id and verified_at is null;
  return 'verified';
end;
$$;

create or replace function public.confirm_donor_opt_out(
  p_email_key text,
  p_email text,
  p_candidate_hash text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_verification public.opt_out_verifications%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_verification
  from public.opt_out_verifications
  where email_key = p_email_key
  for update;

  if not found then return 'not_found'; end if;
  if v_verification.attempt_count >= 5 then return 'attempts_exceeded'; end if;
  if v_verification.expires_at <= v_now then return 'expired'; end if;

  if p_candidate_hash is null or v_verification.code_hash <> p_candidate_hash then
    update public.opt_out_verifications
    set attempt_count = attempt_count + 1
    where email_key = p_email_key;
    return 'incorrect';
  end if;

  update public.donors
  set
    notification_consent = false,
    notification_opt_out_at = v_now,
    unsubscribe_token = encode(gen_random_bytes(32), 'hex')
  where institutional_email = lower(trim(p_email));

  delete from public.opt_out_verifications
  where email_key = p_email_key;
  return 'opt_out_complete';
end;
$$;

create or replace function public.prevent_last_active_owner_deactivation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_other_active_owners integer;
begin
  if old.role = 'owner' and old.is_active then
    if tg_op = 'DELETE' then
      perform pg_advisory_xact_lock(hashtextextended('amrita_lifeline_active_owner_guard', 0));
    elsif new.role is distinct from 'owner' or new.is_active is distinct from true then
      perform pg_advisory_xact_lock(hashtextextended('amrita_lifeline_active_owner_guard', 0));
    else
      return new;
    end if;

    select count(*) into v_other_active_owners
    from public.coordinators c
    where c.user_id <> old.user_id
      and c.role = 'owner'
      and c.is_active;

    if v_other_active_owners = 0 then
      raise exception 'Cannot delete, deactivate, or demote the last active coordinator owner.'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_last_active_owner_deactivation on public.coordinators;
create trigger trg_prevent_last_active_owner_deactivation
  before update of role, is_active on public.coordinators
  for each row execute function public.prevent_last_active_owner_deactivation();

drop trigger if exists trg_prevent_last_active_owner_delete on public.coordinators;
create trigger trg_prevent_last_active_owner_delete
  before delete on public.coordinators
  for each row execute function public.prevent_last_active_owner_deactivation();

-- ---------------------------------------------------------------------------
-- 9. Row Level Security (RLS)
-- ---------------------------------------------------------------------------
alter table public.departments enable row level security;
alter table public.coordinators enable row level security;
alter table public.donors enable row level security;
alter table public.blood_requests enable row level security;
alter table public.donor_email_verifications enable row level security;
alter table public.request_verifications enable row level security;
alter table public.opt_out_verifications enable row level security;
alter table public.rate_limits enable row level security;
alter table public.notification_settings enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.test_notification_deliveries enable row level security;

-- Departments: public read of active departments
revoke all on table public.departments from anon, authenticated;
grant select on table public.departments to anon, authenticated;

drop policy if exists "Public can read active departments" on public.departments;
create policy "Public can read active departments"
  on public.departments
  for select
  to anon, authenticated
  using (is_active = true);

-- Coordinators: authenticated users can check only their own coordinator row;
-- server-side service_role Edge Functions require explicit schema/table grants
grant usage on schema public to service_role;
revoke all on table public.coordinators from anon, authenticated;
grant select on table public.coordinators to authenticated;
grant select, insert, update, delete on table public.coordinators to service_role;
grant select, insert, update, delete on table
  public.donors,
  public.blood_requests,
  public.donor_email_verifications,
  public.request_verifications,
  public.opt_out_verifications,
  public.rate_limits,
  public.notification_settings,
  public.notification_deliveries,
  public.test_notification_deliveries
to service_role;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.claim_notification_delivery(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.claim_test_notification_delivery(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.confirm_donor_email_verification(uuid, text) from public, anon, authenticated;
revoke all on function public.confirm_request_email_verification(uuid, text) from public, anon, authenticated;
revoke all on function public.confirm_donor_opt_out(text, text, text) from public, anon, authenticated;
revoke all on function public.prevent_last_active_owner_deactivation() from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
grant execute on function public.claim_notification_delivery(uuid, uuid, text) to service_role;
grant execute on function public.claim_test_notification_delivery(uuid, uuid, text) to service_role;
grant execute on function public.confirm_donor_email_verification(uuid, text) to service_role;
grant execute on function public.confirm_request_email_verification(uuid, text) to service_role;
grant execute on function public.confirm_donor_opt_out(text, text, text) to service_role;

drop policy if exists "Coordinators can view own status" on public.coordinators;
create policy "Coordinators can view own status"
  on public.coordinators
  for select
  to authenticated
  using (user_id = auth.uid());

-- Donors:
-- Public visitors can INSERT only; cannot set email_verified_at or read/update/delete rows.
revoke all on table public.donors from anon, authenticated;
grant insert on table public.donors to anon, authenticated;
grant select, update, delete on table public.donors to authenticated;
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

drop policy if exists "Coordinators can view donors" on public.donors;
create policy "Coordinators can view donors"
  on public.donors
  for select
  to authenticated
  using (public.is_authorised_coordinator());

drop policy if exists "Coordinators can update donors" on public.donors;
create policy "Coordinators can update donors"
  on public.donors
  for update
  to authenticated
  using (public.is_authorised_coordinator())
  with check (public.is_authorised_coordinator());

drop policy if exists "Coordinators can delete donors" on public.donors;
create policy "Coordinators can delete donors"
  on public.donors
  for delete
  to authenticated
  using (public.is_authorised_coordinator());

-- Blood Requests:
-- Public visitors can INSERT only, forced into unverified initial state.
revoke all on table public.blood_requests from anon, authenticated;
grant insert on table public.blood_requests to anon, authenticated;
grant select, update, delete on table public.blood_requests to authenticated;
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

drop policy if exists "Coordinators can view blood requests" on public.blood_requests;
create policy "Coordinators can view blood requests"
  on public.blood_requests
  for select
  to authenticated
  using (public.is_authorised_coordinator());

drop policy if exists "Coordinators can update blood requests" on public.blood_requests;
create policy "Coordinators can update blood requests"
  on public.blood_requests
  for update
  to authenticated
  using (public.is_authorised_coordinator())
  with check (public.is_authorised_coordinator());

drop policy if exists "Coordinators can delete blood requests" on public.blood_requests;
create policy "Coordinators can delete blood requests"
  on public.blood_requests
  for delete
  to authenticated
  using (public.is_authorised_coordinator());

-- Verification & rate-limit tables have RLS enabled with zero client privileges/policies (service_role only).
revoke all on table public.donor_email_verifications from anon, authenticated;
revoke all on table public.request_verifications from anon, authenticated;
revoke all on table public.opt_out_verifications from anon, authenticated;
revoke all on table public.rate_limits from anon, authenticated;

-- Notification Settings: coordinators only
revoke all on table public.notification_settings from anon, authenticated;
grant select, update on table public.notification_settings to authenticated;
drop policy if exists "Coordinators can view notification settings" on public.notification_settings;
create policy "Coordinators can view notification settings"
  on public.notification_settings
  for select
  to authenticated
  using (public.is_authorised_coordinator());

drop policy if exists "Coordinators can update notification settings" on public.notification_settings;
create policy "Coordinators can update notification settings"
  on public.notification_settings
  for update
  to authenticated
  using (public.is_authorised_coordinator())
  with check (public.is_authorised_coordinator());

-- Notification Deliveries: coordinators can read delivery logs; writes happen server-side via service_role
revoke all on table public.notification_deliveries from anon, authenticated;
grant select on table public.notification_deliveries to authenticated;

drop policy if exists "Coordinators can view notification deliveries" on public.notification_deliveries;
create policy "Coordinators can view notification deliveries"
  on public.notification_deliveries
  for select
  to authenticated
  using (public.is_authorised_coordinator());

-- Test Notification Deliveries: coordinators can read isolated test-email logs; writes happen server-side via service_role
revoke all on table public.test_notification_deliveries from anon, authenticated;
grant select on table public.test_notification_deliveries to authenticated;
drop policy if exists "Coordinators can view test notification deliveries" on public.test_notification_deliveries;
create policy "Coordinators can view test notification deliveries"
  on public.test_notification_deliveries
  for select
  to authenticated
  using (public.is_authorised_coordinator());
