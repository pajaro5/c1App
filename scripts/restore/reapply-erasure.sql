-- C1 Advanced — reaplica identity.erasure_log tras restaurar una copia (privacidad §5.4, RN-81).
--
-- Lo ejecuta scripts/restore-db.sh con ON_ERROR_STOP=1 y ANTES de abrir la app
-- contra la base restaurada. Una copia que nunca se restauró no es una copia, y
-- un borrado que reaparece al restaurar es una violación de privacidad.
--
-- H-608: la app borra los datos de cada módulo y deja la marca en
-- identity.erasure_log; esta copia de la lógica de borrado (SQL directo, fuera
-- de la app) elimina las filas de los usuarios marcados en TODAS las tablas de
-- learner/assessment/planning/content/coaching/sync/notifications, borra
-- invitaciones/tokens/solicitudes, anonimiza ai.usage_ledger.learner_id (null,
-- conserva totales), conserva identity.consents (user_id pseudónimo, sin FK
-- desde 0036) y public.audit_log, y mantiene identity.erasure_log.
--
-- Se comprueba todo al final (fail-closed): si queda cualquier fila con
-- user_id/learner_id/recipient_id/accepted_user_id de un usuario marcado en
-- una tabla no exenta, la restauración FALLA y no se abre la app.
--
-- En copias R0/R1 (sin identity.erasure_log) informa "nada que reaplicar" y
-- termina sin error, como antes.

do $$
declare
  v_erased integer := 0;
  v_deleted integer := 0;
  v_remaining bigint;
  v_pending text := '';
  v_tbl text;
  r record;
  -- Hijas antes que padres. Todas tienen learner_id; las que no lo tienen
  -- (review_logs, comprehension_answers, notifications.recipient_id,
  -- consents, audit_log, erasure_log) van aparte o quedan exentas.
  v_tables text[] := array[
    'learner.sentence_feedback',
    'learner.first_encounter_pending',
    'learner.contexts',
    'learner.attempts',
    'learner.learner_items',
    'learner.chapter_finishes',
    'learner.drafts',
    'learner.upgrade_passes',
    'learner.upgrade_dismissals',
    'learner.profiles',
    'assessment.challenge_outbox',
    'assessment.challenges',
    'assessment.writing_rewrites',
    'assessment.speech_outbox',
    'assessment.speech_assessments',
    'assessment.evaluations',
    'assessment.placement_sessions',
    'assessment.score_observations',
    'assessment.estimates',
    'planning.slot_completions',
    'planning.plan_adjustments',
    'planning.plan_snapshots',
    'planning.practice_sessions',
    'content.captures',
    'content.chapters',
    'content.books',
    'learner.comprehension_sets',
    'coaching.weekly_reviews',
    'sync.processed_mutations'
  ];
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

  -- 1) Tablas de datos de estudiante con learner_id (si existen en la copia).
  foreach v_tbl in array v_tables loop
    if to_regclass(v_tbl) is not null then
      execute format(
        'delete from %s where learner_id in (select user_id from identity.erasure_log)',
        v_tbl
      );
    end if;
  end loop;

  -- 2) Tablas hijas sin learner_id propio: se borran por su padre.
  if to_regclass('learner.comprehension_answers') is not null
     and to_regclass('learner.comprehension_sets') is not null then
    execute 'delete from learner.comprehension_answers
              where set_id in (select id from learner.comprehension_sets)';
  end if;
  if to_regclass('learner.review_logs') is not null
     and to_regclass('learner.attempts') is not null then
    -- Los intentos borrados ya arrastran sus review_logs por FK cascade; si
    -- una copia antigua no tenía cascade, se limpian aquí los huérfanos.
    execute 'delete from learner.review_logs r
              where not exists (select 1 from learner.attempts a where a.id = r.attempt_id)';
  end if;

  -- 3) Notificaciones (recipient_id / user_id) y ledger de IA.
  if to_regclass('notifications.notifications') is not null then
    execute 'delete from notifications.notifications
              where recipient_id in (select user_id from identity.erasure_log)';
  end if;
  if to_regclass('notifications.preferences') is not null then
    execute 'delete from notifications.preferences
              where user_id in (select user_id from identity.erasure_log)';
  end if;
  if to_regclass('notifications.push_subscriptions') is not null then
    execute 'delete from notifications.push_subscriptions
              where user_id in (select user_id from identity.erasure_log)';
  end if;
  if to_regclass('ai.usage_ledger') is not null then
    execute 'update ai.usage_ledger set learner_id = null
              where learner_id in (select user_id from identity.erasure_log)';
  end if;

  -- 4) Solicitudes de datos e intenciones de borrado (H-608).
  if to_regclass('identity.data_requests') is not null then
    execute 'delete from identity.data_requests
              where user_id in (select user_id from identity.erasure_log)';
  end if;
  if to_regclass('identity.deletion_intents') is not null then
    execute 'delete from identity.deletion_intents
              where user_id in (select user_id from identity.erasure_log)';
  end if;

  -- 5) Invitaciones y tokens del correo de los usuarios borrados; luego
  -- identidad. La FK de consents ya no existe en copias con 0036; en copias
  -- anteriores se elimina para poder conservar los consentimientos.
  if to_regclass('identity.invitations') is not null and to_regclass('identity.users') is not null then
    execute 'delete from identity.invitations i
              where i.accepted_user_id in (select user_id from identity.erasure_log)
                 or lower(i.email) in (
                      select lower(u.email) from identity.users u
                       where u.id in (select user_id from identity.erasure_log))';
  end if;
  if to_regclass('identity.verification_tokens') is not null and to_regclass('identity.users') is not null then
    execute 'delete from identity.verification_tokens v
              where v.identifier in (
                      select lower(u.email) from identity.users u
                       where u.id in (select user_id from identity.erasure_log))';
  end if;
  if to_regclass('identity.consents') is not null then
    if exists (
      select 1 from pg_constraint
       where conname = 'consents_user_id_users_id_fk'
         and conrelid = 'identity.consents'::regclass
    ) then
      alter table identity.consents drop constraint consents_user_id_users_id_fk;
      raise notice 'reapply-erasure: eliminada la FK consents.user_id -> identity.users (copias anteriores a 0036); consentimientos conservados sin persona';
    end if;
  end if;
  if to_regclass('identity.users') is not null then
    begin
      delete from identity.users u using identity.erasure_log e where u.id = e.user_id;
      get diagnostics v_deleted = row_count;
    exception when foreign_key_violation then
      raise exception 'reapply-erasure: no se pudo borrar identity.users porque otra tabla lo referencia; amplía el borrado de esa tabla en reapply-erasure.sql (CU-24a) y reintenta';
    end;
  end if;
  raise notice 'reapply-erasure: % usuario(s) de identity borrados (% en identity.erasure_log)', v_deleted, v_erased;

  -- 6) Comprobación fail-closed: ninguna tabla, salvo las que se conservan sin
  -- persona (identity.consents, public.audit_log) y la propia erasure_log,
  -- puede tener filas de usuarios borrados. Se revisan también recipient_id
  -- (notifications) y accepted_user_id (invitaciones).
  for r in
    select c.table_schema, c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema
     and t.table_name = c.table_name
     and t.table_type = 'BASE TABLE'
    where c.column_name in ('user_id', 'learner_id', 'recipient_id', 'accepted_user_id')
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
