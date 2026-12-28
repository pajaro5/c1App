import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers de BD para H-310 (varios significados del mismo verbo). Solo toca
 * learners e2e propios (`e2e-â€¦@example.test`): elige un verbo PHaVE con dos
 * acepciones con ficha, deja la anterior en `recognized` o `noticed` (segÃºn
 * el escenario) y la actual en `captured` para que sea el FirstEncounter.
 * No imprime lemas, definiciones ni ids de Ã­tems reales.
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no estÃ¡ definido para comprobar la BD de los e2e');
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

async function fsrsTemplate(client: pg.Client, userId: string): Promise<unknown> {
  const { rows } = await client.query<{ card: unknown }>(
    `select receptive_fsrs as card
       from learner.learner_items
      where learner_id = $1 and receptive_fsrs is not null
      order by created_at, id
      limit 1`,
    [userId],
  );
  const card = rows[0]?.card;
  if (!card) throw new Error('No hay tarjeta FSRS de plantilla para el learner e2e');
  return card;
}

export interface H310Sense {
  senseId: string;
  sense: number;
  definition: string;
}

export interface H310Target {
  lexicalItemId: string;
  rank: number;
  senseCount: number;
  previous: H310Sense;
  current: H310Sense;
  /** Todas las acepciones del verbo con ficha (ordenadas por sense). */
  verbSenses: H310Sense[];
  lowerSenseIds: string[];
}

interface SenseRow {
  senseId: string;
  sense: number;
  definition: string;
}

async function verbSenses(
  client: pg.Client,
  lexicalItemId: string,
): Promise<SenseRow[]> {
  const { rows } = await client.query<SenseRow>(
    `select ls.id as "senseId",
            ls.source_sense_no as sense,
            ls.definition
       from content.lexical_senses ls
       join content.encounter_cards ec on ec.sense_id = ls.id
      where ls.lexical_item_id = $1
        and ec.status <> 'reported'
        and ls.source_sense_no is not null
      order by ls.source_sense_no, ls.id`,
    [lexicalItemId],
  );
  return rows;
}

/**
 * Elige el verbo PHaVE de menor rank que tenga una acepciÃ³n `current` con
 * `sense > 1`, sin LearnerItem y con ficha, de modo que `previous` (la
 * inmediatamente anterior) exista y se pueda dejar en recognized/noticed.
 */
export async function pickH310Target(email: string): Promise<H310Target> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      lexicalItemId: string;
      rank: number;
    }>(
      `select li.id as "lexicalItemId",
              min(ls.source_rank)::int as rank
         from content.lexical_items li
         join content.lexical_senses ls on ls.lexical_item_id = li.id
         join content.encounter_cards ec on ec.sense_id = ls.id
        where li.kind = 'phrasal_verb'
          and ec.status <> 'reported'
          and ls.source_sense_no >= 2
          and not exists (
            select 1 from learner.learner_items li2
             where li2.learner_id = $1 and li2.sense_id = ls.id
          )
        group by li.id
        order by rank, li.id
        limit 1`,
      [userId],
    );
    const chosen = rows[0];
    if (!chosen) throw new Error('No hay verbo PHaVE multi-acepción sin ítem para H-310');
    const senses = await verbSenses(client, chosen.lexicalItemId);
    if (senses.length < 2) throw new Error('El verbo elegido no tiene dos acepciones con ficha');
    const { rows: unseenRows } = await client.query<{ senseId: string }>(
      `select ls.id as "senseId"
         from content.lexical_senses ls
         join content.encounter_cards ec on ec.sense_id = ls.id
        where ls.lexical_item_id = $1
          and ec.status <> 'reported'
          and ls.source_sense_no >= 2
          and not exists (
            select 1 from learner.learner_items li
             where li.learner_id = $2 and li.sense_id = ls.id
          )
        order by ls.source_sense_no, ls.id
        limit 1`,
      [chosen.lexicalItemId, userId],
    );
    const currentId = unseenRows[0]?.senseId;
    const targetCurrent = senses.find((s) => s.senseId === currentId);
    if (!targetCurrent) throw new Error('No hay acepción actual sin ítem para H-310');
    const previous = senses.find((s) => s.sense === targetCurrent.sense - 1);
    if (!previous) throw new Error('No hay acepción anterior para H-310');
    const { rows: countRows } = await client.query<{ n: number }>(
      'select count(*)::int as n from content.lexical_senses where lexical_item_id = $1',
      [chosen.lexicalItemId],
    );
    return {
      lexicalItemId: chosen.lexicalItemId,
      rank: chosen.rank,
      senseCount: countRows[0]?.n ?? senses.length,
      previous,
      current: targetCurrent,
      verbSenses: senses,
      lowerSenseIds: senses
        .filter((s) => s.sense < targetCurrent.sense)
        .map((s) => s.senseId),
    };
  });
}

