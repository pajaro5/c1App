import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers de BD para H-205 PR2 (sync) en los e2e contra la app (c1). Solo
 * lectura de estado propio y siembra/limpieza de datos del learner e2e:
 * - ítems del learner (id, mastery_state, origin, sense);
 * - intentos y review logs para comprobar "una vez y en orden", replay y
 *   dedupe (además de lo que devuelve pull);
 * - backdate de un ítem para simular intentos offline de hace 3 días / un
 *   intento antiguo (lunes/martes) sin esperar;
 * - `processed_mutations` para retención y conflictos;
 * - sesiones para el 401 `session_expired` con cookie caducada.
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

export async function syncUserIdForEmail(email: string): Promise<string> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error(`No existe el usuario e2e ${email}`);
    return id;
  });
}

export interface SyncItemRow {
  id: string;
  senseId: string | null;
  masteryState: string;
  origin: string;
  rank: number | null;
  sense: number | null;
}

/** Ítems del learner en orden de rank/sense (para elegir captured/recognized). */
export async function fetchSyncItems(email: string): Promise<SyncItemRow[]> {
  return withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const { rows } = await client.query<{
      id: string;
      sense_id: string | null;
      mastery_state: string;
      origin: string;
      source_rank: number | null;
      source_sense_no: number | null;
    }>(
      `select li.id, li.sense_id, li.mastery_state, li.origin,
              ls.source_rank, ls.source_sense_no
         from learner.learner_items li
         left join content.lexical_senses ls on ls.id = li.sense_id
        where li.learner_id = $1
        order by ls.source_rank nulls last, ls.source_sense_no nulls last, li.created_at, li.id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      senseId: row.sense_id,
      masteryState: row.mastery_state,
      origin: row.origin,
      rank: row.source_rank,
      sense: row.source_sense_no,
    }));
  });
}

export interface AttemptDbRow {
  id: string;
  learnerItemId: string | null;
  family: string | null;
  activityType: string;
  occurredAt: string;
  receivedAt: string;
  clockSkew: boolean;
  serverSeq: number;
  result: unknown;
}

export async function fetchAttemptsDb(email: string): Promise<AttemptDbRow[]> {
  return withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const { rows } = await client.query<{
      id: string;
      learner_item_id: string | null;
      family: string | null;
      activity_type: string;
      occurred_at: Date;
      received_at: Date;
      clock_skew: boolean;
      server_seq: string | number;
      result: unknown;
    }>(
      `select id, learner_item_id, family, activity_type, occurred_at, received_at,
              clock_skew, server_seq, result
         from learner.attempts
        where learner_id = $1
        order by server_seq, id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      learnerItemId: row.learner_item_id,
      family: row.family,
      activityType: row.activity_type,
      occurredAt: new Date(row.occurred_at).toISOString(),
      receivedAt: new Date(row.received_at).toISOString(),
      clockSkew: row.clock_skew,
      serverSeq: Number(row.server_seq),
      result: row.result,
    }));
  });
}

export async function countReviewLogsDb(email: string, learnerItemId?: string): Promise<number> {
  return withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const { rows } = learnerItemId
      ? await client.query<{ n: string }>(
          `select count(*)::text as n
             from learner.review_logs rl
             join learner.learner_items li on li.id = rl.learner_item_id
            where li.learner_id = $1 and rl.learner_item_id = $2`,
          [userId, learnerItemId],
        )
      : await client.query<{ n: string }>(
          `select count(*)::text as n
             from learner.review_logs rl
             join learner.learner_items li on li.id = rl.learner_item_id
            where li.learner_id = $1`,
          [userId],
        );
    return Number(rows[0]?.n ?? 0);
  });
}

export interface LearnerItemDbRow {
  id: string;
  masteryState: string;
  advanceDays: unknown;
  consecutiveAgain: unknown;
  receptiveFsrs: Record<string, unknown> | null;
  productiveFsrs: Record<string, unknown> | null;
  version: number;
  serverSeq: number;
}

export async function fetchLearnerItemDb(email: string, itemId: string): Promise<LearnerItemDbRow> {
  return withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const { rows } = await client.query<{
      id: string;
      mastery_state: string;
      advance_days: unknown;
      consecutive_again: unknown;
      receptive_fsrs: Record<string, unknown> | null;
      productive_fsrs: Record<string, unknown> | null;
      version: number;
      server_seq: string | number;
    }>(
      `select id, mastery_state, advance_days, consecutive_again, receptive_fsrs,
              productive_fsrs, version, server_seq
         from learner.learner_items
        where id = $1 and learner_id = $2`,
      [itemId, userId],
    );
    const row = rows[0];
    if (!row) throw new Error(`No existe el learner_item ${itemId}`);
    return {
      id: row.id,
      masteryState: row.mastery_state,
      advanceDays: row.advance_days,
      consecutiveAgain: row.consecutive_again,
      receptiveFsrs: row.receptive_fsrs,
      productiveFsrs: row.productive_fsrs,
      version: row.version,
      serverSeq: Number(row.server_seq),
    };
  });
}

