-- Sincronizacion de registros capturados sin conexion.
--
-- Aditivo: no modifica ninguna funcion ni columna existente. Los registros que
-- ya estan en produccion conservan client_id nulo y siguen operando igual.

-- 1) Identificador que asigna el telefono. Es la clave de idempotencia: permite
--    reintentar un envio interrumpido sin duplicar el arbol.
alter table forest_trees add column if not exists client_id uuid;
create unique index if not exists forest_trees_client_id_key
  on forest_trees(client_id) where client_id is not null;

comment on column forest_trees.client_id is
  'UUID generado en el dispositivo al crear el registro sin conexion. Clave de idempotencia de la sincronizacion. Nulo en registros creados en linea.';

-- 2) Alta o actualizacion idempotente desde el dispositivo.
--    Devuelve un estado explicito en vez de lanzar excepcion cuando hay
--    conflicto, para que la app pueda mostrar la pantalla de resolucion.
create or replace function public.forest_sync_tree(
  p_client_id uuid,
  p_project_id uuid,
  p_payload jsonb,
  p_base_updated_at timestamptz default null,
  p_force boolean default false
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_role forest_role;
  v_activo boolean;
  v_row forest_trees;
  v_codigo text;
begin
  select rol, activo into v_role, v_activo from forest_profiles where id = auth.uid();
  if v_role is distinct from 'registrador' then
    raise exception 'Solo un registrador puede sincronizar registros de campo.';
  end if;
  if not coalesce(v_activo, false) then
    raise exception 'Tu cuenta no esta activa.';
  end if;

  select * into v_row from forest_trees where client_id = p_client_id;

  -- Alta. El codigo visible SIEMPRE lo asigna la secuencia del servidor: el
  -- dispositivo nunca lo inventa, para no colisionar entre voluntarios.
  if not found then
    v_codigo := forest_next_codigo(p_project_id);
    insert into forest_trees(
      client_id, codigo_visible, project_id, registrador_id, estado,
      lat, lng, precision_m, ubicacion_fuente, capturado_en,
      altura_m, dap_cm, diametro_copa_m, condicion, observaciones,
      nombre_comun_declarado, nombre_cientifico_tentativo
    ) values (
      p_client_id, v_codigo, p_project_id, auth.uid(), 'BORRADOR',
      (p_payload->>'lat')::double precision,
      (p_payload->>'lng')::double precision,
      (p_payload->>'precision_m')::numeric,
      coalesce(p_payload->>'ubicacion_fuente', 'gps_navegador'),
      (p_payload->>'capturado_en')::timestamptz,
      (p_payload->>'altura_m')::numeric,
      (p_payload->>'dap_cm')::numeric,
      (p_payload->>'diametro_copa_m')::numeric,
      (p_payload->>'condicion')::forest_condicion,
      p_payload->>'observaciones',
      p_payload->>'nombre_comun_declarado',
      p_payload->>'nombre_cientifico_tentativo'
    )
    returning * into v_row;

    insert into forest_audit_events(tree_id, actor_id, accion, estado_anterior, estado_nuevo, comentario)
    values (v_row.id, auth.uid(), 'sincronizar_alta', null, 'BORRADOR',
            'Registro capturado sin conexion en el dispositivo');

    return jsonb_build_object('status', 'ok', 'created', true, 'tree', to_jsonb(v_row));
  end if;

  if v_row.registrador_id <> auth.uid() then
    raise exception 'No autorizado.';
  end if;

  -- El servidor manda sobre el estado de revision: si ya salio de manos del
  -- registrador, el dispositivo no puede reescribirlo ni siquiera forzando.
  if v_row.estado not in ('BORRADOR', 'REQUIERE_CORRECCION') then
    return jsonb_build_object('status', 'blocked', 'reason', v_row.estado::text, 'tree', to_jsonb(v_row));
  end if;

  -- Concurrencia optimista: si el servidor cambio despues de la ultima copia
  -- que vio el telefono, no se sobrescribe nada; decide la persona.
  if not p_force and p_base_updated_at is not null and v_row.updated_at > p_base_updated_at then
    return jsonb_build_object('status', 'conflict', 'tree', to_jsonb(v_row));
  end if;

  update forest_trees set
    lat                         = case when p_payload ? 'lat' then (p_payload->>'lat')::double precision else lat end,
    lng                         = case when p_payload ? 'lng' then (p_payload->>'lng')::double precision else lng end,
    precision_m                 = case when p_payload ? 'precision_m' then (p_payload->>'precision_m')::numeric else precision_m end,
    capturado_en                = case when p_payload ? 'capturado_en' then (p_payload->>'capturado_en')::timestamptz else capturado_en end,
    altura_m                    = case when p_payload ? 'altura_m' then (p_payload->>'altura_m')::numeric else altura_m end,
    dap_cm                      = case when p_payload ? 'dap_cm' then (p_payload->>'dap_cm')::numeric else dap_cm end,
    diametro_copa_m             = case when p_payload ? 'diametro_copa_m' then (p_payload->>'diametro_copa_m')::numeric else diametro_copa_m end,
    condicion                   = case when p_payload ? 'condicion' then (p_payload->>'condicion')::forest_condicion else condicion end,
    observaciones               = case when p_payload ? 'observaciones' then p_payload->>'observaciones' else observaciones end,
    nombre_comun_declarado      = case when p_payload ? 'nombre_comun_declarado' then p_payload->>'nombre_comun_declarado' else nombre_comun_declarado end,
    nombre_cientifico_tentativo = case when p_payload ? 'nombre_cientifico_tentativo' then p_payload->>'nombre_cientifico_tentativo' else nombre_cientifico_tentativo end,
    updated_at = now()
  where id = v_row.id
  returning * into v_row;

  insert into forest_audit_events(tree_id, actor_id, accion, estado_anterior, estado_nuevo, comentario)
  values (v_row.id, auth.uid(), 'sincronizar_edicion', v_row.estado::text, v_row.estado::text,
          case when p_force then 'Sincronizacion forzada tras resolver un conflicto' else null end);

  return jsonb_build_object('status', 'ok', 'created', false, 'tree', to_jsonb(v_row));
end;
$function$;

-- 3) Registro de foto idempotente: si el envio se corta despues de subir el
--    archivo pero antes de confirmar, el reintento no duplica la fila.
create or replace function public.forest_sync_photo(
  p_tree_id uuid,
  p_tipo forest_photo_tipo,
  p_storage_path text,
  p_hash text
) returns forest_tree_photos
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_owner uuid;
  v_row forest_tree_photos;