async function ensureItem(
  client: pg.Client,
  userId: string,
  senseId: string,
  masteryState: 'recognized' | 'noticed' | 'captured',
  origin: 'placement' | 'core',
): Promise<void> {
  const card = masteryState === 'captured' ? null : await fsrsTemplate(client, userId);
  await client.query(
    `insert into learner.learner_items
       (id, learner_id, sense_id, structure_id, mastery_state, origin,
        receptive_fsrs, productive_fsrs, created_at, updated_at)
     values (gen_random_uuid(), $1, $2, null, $3, $4, $5, $5, now(), now())
     on conflict (learner_id, sense_id) where sense_id is not null
     do update set mastery_state = excluded.mastery_state,
                   origin = excluded.origin,
                   receptive_fsrs = coalesce(learner_items.receptive_fsrs, excluded.receptive_fsrs),
                   productive_fsrs = coalesce(learner_items.productive_fsrs, excluded.productive_fsrs),
                   updated_at = now()`,
    [userId, senseId, masteryState, origin, card === null ? null : JSON.stringify(card)],
  );
}

export async function setH310CorePace(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      'update learner.profiles set core_pace_per_day = 1 where learner_id = $1',
      [userId],
    );
  });
}

/**
 * Deja las acepciones anteriores a `current` en `recognized`, salvo
 * `previous` (recognized o noticed segÃºn escenario), y `current` en captured.
 * `current` es el primer FirstEncounter servido: corePace=1 y pendiente.
 */
export async function seedH310State(
  email: string,
  target: H310Target,
  options: {
    previousState: 'recognized' | 'noticed';
    /** Para RN-100: reconocer también las acepciones de verbos de menor rank. */
    lowerVerbsRecognized?: boolean;
  },
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    for (const senseId of target.lowerSenseIds) {
      const state = senseId === target.previous.senseId ? options.previousState : 'recognized';
      await ensureItem(client, userId, senseId, state, 'placement');
    }
    if (options.lowerVerbsRecognized) {
      const { rows } = await client.query<{ senseId: string }>(
        `select ls.id as "senseId"
           from content.lexical_senses ls
           join content.lexical_items li on li.id = ls.lexical_item_id
           join content.encounter_cards ec on ec.sense_id = ls.id
          where li.kind = 'phrasal_verb'
            and ls.source_rank < $1
            and ec.status <> 'reported'`,
        [target.rank],
      );
      for (const row of rows) {
        await ensureItem(client, userId, row.senseId, 'recognized', 'placement');
      }
    }
    await ensureItem(client, userId, target.current.senseId, 'captured', 'core');
  });
}

/** Pasa la acepción anterior de `noticed` a `recognized` (RN-100 la desbloquea). */
export async function unlockH310Previous(
  email: string,
  target: H310Target,
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await ensureItem(client, userId, target.previous.senseId, 'recognized', 'placement');
  });
}

/** Limpia solo lo creado por H-310 para el learner e2e (si el cascade no lo hace). */
export async function cleanupH310ForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
  });
}
