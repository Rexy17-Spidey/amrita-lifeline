-- Amrita Lifeline: Isolated Personal Live Test-Email Delivery Table
-- Safe to run on an existing Amrita Lifeline database via Supabase SQL Editor.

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
  created_at timestamptz not null default now(),
  unique (request_id, donor_id, channel)
);

create index if not exists idx_test_notification_deliveries_request_id
  on public.test_notification_deliveries (request_id);

alter table public.test_notification_deliveries enable row level security;

drop policy if exists "Coordinators can view test notification deliveries" on public.test_notification_deliveries;
create policy "Coordinators can view test notification deliveries"
  on public.test_notification_deliveries
  for select
  to authenticated
  using (public.is_authorised_coordinator());
