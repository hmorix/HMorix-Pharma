-- Add country and state columns to clients and update upsert_client_with_sync RPC

alter table public.clients
  add column if not exists country text not null default 'India',
  add column if not exists state text not null default 'Uttar Pradesh';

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
      country = coalesce(nullif(p_payload->>'country', ''), country),
      state = coalesce(nullif(p_payload->>'state', ''), state),
      district = coalesce(nullif(p_payload->>'district', ''), district),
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
    if v_requested_token = '' or exists (select 1 from public.clients where token = v_requested_token) then
      v_final_token := public.generate_safe_token();
      v_collision := (v_requested_token <> '');
    else
      v_final_token := v_requested_token;
    end if;

    insert into public.clients (
      id, token, original_offline_token, agent_id,
      shop_name, owner_name, licence_holder_name, phone, email, address, country, state, district,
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
      coalesce(nullif(p_payload->>'country', ''), 'India'),
      coalesce(nullif(p_payload->>'state', ''), 'Uttar Pradesh'),
      coalesce(nullif(p_payload->>'district', ''), 'Lucknow'),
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

grant execute on function public.upsert_client_with_sync(jsonb) to authenticated, service_role;
