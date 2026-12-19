-- Fix Postgres role privileges on public schema for Supabase anon/authenticated/service_role
-- RLS policies still enforce row-level security per user & role on every table.

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;

grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;

-- Defense-in-depth: staff_security (bcrypt PIN hashes) is RPC-only (SECURITY DEFINER)
revoke all on public.staff_security from anon, authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

alter default privileges in schema public
  grant all on tables to service_role;

alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;
