import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers H-304 (c1; la app e2e usa `DATABASE_URL`):
 * - `fetchCaptureCard(senseId)`: fila de `content.encounter_cards` de una
 *   acepción runtime (ficha generada `ai`/`unreviewed`; sin frase del libro).
 * - `deleteCaptureCards(senseIds)`: limpia las fichas creadas por el test
 *   (antes de borrar runtime lexical/senses).
 * - `fetchFirstEncounterPendingForEmail`: filas de
 *   `learner.first_encounter_pending` (0020: `learner_item_id`, `attempt_id`,
 *   `pending_for`, `created_at`), sin `new_day`.
 * - `setPendingFor` / `deletePendingFor`: simular “mañana” (pending_for) o
 *   limpiar; la promoción la hace la app al cargar práctica/cola con cupo.
 * - `fetchCaptureItemDetail`: `learner_items` del dueño para una acepción
 *   (estado, FSRS receptiva/productiva, capture_id, timestamps).
 * - `fetchAttemptsForSense`: intentos `first_encounter` (u otros) del dueño
 *   para una acepción (familia, result, response, occurred_at).
 * - `localDay(offsetDays)`: fecha local `YYYY-MM-DD` (mismo criterio que la app
 *   para `pending_for`); `nextLocalDay()`.
 *
 * La auditoría `content.encounter_reported` se lee con `fetchEncounterAudit`
 * de `helpers/encounter-db.ts`; los contextos/ítems/capturas con `triage-db`.
 */

function dbUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h304-db');
  return url;
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: dbUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export type CaptureCardDb = {
  senseId: string;
  form: string;
  ipa: string | null;
  definition: string;
  exampleOtherRegister: string | null;
  partners: string[];
  family: string[];
  metaphor: string | null;
  nowYou: Record<string, unknown> | null;
  source: string;
  status: string;
  contentVersion: string;
  exampleContext: string | null;
  imageKey: string | null;
  audioKey: string | null;
  usagePct: number | null;
};

/** Ficha compartida de una acepción runtime (null si no existe / no es de captura). */
export async function fetchCaptureCard(senseId: string): Promise<CaptureCardDb | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      sense_id: string;
      form: string;
      ipa: string | null;
      definition: string;
      example_other_register: string | null;
      partners: string[] | null;
      family: string[] | null;
      metaphor: string | null;
      now_you: Record<string, unknown> | null;
      source: string;
      status: string;
      content_version: string;
      image_key: string | null;
      audio_key: string | null;
    }>(
      // `encounter_cards` no tiene `example_context` ni `usage_pct`: la frase
      // del libro nunca se guarda en la ficha compartida (H-304 §6.1).
      `select sense_id, form, ipa, definition, example_other_register, partners,
              family, metaphor, now_you, source, status, content_version,
              image_key, audio_key
         from content.encounter_cards
        where sense_id = $1`,
      [senseId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      senseId: row.sense_id,
      form: row.form,
      ipa: row.ipa,
      definition: row.definition,
      exampleOtherRegister: row.example_other_register,
      partners: Array.isArray(row.partners) ? row.partners : [],
      family: Array.isArray(row.family) ? row.family : [],
      metaphor: row.metaphor,
      nowYou: row.now_you,
      source: row.source,
      status: row.status,
      contentVersion: row.content_version,
      exampleContext: null,
      imageKey: row.image_key,
      audioKey: row.audio_key,
      usagePct: null,
    };
  });
}

/** Borra las fichas compartidas creadas por el test (limpieza previa al runtime). */
export async function deleteCaptureCards(senseIds: string[]): Promise<void> {
  if (senseIds.length === 0) return;
  await withClient(async (client) => {
    await client.query('delete from content.encounter_cards where sense_id = any($1::uuid[])', [
      senseIds,
    ]);
  });
}

export interface FirstEncounterPendingRow {
  learnerItemId: string;
  attemptId: string;
  pendingFor: string;
  createdAt: string;
}

