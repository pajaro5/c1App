import 'dotenv/config';
import pg from 'pg';
import { loadEncounterCards, type EncounterCard } from './practice';

/**
 * Helpers de BD para H-207 (primer encuentro). Solo toca learners e2e propios
 * (`e2e-…@example.test`) y las fichas C-08 que el propio test reporta:
 * - elige fichas con `metaphor` no vacía (idiomáticas/abstractas de C-08; no
 *   hay `learnability` en C-08 ni en PHaVE) y no reportadas;
 * - deja los repasos del learner no vencidos para que la sesión sea solo de
 *   FirstEncounter;
 * - inserta `learner_items` `captured` (origin `core`, sin tarjetas) para esas
 *   fichas;
 * - lee estado de la ficha, auditoría `content.encounter_reported` y limpia el
 *   `reported` de las fichas usadas por el test al terminar.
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

function parseCardId(cardId: string): { rank: number; sense: number } {
  const match = /^PHV-(\d+)-(\d+)$/.exec(cardId);
  if (!match) throw new Error(`cardId con forma inesperada: ${cardId}`);
  return { rank: Number(match[1]), sense: Number(match[2]) };
}

export interface EncounterSeedCard {
  cardId: string;
  senseId: string;
  rank: number;
  sense: number;
  itemId?: string;
}

/**
 * Fichas C-08 con metáfora no vacía, orden rank/sense, que no estén reportadas
 * ni ya cubiertas por un `learner_item` del learner (p. ej. los 13 repasos de
 * H-106), para poder sembrarlas como `captured` sin chocar con el índice único.
 */
export async function pickMetaphorCards(
  count: number,
  options: { email?: string; distinctVerbs?: boolean; firstSenseOnly?: boolean } = {},
): Promise<EncounterSeedCard[]> {
  const yamlCards = [...loadEncounterCards().values()]
    .filter(
      (card) =>
        typeof card.metaphor === 'string' &&
        card.metaphor.trim().length > 0 &&
        card.now_you.gap === 'full' &&
        (card.now_you.accepted_lemmas[0] ?? '').trim().length > 0,
    )
    .sort((a, b) => a.rank - b.rank || a.sense - b.sense);
  return withClient(async (client) => {
    const statusRows = await client.query<{
      sense_id: string;
      source_rank: number;
      source_sense_no: number;
      status: string;
    }>(
      `select ec.sense_id, ls.source_rank, ls.source_sense_no, ec.status
         from content.encounter_cards ec
         join content.lexical_senses ls on ls.id = ec.sense_id`,
    );
    const byKey = new Map<string, { senseId: string; status: string }>();
    for (const row of statusRows.rows) {
      byKey.set(`${row.source_rank}#${row.source_sense_no}`, {
        senseId: row.sense_id,
        status: row.status,
      });
    }
    const usedSenseIds = new Set<string>();
    if (options.email) {
      const userId = await userIdFor(client, options.email);
      const existing = await client.query<{ sense_id: string }>(
        'select sense_id from learner.learner_items where learner_id = $1 and sense_id is not null',
        [userId],
      );
      for (const row of existing.rows) usedSenseIds.add(row.sense_id);
    }
    const picked: EncounterSeedCard[] = [];
    const pickedVerbs = new Set<number>();
    for (const card of yamlCards) {
      const db = byKey.get(`${card.rank}#${card.sense}`);
      if (!db || db.status === 'reported' || usedSenseIds.has(db.senseId)) continue;
      // H-310/RN-100: H-207 prueba el report de forma independiente; con
      // distintas acepciones del mismo verbo, la siguiente quedaría bloqueada
      // por RN-100 hasta recognized+. Se eligen verbos distintos.
      if (options.distinctVerbs && pickedVerbs.has(card.rank)) continue;
      // RN-100: una acepción con `sense > 1` puede quedar bloqueada si su
      // anterior no está recognized+; los tests que aíslan H-207 siembran
      // primeras acepciones (sin anteriores).
      if (options.firstSenseOnly && card.sense !== 1) continue;
      pickedVerbs.add(card.rank);
      picked.push({
        cardId: card.id,
        senseId: db.senseId,
        rank: card.rank,
        sense: card.sense,
      });
      if (picked.length >= count) break;
    }
    if (picked.length < count) {
      throw new Error(`No hay ${count} fichas C-08 con metáfora y no reportadas (${picked.length})`);
    }
    return picked;
  });
}