/**
 * Backdate de un ítem 4 días (created_at/updated_at y FSRS dueAt/lastReviewAt):
 * así los intentos offline de hace 3 días y el "antiguo" lunes/martes quedan
 * después de la siembra del ítem y antes de `now`, sin clock_skew. Los
 * triggers de 0010 bumpean `server_seq` (el pull lo entregará).
 */
export async function backdateLearnerItem(email: string, itemId: string, days = 4): Promise<void> {
  await withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const interval = `${days} days`;
    const result = await client.query(
      `update learner.learner_items
          set created_at = created_at - interval '${interval}',
              updated_at = updated_at - interval '${interval}',
              receptive_fsrs = case
                when receptive_fsrs is null then null
                else jsonb_set(
                  jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb((receptive_fsrs->>'dueAt')::timestamptz - interval '${interval}')),
                  '{lastReviewAt}',
                  case when receptive_fsrs->>'lastReviewAt' is null then 'null'::jsonb
                       else to_jsonb((receptive_fsrs->>'lastReviewAt')::timestamptz - interval '${interval}') end,
                  true
                )
              end,
              productive_fsrs = case
                when productive_fsrs is null then null
                else jsonb_set(
                  jsonb_set(productive_fsrs, '{dueAt}', to_jsonb((productive_fsrs->>'dueAt')::timestamptz - interval '${interval}')),
                  '{lastReviewAt}',
                  case when productive_fsrs->>'lastReviewAt' is null then 'null'::jsonb
                       else to_jsonb((productive_fsrs->>'lastReviewAt')::timestamptz - interval '${interval}') end,
                  true
                )
              end
        where id = $1 and learner_id = $2`,
      [itemId, userId],
    );
    if (result.rowCount !== 1) throw new Error(`No se pudo backdatear el ítem ${itemId}`);
  });
}

/** 501 intentos directos (para paginación del pull; no depende del replay). */
export async function insertRawAttemptsDb(email: string, itemId: string, count: number): Promise<void> {
  await withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    await client.query(
      `insert into learner.attempts
         (id, learner_id, learner_item_id, activity_type, track, exam_part, subskill_codes,
          verb, response, result, occurred_at, received_at, family)
       select gen_random_uuid(), $1, $2, 'multiple_choice', 'receptive', 'RUE1',
              array['RUE1.PHRV'], 'answered', '"0"'::jsonb,
              '{"correct":true,"grade":"good","pendingEvaluation":false,"mappingVersion":"map-v1"}'::jsonb,
              now(), now(), 'recognition'
         from generate_series(1, $3)`,
      [userId, itemId, count],
    );
  });
}

export async function insertProcessedMutationDb(
  email: string,
  mutationId: string,
  ageDays = 0,
): Promise<void> {
  await withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    await client.query(
      `insert into sync.processed_mutations (mutation_id, learner_id, processed_at)
       values ($1, $2, now() - ($3 || ' days')::interval)`,
      [mutationId, userId, ageDays],
    );
  });
}

export async function processedMutationExists(mutationId: string): Promise<boolean> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: string }>(
      'select count(*)::text as n from sync.processed_mutations where mutation_id = $1',
      [mutationId],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  });
}

export async function processedMutationsForLearner(email: string): Promise<number> {
  return withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const { rows } = await client.query<{ n: string }>(
      'select count(*)::text as n from sync.processed_mutations where learner_id = $1',
      [userId],
    );
    return Number(rows[0]?.n ?? 0);
  });
}

/** Borra las sesiones del usuario SIN auditoría de revocación (→ expired). */
export async function deleteSessionsWithoutAudit(email: string): Promise<number> {
  return withClient(async (client) => {
    const userId = await syncUserIdForEmail(email);
    const result = await client.query('delete from identity.sessions where user_id = $1', [userId]);
    return result.rowCount ?? 0;
  });
}

/** Versión de contenido actual (misma que expone pull.contentVersion). */
export async function currentContentReleaseId(): Promise<string | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from content.content_releases order by imported_at desc, id desc limit 1',
    );
    return rows[0]?.id ?? null;
  });
}
