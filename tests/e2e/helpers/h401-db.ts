import 'dotenv/config';
import pg from 'pg';

/**
 * H-401 · comprobaciones de BD del bloque 2 (Stage 2 / Listening / review).
 *
 * Solo lectura: el dueño es el aprendiz e2e; `cleanupE2eAccounts` borra usuarios
 * y lo asociado. `result` es `placement-block2-v1` (sin migración nueva;
 * `assessment.placement_sessions` block=2). Sin ítems/claves: aquí solo se
 * consultan estado, ruta, `result` y recuentos.
 */

export interface Block2Stage2Result {
  route?: 'easy' | 'hard';
  answers?: Record<string, string>;
  currentPart?: number;
  submittedAt?: string | null;
}

export interface Block2ListeningResult {
  plays?: Record<string, number>;
  answers?: Record<string, string>;
  submittedExtracts?: string[];
  submittedAt?: string | null;
  review?: boolean;
}

export interface Block2Result {
  version?: string;
  stage2?: Block2Stage2Result;
  listening?: Block2ListeningResult;
  [key: string]: unknown;
}

export interface PlacementBlock2Row {
  id: string;
  status: string;
  stage2Route: 'easy' | 'hard' | null;
  startedAt: string | null;
  completedAt: string | null;
  result: Block2Result | null;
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

/** Fila block=2 del aprendiz (la más reciente) o null si aún no inició el bloque 2. */
export async function fetchPlacementBlock2(email: string): Promise<PlacementBlock2Row | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      status: string;
      stage2_route: 'easy' | 'hard' | null;
      started_at: Date | null;
      completed_at: Date | null;
      result: Block2Result | null;
    }>(
      `select ps.id, ps.status, ps.stage2_route, ps.started_at, ps.completed_at, ps.result
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 2
        order by ps.started_at desc nulls last
        limit 1`,
      [email],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      stage2Route: row.stage2_route,
      startedAt: row.started_at ? row.started_at.toISOString() : null,
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
      result: row.result ?? null,
    };
  });
}

/** Número de sesiones de un bloque (para comprobar que no se crea block=3). */
export async function countPlacementBlockForEmail(email: string, block: 1 | 2 | 3): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = $2`,
      [email, block],
    );
    return rows[0]?.n ?? 0;
  });
}

/** `c1` audio C-08 (H-210) intacto: fichas con `audio_key` (baseline 288). */
export async function countEncounterAudio(): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from content.encounter_cards where audio_key is not null`,
    );
    return rows[0]?.n ?? 0;
  });
}

export interface PlacementObservationRow {
  skill: string;
  raw: number | null;
  rawMax: number | null;
  scaleScore: number;
  sd: number;
  belowScale: boolean;
  conversionVersion: string;
  occurredAt: string;
  refId: string;
  source: string;
}

/** Observaciones `source='placement'` del bloque 2 (`ref_id` = sesión block=2). */
export async function fetchPlacementObservationsForRef(
  email: string,
  refId: string,
): Promise<PlacementObservationRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      skill: string;
      raw: string | null;
      raw_max: string | null;
      scale_score: string;
      sd: string;
      below_scale: boolean;
      conversion_version: string;
      occurred_at: Date;
      ref_id: string;
      source: string;
    }>(
      `select o.skill, o.raw::text as raw, o.raw_max::text as raw_max, o.scale_score::text as scale_score,
              o.sd::text as sd, o.below_scale, o.conversion_version, o.occurred_at, o.ref_id, o.source
         from assessment.score_observations o
         join identity.users u on u.id = o.learner_id
        where lower(u.email) = lower($1) and o.source = 'placement' and o.ref_id = $2
        order by o.skill`,
      [email, refId],
    );
    return rows.map((row) => ({
      skill: row.skill,
      raw: row.raw === null ? null : Number(row.raw),
      rawMax: row.raw_max === null ? null : Number(row.raw_max),
      scaleScore: Number(row.scale_score),
      sd: Number(row.sd),
      belowScale: row.below_scale,
      conversionVersion: row.conversion_version,
      occurredAt: row.occurred_at.toISOString(),
      refId: row.ref_id,
      source: row.source,
    }));
  });
}

export interface EstimateHistoryRow {
  skill: string;
  mean: number;
  lo: number;
  hi: number;
  sd: number;
  source: string;
  modelVersion: string;
  computedAt: string;
}

/** Historial completo de `assessment.estimates` (para comprobar las 5 filas nuevas idempotentes). */
export async function fetchEstimateRows(email: string): Promise<EstimateHistoryRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      skill: string;
      mean: string;
      lo: string;
      hi: string;
      sd: string;
      source: string;
      model_version: string;
      computed_at: Date;
    }>(
      `select e.skill, e.mean::text as mean, e.lo::text as lo, e.hi::text as hi, e.sd::text as sd,
              e.source, e.model_version, e.computed_at
         from assessment.estimates e
         join identity.users u on u.id = e.learner_id
        where lower(u.email) = lower($1)
        order by e.computed_at, e.skill`,
      [email],
    );
    return rows.map((row) => ({
      skill: row.skill,
      mean: Number(row.mean),
      lo: Number(row.lo),
      hi: Number(row.hi),
      sd: Number(row.sd),
      source: row.source,
      modelVersion: row.model_version,
      computedAt: row.computed_at.toISOString(),
    }));
  });
}

/** Recuento de observaciones del aprendiz por `(skill, source, sd)` (idempotencia σ9/σ12). */
export async function fetchPlacementObservationCounts(
  email: string,
): Promise<Array<{ skill: string; source: string; sd: number; n: number }>> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ skill: string; source: string; sd: string; n: number }>(
      `select o.skill, o.source, o.sd::text as sd, count(*)::int as n
         from assessment.score_observations o
         join identity.users u on u.id = o.learner_id
        where lower(u.email) = lower($1) and o.source = 'placement'
        group by o.skill, o.source, o.sd
        order by o.skill, o.sd desc`,
      [email],
    );
    return rows.map((row) => ({
      skill: row.skill,
      source: row.source,
      sd: Number(row.sd),
      n: row.n,
    }));
  });
}
