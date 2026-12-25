import 'dotenv/config';
import pg from 'pg';
import { newFsrsCard } from '../../../src/lib/shared/fsrs/scheduling';

/**
 * Helpers H-305 (C-07: marcos/estructuras, noticing y chapter_finishes) para
 * los e2e. Copiar a `tests/e2e/helpers/h305-db.ts` en el worktree de H-305.
 *
 * - Catálogo C-07 importado (`content.lexical_items` kind='frame',
 *   `lexical_senses`, `frame_details`, `grammar_structures`,
 *   `grammar_patterns`).
 * - Ítems C-07 del learner (`learner.learner_items` con `sense_id` de marco o
 *   `structure_id`), `learner.chapter_finishes` (snapshot privado del dueño) y
 *   `learner.contexts`.
 * - Fixtures: marcar marcos de ola 1 como `produced_free` (RN-93) y mover
 *   fechas (`created_at`, `finished_at`) para probar 7 días / “mañana”.
 * - Limpieza: `chapter_finishes` no tiene FK cross-módulo → borrar por learner
 *   antes de `cleanupE2eAccounts`; el resto cae con el usuario/ítem. El texto
 *   de frase/contexto es privado (ADR-010): no se imprime en fallos; los
 *   pasajes/frases de prueba son sintéticos (`qah305…`).
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el e2e H-305');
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

export interface C07FrameCatalogRow {
  /** `content.lexical_items.id` (kind='frame'). */
  itemId: string;
  /** `content.lexical_senses.id` (acepción del marco). */
  senseId: string;
  /** C-07 id estable `fr-…`. */
  frameId: string;
  /** Texto canónico del marco (`lexical_items.lemma`); opción correcta de `frame_recognition`. */
  frame: string;
  functionId: string;
  functionOrder: number;
  wave: 1 | 2;
  seedOrder: number;
  detect: string | null;
  example: string;
  note: string | null;
  use: string[];
  register: string[];
}

export interface C07StructureCatalogRow {
  structureId: string;
  code: string;
  name: string;
  pattern: string;
  groupNo: number;
  seedOrder: number;
  layer: string | null;
  checkMode: string | null;
  detect: string | null;
  examples: string[];
  commonError: string | null;
  register: string[];
}

export interface C07Catalog {
  frames: C07FrameCatalogRow[];
  structures: C07StructureCatalogRow[];
  patternCount: number;
}

/** Catálogo C-07 tal como quedó importado en `content` (solo lectura). */
export async function fetchC07Catalog(): Promise<C07Catalog> {
  return withClient(async (client) => {
    const frames = await client.query<C07FrameCatalogRow>(
      `select i.id as "itemId", s.id as "senseId", fd.frame_id as "frameId",
              i.lemma as frame, fd.function as "functionId",
              fd.function_order as "functionOrder", fd.wave,
              fd.seed_order as "seedOrder", fd.detect, fd.example, fd.note,
              fd.use, fd.register
         from content.lexical_items i
         join content.lexical_senses s on s.lexical_item_id = i.id
         join content.frame_details fd on fd.sense_id = s.id
        where i.kind = 'frame'
        order by fd.function_order, fd.seed_order, fd.frame_id`,
    );
    const structures = await client.query<C07StructureCatalogRow>(
      `select id as "structureId", code, name, pattern, group_no as "groupNo",
              seed_order as "seedOrder", layer, check_mode as "checkMode",
              detect, examples, common_error as "commonError", register
         from content.grammar_structures
        order by group_no, seed_order, code`,
    );
    const patterns = await client.query<{ n: number }>('select count(*)::int as n from content.grammar_patterns');
    return {
      frames: frames.rows,
      structures: structures.rows,
      patternCount: patterns.rows[0]?.n ?? 0,
    };
  });
}

export interface C07ItemRow {
  id: string;
  senseId: string | null;
  structureId: string | null;
  masteryState: string;
  origin: string;
  captureId: string | null;
  advanceDays: string[];
  createdAt: string;
  updatedAt: string;
  receptiveFsrs: Record<string, unknown> | null;
  productiveFsrs: Record<string, unknown> | null;
  /** `fr-…` si es marco; null si es estructura. */
  frameId: string | null;
  functionId: string | null;
  functionOrder: number | null;
  wave: number | null;
  seedOrder: number | null;
  /** `GS.…` si es estructura; null si es marco. */
  code: string | null;
  groupNo: number | null;
}

