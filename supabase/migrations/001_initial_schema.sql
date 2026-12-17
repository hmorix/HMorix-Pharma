-- HMorix Pharma — Complete Supabase Postgres Schema, RLS, Functions & Storage
-- Follows UP FSDA (Form 20/21/20B/21B) & DPDP Act 2023 requirements.
-- Safe to run once on a fresh Supabase Postgres project.

create extension if not exists pgcrypto;
create extension if not exists "uuid-ossp";

-- =========================================================
-- 1. PROFILES & ROLE HELPERS
-- =========================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('super_admin', 'field_agent', 'developer', 'client')),
  full_name text not null,
  phone text unique,
  email text,
  agent_code text,
  biometric_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role on public.profiles(role);
create index if not exists idx_profiles_phone on public.profiles(phone);

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('super_admin', 'field_agent', 'developer')
  );
$$;

create or replace function public.is_admin_or_dev()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('super_admin', 'developer')
  );
$$;

-- =========================================================
-- 2. STAFF SECURITY (BCRYPT PIN - NEVER READABLE BY CLIENT)
-- =========================================================
create table if not exists public.staff_security (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  pin_must_change boolean not null default true,
  pin_failed_attempts int not null default 0,
  pin_locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- =========================================================
-- 3. WEBAUTHN / BIOMETRIC CREDENTIALS
-- =========================================================
create table if not exists public.webauthn_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  device_label text not null default 'Android Device',
  authenticator_type text not null check (authenticator_type in ('webauthn_platform', 'capacitor_biometric')),
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_webauthn_user on public.webauthn_credentials(user_id);

-- =========================================================
-- 4. ADMIN-EDITABLE FSDA COMPLIANCE CHECKLIST
-- =========================================================
create table if not exists public.fsda_checklist_items (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title_en text not null,
  title_hi text not null,
  category text not null check (category in ('licence', 'pharmacist', 'dpdp', 'website', 'stock')),
  is_mandatory boolean not null default true,
  is_active boolean not null default true,
  sort_order int not null default 0,
  notice_reference text,
  updated_at timestamptz not null default now()
);

-- =========================================================
-- 5. CLIENTS (PHARMACIES)
-- =========================================================
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (char_length(token) between 1 and 6 and token ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{1,6}$'),
  original_offline_token text,
  client_user_id uuid references auth.users(id) on delete set null,
  agent_id uuid not null references auth.users(id),
  shop_name text not null,
  owner_name text not null,
  licence_holder_name text not null,
  phone text not null,
  email text,
  address text not null,
  district text not null default 'Uttar Pradesh',
  lat double precision not null,
  lng double precision not null,
  gps_accuracy double precision,
  captured_at timestamptz not null,
  form20_number text,
  form20_valid_until date,
  form21_number text,
  form21_valid_until date,
  form20b_number text,
  form20b_valid_until date,
  form21b_number text,
  form21b_valid_until date,
  fsda_checklist_answers jsonb not null default '{}'::jsonb,
  pharmacist_name text not null,
  pharmacist_reg_number text not null,
  pharmacist_valid_until date,
  stock_summary text,
  stock_last_updated date,
  stock_items_count int not null default 0,
  stock_csv_preview jsonb not null default '[]'::jsonb,
  agreement_pdf_sha256 text,
  shop_photo_lat double precision,
  shop_photo_lng double precision,
  shop_photo_distance_m double precision,
  dpdp_consent_accepted boolean not null default false,
  dpdp_consent_at timestamptz,
  pipeline_stage text not null default 'Registered' check (pipeline_stage in ('Registered', 'Website built', 'Domain configured', 'FSDA + DPDP audit', 'Documents verified', 'Live')),
  audit_checklist_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  synced_at timestamptz not null default now()
);

create index if not exists idx_clients_token on public.clients(token);
create index if not exists idx_clients_phone on public.clients(phone);
create index if not exists idx_clients_agent on public.clients(agent_id);
create index if not exists idx_clients_user on public.clients(client_user_id);
create index if not exists idx_clients_captured_at on public.clients(captured_at desc);

-- =========================================================
-- 6. CLIENT DOCUMENTS (PRIVATE STORAGE REFERENCES)
-- =========================================================
create table if not exists public.client_documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  doc_type text not null check (doc_type in (
    'form20', 'form21', 'form20b', 'form21b',
    'pharmacist_cert', 'pharmacist_photo', 'signature',
    'agent_client_selfie', 'shop_photo', 'agreement_pdf',
    'stock_csv', 'ticket_photo'
  )),
  storage_path text not null,
  mime_type text not null,
  file_size_bytes int not null check (file_size_bytes > 0 and file_size_bytes <= 5242880),
  sha256_hash text,
  captured_at timestamptz not null,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_client_docs_client on public.client_documents(client_id);

-- =========================================================
-- 7. CLIENT EDIT HISTORY
-- =========================================================
create table if not exists public.client_edit_history (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  edited_by uuid not null references auth.users(id),
  edited_by_name text not null,
  change_summary text not null,
  diff_json jsonb not null default '{}'::jsonb,
  edited_at timestamptz not null default now()
);

create index if not exists idx_edit_history_client on public.client_edit_history(client_id, edited_at desc);

-- =========================================================
-- 8. SYNC CONFLICTS LOG (ADMIN VISIBLE)
-- =========================================================
create table if not exists public.sync_conflicts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  entity_type text not null,
  local_token text,
  resolved_token text,
  conflict_reason text not null,
  local_payload jsonb,
  server_payload jsonb,
  resolution text not null default 'last_write_wins',
  resolved_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- =========================================================
-- 9. PIPELINE AUDIT LOG
-- =========================================================
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  actor_id uuid not null references auth.users(id),
  actor_name text not null,
  from_stage text,
  to_stage text not null,
  device_info text not null,
  audit_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_log_client on public.audit_log(client_id, created_at desc);

-- =========================================================
-- 10. SUPPORT TICKETS, COMMENTS & NOTIFICATIONS
-- =========================================================
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  assigned_to uuid references auth.users(id),
  title text not null,
  description text not null,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'Open' check (status in ('Open', 'In progress', 'Resolved')),
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tickets_client on public.support_tickets(client_id);
create index if not exists idx_tickets_status on public.support_tickets(status);

create table if not exists public.ticket_comments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  author_id uuid not null references auth.users(id),
  author_name text not null,
  author_role text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null,
  link_tab text not null default 'tickets',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user on public.notifications(user_id, is_read, created_at desc);

-- =========================================================
-- 11. LINKED ACCOUNTS REGISTRY (NO SECRETS ALLOWED)
-- =========================================================
create table if not exists public.linked_accounts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  account_type text not null check (account_type in ('email', 'phone', 'domain', 'github', 'hosting', 'analytics', 'other')),
  identifier text not null,
  linked_to text not null,
  notes text,
  recorded_date date not null default current_date,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_linked_accounts_client on public.linked_accounts(client_id);

-- =========================================================
-- 12. POSTGRES SECURITY FUNCTIONS (TOKEN & BCRYPT PIN)
-- =========================================================
create or replace function public.generate_safe_token()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
  idx int;
begin
  loop
    candidate := '';
    for i in 1..6 loop
      idx := (get_byte(gen_random_bytes(1), 0) % 32) + 1;
      candidate := candidate || substr(alphabet, idx, 1);
    end loop;
    exit when not exists (select 1 from public.clients where token = candidate);
  end loop;
  return candidate;
end;
$$;

create or replace function public.upsert_client_with_sync(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_id uuid;
  v_requested_token text;
  v_final_token text;
  v_collision boolean := false;
  v_existing record;
  v_updated_at timestamptz;
  v_conflict_logged boolean := false;
begin
  v_role := public.current_user_role();
  if v_role not in ('super_admin', 'field_agent', 'developer') then
    raise exception 'UNAUTHORIZED_ROLE';
  end if;

  v_id := (p_payload->>'id')::uuid;
  v_requested_token := upper(coalesce(p_payload->>'token', ''));
  v_updated_at := coalesce((p_payload->>'updated_at')::timestamptz, now());

  select * into v_existing from public.clients where id = v_id;

  if found then
    -- Last-write-wins check: if server has newer updated_at, log conflict & update if client is newer or equal
    if v_existing.updated_at > v_updated_at then
      insert into public.sync_conflicts (
        client_id, entity_type, local_token, resolved_token,
        conflict_reason, local_payload, server_payload, resolution, resolved_by
      ) values (
        v_id, 'client', v_requested_token, v_existing.token,
        'Server record is newer than offline edit (last-write-wins kept server timestamp)',
        p_payload, to_jsonb(v_existing), 'server_kept', auth.uid()
      );
      return jsonb_build_object(
        'client_id', v_existing.id,
        'final_token', v_existing.token,
        'token_reassigned', false,
        'conflict_logged', true
      );
    end if;

    v_final_token := v_existing.token;
    update public.clients set
      shop_name = coalesce(p_payload->>'shop_name', shop_name),
      owner_name = coalesce(p_payload->>'owner_name', owner_name),
      licence_holder_name = coalesce(p_payload->>'licence_holder_name', licence_holder_name),
      phone = coalesce(p_payload->>'phone', phone),
      email = p_payload->>'email',
      address = coalesce(p_payload->>'address', address),
      district = coalesce(p_payload->>'district', district),
      form20_number = p_payload->>'form20_number',
      form20_valid_until = nullif(p_payload->>'form20_valid_until', '')::date,
      form21_number = p_payload->>'form21_number',
      form21_valid_until = nullif(p_payload->>'form21_valid_until', '')::date,
      form20b_number = p_payload->>'form20b_number',
      form20b_valid_until = nullif(p_payload->>'form20b_valid_until', '')::date,
      form21b_number = p_payload->>'form21b_number',
      form21b_valid_until = nullif(p_payload->>'form21b_valid_until', '')::date,
      fsda_checklist_answers = coalesce(p_payload->'fsda_checklist_answers', fsda_checklist_answers),
      pharmacist_name = coalesce(p_payload->>'pharmacist_name', pharmacist_name),
      pharmacist_reg_number = coalesce(p_payload->>'pharmacist_reg_number', pharmacist_reg_number),
      pharmacist_valid_until = nullif(p_payload->>'pharmacist_valid_until', '')::date,
      stock_summary = p_payload->>'stock_summary',
      stock_last_updated = nullif(p_payload->>'stock_last_updated', '')::date,
      stock_items_count = coalesce((p_payload->>'stock_items_count')::int, stock_items_count),
      stock_csv_preview = coalesce(p_payload->'stock_csv_preview', stock_csv_preview),
      agreement_pdf_sha256 = coalesce(p_payload->>'agreement_pdf_sha256', agreement_pdf_sha256),
      shop_photo_lat = coalesce((p_payload->>'shop_photo_lat')::double precision, shop_photo_lat),
      shop_photo_lng = coalesce((p_payload->>'shop_photo_lng')::double precision, shop_photo_lng),
      shop_photo_distance_m = coalesce((p_payload->>'shop_photo_distance_m')::double precision, shop_photo_distance_m),
      updated_at = v_updated_at,
      synced_at = now()
    where id = v_id;
  else
    -- Check token collision
    if v_requested_token = '' or exists (select 1 from public.clients where token = v_requested_token) then
      v_final_token := public.generate_safe_token();
      v_collision := (v_requested_token <> '');
    else
      v_final_token := v_requested_token;
    end if;

    insert into public.clients (
      id, token, original_offline_token, agent_id,
      shop_name, owner_name, licence_holder_name, phone, email, address, district,
      lat, lng, gps_accuracy, captured_at,
      form20_number, form20_valid_until, form21_number, form21_valid_until,
      form20b_number, form20b_valid_until, form21b_number, form21b_valid_until,
      fsda_checklist_answers,
      pharmacist_name, pharmacist_reg_number, pharmacist_valid_until,
      stock_summary, stock_last_updated, stock_items_count, stock_csv_preview,
      agreement_pdf_sha256,
      shop_photo_lat, shop_photo_lng, shop_photo_distance_m,
      dpdp_consent_accepted, dpdp_consent_at,
      updated_at, synced_at
    ) values (
      v_id, v_final_token,
      case when v_collision then v_requested_token else null end,
      auth.uid(),
      p_payload->>'shop_name',
      p_payload->>'owner_name',
      p_payload->>'licence_holder_name',
      p_payload->>'phone',
      p_payload->>'email',
      p_payload->>'address',
      coalesce(p_payload->>'district', 'Uttar Pradesh'),
      (p_payload->>'lat')::double precision,
      (p_payload->>'lng')::double precision,
      (p_payload->>'gps_accuracy')::double precision,
      coalesce((p_payload->>'captured_at')::timestamptz, now()),
      p_payload->>'form20_number',
      nullif(p_payload->>'form20_valid_until', '')::date,
      p_payload->>'form21_number',
      nullif(p_payload->>'form21_valid_until', '')::date,
      p_payload->>'form20b_number',
      nullif(p_payload->>'form20b_valid_until', '')::date,
      p_payload->>'form21b_number',
      nullif(p_payload->>'form21b_valid_until', '')::date,
      coalesce(p_payload->'fsda_checklist_answers', '{}'::jsonb),
      p_payload->>'pharmacist_name',
      p_payload->>'pharmacist_reg_number',
      nullif(p_payload->>'pharmacist_valid_until', '')::date,
      p_payload->>'stock_summary',
      nullif(p_payload->>'stock_last_updated', '')::date,
      coalesce((p_payload->>'stock_items_count')::int, 0),
      coalesce(p_payload->'stock_csv_preview', '[]'::jsonb),
      p_payload->>'agreement_pdf_sha256',
      (p_payload->>'shop_photo_lat')::double precision,
      (p_payload->>'shop_photo_lng')::double precision,
      (p_payload->>'shop_photo_distance_m')::double precision,
      coalesce((p_payload->>'dpdp_consent_accepted')::boolean, false),
      (p_payload->>'dpdp_consent_at')::timestamptz,
      v_updated_at,
      now()
    );

    if v_collision then
      insert into public.sync_conflicts (
        client_id, entity_type, local_token, resolved_token,
        conflict_reason, local_payload, resolution, resolved_by
      ) values (
        v_id, 'client_token', v_requested_token, v_final_token,
        'Offline token collision resolved automatically on sync',
        jsonb_build_object('requested_token', v_requested_token),
        'reassigned_token', auth.uid()
      );
      v_conflict_logged := true;
    end if;
  end if;

  return jsonb_build_object(
    'client_id', v_id,
    'final_token', v_final_token,
    'token_reassigned', v_collision,
    'conflict_logged', v_conflict_logged
  );
end;
$$;

create or replace function public.ensure_staff_pin_row(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.staff_security (user_id, pin_hash, pin_must_change)
  values (p_uid, crypt('123456', gen_salt('bf', 10)), true)
  on conflict (user_id) do nothing;
end;
$$;

create or replace function public.get_pin_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.staff_security%rowtype;
begin
  if not public.is_admin_or_dev() then
    raise exception 'UNAUTHORIZED';
  end if;

  perform public.ensure_staff_pin_row(auth.uid());
  select * into v_row from public.staff_security where user_id = auth.uid();

  return jsonb_build_object(
    'must_change', v_row.pin_must_change,
    'failed_attempts', v_row.pin_failed_attempts,
    'locked_until', v_row.pin_locked_until
  );
end;
$$;

create or replace function public.change_approver_pin(p_current_pin text, p_new_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.staff_security%rowtype;
begin
  if not public.is_admin_or_dev() then
    raise exception 'UNAUTHORIZED';
  end if;
  if p_new_pin !~ '^[0-9]{6}$' then
    raise exception 'PIN_INVALID_FORMAT';
  end if;
  if p_new_pin = '123456' then
    raise exception 'PIN_CANNOT_BE_DEFAULT';
  end if;

  perform public.ensure_staff_pin_row(auth.uid());
  select * into v_row from public.staff_security where user_id = auth.uid();

  if v_row.pin_locked_until is not null and v_row.pin_locked_until > now() then
    raise exception 'PIN_LOCKED';
  end if;

  if crypt(p_current_pin, v_row.pin_hash) <> v_row.pin_hash then
    update public.staff_security
    set pin_failed_attempts = pin_failed_attempts + 1,
        pin_locked_until = case when pin_failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end,
        updated_at = now()
    where user_id = auth.uid();
    raise exception 'PIN_INCORRECT';
  end if;

  update public.staff_security
  set pin_hash = crypt(p_new_pin, gen_salt('bf', 10)),
      pin_must_change = false,
      pin_failed_attempts = 0,
      pin_locked_until = null,
      updated_at = now()
  where user_id = auth.uid();

  return jsonb_build_object('ok', true, 'must_change', false);
end;
$$;

create or replace function public.verify_and_advance_stage(
  p_client_id uuid,
  p_to_stage text,
  p_pin text,
  p_device_info text,
  p_audit_checklist jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.staff_security%rowtype;
  v_client public.clients%rowtype;
  v_actor_name text;
begin
  if not public.is_admin_or_dev() then
    raise exception 'UNAUTHORIZED';
  end if;

  perform public.ensure_staff_pin_row(auth.uid());
  select * into v_row from public.staff_security where user_id = auth.uid();

  if v_row.pin_locked_until is not null and v_row.pin_locked_until > now() then
    raise exception 'PIN_LOCKED';
  end if;

  if v_row.pin_must_change then
    raise exception 'PIN_CHANGE_REQUIRED';
  end if;

  if crypt(p_pin, v_row.pin_hash) <> v_row.pin_hash then
    update public.staff_security
    set pin_failed_attempts = pin_failed_attempts + 1,
        pin_locked_until = case when pin_failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end,
        updated_at = now()
    where user_id = auth.uid();
    raise exception 'PIN_INCORRECT';
  end if;

  update public.staff_security
  set pin_failed_attempts = 0,
      pin_locked_until = null,
      updated_at = now()
  where user_id = auth.uid();

  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'CLIENT_NOT_FOUND';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();

  update public.clients
  set pipeline_stage = p_to_stage,
      audit_checklist_state = coalesce(p_audit_checklist, audit_checklist_state),
      updated_at = now()
  where id = p_client_id;

  insert into public.audit_log (
    client_id, actor_id, actor_name, from_stage, to_stage, device_info, audit_snapshot
  ) values (
    p_client_id, auth.uid(), coalesce(v_actor_name, 'Staff'), v_client.pipeline_stage, p_to_stage,
    coalesce(p_device_info, 'Unknown device'),
    coalesce(p_audit_checklist, v_client.audit_checklist_state)
  );

  return jsonb_build_object(
    'ok', true,
    'from_stage', v_client.pipeline_stage,
    'to_stage', p_to_stage
  );
end;
$$;

-- =========================================================
-- 13. ROW LEVEL SECURITY (STRICT PER ROLE)
-- =========================================================
alter table public.profiles enable row level security;
alter table public.staff_security enable row level security;
alter table public.webauthn_credentials enable row level security;
alter table public.fsda_checklist_items enable row level security;
alter table public.clients enable row level security;
alter table public.client_documents enable row level security;
alter table public.client_edit_history enable row level security;
alter table public.sync_conflicts enable row level security;
alter table public.audit_log enable row level security;
alter table public.support_tickets enable row level security;
alter table public.ticket_comments enable row level security;
alter table public.notifications enable row level security;
alter table public.linked_accounts enable row level security;

-- Profiles: user reads own; super_admin/staff reads all; user updates own biometric flag
create policy "profiles_select" on public.profiles
  for select using (id = auth.uid() or public.is_staff());

create policy "profiles_insert_self" on public.profiles
  for insert with check (id = auth.uid() and role = 'client');

create policy "profiles_update_self_or_admin" on public.profiles
  for update using (id = auth.uid() or public.current_user_role() = 'super_admin')
  with check (id = auth.uid() or public.current_user_role() = 'super_admin');

-- Staff security: NO direct SELECT/INSERT/UPDATE from client (RPC only!)
create policy "staff_security_deny_all" on public.staff_security
  for all using (false) with check (false);

-- WebAuthn credentials: user manages only their own
create policy "webauthn_own" on public.webauthn_credentials
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- FSDA checklist: all authenticated read; super_admin manages
create policy "fsda_read_auth" on public.fsda_checklist_items
  for select using (auth.uid() is not null);

create policy "fsda_admin_write" on public.fsda_checklist_items
  for all using (public.current_user_role() = 'super_admin')
  with check (public.current_user_role() = 'super_admin');

-- Clients: staff sees all; client sees ONLY their own record
create policy "clients_select" on public.clients
  for select using (public.is_staff() or client_user_id = auth.uid());

create policy "clients_insert_staff" on public.clients
  for insert with check (public.is_staff() and agent_id = auth.uid());

create policy "clients_update_staff" on public.clients
  for update using (public.is_staff())
  with check (public.is_staff());

-- Client documents: staff sees all; client sees only own
create policy "docs_select" on public.client_documents
  for select using (
    public.is_staff() or exists (
      select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid()
    )
  );

create policy "docs_insert_staff_or_own_ticket" on public.client_documents
  for insert with check (
    (public.is_staff() and uploaded_by = auth.uid())
    or (
      doc_type = 'ticket_photo'
      and uploaded_by = auth.uid()
      and exists (select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid())
    )
  );

-- Edit history: staff reads & inserts; client reads own
create policy "edit_history_select" on public.client_edit_history
  for select using (
    public.is_staff() or exists (
      select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid()
    )
  );

create policy "edit_history_insert" on public.client_edit_history
  for insert with check (public.is_staff() and edited_by = auth.uid());

-- Sync conflicts: admin & staff read
create policy "conflicts_select_staff" on public.sync_conflicts
  for select using (public.is_staff());

create policy "conflicts_insert_staff" on public.sync_conflicts
  for insert with check (public.is_staff());

-- Audit log: staff reads; client reads own client's audit trail
create policy "audit_log_select" on public.audit_log
  for select using (
    public.is_staff() or exists (
      select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid()
    )
  );

-- Support tickets: staff reads/updates all; client reads/creates own
create policy "tickets_select" on public.support_tickets
  for select using (
    public.is_staff() or exists (
      select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid()
    )
  );

create policy "tickets_insert" on public.support_tickets
  for insert with check (
    created_by = auth.uid() and (
      public.is_staff() or exists (
        select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid()
      )
    )
  );

create policy "tickets_update_staff" on public.support_tickets
  for update using (public.is_staff()) with check (public.is_staff());

-- Ticket comments
create policy "ticket_comments_select" on public.ticket_comments
  for select using (
    exists (
      select 1 from public.support_tickets t
      join public.clients c on c.id = t.client_id
      where t.id = ticket_id and (public.is_staff() or c.client_user_id = auth.uid())
    )
  );

create policy "ticket_comments_insert" on public.ticket_comments
  for insert with check (
    author_id = auth.uid() and exists (
      select 1 from public.support_tickets t
      join public.clients c on c.id = t.client_id
      where t.id = ticket_id and (public.is_staff() or c.client_user_id = auth.uid())
    )
  );

-- Notifications: user reads & marks own read; staff creates notifications
create policy "notifications_select_own" on public.notifications
  for select using (user_id = auth.uid());

create policy "notifications_update_own" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "notifications_insert_auth" on public.notifications
  for insert with check (auth.uid() is not null);

-- Linked accounts: staff reads/writes; client reads own
create policy "linked_accounts_select" on public.linked_accounts
  for select using (
    public.is_staff() or exists (
      select 1 from public.clients c where c.id = client_id and c.client_user_id = auth.uid()
    )
  );

create policy "linked_accounts_write_staff" on public.linked_accounts
  for all using (public.is_staff()) with check (public.is_staff());

-- =========================================================
-- 14. PRIVATE STORAGE BUCKETS & POLICIES
-- =========================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pharma-docs',
  'pharma-docs',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv']
)
on conflict (id) do nothing;

create policy "pharma_docs_staff_all" on storage.objects
  for all using (
    bucket_id = 'pharma-docs' and public.is_staff()
  )
  with check (
    bucket_id = 'pharma-docs' and public.is_staff()
  );

create policy "pharma_docs_client_read_own" on storage.objects
  for select using (
    bucket_id = 'pharma-docs'
    and exists (
      select 1 from public.clients c
      where c.client_user_id = auth.uid()
        and (storage.foldername(name))[1] = c.id::text
    )
  );

create policy "pharma_docs_client_upload_ticket" on storage.objects
  for insert with check (
    bucket_id = 'pharma-docs'
    and (storage.foldername(name))[2] = 'tickets'
    and exists (
      select 1 from public.clients c
      where c.client_user_id = auth.uid()
        and (storage.foldername(name))[1] = c.id::text
    )
  );
