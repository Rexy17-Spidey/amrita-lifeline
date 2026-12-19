-- Atomic rate limiting and notification claims for existing installations.
-- Apply after the existing 20261218 coordinator migrations.

alter table public.notification_deliveries
  add column if not exists claimed_at timestamptz;

alter table public.test_notification_deliveries
  add column if not exists claimed_at timestamptz;

update public.notification_deliveries
set claimed_at = created_at
where claimed_at is null;

update public.test_notification_deliveries
set claimed_at = created_at
where claimed_at is null;

alter table public.notification_deliveries
  alter column claimed_at set default now(),
  alter column claimed_at set not null;

alter table public.test_notification_deliveries
  alter column claimed_at set default now(),
  alter column claimed_at set not null;

create index if not exists idx_donors_notification_eligible_blood_group
  on public.donors (blood_group)
  where email_verified_at is not null
    and notification_consent = true
    and notification_opt_out_at is null;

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
begin
  if old.role = 'owner' and old.is_active
    and (new.role <> 'owner' or not new.is_active) then
    perform pg_advisory_xact_lock(hashtextextended('amrita_lifeline_active_owner_guard', 0));
    if not exists (
      select 1
      from public.coordinators c
      where c.user_id <> old.user_id
        and c.role = 'owner'
        and c.is_active
    ) then
      raise exception 'Cannot deactivate the last active coordinator owner.'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_last_active_owner_deactivation on public.coordinators;
create trigger trg_prevent_last_active_owner_deactivation
  before update of role, is_active on public.coordinators
  for each row execute function public.prevent_last_active_owner_deactivation();

grant usage on schema public to service_role;
grant select, insert, update, delete on table
  public.donors,
  public.blood_requests,
  public.coordinators,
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
