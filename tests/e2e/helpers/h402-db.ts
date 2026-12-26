import 'dotenv/config';
import pg from 'pg';

/**
 * H-402 · comprobaciones/forzado de BD del bloque 3 Writing.
 *
 * `assessment.placement_sessions` block=3 (`status='in_progress'`, `result`
 * `placement-block3-v1`). El texto/estructuras son privados del dueño; aquí
 * solo se leen estado/result y se fuerza el timer para el e2e de time-up.
 */

export interface C1StructureRef {
  code: string;
  name: string;
  group: number | string;
  seedOrder: number;
}

export interface WritingStateRow {
  startedAt: string;
  deadlineAt: string;
  remainingMs: number;
  pausedAt?: string | null;
  draft?: string;
  attemptId?: string;
  evaluationId?: string;
  submittedAt?: string | null;
  structuresUsed?: C1StructureRef[];
  structuresAvoided?: C1StructureRef[];
}

export interface Block3Result {
  version?: number;
  scoringVersion?: string;
  writing?: WritingStateRow;
  [key: string]: unknown;
}

export interface PlacementWritingRow {
  id: string;
  status: string;
  result: Block3Result | null;
}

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
    await client.end().catch(() => undefined);
  }
}

/** Sesión block=3 del aprendiz (la más reciente) o null si aún no abrió Writing. */
export async function fetchPlacementWriting(email: string): Promise<PlacementWritingRow | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      status: string;
      result: Block3Result | null;
    }>(
      `select ps.id, ps.status, ps.result
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 3
        order by ps.started_at desc nulls last
        limit 1`,
      [email],
    );
    const row = rows[0];
    if (!row) return null;
    return { id: row.id, status: row.status, result: row.result ?? null };
  });
}

/**
 * Fuerza el timer del bloque 3: `remainingMs` y `deadlineAt` coherentes.
 * `remainingMs<=0` deja el deadline en el pasado (time-up). Uso exclusivo QA e2e.
 */
export async function setWritingRemaining(email: string, remainingMs: number): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string; result: Block3Result | null }>(
      `select ps.id, ps.result
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 3
        order by ps.started_at desc nulls last
        limit 1`,
      [email],
    );
    const row = rows[0];
    if (!row?.result?.writing) throw new Error('No hay sesión block=3 con writing para forzar timer');
    const writing = {
      ...row.result.writing,
      remainingMs: Math.max(0, remainingMs),
      deadlineAt:
        remainingMs <= 0
          ? new Date(Date.now() - 60_000).toISOString()
          : new Date(Date.now() + remainingMs).toISOString(),
      pausedAt: null
    };
    const next = { ...row.result, writing };
    await client.query('update assessment.placement_sessions set result = $2::jsonb where id = $1', [
      row.id,
      JSON.stringify(next)
    ]);
  });
}

/** Pone `pausedAt`/`remainingMs` sin tocar deadline (para probar pausa/reanudación). */
export async function setWritingPaused(email: string, pausedAt: string | null): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string; result: Block3Result | null }>(
      `select ps.id, ps.result
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 3
        order by ps.started_at desc nulls last
        limit 1`,
      [email],
    );
    const row = rows[0];
    if (!row?.result?.writing) throw new Error('No hay sesión block=3 con writing');
    const writing = { ...row.result.writing, pausedAt };
    await client.query('update assessment.placement_sessions set result = $2::jsonb where id = $1', [
      row.id,
      JSON.stringify({ ...row.result, writing })
    ]);
  });
}

/** Número de sesiones block=3 (no debe crearse una segunda al recargar/entrar). */
export async function countPlacementBlock3(email: string): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 3`,
      [email],
    );
    return rows[0]?.n ?? 0;
  });
}

/** Número de sesiones block=4 (H-404 fuera; no debe existir). */
export async function countPlacementBlock4(email: string): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 4`,
      [email],
    );
    return rows[0]?.n ?? 0;
  });
}


/**
 * H-402 · limpia lo que crea el preludio real H-401/el bloque 3 del e2e:
 * sesiones de placement (bloques 1-3), observaciones/estimates y plan del
 * learner e2e. Se llama antes de `cleanupE2eAccounts` (que borra usuarios pero
 * no tiene FK a placement_sessions/observaciones/estimates). No toca H-411
 * (evaluations/attempts/usage los limpia `cleanupWritingArtifactsForEmail`).
 */
export async function cleanupPlacementWritingForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from assessment.placement_sessions where learner_id = $1', [userId]);
    await client.query('delete from assessment.score_observations where learner_id = $1', [userId]);
    await client.query('delete from assessment.estimates where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_snapshots where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_adjustments where learner_id = $1', [userId]);
    await client.query('delete from planning.slot_completions where learner_id = $1', [userId]);
  });
}
