-- Amrita Lifeline: Explicit Narrow service_role Grant on public.coordinators
-- Target Project: pjoeqzjfvuxefzoqvlol
--
-- Fixes PostgreSQL 42501 ("permission denied for table coordinators") when the
-- server-side manage-coordinators Edge Function queries or updates
-- public.coordinators using the service_role client.
--
-- Preserves all client and RLS restrictions:
-- - RLS remains enabled on public.coordinators
-- - Self-lookup policy ("Coordinators can view own status", user_id = auth.uid()) stays intact
-- - anon retains zero privileges on public.coordinators
-- - authenticated retains narrow SELECT privilege only (no INSERT/UPDATE/DELETE)

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.coordinators to service_role;