/** Filas `first_encounter_pending` del learner (0020). */
export async function fetchFirstEncounterPendingForEmail(
  email: string,
): Promise<FirstEncounterPendingRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      learner_item_id: string;
      attempt_id: string;
      pending_for: string;
      created_at: string;
    }>(
      `select p.learner_item_id, p.attempt_id, p.pending_for::text as pending_for, p.created_at
         from learner.first_encounter_pending p
         join identity.users u on u.id = p.learner_id
        where lower(u.email) = lower($1)
        order by p.created_at, p.learner_item_id`,
      [email],
    );
    return rows.map((row) => ({
      learnerItemId: row.learner_item_id,
      attemptId: row.attempt_id,
      pendingFor: row.pending_for,
      createdAt: row.created_at,
    }));
  });
}

/** Cambia `pending_for` (simular mañana/ayer sin depender del reloj de pared). */
export async function setPendingFor(
  email: string,
  learnerItemId: string,
  pendingFor: string,
): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);
    const result = await client.query(
      `update learner.first_encounter_pending
          set pending_for = $1
        where learner_id = $2 and learner_item_id = $3`,
      [pendingFor, userId, learnerItemId],
    );
    if (result.rowCount === 0) {
      throw new Error(`Sin fila first_encounter_pending para ${learnerItemId} de ${email}`);
    }
  });
}

export async function deletePendingFor(email: string, learnerItemId: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query(
      'delete from learner.first_encounter_pending where learner_id = $1 and learner_item_id = $2',
      [userId, learnerItemId],
    );
  });
}

export interface CaptureItemDetail {
  id: string;
  senseId: string | null;
  masteryState: string;
  origin: string;
  captureId: string | null;
  createdAt: string;
  updatedAt: string;
  receptiveFsrs: Record<string, unknown> | null;
  productiveFsrs: Record<string, unknown> | null;
}

/** Ítem(s) del dueño para una acepción (y su FSRS/estado/captura). */
export async function fetchCaptureItemDetail(
  email: string,
  senseId: string,
): Promise<CaptureItemDetail[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      sense_id: string | null;
      mastery_state: string;
      origin: string;
      capture_id: string | null;
      created_at: string;
      updated_at: string;
      receptive_fsrs: Record<string, unknown> | null;
      productive_fsrs: Record<string, unknown> | null;
    }>(
      `select li.id, li.sense_id, li.mastery_state, li.origin, li.capture_id,
              li.created_at, li.updated_at, li.receptive_fsrs, li.productive_fsrs
         from learner.learner_items li
         join identity.users u on u.id = li.learner_id
        where lower(u.email) = lower($1) and li.sense_id = $2
        order by li.created_at, li.id`,
      [email, senseId],
    );
    return rows.map((row) => ({
      id: row.id,
      senseId: row.sense_id,
      masteryState: row.mastery_state,
      origin: row.origin,
      captureId: row.capture_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      receptiveFsrs: row.receptive_fsrs,
      productiveFsrs: row.productive_fsrs,
    }));
  });
}

export interface AttemptRow {
  id: string;
  activityType: string;
  family: string | null;
  result: Record<string, unknown> | null;
  response: Record<string, unknown> | null;
  occurredAt: string;
}

/** Intentos del dueño ligados a una acepción (p. ej. `first_encounter`). */
export async function fetchAttemptsForSense(email: string, senseId: string): Promise<AttemptRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      activity_type: string;
      family: string | null;
      result: Record<string, unknown> | null;
      response: Record<string, unknown> | null;
      occurred_at: string;
    }>(
      `select a.id, a.activity_type, a.family, a.result, a.response, a.occurred_at
         from learner.attempts a
         join learner.learner_items li on li.id = a.learner_item_id
         join identity.users u on u.id = a.learner_id
        where lower(u.email) = lower($1) and li.sense_id = $2
        order by a.occurred_at, a.id`,
      [email, senseId],
    );
    return rows.map((row) => ({
      id: row.id,
      activityType: row.activity_type,
      family: row.family,
      result: row.result,
      response: row.response,
      occurredAt: row.occurred_at,
    }));
  });
}

