import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers H-303 (triage/capturas/contextos) para los e2e. Copiar a
 * `tests/e2e/helpers/triage-db.ts` en el worktree de H-303.
 *
 * - Lee `content.captures` (triage*), `learner.contexts`, `learner.learner_items`
 *   y `content.lexical_items`/`lexical_senses` runtime del learner e2e.
 * - Fixtures: estimaciones de Reading (<180 / sin estimaciones) para la regla 4
 *   C1+, y 15/16 capturas confirmadas `high_value` para RN-14.
 * - Limpieza: los `lexical_items`/`lexical_senses` runtime (`origin='capture'`)
 *   NO cuelgan del usuario; hay que borrarlos explícitamente al terminar.
 * - El texto de frase/contexto es privado (ADR-010): no se imprime en fallos;
 *   los pasajes/frases de prueba son sintéticos (`qah303…`).
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el triage e2e');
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

export interface ContextRow {
  id: string;
  learnerItemId: string;
  kind: 'authentic' | 'personal' | 'book';
  /** Frase privada recortada ≤400 (no imprimir en fallos). */
  text: string;
  source: string | null;
  createdAt: string;
  serverSeq: number;
}

export async function fetchContextsForEmail(email: string): Promise<ContextRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<ContextRow>(
      `select id, learner_item_id as "learnerItemId", kind, text, source,
              created_at as "createdAt", server_seq::int as "serverSeq"
         from learner.contexts
        where learner_id = $1
        order by server_seq`,
      [userId],
    );
    return rows;
  });
}

export interface LearnerItemRow {
  id: string;
  senseId: string | null;
  masteryState: string;
  origin: string;
  captureId: string | null;
  createdAt: string;
}

export async function fetchLearnerItemsForEmail(email: string): Promise<LearnerItemRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<LearnerItemRow>(
      `select id, sense_id as "senseId", mastery_state as "masteryState", origin,
              capture_id as "captureId", created_at as "createdAt"
         from learner.learner_items
        where learner_id = $1
        order by created_at, id`,
      [userId],
    );
    return rows;
  });
}

/**
 * Ítems creados por capturas (`origin='capture'`); excluye los de la evaluación
 * inicial (`origin='placement'`) que `completeBlock1ToToday` ya siembra.
 */
export async function fetchCaptureItemsForEmail(email: string): Promise<LearnerItemRow[]> {
  const items = await fetchLearnerItemsForEmail(email);
  return items.filter((item) => item.origin === 'capture');
}

export interface RuntimeLexicalRow {
  id: string;
  lemma: string;
  kind: string;
  pos: string | null;
  origin: string;
  senseId: string | null;
  definition: string | null;
}

/** `content.lexical_items`/`lexical_senses` runtime (`origin='capture'`) por lema. */
export async function fetchRuntimeLexical(
  lemma: string,
  kind?: 'word' | 'chunk',
): Promise<RuntimeLexicalRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<RuntimeLexicalRow>(
      `select i.id, i.lemma, i.kind, i.pos, i.origin, s.id as "senseId", s.definition
         from content.lexical_items i
         left join content.lexical_senses s on s.lexical_item_id = i.id
        where i.lemma = $1 and i.origin = 'capture'
          and ($2::text is null or i.kind = $2)
        order by i.id, s.id`,
      [lemma, kind ?? null],
    );
    return rows;
  });
}

/**
 * Limpia los `lexical_items`/`lexical_senses` runtime creados por un capture
 * confirmado high_value no-PHaVE. Llamar DESPUÉS de `cleanupE2eAccounts`
 * (que borra capturas/ítems/contextos/usuarios); si quedara alguna captura o
 * ítem de un test que referencia el sentido, se limpia aquí para no romper FKs.
 */
export async function cleanupRuntimeLexical(lemmas: string[]): Promise<void> {
  if (lemmas.length === 0) return;
  await withClient(async (client) => {
    await client.query('begin');
    try {
      const { rows } = await client.query<{ id: string }>(
        `select id from content.lexical_items where lemma = any($1::text[]) and origin = 'capture'`,
        [lemmas],
      );
      const itemIds = rows.map((row) => row.id);
      if (itemIds.length > 0) {
        const senses = await client.query<{ id: string }>(
          'select id from content.lexical_senses where lexical_item_id = any($1::uuid[])',
          [itemIds],
        );
        const senseIds = senses.rows.map((row) => row.id);
        if (senseIds.length > 0) {
          await client.query('delete from content.captures where sense_id = any($1::uuid[])', [
            senseIds,
          ]);
          // Solo ítems de e2e ya borrados por cascade de users; por seguridad,
          // elimina ítems huérfanos creados por estas capturas.
          await client.query('delete from learner.learner_items where sense_id = any($1::uuid[])', [
            senseIds,
          ]);
          await client.query('delete from content.lexical_senses where id = any($1::uuid[])', [
            senseIds,
          ]);
        }
        await client.query('delete from content.lexical_items where id = any($1::uuid[])', [
          itemIds,
        ]);
      }
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  });
}

/**
 * Fuerza la estimación vigente de Reading a una media concreta (p. ej. 170 →
 * no C1+ en la regla 4) o la elimina (`mean = null` → sin estimación de
 * Reading). Actualiza las filas existentes del learner e2e (no crea históricos);
 * `getEstimates` toma la última por `computed_at`, así que se actualizan todas
 * las de `reading` para que no gane una anterior.
 */
export async function setReadingEstimate(email: string, mean: number | null): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    if (mean === null) {
      await client.query(
        "delete from assessment.estimates where learner_id = $1 and skill = 'reading'",
        [userId],
      );
      return;
    }
    await client.query(
      `update assessment.estimates
          set mean = $2, lo = least(lo, $2), hi = greatest(hi, $2), computed_at = now()
        where learner_id = $1 and skill = 'reading'`,
      [userId, mean],
    );
  });
}

export async function deleteAllEstimates(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query('delete from assessment.estimates where learner_id = $1', [userId]);
  });
}

/**
 * Siembra `count` capturas confirmadas `high_value` en el capítulo para RN-14
 * (solo cuentan las `triage_final='high_value'`; no necesitan ítem/contexto
 * para el contador). Selecciones sintéticas `qah303seed…`.
 */
export async function seedConfirmedHighValueCaptures(
  email: string,
  chapterId: string,
  count: number,
): Promise<string[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const id = crypto.randomUUID();
      ids.push(id);
      await client.query(
        `insert into content.captures
           (id, learner_id, chapter_id, selection, sentence, channel, lemma, zipf,
            triage_suggested, triage_final, triage_rules_version, triage_reason,
            status, created_at)
         values ($1, $2, $3, $4, null, 'manual', $4, null,
                 'high_value', 'high_value', 'triage-v1', 'common_exam',
                 'triaged', now())`,
        [id, userId, chapterId, `qah303seed${index + 1}`],
      );
    }
    return ids;
  });
}

/** Cuenta capturas confirmadas high_value del capítulo (para aserciones BD). */
export async function countConfirmedHighValue(
  email: string,
  chapterId: string,
): Promise<number> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from content.captures
        where learner_id = $1 and chapter_id = $2 and triage_final = 'high_value'`,
      [userId, chapterId],
    );
    return rows[0]?.n ?? 0;
  });
}