begin
  select registrador_id into v_owner from forest_trees where id = p_tree_id;
  if v_owner is null or v_owner <> auth.uid() then
    raise exception 'No autorizado.';
  end if;

  if p_hash is not null then
    select * into v_row from forest_tree_photos
    where tree_id = p_tree_id and hash = p_hash
    limit 1;
    if found then
      return v_row;
    end if;
  end if;

  insert into forest_tree_photos(tree_id, tipo, storage_path, hash)
  values (p_tree_id, p_tipo, p_storage_path, p_hash)
  returning * into v_row;
  return v_row;
end;
$function$;

-- 4) Deja constancia en auditoria de las decisiones de sincronizacion que se
--    resuelven en el dispositivo (por ejemplo, descartar la version local).
create or replace function public.forest_log_sync_event(
  p_tree_id uuid,
  p_accion text,
  p_comentario text default null
) returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_owner uuid;
begin
  if p_accion not in ('conflicto_detectado', 'conflicto_resuelto_servidor',
                      'conflicto_resuelto_local', 'conflicto_resuelto_combinado') then
    raise exception 'Accion de sincronizacion no reconocida.';
  end if;
  select registrador_id into v_owner from forest_trees where id = p_tree_id;
  if v_owner is null or v_owner <> auth.uid() then
    raise exception 'No autorizado.';
  end if;
  insert into forest_audit_events(tree_id, actor_id, accion, comentario)
  values (p_tree_id, auth.uid(), p_accion, p_comentario);
end;
$function$;

revoke all on function public.forest_sync_tree(uuid, uuid, jsonb, timestamptz, boolean) from public, anon;
revoke all on function public.forest_sync_photo(uuid, forest_photo_tipo, text, text) from public, anon;
revoke all on function public.forest_log_sync_event(uuid, text, text) from public, anon;
grant execute on function public.forest_sync_tree(uuid, uuid, jsonb, timestamptz, boolean) to authenticated;
grant execute on function public.forest_sync_photo(uuid, forest_photo_tipo, text, text) to authenticated;
grant execute on function public.forest_log_sync_event(uuid, text, text) to authenticated;
