-- Amrita Lifeline: Coordinator Role System & Full Table Grant/RLS Audit Hardening
-- Target Project: pjoeqzjfvuxefzoqvlol
--
-- Adds role ('owner' | 'coordinator') to public.coordinators,
-- creates public.is_coordinator_owner(), bootstraps the single initial owner
-- (rahulvinaykumar68@gmail.com), and enforces strict table-level grants across
-- all sensitive tables.
--
-- Run manually in Supabase Dashboard -> SQL Editor after review.

-- ---------------------------------------------------------------------------
-- 1. Add role column to public.coordinators
-- ---------------------------------------------------------------------------
alter table public.coordinators
  add column if not exists role text not null default 'coordinator';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'coordinators_role_check'
  ) then
    alter table public.coordinators
      add constraint coordinators_role_check
      check (role in ('owner', 'coordinator'));
  end if;
end $$;

-- Ensure existing rows default to 'coordinator' before bootstrapping single initial owner
update public.coordinators
set role = 'coordinator'
where role is distinct from 'owner';

-- Bootstrap ONLY the existing primary coordinator as the single initial owner
update public.coordinators
set role = 'owner'
where lower(trim(email)) = 'rahulvinaykumar68@gmail.com'
  and is_active = true;

-- ---------------------------------------------------------------------------
-- 2. Secure Owner Helper Function
-- ---------------------------------------------------------------------------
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

-- Keep is_authorised_coordinator() working for both owner and coordinator roles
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

-- ---------------------------------------------------------------------------
-- 3. Explicit Narrow Table-Level Grants (Defense-in-Depth alongside RLS)
-- ---------------------------------------------------------------------------
-- Coordinators: authenticated users can SELECT only their own row (via RLS);
-- all writes go strictly through server-side service_role Edge Functions.
revoke all on table public.coordinators from anon, authenticated;
grant select on table public.coordinators to authenticated;

-- Donors & Blood Requests: public visitors can INSERT only; coordinators can SELECT/UPDATE/DELETE
revoke all on table public.donors from anon, authenticated;
grant insert on table public.donors to anon, authenticated;
grant select, update, delete on table public.donors to authenticated;

revoke all on table public.blood_requests from anon, authenticated;
grant insert on table public.blood_requests to anon, authenticated;
grant select, update, delete on table public.blood_requests to authenticated;

-- Notification Settings: coordinators can SELECT and UPDATE only
revoke all on table public.notification_settings from anon, authenticated;
grant select, update on table public.notification_settings to authenticated;

-- Delivery Audit Logs: coordinators can SELECT only; server-side service_role writes
revoke all on table public.notification_deliveries from anon, authenticated;
grant select on table public.notification_deliveries to authenticated;

revoke all on table public.test_notification_deliveries from anon, authenticated;
grant select on table public.test_notification_deliveries to authenticated;

-- Verification & Rate-Limit Tables: zero client privileges (service_role only)
revoke all on table public.donor_email_verifications from anon, authenticated;
revoke all on table public.request_verifications from anon, authenticated;
revoke all on table public.opt_out_verifications from anon, authenticated;
revoke all on table public.rate_limits from anon, authenticated;

-- Departments Lookup: read-only for public & authenticated
revoke all on table public.departments from anon, authenticated;
grant select on table public.departments to anon, authenticated;