export async function assertEncountersImported(): Promise<void> {
  const count = await withClient(async (client) => {
    const { rows } = await client.query<{ n: string }>(
      'select count(*)::text as n from content.encounter_cards',
    );
    return Number(rows[0]?.n ?? 0);
  });
  if (count !== 288) {
    throw new Error(
      `content.encounter_cards tiene ${count} fichas (se esperan 288): ejecuta "pnpm content:import encounters" en la BD de la app`,
    );
  }
}

/** Deja los repasos del learner no vencidos (dueAt futuro) sin cambiar estados. */
export async function makeReviewItemsNotDue(email: string): Promise<void> {
  const future = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `update learner.learner_items
          set receptive_fsrs = case when receptive_fsrs is null then null
                else jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($2::text)) end,
              productive_fsrs = case when productive_fsrs is null then null
                else jsonb_set(productive_fsrs, '{dueAt}', to_jsonb($2::text)) end
        where learner_id = $1`,
      [userId, future],
    );
  });
}

/** Inserta `captured` (sin tarjetas, origin core) para las fichas dadas. */
export async function seedCapturedEncounters(
  email: string,
  cards: EncounterSeedCard[],
): Promise<EncounterSeedCard[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const seeded: EncounterSeedCard[] = [];
    for (const card of cards) {
      const itemId = (await import('node:crypto')).randomUUID();
      await client.query(
        `insert into learner.learner_items
           (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs,
            advance_days, consecutive_again, origin, version, created_at, updated_at)
         values ($1, $2, $3, 'captured', null, null, '{}'::date[],
                 '{"receptive":0,"productive":0}'::jsonb, 'core', 1, now(), now())`,
        [itemId, userId, card.senseId],
      );
      seeded.push({ ...card, itemId });
    }
    return seeded;
  });
}

export interface EncounterCardDb {
  senseId: string;
  status: string;
  imageStatus: string;
  metaphor: string | null;
}

export async function fetchEncounterCardDb(cardId: string): Promise<EncounterCardDb> {
  const { rank, sense } = parseCardId(cardId);
  return withClient(async (client) => {
    const { rows } = await client.query<{
      sense_id: string;
      status: string;
      image_status: string;
      metaphor: string | null;
    }>(
      `select ec.sense_id, ec.status, ec.image_status, ec.metaphor
         from content.encounter_cards ec
         join content.lexical_senses ls on ls.id = ec.sense_id
        where ls.source_rank = $1 and ls.source_sense_no = $2`,
      [rank, sense],
    );
    const row = rows[0];
    if (!row) throw new Error(`Sin ficha en content.encounter_cards para ${cardId}`);
    return {
      senseId: row.sense_id,
      status: row.status,
      imageStatus: row.image_status,
      metaphor: row.metaphor,
    };
  });
}

export interface EncounterAuditRow {
  id: string;
  action: string;
  actorId: string | null;
  subjectType: string | null;
  subjectId: string | null;
  details: Record<string, unknown> | null;
}

/** Filas de auditoría `content.encounter_reported` del learner e2e. */
export async function fetchEncounterAudit(email: string): Promise<EncounterAuditRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      action: string;
      actor_id: string | null;
      subject_type: string | null;
      subject_id: string | null;
      details: Record<string, unknown> | null;
    }>(
      `select id, action, actor_id, subject_type, subject_id, details
         from public.audit_log
        where action = 'content.encounter_reported' and actor_id = $1
        order by at`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorId: row.actor_id,
      subjectType: row.subject_type,
      subjectId: row.subject_id,
      details: row.details,
    }));
  });
}

/** Limpia el `reported` de las fichas usadas por el test (deja c1 en baseline). */
export async function resetEncounterCardStatuses(senseIds: string[]): Promise<void> {
  if (senseIds.length === 0) return;
  await withClient(async (client) => {
    await client.query(
      `update content.encounter_cards
          set status = 'unreviewed', image_status = 'pending'
        where sense_id = any($1::uuid[]) and status = 'reported'`,
      [senseIds],
    );
  });
}

export type { EncounterCard };
