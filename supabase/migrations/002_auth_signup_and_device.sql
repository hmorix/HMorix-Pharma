-- HMorix Pharma — Production Sign Up Trigger, Trusted Devices & Admin Role Management

create table if not exists public.trusted_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_uuid text not null,
  device_name text not null,
  platform text not null default 'Android/Web',
  biometric_bound boolean not null default false,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, device_uuid)
);

create index if not exists idx_trusted_devices_user on public.trusted_devices(user_id);

alter table public.trusted_devices enable row level security;

create policy "trusted_devices_own" on public.trusted_devices
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "trusted_devices_admin_read" on public.trusted_devices
  for select using (public.current_user_role() = 'super_admin');

-- Auto-create profile on Supabase Auth signup.
-- First registered user bootstraps as super_admin; all subsequent signups default to client.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_profiles boolean;
  v_role text;
  v_full_name text;
  v_phone text;
  v_agent_code text;
begin
  perform pg_advisory_xact_lock(hashtext('hmorix_first_user_bootstrap'));
  select exists(select 1 from public.profiles) into v_has_profiles;

  if not v_has_profiles then
    v_role := 'super_admin';
    v_agent_code := 'ADM-01';
  else
    v_role := 'client';
    v_agent_code := null;
  end if;

  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    split_part(coalesce(new.email, 'User'), '@', 1)
  );
  v_phone := nullif(regexp_replace(coalesce(new.raw_user_meta_data->>'phone', ''), '\D', '', 'g'), '');

  insert into public.profiles (id, role, full_name, phone, email, agent_code)
  values (new.id, v_role, v_full_name, v_phone, new.email, v_agent_code)
  on conflict (id) do update set
    email = coalesce(excluded.email, public.profiles.email),
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Super Admin RPC: promote or change user roles
create or replace function public.admin_update_user_role(
  p_target_user_id uuid,
  p_new_role text,
  p_agent_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_user_role() <> 'super_admin' then
    raise exception 'UNAUTHORIZED_SUPER_ADMIN_ONLY';
  end if;
  if p_new_role not in ('super_admin', 'field_agent', 'developer', 'client') then
    raise exception 'INVALID_ROLE';
  end if;

  update public.profiles
  set role = p_new_role,
      agent_code = coalesce(nullif(trim(p_agent_code), ''), agent_code),
      updated_at = now()
  where id = p_target_user_id;

  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  return jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'role', p_new_role);
end;
$$;

-- Staff RPC: link a signed-up client account to a pharmacy record
create or replace function public.link_client_user_account(
  p_client_id uuid,
  p_client_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'UNAUTHORIZED';
  end if;

  update public.clients
  set client_user_id = p_client_user_id,
      updated_at = now()
  where id = p_client_id;

  if not found then
    raise exception 'CLIENT_NOT_FOUND';
  end if;

  return jsonb_build_object('ok', true, 'client_id', p_client_id, 'client_user_id', p_client_user_id);
end;
$$;