/** Ítems C-07 (marcos y estructuras) del learner e2e. */
export async function fetchC07ItemsForEmail(email: string): Promise<C07ItemRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<C07ItemRow>(
      `select li.id, li.sense_id as "senseId", li.structure_id as "structureId",
              li.mastery_state as "masteryState", li.origin,
              li.capture_id as "captureId", li.advance_days as "advanceDays",
              li.created_at as "createdAt",
              li.updated_at as "updatedAt", li.receptive_fsrs as "receptiveFsrs",
              li.productive_fsrs as "productiveFsrs",
              fd.frame_id as "frameId", fd.function as "functionId",
              fd.function_order as "functionOrder", fd.wave,
              coalesce(fd.seed_order, gs.seed_order) as "seedOrder",
              gs.code, gs.group_no as "groupNo"
         from learner.learner_items li
         left join content.lexical_senses s on s.id = li.sense_id
         left join content.frame_details fd on fd.sense_id = s.id
         left join content.grammar_structures gs on gs.id = li.structure_id
        where li.learner_id = $1
          and (fd.frame_id is not null or gs.id is not null)
        order by li.created_at, li.id`,
      [userId],
    );
    return rows;
  });
}

export interface ChapterFinishRow {
  id: string;
  chapterId: string;
  finishedAt: string;
  frames: Array<Record<string, unknown>>;
}

/** Snapshots `learner.chapter_finishes` del learner e2e (privados del dueño). */
export async function fetchChapterFinishesForEmail(
  email: string,
  chapterId?: string,
): Promise<ChapterFinishRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<ChapterFinishRow>(
      `select id, chapter_id as "chapterId", finished_at as "finishedAt", frames
         from learner.chapter_finishes
        where learner_id = $1
          and ($2::uuid is null or chapter_id = $2::uuid)
        order by finished_at, id`,
      [userId, chapterId ?? null],
    );
    return rows;
  });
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

/**
 * Marca marcos (`frameId` `fr-…`) y/o estructuras (`code` `GS.…`) como
 * `produced_free` (RN-93: la ola 2 de la función se desbloquea cuando los 2
 * marcos de ola 1 están en `produced_free`/`transferred`). Si el ítem no
 * existía, lo crea `origin='core'` con una tarjeta FSRS válida copiada del
 * propio learner; si existía, conserva su tarjeta y añade la productiva.
 */
export async function markC07ProducedFree(
  email: string,
  targets: { frames?: string[]; structures?: string[] },
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    for (const frameId of targets.frames ?? []) {
      const { rows } = await client.query<{ senseId: string }>(
        `select fd.sense_id as "senseId"
           from content.frame_details fd
          where fd.frame_id = $1`,
        [frameId],
      );
      const senseId = rows[0]?.senseId;
      if (!senseId) throw new Error(`No existe el marco C-07 ${frameId}`);
      const card = await fsrsTemplate(client, userId);
      await client.query(
        `insert into learner.learner_items
           (id, learner_id, sense_id, structure_id, mastery_state, origin,
            receptive_fsrs, productive_fsrs, created_at, updated_at)
         values (gen_random_uuid(), $1, $2, null, 'produced_free', 'core', $3, $3, now(), now())
         on conflict (learner_id, sense_id) where sense_id is not null
         do update set mastery_state = 'produced_free',
                       receptive_fsrs = coalesce(learner_items.receptive_fsrs, excluded.receptive_fsrs),
                       productive_fsrs = coalesce(learner_items.productive_fsrs, excluded.productive_fsrs),
                       updated_at = now()`,
        [userId, senseId, JSON.stringify(card)],
      );
    }
    for (const code of targets.structures ?? []) {
      const { rows } = await client.query<{ structureId: string }>(
        'select id as "structureId" from content.grammar_structures where code = $1',
        [code],
      );
      const structureId = rows[0]?.structureId;
      if (!structureId) throw new Error(`No existe la estructura C-07 ${code}`);
      const card = await fsrsTemplate(client, userId);
      await client.query(
        `insert into learner.learner_items
           (id, learner_id, sense_id, structure_id, mastery_state, origin,
            receptive_fsrs, productive_fsrs, created_at, updated_at)
         values (gen_random_uuid(), $1, null, $2, 'produced_free', 'core', $3, $3, now(), now())
         on conflict (learner_id, structure_id) where structure_id is not null
         do update set mastery_state = 'produced_free',
                       receptive_fsrs = coalesce(learner_items.receptive_fsrs, excluded.receptive_fsrs),
                       productive_fsrs = coalesce(learner_items.productive_fsrs, excluded.productive_fsrs),
                       updated_at = now()`,
        [userId, structureId, JSON.stringify(card)],
      );
    }
  });
}

/**
 * Deja los ítems PHaVE/placement del learner como `recognized` con ambas
 * tarjetas vencidas muy lejos, para aislar la sesión de práctica C-07 (sin
 * repasos PHaVE ni FirstEncounter). No toca ítems C-07 (marcos/estructuras).
 */
