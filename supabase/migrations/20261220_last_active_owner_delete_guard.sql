-- Extend last-active-owner protection to deletion, including auth.users cascades.
-- Apply after 20261219_notification_reliability.sql.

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

drop trigger if exists trg_prevent_last_active_owner_delete on public.coordinators;
create trigger trg_prevent_last_active_owner_delete
  before delete on public.coordinators
  for each row execute function public.prevent_last_active_owner_deactivation();

revoke all on function public.prevent_last_active_owner_deactivation()
  from public, anon, authenticated, service_role;
