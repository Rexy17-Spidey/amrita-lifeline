-- Amrita Lifeline Incremental Migration:
-- 1. Student Roll Number + Case-Insensitive Trimmed Uniqueness
-- 2. Donor Notification Consent + Withdrawal Token & RPCs
-- 3. Blood Request Contact Consent, Verification & Simple Statuses
-- 4. Coordinator Notification Settings & Delivery Audit Log
--
-- Safe to run on an existing Amrita Lifeline database via Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. Update donors table
alter table public.donors
  add column if not exists roll_number text,
  add column if not exists notification_consent boolean not null default false,
  add column if not exists notification_consent_at timestamptz,
  add column if not exists notification_opt_out_at timestamptz,
  add column if not exists unsubscribe_token uuid not null default gen_random_uuid();

-- Ensure existing rows have unique unsubscribe tokens and constraint
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'donors_unsubscribe_token_key'
  ) then
    alter table public.donors add constraint donors_unsubscribe_token_key unique (unsubscribe_token);
  end if;
end $$;

-- Enforce roll_number rule for future rows without breaking legacy seed rows if any exist
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'donors_roll_number_check'
  ) then
    alter table public.donors
      add constraint donors_roll_number_check
      check (
        (affiliation = 'Student' and roll_number is not null and char_length(trim(roll_number)) between 4 and 40)
        or (affiliation in ('Faculty', 'Staff') and (roll_number is null or trim(roll_number) = ''))
      ) not valid;
  end if;
end $$;

create unique index if not exists idx_donors_roll_number_unique
  on public.donors (upper(trim(roll_number)))
  where roll_number is not null;

-- 2. Update blood_requests table
alter table public.blood_requests
  add column if not exists contact_consent boolean not null default false,
  add column if not exists contact_consent_at timestamptz,
  add column if not exists contact_verified boolean not null default false,
  add column if not exists contact_verified_at timestamptz,
  add column if not exists verification_method text not null default 'pending',
  add column if not exists status text not null default 'pending_verification';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'blood_requests_verification_method_check'
  ) then
    alter table public.blood_requests
      add constraint blood_requests_verification_method_check
      check (verification_method in ('pending', 'email_otp', 'coordinator'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'blood_requests_status_check'
  ) then
    alter table public.blood_requests
      add constraint blood_requests_status_check
      check (status in ('pending_verification', 'verified', 'notifications_sent', 'closed', 'rejected'));
  end if;
end $$;

create index if not exists idx_blood_requests_status on public.blood_requests (status);

-- 3. Verification codes, notification settings, and delivery log tables
create table if not exists public.request_verifications (
  request_id uuid primary key references public.blood_requests(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempt_count integer not null default 0,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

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
  created_at timestamptz not null default now(),
  unique (request_id, donor_id, channel)
);

create index if not exists idx_notification_deliveries_request_id
  on public.notification_deliveries (request_id);

-- 4. Update normalisation triggers
create or replace function public.normalise_donor_fields()
returns trigger
language plpgsql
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

create or replace function public.normalise_blood_request_fields()
returns trigger
language plpgsql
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

-- 5. Consent withdrawal RPCs
create or replace function public.withdraw_notification_consent_by_token(p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  update public.donors
  set
    notification_consent = false,
    notification_opt_out_at = now()
  where unsubscribe_token = p_token;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

create or replace function public.withdraw_notification_consent_by_contact(
  p_email text,
  p_phone text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  if v_clean_email = '' or char_length(v_clean_digits) < 10 then
    return;
  end if;

  update public.donors
  set
    notification_consent = false,
    notification_opt_out_at = now()
  where lower(trim(institutional_email)) = v_clean_email
    and right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = right(v_clean_digits, 10);
end;
$$;

revoke all on function public.withdraw_notification_consent_by_token(uuid) from public, anon, authenticated;
revoke all on function public.withdraw_notification_consent_by_contact(text, text) from public, anon, authenticated;

-- 6. Enable RLS & refresh policies
alter table public.request_verifications enable row level security;
alter table public.notification_settings enable row level security;
alter table public.notification_deliveries enable row level security;

drop policy if exists "Public can submit donor registration" on public.donors;
create policy "Public can submit donor registration"
  on public.donors
  for insert
  to anon, authenticated
  with check (
    consent = true
    and approval_status = 'pending'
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
    and verification_method = 'pending'
    and status = 'pending_verification'
  );

drop policy if exists "Coordinators can update blood requests" on public.blood_requests;
create policy "Coordinators can update blood requests"
  on public.blood_requests
  for update
  to authenticated
  using (public.is_authorised_coordinator())
  with check (public.is_authorised_coordinator());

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

drop policy if exists "Coordinators can view notification deliveries" on public.notification_deliveries;
create policy "Coordinators can view notification deliveries"
  on public.notification_deliveries
  for select
  to authenticated
  using (public.is_authorised_coordinator());