export async function deferPracticeItemsForEmail(email: string): Promise<void> {
  const far = new Date(Date.now() + 10 * 24 * 3600_000).toISOString();
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const card = await fsrsTemplate(client, userId);
    await client.query(
      `update learner.learner_items li
          set mastery_state = 'recognized',
              advance_days = '{}'::date[],
              receptive_fsrs = jsonb_set(coalesce(li.receptive_fsrs, $2::jsonb), '{dueAt}', to_jsonb($3::text)),
              productive_fsrs = jsonb_set(coalesce(li.productive_fsrs, $2::jsonb), '{dueAt}', to_jsonb($3::text)),
              updated_at = now()
        where li.learner_id = $1
          and li.structure_id is null
          and not exists (
            select 1 from content.frame_details fd where fd.sense_id = li.sense_id
          )`,
      [userId, JSON.stringify(card), far],
    );
  });
}

/**
 * Siembra ítems C-07 `noticed` (marcos `fr-…` y/o estructuras `GS.…`) con
 * tarjeta receptiva (vencimiento lejano), sin productiva, `origin='core'`, y
 * `created_at` indicado (por defecto ayer: entran como nuevos hoy dentro de
 * RN-01). No crea contextos (la cola/turno C-07 no los necesita).
 */
export async function seedC07Noticed(
  email: string,
  targets: { frames?: string[]; structures?: string[]; createdAt?: string },
): Promise<void> {
  const createdAt = targets.createdAt ?? new Date(Date.now() - 24 * 3600_000).toISOString();
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    // Tarjeta NUEVA (reps=0, due ahora): el ítem `noticed` de C-07 se sirve
    // como nuevo (RN-01/newItems), no como repaso (la cola excluye c07New);
    // `getPracticeActivity` exige `dueTracks` receptiva para el turno MC.
    const fresh = await newFsrsCard(new Date(), { enableFuzz: false, cardId: 'h305-noticed' });
    const card = { ...fresh, dueAt: new Date().toISOString() };
    for (const frameId of targets.frames ?? []) {
      const { rows } = await client.query<{ senseId: string }>(
        'select fd.sense_id as "senseId" from content.frame_details fd where fd.frame_id = $1',
        [frameId],
      );
      const senseId = rows[0]?.senseId;
      if (!senseId) throw new Error(`No existe el marco C-07 ${frameId}`);
      await client.query(
        `insert into learner.learner_items
           (id, learner_id, sense_id, structure_id, mastery_state, origin,
            receptive_fsrs, productive_fsrs, created_at, updated_at)
         values (gen_random_uuid(), $1, $2, null, 'noticed', 'core', $3, null, $4::timestamptz, now())
         on conflict (learner_id, sense_id) where sense_id is not null
         do update set mastery_state = 'noticed',
                       productive_fsrs = null,
                       receptive_fsrs = excluded.receptive_fsrs,
                       created_at = excluded.created_at,
                       updated_at = now()`,
        [userId, senseId, JSON.stringify(card), createdAt],
      );
    }
    for (const code of targets.structures ?? []) {
      const { rows } = await client.query<{ structureId: string }>(
        'select id as "structureId" from content.grammar_structures where code = $1',
        [code],
      );
      const structureId = rows[0]?.structureId;
      if (!structureId) throw new Error(`No existe la estructura C-07 ${code}`);
      await client.query(
        `insert into learner.learner_items
           (id, learner_id, sense_id, structure_id, mastery_state, origin,
            receptive_fsrs, productive_fsrs, created_at, updated_at)
         values (gen_random_uuid(), $1, null, $2, 'noticed', 'core', $3, null, $4::timestamptz, now())
         on conflict (learner_id, structure_id) where structure_id is not null
         do update set mastery_state = 'noticed',
                       productive_fsrs = null,
                       receptive_fsrs = excluded.receptive_fsrs,
                       created_at = excluded.created_at,
                       updated_at = now()`,
        [userId, structureId, JSON.stringify(card), createdAt],
      );
    }
  });
}

/** Mueve `created_at` de ítems C-07 (p. ej. 8 días atrás para el fallback). */
export async function setC07CreatedAt(email: string, itemIds: string[], iso: string): Promise<void> {
  if (itemIds.length === 0) return;
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `update learner.learner_items
          set created_at = $3::timestamptz
        where learner_id = $1 and id = any($2::uuid[])`,
      [userId, itemIds, iso],
    );
  });
}

/** Mueve `chapter_finishes.finished_at` (p. ej. ayer/8 días atrás). */
export async function setChapterFinishedAt(
  email: string,
  chapterId: string,
  iso: string,
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `update learner.chapter_finishes
          set finished_at = $3::timestamptz
        where learner_id = $1 and chapter_id = $2::uuid`,
      [userId, chapterId, iso],
    );
  });
}

/**
 * Limpia `chapter_finishes` del learner (sin FK cross-módulo). Llamar antes
 * de `cleanupE2eAccounts`; el resto (ítems/contextos) cae con el usuario.
 */
export async function cleanupChapterFinishesForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from learner.chapter_finishes where learner_id = $1', [userId]);
  });
}
