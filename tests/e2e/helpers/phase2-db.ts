import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import pg from 'pg';

/**
 * Comprobaciones y fixtures de BD para las correcciones Phase 2 (#190/#191/#192).
 *
 * Usa `DATABASE_URL` (base de la app en local/CI, p. ej. `c1`). No se llama en
 * el humo contra producción. Solo manipula datos de los learners e2e propios
 * (correos `e2e-…@example.test`) para simular estados heredados y comprobar
 * que el reset borra todas las tablas del aprendiz sin tocar el resto.
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  return url;
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Tablas con datos del aprendiz que el reset de #190 debe vaciar. */
export const LEARNER_TABLES = [
  'learner.learner_items',
  'learner.profiles',
  'assessment.placement_sessions',
  'assessment.estimates',
  'assessment.score_observations',
  'planning.plan_snapshots',
  'planning.plan_adjustments',
  'planning.slot_completions',
] as const;

export interface IdentityCounts {
  users: number;
  roles: number;
  invitations: number;
  sessions: number;
  verificationTokens: number;
  accounts: number;
}

export interface ResetAuditEvent {
  id: string;
  actorId: string | null;
  action: string;
  subjectType: string;
  subjectId: string | null;
  details: unknown;
  at: string;
}

export interface LearnerState {
  userId: string;
  /** Nombre visible de la cuenta (para comprobar que la auditoría no lo incluye). */
  displayName: string | null;
  counts: Record<string, number>;
  identity: IdentityCounts;
  resetAudits: ResetAuditEvent[];
}

async function userIdFor(client: pg.Client, email: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'select id from identity.users where lower(email) = lower($1)',
    [email],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No existe el usuario e2e ${email}`);
  return id;
}

/** Recuento de filas del learner en las 8 tablas, identidad, auditoría y reset. */
export async function fetchLearnerState(email: string): Promise<LearnerState> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const userRow = await client.query<{ display_name: string | null }>(
      'select display_name from identity.users where id = $1',
      [userId],
    );
    const counts: Record<string, number> = {};
    for (const [schema, table] of LEARNER_TABLES.map((name) => name.split('.') as [string, string])) {
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from "${schema}"."${table}" where learner_id = $1`,
        [userId],
      );
      counts[`${schema}.${table}`] = rows[0]?.n ?? 0;
    }

    const count = async (sql: string, params: unknown[] = []): Promise<number> => {
      const { rows } = await client.query<{ n: number }>(sql, params);
      return rows[0]?.n ?? 0;
    };
    const identity: IdentityCounts = {
      users: await count('select count(*)::int as n from identity.users where lower(email) = lower($1)', [
        email,
      ]),
      roles: await count('select count(*)::int as n from identity.user_roles where user_id = $1', [
        userId,
      ]),
      invitations: await count(
        'select count(*)::int as n from identity.invitations where lower(email) = lower($1)',
        [email],
      ),
      sessions: await count(
        `select count(*)::int as n from identity.sessions s
           join identity.users u on u.id = s.user_id
          where lower(u.email) = lower($1)`,
        [email],
      ),
      verificationTokens: await count(
        'select count(*)::int as n from identity.verification_tokens where identifier = $1',
        [email.toLowerCase()],
      ),
      accounts: await count('select count(*)::int as n from identity.accounts where user_id = $1', [
        userId,
      ]),
    };

    const audits = await client.query<{
      id: string;
      actor_id: string | null;
      action: string;
      subject_type: string;
      subject_id: string | null;
      details: unknown;
      at: Date;
    }>(
      `select id, actor_id, action, subject_type, subject_id, details, at
         from public.audit_log
        where action = 'learner.progress_reset'
          and (actor_id = $1 or subject_id = $1)
        order by at, id`,
      [userId],
    );

    return {
      userId,
      displayName: userRow.rows[0]?.display_name ?? null,
      counts,
      identity,
      resetAudits: audits.rows.map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        action: row.action,
        subjectType: row.subject_type,
        subjectId: row.subject_id,
        details: row.details,
        at: row.at.toISOString(),
      })),
    };
  });
}

