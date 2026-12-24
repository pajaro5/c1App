import 'dotenv/config';
import pg from 'pg';
import {
  newFsrsCard,
  reviewFsrsCard,
  type StoredFsrsCard,
} from '../../../src/lib/shared/fsrs/scheduling';

/**
 * Helpers de BD para H-206 (repertorio). Solo toca learners e2e propios
 * (`e2e-…@example.test`): prepara sus `learner.learner_items` para que el
 * repertorio muestre los conteos del Gherkin (3 Noticed + 2 Recognized) y
 * comprueba que la pantalla no expone ítems (solo cuenta por estado).
 *
 * Se usan los primeros sentidos PHaVE del `content` importado en la BD de la
 * app; los lemas se leen en runtime y nunca se imprimen en los asserts.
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

async function userIdFor(client: pg.Client, email: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'select id from identity.users where lower(email) = lower($1)',
    [email],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No existe el usuario e2e ${email}`);
  return id;
}

export type RepertoireState =
  | 'captured'
  | 'noticed'
  | 'recognized'
  | 'produced_cued'
  | 'produced_free'
  | 'transferred';

export const REPERTOIRE_STATES: readonly RepertoireState[] = [
  'captured',
  'noticed',
  'recognized',
  'produced_cued',
  'produced_free',
  'transferred',
];

export type RepertoireCounts = Record<RepertoireState, number>;

function emptyCounts(): RepertoireCounts {
  return {
    captured: 0,
    noticed: 0,
    recognized: 0,
    produced_cued: 0,
    produced_free: 0,
    transferred: 0,
  };
}

/** Conteo real por `mastery_state` de los ítems del learner. */
export async function fetchRepertoireCounts(email: string): Promise<RepertoireCounts> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ mastery_state: RepertoireState; n: string }>(
      `select mastery_state, count(*)::text as n
         from learner.learner_items
        where learner_id = $1
        group by mastery_state`,
      [userId],
    );
    const counts = emptyCounts();
    for (const row of rows) counts[row.mastery_state] = Number(row.n);
    return counts;
  });
}

/** Borra los ítems del learner e2e (para el estado vacío del repertorio). */
export async function deleteLearnerItems(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
  });
}

async function reviewedCard(
  cardId: string,
  reviewedAt: Date,
  dueAt: string,
): Promise<StoredFsrsCard> {
  const fresh = await newFsrsCard(reviewedAt, { enableFuzz: false, cardId });
  const reviewed = await reviewFsrsCard(fresh, 'good', reviewedAt, { enableFuzz: false });
  return { ...reviewed, dueAt };
}

export interface SeededRepertoire {
  /** Lemas de los sentidos sembrados (leídos en runtime; no se imprimen). */
  lemmas: string[];
  itemIds: string[];
}

/**
 * Deja exactamente `noticed` ítems en `noticed` (receptiva, sin productiva) y
 * `recognized` en `recognized` (ambas tarjetas), usando sentidos PHaVE reales
 * de la BD de la app. Sustituye los ítems previos del learner e2e.
 */
export async function seedRepertoire(
  email: string,
  counts: { noticed: number; recognized: number },
): Promise<SeededRepertoire> {
  const total = counts.noticed + counts.recognized;
  const now = Date.now();
  const reviewedAt = new Date(now - 2 * 24 * 3600_000);
  const dueAt = new Date(now + 2 * 24 * 3600_000).toISOString();

  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    const senses = await client.query<{ id: string; lemma: string }>(
      `select ls.id, li.lemma
         from content.lexical_senses ls
         join content.lexical_items li on li.id = ls.lexical_item_id
        where ls.source_rank is not null
        order by ls.source_rank, ls.source_sense_no
        limit $1`,
      [total],
    );
    if (senses.rows.length < total) {
      throw new Error(`La BD de la app no tiene suficientes sentidos PHaVE (${senses.rows.length}/${total})`);
    }
    const itemIds: string[] = [];
    for (const [index, sense] of senses.rows.entries()) {
      const itemId = (await import('node:crypto')).randomUUID();
      itemIds.push(itemId);
      const isNoticed = index < counts.noticed;
      const receptive = await reviewedCard(`${itemId}:receptive`, reviewedAt, dueAt);
      const productive = isNoticed
        ? null
        : await reviewedCard(`${itemId}:productive`, reviewedAt, dueAt);
      await client.query(
        `insert into learner.learner_items
           (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs,
            advance_days, consecutive_again, origin, version, created_at, updated_at)
         values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, '{}'::date[],
                 '{"receptive":0,"productive":0}'::jsonb, 'placement', 1, now(), now())`,
        [
          itemId,
          userId,
          sense.id,
          isNoticed ? 'noticed' : 'recognized',
          JSON.stringify(receptive),
          productive ? JSON.stringify(productive) : null,
        ],
      );
    }
    return {
      lemmas: senses.rows.map((row) => row.lemma),
      itemIds,
    };
  });
}
