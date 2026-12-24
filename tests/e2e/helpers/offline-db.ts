import 'dotenv/config';
import pg from 'pg';
import { syncUserIdForEmail } from './sync-db';

/**
 * Helpers H-205 PR3 (offline real) para preparar/leer la BD de la app (`c1`).
 *
 * `makeOnlyReviewsDue`: deja vencidos SOLO los ítems indicados (el resto a +3
 * días) y con la pista correcta: si el ítem tiene productiva (p. ej.
 * `produced_free`) vence productiva y la receptiva queda lejos (+48 h); si no
 * (p. ej. `noticed`), vence la receptiva. Así la cola offline tiene exactamente
 * los turnos que el test espera: una actividad determinista (MC/Drag), una
 * `write_definition` pending (production) o solo la pending, según el caso.
 */

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el offline e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Historial válido para una `write_definition` (production) pendiente que el
 * replay §4 pueda rehacer: ítem `origin='placement'` con `created_at`
 * backdateado a D1 08:00 (hora de Bogotá) y **dos** intentos `cued_recall`/
 * productive buenos en **dos días locales distintos** (D1 09:00 y D2 09:00).
 * El replay parte de `recognized` (siembra placement) y con 2 `cued_recall`
 * buenos en días distintos deja `produced_cued`; con uno solo (o dos el mismo
 * día) se queda en `recognized` y la production pending sería replay inválido
 * (el servidor la conserva pending; comportamiento correcto). El `mastery_state`
 * actual del ítem no lo usa el replay; se mantiene el de `seedPracticeStates`
 * (`produced_free`) para que la cola ofrezca `write_definition`.
 */
export async function makePendingProductionItem(email: string, itemId: string): Promise<void> {
  const userId = await syncUserIdForEmail(email);
  await withClient(async (client) => {
    // D1 08:00 y D1/D2 09:00 en America/Bogota, convertidos a timestamptz.
    await client.query(
      `update learner.learner_items
          set created_at = ((date_trunc('day', now() at time zone 'America/Bogota')
                             - interval '3 days' + interval '8 hours') at time zone 'America/Bogota')
        where learner_id = $1 and id = $2`,
      [userId, itemId],
    );
    for (const daysAgo of [3, 2]) {
      await client.query(
        `insert into learner.attempts
           (id, learner_id, learner_item_id, activity_type, track, exam_part, subskill_codes,
            verb, response, result, occurred_at, received_at, family)
         values (gen_random_uuid(), $1, $2, 'fill_blanks', 'productive', 'RUE2',
                 array['RUE2.PHRV'], 'answered', '"prior"'::jsonb,
                 '{"correct":true,"grade":"good","pendingEvaluation":false,"mappingVersion":"map-v1","latencyMs":1200,"hintsUsed":0,"secondAttempt":false,"minorErrorAccepted":false}'::jsonb,
                 ((date_trunc('day', now() at time zone 'America/Bogota')
                    - make_interval(days => $3) + interval '9 hours') at time zone 'America/Bogota'),
                 ((date_trunc('day', now() at time zone 'America/Bogota')
                    - make_interval(days => $3) + interval '9 hours') at time zone 'America/Bogota'),
                 'cued_recall')`,
        [userId, itemId, daysAgo],
      );
    }
  });
}

export async function makeOnlyReviewsDue(email: string, itemIds: string[]): Promise<void> {
  if (itemIds.length === 0) throw new Error('makeOnlyReviewsDue: sin ítems');
  const future = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const past = new Date(Date.now() - 2 * 3600_000).toISOString();
  const receptiveFuture = new Date(Date.now() + 48 * 3600_000).toISOString();
  const userId = await syncUserIdForEmail(email);
  await withClient(async (client) => {
    // Todo el learner a futuro (sin repasos vencidos).
    await client.query(
      `update learner.learner_items
          set receptive_fsrs = case when receptive_fsrs is null then null
                else jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($2::text)) end,
              productive_fsrs = case when productive_fsrs is null then null
                else jsonb_set(productive_fsrs, '{dueAt}', to_jsonb($2::text)) end
        where learner_id = $1`,
      [userId, future],
    );
    // Ítems solo-receptiva (noticed): receptiva vencida.
    await client.query(
      `update learner.learner_items
          set receptive_fsrs = jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($2::text))
        where learner_id = $1 and id = any($3::uuid[]) and productive_fsrs is null`,
      [userId, past, itemIds],
    );
    // Ítems con productiva (recognized/produced_*): productiva vencida y
    // receptiva lejos para que la actividad sea de la pista productiva.
    await client.query(
      `update learner.learner_items
          set productive_fsrs = jsonb_set(productive_fsrs, '{dueAt}', to_jsonb($2::text)),
              receptive_fsrs = case when receptive_fsrs is null then null
                else jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($3::text)) end
        where learner_id = $1 and id = any($4::uuid[]) and productive_fsrs is not null`,
      [userId, past, receptiveFuture, itemIds],
    );
  });
}