// --- Fixtures H-304 ---------------------------------------------------------

export interface SeededCapture {
  captureId: string;
  senseId: string;
  lexicalItemId: string;
  learnerItemId: string;
  bookId: string;
  chapterId: string;
  token: string;
  sentence: string;
  definition: string;
  bookTitle: string;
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

/**
 * Crea una captura `high_value` no-PHaVE con acepción runtime, ítem `captured`
 * y contexto `book` (`source=captureId`), equivalente al alta H-303 pero sin
 * pasar por el Reader. Libro/capítulo propios del test (título único, privado)
 * para la comprobación del validador “sin título del libro”. No usa ítems/claves
 * del banco.
 */
export async function seedHighValueCaptureRuntime(
  email: string,
  options: {
    token: string;
    sentence: string;
    definition?: string;
    bookTitle?: string;
    pos?: string;
  },
): Promise<SeededCapture> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const captureId = crypto.randomUUID();
    const lexicalItemId = crypto.randomUUID();
    const senseId = crypto.randomUUID();
    const learnerItemId = crypto.randomUUID();
    const contextId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const chapterId = crypto.randomUUID();
    const token = options.token;
    const sentence = options.sentence;
    const definition = options.definition ?? 'unwilling and hesitant to do something';
    const bookTitle = options.bookTitle ?? `H-304 fixture book ${token}`;
    await client.query(
      `insert into content.books (id, learner_id, title, server_seq)
       values ($1, $2, $3, nextval('sync.server_seq'))`,
      [bookId, userId, bookTitle],
    );
    await client.query(
      `insert into content.chapters (id, book_id, learner_id, number, title, server_seq)
       values ($1, $2, $3, 1, 'H-304 fixture chapter', nextval('sync.server_seq'))`,
      [chapterId, bookId, userId],
    );
    await client.query(
      `insert into content.lexical_items (id, lemma, kind, pos, origin)
       values ($1, $2, 'word', $3, 'capture')`,
      [lexicalItemId, token, options.pos ?? 'a'],
    );
    await client.query(
      `insert into content.lexical_senses (id, lexical_item_id, definition)
       values ($1, $2, $3)`,
      [senseId, lexicalItemId, definition],
    );
    await client.query(
      `insert into learner.learner_items
         (id, learner_id, sense_id, structure_id, mastery_state, origin, capture_id,
          receptive_fsrs, productive_fsrs, created_at, updated_at)
       values ($1, $2, $3, null, 'captured', 'capture', $4, null, null, now(), now())`,
      [learnerItemId, userId, senseId, captureId],
    );
    await client.query(
      `insert into content.captures
         (id, learner_id, chapter_id, selection, sentence, channel, lemma,
          triage_suggested, triage_final, triage_rules_version, triage_reason,
          sense_id, learner_item_id, status, created_at, server_seq)
       values ($1, $2, $3, $4, $5, 'manual', $4,
               'high_value', 'high_value', 'triage-v1', 'common_exam',
               $6, $7, 'resolved', now(), nextval('sync.server_seq'))`,
      [captureId, userId, chapterId, token, sentence, senseId, learnerItemId],
    );
    await client.query(
      `insert into learner.contexts
         (id, learner_id, learner_item_id, kind, text, source, created_at, server_seq)
       values ($1, $2, $3, 'book', $4, $5, now(), nextval('sync.server_seq'))`,
      [contextId, userId, learnerItemId, sentence, captureId],
    );
    return {
      captureId,
      senseId,
      lexicalItemId,
      learnerItemId,
      bookId,
      chapterId,
      token,
      sentence,
      definition,
      bookTitle,
    };
  });
}

/**
 * Captura `high_value` de otro learner para la MISMA acepción runtime (ficha
 * compartida): ítem `captured` propio con su frase/contexto `book` propio.
 */
