-- Amrita Lifeline: Verify & Restore Narrowest Secure Coordinator Self-Lookup RLS
-- Run in Supabase SQL Editor on project pjoeqzjfvuxefzoqvlol if coordinator login
-- reports permission denied or fails to match your active coordinator row.

alter table public.coordinators enable row level security;

-- Ensure public/anon visitors cannot read or modify coordinators
revoke all on table public.coordinators from anon;
revoke insert, update, delete on table public.coordinators from authenticated;

-- Grant narrow SELECT privilege to authenticated users; RLS restricts rows to auth.uid()
grant select on table public.coordinators to authenticated;

drop policy if exists "Coordinators can view own status" on public.coordinators;
create policy "Coordinators can view own status"
  on public.coordinators
  for select
  to authenticated
  using (user_id = auth.uid());

-- Ensure helper function can be called by authenticated users with pinned search_path
revoke all on function public.is_authorised_coordinator() from public;
grant execute on function public.is_authorised_coordinator() to authenticated;
