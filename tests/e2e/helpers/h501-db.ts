import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * Helpers de BD para H-501 (preguntas del capítulo; lectura-escritura.md §3,
 * CU-32/CU-42, RN-16/RN-17/RN-88).
 *
 * En local solo se usa con `DATABASE_URL=c1_test`; en CI se permite la BD
 * efímera `c1` del job e2e (nunca se toca la `c1` real de Pablo).
 * Crea libros/capítulos privados 100% sintéticos, marca el capítulo terminado
 * (`learner.chapter_finishes`) y lee/limpia `learner.comprehension_sets`,
 * `learner.comprehension_answers` y los `learner.attempts` de H-501.
 * No imprime pasajes, claves ni ítems.
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el e2e de H-501');
  return url;
}

/** H-501 solo puede ejecutarse contra una BD de test; c1 está prohibida. */
export function assertH501TestDb(): void {
  const url = new URL(databaseUrl());
  const db = url.pathname.replace(/^\//, '');
  const ci = Boolean(process.env.CI);
  if (!db) throw new Error('DATABASE_URL de H-501 sin nombre de BD');
  // En local, solo bases de test (Pablo usa 5173/c1): c1_test y las copias de
  // la entrega (`c1_nota_*`, p. ej. c1_nota_readertests); c1 sigue prohibida.
  // En CI se permite c1: es la BD efímera del job e2e.
  if (!ci && db !== 'c1_test' && !db.startsWith('c1_nota_')) {
    throw new Error(
      'H-501 e2e en local debe usar DATABASE_URL=c1_test o c1_nota_*; c1 está prohibida',
    );
  }
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  assertH501TestDb();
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
    [email]
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No existe el usuario e2e ${email}`);
  return id;
}

export type H501Marker = 'H501_DISCARD_ONCE' | 'H501_ALWAYS_DISCARD' | 'H501_FAIL';

const BASE_SENTENCES = [
  'Mara reads the note by the window and thinks about the plan for the week.',
  'The group meets after lunch to talk about the route and the changing weather.',
  'A neighbour brings a map and marks the bridge that closed after the storm.',
  'They decide to leave early and check the old road before the light fades.',
  'At the corner shop the owner says the path by the river is dry and quiet.',
  'Later they compare the two routes and choose the one with the better view.',
  'The walk takes longer than expected, but everyone agrees it was worth the wait.'
];

/**
 * Pasaje sintético (inglés de prueba, sin texto de ningún libro):
 * - normal: 4 párrafos y < 1200 palabras (sin reorder);
 * - `long`: 5 párrafos y >= 1200 palabras (reorder de Reading Part 7).
 * El marcador fake se incluye como frase separada del primer párrafo.
 */
export function makeH501Passage(
  options: { marker?: H501Marker; long?: boolean; token?: string } = {}
): string {
  const token = options.token ?? 'H501SYN';
  const paragraphCount = options.long ? 5 : 4;
  // Normal: ~4x70 = 280 palabras; largo: 5x260 = 1300 palabras (>=1200).
  const targetWords = options.long ? 260 : 70;
  const paragraphs: string[] = [];
  for (let paragraph = 0; paragraph < paragraphCount; paragraph += 1) {
    const parts = [`${token} passage paragraph ${paragraph + 1}.`];
    let words = parts.join(' ').trim().split(/\s+/).length;
    let sentence = 0;
    while (words < targetWords) {
      const next = BASE_SENTENCES[(paragraph * 3 + sentence) % BASE_SENTENCES.length]!;
      parts.push(next);
      words += next.trim().split(/\s+/).length;
      sentence += 1;
    }
    if (paragraph === 0 && options.marker) parts.push(options.marker);
    paragraphs.push(parts.join(' '));
  }
  return paragraphs.join('\n\n');
}

export function h501WordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export interface H501ChapterFixture {
  bookId: string;
  chapterId: string;
  bookTitle: string;
  chapterTitle: string;
  passage: string;
}

/**
 * Crea el aprendiz e2e directamente en BD (usuario verificado + rol learner),
 * sin pasar por placement/bloque 1 (H-501 no depende de H-233). El correo ya
 * tiene una invitación pendiente creada por `createInvitedAccount`; el login
 * sigue siendo por magic link real (Mailpit).
 */
export async function createH501Learner(email: string): Promise<string> {
  return withClient(async (client) => {
    const existing = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email]
    );
    if (existing.rows[0]?.id) return existing.rows[0].id;
    const userId = randomUUID();
    await client.query(
      `insert into identity.users (id, email, email_verified, display_name, status, created_at)
       values ($1, $2, now(), 'H-501 Learner', 'active', now())`,
      [userId, email.toLowerCase()]
    );
    await client.query(
      `insert into identity.user_roles (user_id, role, granted_at)
       values ($1, 'learner', now())`,
      [userId]
    );
    return userId;
  });
}

/** Concede `llm_transfer` en BD (mismo efecto que el flujo /consent/llm). */
export async function seedH501LlmConsent(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ id: string }>(
      `select id from identity.consents
        where user_id = $1 and kind = 'llm_transfer' and revoked_at is null
        limit 1`,
      [userId]
    );
    if (rows[0]?.id) return;
    await client.query(
      `insert into identity.consents
         (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
       values ($1, $2, 'llm_transfer', null, 'h501-e2e', now(), null)`,
      [randomUUID(), userId]
    );
  });
}

/** Libro + capítulo privado del learner e2e y `chapter_finishes` (terminado). */
export async function seedH501Chapter(
  email: string,
  options: { passage: string; bookTitle?: string; chapterTitle?: string } 
): Promise<H501ChapterFixture> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const bookId = randomUUID();
    const chapterId = randomUUID();
    const bookTitle = options.bookTitle ?? 'H-501 synthetic reading';
    const chapterTitle = options.chapterTitle ?? 'H-501 synthetic chapter';
    await client.query(
      `insert into content.books (id, learner_id, title, server_seq)
       values ($1, $2, $3, nextval('sync.server_seq'))`,
      [bookId, userId, bookTitle]
    );
    await client.query(
      `insert into content.chapters
         (id, book_id, learner_id, number, title, passage, server_seq)
       values ($1, $2, $3, 1, $4, $5, nextval('sync.server_seq'))`,
      [chapterId, bookId, userId, chapterTitle, options.passage]
    );
    await client.query(
      `insert into learner.chapter_finishes (id, learner_id, chapter_id, finished_at, frames)
       values ($1, $2, $3, now(), '[]'::jsonb)`,
      [randomUUID(), userId, chapterId]
    );
    return { bookId, chapterId, bookTitle, chapterTitle, passage: options.passage };
  });
}

export interface H501SetRow {
  id: string;
  learnerId: string;
  chapterId: string;
  status: 'ready' | 'failed';
  questions: unknown[];
  discarded: unknown[];
  generationAttempts: number;
  failureCode: string | null;
  createdAt: string;
  updatedAt: string;
  passageHash: string;
}

export async function fetchH501Sets(email: string): Promise<H501SetRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      learner_id: string;
      chapter_id: string;
      status: 'ready' | 'failed';
      questions: unknown;
      discarded: unknown;
      generation_attempts: number;
      failure_code: string | null;
      created_at: Date;
      updated_at: Date;
      passage_hash: string;
    }>(
      `select id, learner_id, chapter_id, status, questions, discarded,
              generation_attempts, failure_code, created_at, updated_at, passage_hash
         from learner.comprehension_sets
        where learner_id = $1
        order by created_at, id`,
      [userId]
    );
    return rows.map((row) => ({
      id: row.id,
      learnerId: row.learner_id,
      chapterId: row.chapter_id,
      status: row.status,
      questions: Array.isArray(row.questions) ? row.questions : [],
      discarded: Array.isArray(row.discarded) ? row.discarded : [],
      generationAttempts: row.generation_attempts,
      failureCode: row.failure_code,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      passageHash: row.passage_hash
    }));
  });
}

export interface H501Question {
  index: number;
  type: string;
  stem: string;
  options?: string[] | null;
  paragraphs?: Array<{ id?: string; text?: string } | string> | null;
  answer_key?: unknown;
  answerKey?: unknown;
  correct_order?: unknown;
  correctOrder?: unknown;
  evidence?: unknown;
  [key: string]: unknown;
}

/** Normaliza una pregunta guardada en `comprehension_sets.questions`. */
export function questionAt(set: H501SetRow, index: number): H501Question {
  const raw = set.questions[index];
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    ...record,
    index,
    type: typeof record.type === 'string' ? record.type : '',
    stem: typeof record.stem === 'string' ? record.stem : ''
  } as H501Question;
}

/** Clave/orden guardado en una pregunta (string A–D, texto o ids de párrafo). */
export function answerKeyOf(question: H501Question): string {
  const raw = question.answerKey ?? question.answer_key;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function questionsOfType(set: H501SetRow, type: string): H501Question[] {
  return set.questions.map((_, index) => questionAt(set, index)).filter((q) => q.type === type);
}

export interface H501AttemptRow {
  attemptId: string;
  answerId: string;
  questionIndex: number;
  questionType: string;
  examPart: string;
  family: string | null;
  activityType: string;
  track: string | null;
  subskillCodes: string[];
  examItemId: string | null;
  verdict: string;
  answer: unknown;
  evidence: unknown;
  explanation: string;
  followUp: string | null;
  counterpoint: string | null;
  correctOrder: unknown;
  answeredAt: string;
}

/**
 * Attempts de H-501 del learner: una fila por `comprehension_answers` unida a
 * su `learner.attempts` (ExamTarget: exam_part/subskill_codes) y al tipo de la
 * pregunta de su set (inference/literal/critical/reorder).
 */
export async function fetchH501Attempts(email: string): Promise<H501AttemptRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      attempt_id: string;
      answer_id: string;
      question_index: number;
      exam_part: string;
      family: string | null;
      activity_type: string;
      track: string | null;
      subskill_codes: string[];
      exam_item_id: string | null;
      verdict: string;
      answer: unknown;
      evidence: unknown;
      explanation: string;
      follow_up: string | null;
      counterpoint: string | null;
      correct_order: unknown;
      answered_at: Date;
      questions: unknown;
    }>(
      `select ca.attempt_id, ca.set_id as answer_id, ca.question_index,
              a.exam_part, a.family, a.activity_type, a.track, a.subskill_codes,
              a.exam_item_id, ca.verdict, ca.answer, ca.evidence, ca.explanation,
              ca.follow_up, ca.counterpoint, ca.correct_order, ca.answered_at,
              s.questions
         from learner.comprehension_answers ca
         join learner.comprehension_sets s on s.id = ca.set_id
         join learner.attempts a on a.id = ca.attempt_id
        where s.learner_id = $1
        order by ca.question_index, ca.answered_at`,
      [userId]
    );
    return rows.map((row) => {
      const questions = Array.isArray(row.questions) ? row.questions : [];
      const question = questions[row.question_index] as { type?: string } | undefined;
      return {
        attemptId: row.attempt_id,
        answerId: row.answer_id,
        questionIndex: row.question_index,
        questionType: String(question?.type ?? ''),
        examPart: row.exam_part,
        family: row.family,
        activityType: row.activity_type,
        track: row.track,
        subskillCodes: Array.isArray(row.subskill_codes) ? row.subskill_codes : [],
        examItemId: row.exam_item_id,
        verdict: row.verdict,
        answer: row.answer,
        evidence: row.evidence,
        explanation: row.explanation,
        followUp: row.follow_up,
        counterpoint: row.counterpoint,
        correctOrder: row.correct_order,
        answeredAt: new Date(row.answered_at).toISOString()
      };
    });
  });
}

/**
 * Bytes de `letras` de una pregunta de opción (A–D) que NO son la clave.
 * Se usa para responder incorrectamente sin imprimir la clave.
 */
export function wrongOptionFor(question: H501Question): string {
  const key = answerKeyOf(question).toUpperCase();
  const options = ['A', 'B', 'C', 'D'];
  const wrong = options.find((option) => option !== key);
  if (!wrong) throw new Error('La pregunta de inferencia no tiene answer_key A–D');
  return wrong;
}

/** Evidencia literal guardada en la pregunta (para “Why?” y “sin claves”). */
export function evidenceOf(question: H501Question): string[] {
  const raw = question.evidence;
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry === 'object') {
          const text = (entry as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .filter((text) => text.length > 0);
  }
  return typeof raw === 'string' && raw.length > 0 ? [raw] : [];
}

/** Limpia solo lo creado por H-501 para el learner e2e (sin tocar otros). */
export async function cleanupH501ForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email]
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query(
      `delete from learner.comprehension_answers
        where set_id in (select id from learner.comprehension_sets where learner_id = $1)`,
      [userId]
    );
    await client.query('delete from learner.comprehension_sets where learner_id = $1', [userId]);
    await client.query(
      `delete from learner.review_logs
        where learner_item_id in (select id from learner.learner_items where learner_id = $1)`,
      [userId]
    );
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from learner.chapter_finishes where learner_id = $1', [userId]);
  });
}

export interface H501Remnants {
  sets: number;
  answers: number;
  attempts: number;
  finishes: number;
  books: number;
}

/** Cuenta restos de H-501 para los emails e2e (tras la limpieza debe ser 0). */
export async function countH501Remnants(emails: string[]): Promise<H501Remnants> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      sets: number;
      answers: number;
      attempts: number;
      finishes: number;
      books: number;
    }>(
      `select
         (select count(*)::int from learner.comprehension_sets s
           join identity.users u on u.id = s.learner_id
          where lower(u.email) = any($1::text[])) as sets,
         (select count(*)::int from learner.comprehension_answers ca
           join learner.comprehension_sets s on s.id = ca.set_id
           join identity.users u on u.id = s.learner_id
          where lower(u.email) = any($1::text[])) as answers,
         (select count(*)::int from learner.attempts a
           join identity.users u on u.id = a.learner_id
          where lower(u.email) = any($1::text[])) as attempts,
         (select count(*)::int from learner.chapter_finishes cf
           join identity.users u on u.id = cf.learner_id
          where lower(u.email) = any($1::text[])) as finishes,
         (select count(*)::int from content.books b
           join identity.users u on u.id = b.learner_id
          where lower(u.email) = any($1::text[])) as books`,
      [emails.map((email) => email.toLowerCase())]
    );
    const row = rows[0];
    return {
      sets: row?.sets ?? 0,
      answers: row?.answers ?? 0,
      attempts: row?.attempts ?? 0,
      finishes: row?.finishes ?? 0,
      books: row?.books ?? 0
    };
  });
}

/** IDs de libros/capítulos del learner e2e (para la prueba de acceso ajeno). */
export async function fetchH501Chapters(
  email: string
): Promise<Array<{ bookId: string; chapterId: string; passage: string | null }>> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ book_id: string; id: string; passage: string | null }>(
      `select book_id, id, passage
         from content.chapters
        where learner_id = $1
        order by created_at, id`,
      [userId]
    );
    return rows.map((row) => ({ bookId: row.book_id, chapterId: row.id, passage: row.passage }));
  });
}