export async function seedSameSenseCapture(
  email: string,
  options: { senseId: string; token: string; sentence: string; bookTitle?: string },
): Promise<{ captureId: string; learnerItemId: string; bookId: string; chapterId: string }> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const captureId = crypto.randomUUID();
    const learnerItemId = crypto.randomUUID();
    const contextId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const chapterId = crypto.randomUUID();
    const bookTitle = options.bookTitle ?? `H-304 fixture book B ${options.token}`;
    await client.query(
      `insert into content.books (id, learner_id, title, server_seq)
       values ($1, $2, $3, nextval('sync.server_seq'))`,
      [bookId, userId, bookTitle],
    );
    await client.query(
      `insert into content.chapters (id, book_id, learner_id, number, title, server_seq)
       values ($1, $2, $3, 1, 'H-304 fixture chapter', nextval('sync.server_seq'))`,
      [chapterId, bookId, userId],
    );
    await client.query(
      `insert into learner.learner_items
         (id, learner_id, sense_id, structure_id, mastery_state, origin, capture_id,
          receptive_fsrs, productive_fsrs, created_at, updated_at)
       values ($1, $2, $3, null, 'captured', 'capture', $4, null, null, now(), now())`,
      [learnerItemId, userId, options.senseId, captureId],
    );
    await client.query(
      `insert into content.captures
         (id, learner_id, chapter_id, selection, sentence, channel, lemma,
          triage_suggested, triage_final, triage_rules_version, triage_reason,
          sense_id, learner_item_id, status, created_at, server_seq)
       values ($1, $2, $3, $4, $5, 'manual', $4,
               'high_value', 'high_value', 'triage-v1', 'common_exam',
               $6, $7, 'resolved', now(), nextval('sync.server_seq'))`,
      [captureId, userId, chapterId, options.token, options.sentence, options.senseId, learnerItemId],
    );
    await client.query(
      `insert into learner.contexts
         (id, learner_id, learner_item_id, kind, text, source, created_at, server_seq)
       values ($1, $2, $3, 'book', $4, $5, now(), nextval('sync.server_seq'))`,
      [contextId, userId, learnerItemId, options.sentence, captureId],
    );
    return { captureId, learnerItemId, bookId, chapterId };
  });
}

/** C7: borra los ítems C-07 (`frame`/`structure`) del learner (fixtures RN-01). */
export async function deleteC07ItemsForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `delete from learner.learner_items li
        where li.learner_id = $1
          and (
            li.structure_id is not null
            or li.sense_id in (select fd.sense_id from content.frame_details fd)
          )`,
      [userId],
    );
  });
}

/**
 * Limpia la auditoría `content.encounter_reported` de un actor e2e (sin FK a
 * users; llamar ANTES de `cleanupE2eAccounts`).
 */
export async function cleanupEncounterAuditForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const actorId = rows[0]?.id;
    if (!actorId) return;
    await client.query(
      `delete from public.audit_log
        where actor_id = $1 and action = 'content.encounter_reported'`,
      [actorId],
    );
  });
}

/**
 * Limpia los datos del learner H-304 (contextos, pending, intentos, ítems,
 * capturas y libros/capítulos propios). Llamar antes de `cleanupE2eAccounts`.
 */
export async function cleanupH304LearnerData(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from learner.contexts where learner_id = $1', [userId]);
    await client.query('delete from learner.first_encounter_pending where learner_id = $1', [userId]);
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
    await client.query('delete from content.books where learner_id = $1', [userId]);
  });
}

/** Limpia libros/capturas propios del test (tras eliminar cuentas/ítems). */
export async function cleanupH304Books(bookIds: string[]): Promise<void> {
  if (bookIds.length === 0) return;
  await withClient(async (client) => {
    await client.query(
      `delete from content.captures
        where chapter_id in (select id from content.chapters where book_id = any($1::uuid[]))`,
      [bookIds],
    );
    await client.query('delete from content.books where id = any($1::uuid[])', [bookIds]);
  });
}

/** Fecha local `YYYY-MM-DD` (mismo criterio que la app para `pending_for`). */
export function localDay(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function nextLocalDay(): string {
  return localDay(1);
}