/** Huella del contenido: filas por tabla de `content.*` (el reset no debe tocarlo). */
export async function fetchContentFingerprint(): Promise<Record<string, number>> {
  return withClient(async (client) => {
    const tables = await client.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'content' and table_type = 'BASE TABLE'
        order by table_name`,
    );
    const fingerprint: Record<string, number> = {};
    for (const { table_name: table } of tables.rows) {
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from "content"."${table}"`,
      );
      fingerprint[table] = rows[0]?.n ?? 0;
    }
    return fingerprint;
  });
}

export interface PlacementSessionRow {
  id: string;
  status: string;
  stage2Route: string | null;
  contentReleaseId: string;
  result: Record<string, unknown> | null;
}

export async function fetchPlacementSession(email: string): Promise<PlacementSessionRow | null> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      status: string;
      stage2_route: string | null;
      content_release_id: string;
      result: Record<string, unknown> | null;
    }>(
      `select id, status, stage2_route, content_release_id, result
         from assessment.placement_sessions
        where learner_id = $1 and block = 1`,
      [userId],
    );
    const row = rows[0];
    return row
      ? {
          id: row.id,
          status: row.status,
          stage2Route: row.stage2_route,
          contentReleaseId: row.content_release_id,
          result: row.result,
        }
      : null;
  });
}

/**
 * Simula una sesión H-106 "antigua" (p. ej. respondida con la versión 1.0.0 del
 * banco): deja el resultado PHaVE persistido con una banda inicial y reconocidas
 * distintas de las que saldrían de las respuestas guardadas (nuestra sesión
 * real daría banda 2 y 13 reconocidas), y degrada las tarjetas sembradas. Si el
 * sistema recalculara al leer, lo sobrescribiría; el test comprueba que no.
 */
export async function simulateOldPhaveSession(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `update assessment.placement_sessions
          set result = jsonb_set(
                jsonb_set(
                  jsonb_set(result, '{phave,initialBand}', '1'::jsonb),
                  '{phave,recognizedCount}', '0'::jsonb
                ),
                '{phave,recognizedItemIds}', '[]'::jsonb
              )
        where learner_id = $1 and block = 1 and result ? 'phave'`,
      [userId],
    );
    // `noticed` exige tarjeta receptiva (CHECK), así que se conserva y se quita
    // la productiva: las tarjetas dejan de estar "recognized" con ambas.
    await client.query(
      `update learner.learner_items
          set mastery_state = 'noticed',
              productive_fsrs = null
        where learner_id = $1 and origin = 'placement'`,
      [userId],
    );
  });
}

/**
 * Inserta un ajuste de plan activo del learner (fixture para comprobar que el
 * reset también vacía `planning.plan_adjustments`, que en el flujo normal está
 * vacía). No se usa en la UI.
 */
export async function seedPlanAdjustment(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `insert into planning.plan_adjustments
         (id, learner_id, author_kind, kind, skill, params, reason, valid_from, status)
       values ($1, $2, 'learner', 'focus', 'listening', '{}'::jsonb,
               'QA fixture: reset must delete active adjustments', current_date, 'active')`,
      [randomUUID(), userId],
    );
  });
}

/** Filas de una tabla de contenido concretas (para comparar tras el reset). */
export async function fetchLearnerItems(email: string): Promise<Array<{
  senseId: string | null;
  masteryState: string;
  receptiveFsrs: unknown;
  productiveFsrs: unknown;
}>> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      sense_id: string | null;
      mastery_state: string;
      receptive_fsrs: unknown;
      productive_fsrs: unknown;
    }>(
      `select sense_id, mastery_state, receptive_fsrs, productive_fsrs
         from learner.learner_items where learner_id = $1 order by id`,
      [userId],
    );
    return rows.map((row) => ({
      senseId: row.sense_id,
      masteryState: row.mastery_state,
      receptiveFsrs: row.receptive_fsrs,
      productiveFsrs: row.productive_fsrs,
    }));
  });
}
