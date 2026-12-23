-- C1 Advanced — reaplica identity.erasure_log tras restaurar una copia (privacidad §5.4).
--
-- Lo ejecuta scripts/restore-db.sh con ON_ERROR_STOP=1 y ANTES de abrir la app
-- contra la base restaurada. Una copia que nunca se restauró no es una copia, y
-- un borrado que reaparece al restaurar es una violación de privacidad.
--
-- Estado en R0: identity.erasure_log aún no existe (se crea en R3, privacidad §10).
-- En ese caso el bloque informa "nada que reaplicar" y termina sin error.
--
-- Cuando existan módulos con datos de estudiante (R1+), amplía este archivo: cada
-- módulo debe borrar sus propias tablas por user_id / learner_id (CU-24a). Mientras
-- no se amplíe, si quedan filas de usuarios borrados en otras tablas, la
-- restauración FALLA (fail-closed) y no se debe abrir la app.
-- Se conservan, sin persona, identity.consents y public.audit_log (privacidad §5.3).

do $$
declare
  v_erased integer := 0;
  v_deleted integer := 0;
  v_remaining bigint;
  v_pending text := '';
  r record;
begin
  if to_regclass('identity.erasure_log') is null then
    raise notice 'reapply-erasure: identity.erasure_log no existe en esta copia (R0); nada que reaplicar';
    return;
  end if;

  select count(*) into v_erased from identity.erasure_log;
  if v_erased = 0 then
    raise notice 'reapply-erasure: identity.erasure_log está vacío; nada que reaplicar';
    return;
  end if;

  if to_regclass('identity.users') is not null then
    begin
      delete from identity.users u using identity.erasure_log e where u.id = e.user_id;
      get diagnostics v_deleted = row_count;
    exception when foreign_key_violation then
      raise exception 'reapply-erasure: no se pudo borrar identity.users porque otra tabla lo referencia (p. ej. identity.consents); conserva esos datos sin enlace a la persona (privacidad §5.3) y reintenta';
    end;
  end if;
  raise notice 'reapply-erasure: % usuario(s) de identity borrados (% en identity.erasure_log)', v_deleted, v_erased;

  -- Comprobación fail-closed: ninguna tabla, salvo las que se conservan sin
  -- persona (identity.consents, public.audit_log), puede tener filas de usuarios
  -- borrados. Si las hay, el módulo dueño debe borrarlas (CU-24a).
  for r in
    select c.table_schema, c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema
     and t.table_name = c.table_name
     and t.table_type = 'BASE TABLE'
    where c.column_name in ('user_id', 'learner_id')
      and c.table_schema not in ('pg_catalog', 'information_schema')
      and not (c.table_schema = 'identity' and c.table_name in ('erasure_log', 'consents', 'users'))
      and not (c.table_schema = 'public' and c.table_name = 'audit_log')
  loop
    execute format(
      'select count(*) from %I.%I x where x.%I in (select user_id from identity.erasure_log)',
      r.table_schema, r.table_name, r.column_name
    ) into v_remaining;
    if v_remaining > 0 then
      v_pending := v_pending || format('%s.%s.%s=%s filas; ', r.table_schema, r.table_name, r.column_name, v_remaining);
    end if;
  end loop;

  if v_pending <> '' then
    raise exception 'reapply-erasure: quedan datos de usuarios borrados en otras tablas: %. Amplía scripts/restore/reapply-erasure.sql para borrarlos (CU-24a) antes de abrir la app', v_pending;
  end if;
end
$$;
