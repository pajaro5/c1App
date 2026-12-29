import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { purgeWritingJobsForEmail } from './h411-db';

/**
 * H-503 · datos de `Creative` (`/app/writing/creative`): libro/capítulo
 * sintético del dueño (sin H-301/status; `content.books`/`chapters`),
 * historial RN-18 (`learner.drafts` previas con `task`), plan H-502
 * (`drafts.plan`), repertorio C-07 con tarjetas `due` (FSRS productivo),
 * `drafts` 0029, uso/SRS/ReviewLog y limpieza. c1; sin ítems/claves/PII ni
 * texto real del libro (pasaje sintético del test; no se copia a README).
 */

export const GENRE_REGISTER: Record<string, string[]> = {
  essay: ['formal', 'neutral'],
  email_letter: ['formal', 'neutral', 'informal'],
  proposal: ['formal', 'neutral'],
  report: ['formal', 'neutral'],
  review: ['neutral', 'informal'],
};

export function useForGenre(genre: string): string {
  return genre === 'report' || genre === 'proposal' ? 'report_proposal' : genre;
}

export function mondayInTimeZone(timeZone: string | null, now: Date = new Date()): string {
  const tz = timeZone || 'UTC';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')!.value);
  const month = Number(parts.find((part) => part.type === 'month')!.value);
  const day = Number(parts.find((part) => part.type === 'day')!.value);
  const local = new Date(Date.UTC(year, month - 1, day));
  const weekday = local.getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  local.setUTCDate(local.getUTCDate() + offset);
  return local.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h503-db');
  const client = new pg.Client({ connectionString: url });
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

async function timeZoneFor(client: pg.Client, userId: string): Promise<string | null> {
  const { rows } = await client.query<{ timezone: string | null }>(
    'select timezone from learner.profiles where learner_id = $1 limit 1',
    [userId],
  );
  return rows[0]?.timezone ?? null;
}

function fsrsCard(cardId: string, dueAt: string): Record<string, unknown> {
  return {
    reps: 1,
    // H-503 auth lee `productive_fsrs->>'due'`; el FSRS de la app usa `dueAt`.
    due: dueAt,
    dueAt,
    state: 2,
    cardId,
    lapses: 0,
    stability: 2.3,
    difficulty: 2.1,
    lastReviewAt: '2026-12-20T10:00:00.000Z',
    learningStep: 0,
    scheduledDays: 3,
    scheduleStatus: 'review',
  };
}

export interface H503BookSeed {
  bookId: string;
  chapterId: string;
}

/** Libro + capítulo sintéticos del dueño (capítulo más reciente con pasaje). */
export async function seedCreativeBook(email: string, passage: string): Promise<H503BookSeed> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const bookId = randomUUID();
    const chapterId = randomUUID();
    const seqBook = await client.query<{ n: number }>(
      'select coalesce(max(server_seq), 0) + 1 as n from content.books',
    );
    const seqChapter = await client.query<{ n: number }>(
      'select coalesce(max(server_seq), 0) + 1 as n from content.chapters',
    );
    await client.query(
      `insert into content.books (id, learner_id, title, author, created_at, server_seq)
       values ($1,$2,'Synthetic reader','Test author',now(),$3)`,
      [bookId, userId, seqBook.rows[0]!.n],
    );
    await client.query(
      `insert into content.chapters (id, book_id, learner_id, number, title, passage, created_at, server_seq)
       values ($1,$2,$3,3,'Synthetic chapter',$4,now(),$5)`,
      [chapterId, bookId, userId, passage, seqChapter.rows[0]!.n],
    );
    return { bookId, chapterId };
  });
}

export interface H503HistorySeed {
  currentWeek: string;
  weeks: string[];
  genres: string[];
}

/**
 * Siembra semanas previas con `drafts.task` no nulo y su género (historial
 * RN-18). `genres` va de la más antigua a la más reciente (la última es la
 * semana pasada).
 */
export async function seedCreativeHistory(email: string, genres: string[]): Promise<H503HistorySeed> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const timeZone = await timeZoneFor(client, userId);
    const currentWeek = mondayInTimeZone(timeZone);
    const weeks: string[] = [];
    for (const [index, genre] of genres.entries()) {
      const offset = genres.length - index;
      const week = addDays(currentWeek, -7 * offset);
      weeks.push(week);
      const task = JSON.stringify({
        version: 'creative-task-v1',
        promptVersion: 'creative-task@v1+test',
        genre,
        taskText: `Synthetic weekly task for ${genre}.`,
        reader: 'The editor',
        purpose: 'Write about a local situation',
        points: ['Describe the situation', 'Give your opinion'],
        wordCount: { min: 180, max: 220 },
        chunkIds: [],
        generatedAt: new Date().toISOString(),
      });
      await client.query(
        `insert into learner.drafts
           (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text,
            task, task_prompt_version, task_generated_at, source, created_at, updated_at)
         values ($1,$2,'weekly_writing',$3::date,$4,null,false,0,null,$5::jsonb,
                 'creative-task@v1+test',now(),'book',now(),now())
         on conflict (learner_id, kind, week_start) do update
           set genre = excluded.genre, task = excluded.task,
               task_prompt_version = excluded.task_prompt_version,
               task_generated_at = excluded.task_generated_at, updated_at = now()`,
        [randomUUID(), userId, week, genre, task],
      );
    }
    return { currentWeek, weeks, genres };
  });
}

export interface H503FrameSeed {
  learnerItemId: string;
  senseId: string;
  frameId: string;
  lemma: string;
  function: string;
  state: string;
  due: boolean;
  source?: 'plan' | 'due' | 'other';
}

export interface H503Repertoire {
  genre: string;
  planChunkIds: string[];
  dueChunkIds: string[];
  nonEligibleDueId: string;
  frames: H503FrameSeed[];
  /** Lemas (minúsculas) de los chunks para localizar presencia en un texto. */
  lemmas: Record<string, string>;
}

async function insertFrameItem(
  client: pg.Client,
  learnerId: string,
  senseId: string,
  state: 'recognized' | 'produced_cued',
  due: boolean,
): Promise<string> {
  const id = randomUUID();
  const dueAt = due ? '2020-01-01T00:00:00.000Z' : '2099-01-01T00:00:00.000Z';
  await client.query(
    `insert into learner.learner_items
       (id, learner_id, sense_id, structure_id, mastery_state, receptive_fsrs, productive_fsrs,
        advance_days, consecutive_again, origin, version, created_at, updated_at)
     values ($1,$2,$3,null,$4,$5::jsonb,$6::jsonb,'{}'::date[],'{"receptive":0,"productive":0}'::jsonb,
             'core',1,now(),now())`,
    [
      id,
      learnerId,
      senseId,
      state,
      JSON.stringify(fsrsCard(`${id}:receptive`, dueAt)),
      JSON.stringify(fsrsCard(`${id}:productive`, dueAt)),
    ],
  );
  return id;
}

/**
 * Siembra marcos C-07: `planCount` para el plan H-502 (reconocidos, tarjeta
 * productiva futura) y `dueCount` con tarjeta productiva vencida (`due`), más
 * un marco `due` que no encaja en el género (no debe entrar).
 */
export async function seedCreativeRepertoire(
  email: string,
  genre: string,
  planCount: number,
  dueCount: number,
  excludeSenseIds: string[] = [],
): Promise<H503Repertoire> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const use = useForGenre(genre);
    const registers = GENRE_REGISTER[genre] ?? ['formal', 'neutral'];
    const eligible = await client.query<{
      frameId: string;
      senseId: string;
      lemma: string;
      fn: string;
    }>(
      `select fd.frame_id as "frameId", fd.sense_id as "senseId", it.lemma as "lemma",
              fd.function as "fn"
         from content.frame_details fd
         join content.lexical_senses ls on ls.id = fd.sense_id
         join content.lexical_items it on it.id = ls.lexical_item_id
        where $1 = any(fd.use) and fd.register && $2::text[]
          and not (fd.sense_id = any($3::uuid[]))
        order by fd.wave asc, fd.seed_order asc, fd.function_order asc, fd.sense_id asc`,
      [use, registers, excludeSenseIds],
    );
    if (eligible.rows.length < planCount + dueCount) {
      throw new Error(
        `H-503: frames elegibles insuficientes para ${genre} (${eligible.rows.length} < ${planCount + dueCount})`,
      );
    }
    const nonEligible = await client.query<{
      frameId: string;
      senseId: string;
      lemma: string;
      fn: string;
    }>(
      `select fd.frame_id as "frameId", fd.sense_id as "senseId", it.lemma as "lemma",
              fd.function as "fn"
         from content.frame_details fd
         join content.lexical_senses ls on ls.id = fd.sense_id
         join content.lexical_items it on it.id = ls.lexical_item_id
        where not ($1 = any(fd.use)) and not (fd.sense_id = any($2::uuid[]))
        order by fd.wave asc, fd.seed_order asc, fd.function_order asc, fd.sense_id asc
        limit 1`,
      [use, excludeSenseIds],
    );
    if (nonEligible.rows.length === 0) throw new Error('H-503: sin marco no elegible para el seed');
    const frames: H503FrameSeed[] = [];
    const lemmas: Record<string, string> = {};
    const planChunkIds: string[] = [];
    for (const [index, row] of eligible.rows.slice(0, planCount).entries()) {
      const id = await insertFrameItem(client, userId, row.senseId, 'recognized', false);
      planChunkIds.push(id);
      frames.push({
        learnerItemId: id,
        senseId: row.senseId,
        frameId: row.frameId,
        lemma: row.lemma,
        function: row.fn,
        state: 'recognized',
        due: false,
        source: 'plan',
      });
      lemmas[id] = row.lemma.toLowerCase();
      void index;
    }
    const dueChunkIds: string[] = [];
    for (const row of eligible.rows.slice(planCount, planCount + dueCount)) {
      const id = await insertFrameItem(client, userId, row.senseId, 'produced_cued', true);
      dueChunkIds.push(id);
      frames.push({
        learnerItemId: id,
        senseId: row.senseId,
        frameId: row.frameId,
        lemma: row.lemma,
        function: row.fn,
        state: 'produced_cued',
        due: true,
        source: 'due',
      });
      lemmas[id] = row.lemma.toLowerCase();
    }
    const other = nonEligible.rows[0]!;
    const nonEligibleDueId = await insertFrameItem(client, userId, other.senseId, 'produced_cued', true);
    frames.push({
      learnerItemId: nonEligibleDueId,
      senseId: other.senseId,
      frameId: other.frameId,
      lemma: other.lemma,
      function: other.fn,
      state: 'produced_cued',
      due: true,
      source: 'other',
    });
    return { genre, planChunkIds, dueChunkIds, nonEligibleDueId, frames, lemmas };
  });
}

/**
 * Tanda 3 · H-503: marcos C-07 de catálogo **sin** LearnerItem (posibles
 * `source:'new'`), con `use`/registro del género y ejemplo de otro tema. Se
 * usan cuando plan+due no llegan a 3 y el catálogo de la base no tiene marcos
 * suficientes; `cleanupH503ForEmail` los borra (`fr-h503-new-*`).
 */
export async function seedCreativeCatalogFrames(genre: string, count: number): Promise<string[]> {
  return await withClient(async (client) => {
    const use = useForGenre(genre);
    const registers = GENRE_REGISTER[genre] ?? ['formal', 'neutral'];
    const frameIds: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const suffix = randomUUID().slice(0, 8);
      const frameId = `fr-h503-new-${suffix}`;
      const lexId = randomUUID();
      const senseId = randomUUID();
      await client.query(
        `insert into content.lexical_items (id, lemma, kind, origin)
         values ($1,$2,'frame','list')`,
        [lexId, `catalog extra ${suffix}`],
      );
      await client.query(
        `insert into content.lexical_senses (id, lexical_item_id, definition)
         values ($1,$2,$3)`,
        [senseId, lexId, `Catalog extra ${suffix}`],
      );
      await client.query(
        `insert into content.frame_details
           (sense_id, frame_id, function, function_order, use, wave, register, seed_order, detect, example)
         values ($1,$2,'addition',1,$3::text[],1,$4::text[],$5,'x',$6)`,
        [
          senseId,
          frameId,
          [use],
          registers,
          index + 1,
          `The new frame ${suffix} belongs to another topic.`,
        ],
      );
      frameIds.push(frameId);
    }
    return frameIds;
  });
}

export interface H503PlanSeed {
  genre: string;
  chunkIds: string[];
}

/** Plan H-502 de la semana actual en `drafts.plan` (para que H-503 lo lea). */
export async function seedCreativePlan(email: string, plan: H503PlanSeed): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const timeZone = await timeZoneFor(client, userId);
    const currentWeek = mondayInTimeZone(timeZone);
    const structure =
      plan.genre === 'essay'
        ? [
            { function: 'introduction', guide: 'Introduce the topic.' },
            { function: 'point_1', guide: 'First point.' },
            { function: 'point_2', guide: 'Second point.' },
            { function: 'conclusion', guide: 'Give your opinion.' },
          ]
        : [
            { function: 'opening', guide: 'Friendly opening.' },
            { function: 'main_point_1', guide: 'First point.' },
            { function: 'main_point_2', guide: 'Second point.' },
            { function: 'closing', guide: 'Friendly close.' },
          ];
    const saved = {
      version: 'writing-plan-v1',
      genre: plan.genre,
      structureId: plan.genre === 'essay' ? 'essay-balanced' : 'letter-informal',
      structure,
      register: plan.genre === 'essay' ? ['formal', 'neutral'] : ['informal'],
      chunkIds: plan.chunkIds,
      c1: plan.genre === 'essay'
        ? { code: 'GS.INV.NOT_ONLY', name: 'Inversion after a negative adverbial' }
        : { code: 'GS.CLEFT.IT', name: 'It-cleft for emphasis' },
      savedAt: new Date().toISOString(),
    };
    await client.query(
      `insert into learner.drafts
         (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, source,
          created_at, updated_at)
       values ($1,$2,'weekly_writing',$3::date,$4,$5::jsonb,false,0,null,'book',now(),now())
       on conflict (learner_id, kind, week_start) do update
         set genre = excluded.genre, plan = excluded.plan, updated_at = now()`,
      [randomUUID(), userId, currentWeek, plan.genre, JSON.stringify(saved)],
    );
  });
}

export interface H503DraftRow {
  id: string;
  weekStart: string;
  genre: string;
  plan: Record<string, unknown> | null;
  planSkipped: boolean;
  skipStreak: number;
  text: string | null;
  task: Record<string, unknown> | null;
  taskPromptVersion: string | null;
  source: string;
  attemptId: string | null;
  evaluationId: string | null;
  submittedAt: string | null;
  chunkUsage: Record<string, unknown> | null;
}

export interface H503Snapshot {
  userId: string;
  currentWeek: string;
  drafts: H503DraftRow[];
  current: H503DraftRow | null;
  attempts: Array<{
    id: string;
    activityType: string;
    family: string;
    examPart: string | null;
    taskRef: string | null;
    text: string | null;
    occurredAt: string;
  }>;
  reviewLogCount: number;
  chunkAttemptCount: number;
  books: number;
  chapters: number;
  chapterPassagePresent: boolean;
  evaluations: Array<{
    id: string;
    status: string;
    taskRef: string;
    selfAssessment: Record<string, number> | null;
    bands: Record<string, number> | null;
    lowConfidence: boolean;
    runs: unknown[];
  }>;
  ledger: Array<{ purpose: string; count: number }>;
  weeklyReviewCount: number;
}

export async function fetchH503(email: string): Promise<H503Snapshot> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const timeZone = await timeZoneFor(client, userId);
    const currentWeek = mondayInTimeZone(timeZone);
    const drafts = await client.query<{
      id: string;
      weekStart: string;
      genre: string;
      plan: Record<string, unknown> | null;
      planSkipped: boolean;
      skipStreak: number;
      text: string | null;
      task: Record<string, unknown> | null;
      taskPromptVersion: string | null;
      source: string;
      attemptId: string | null;
      evaluationId: string | null;
      submittedAt: string | null;
      chunkUsage: Record<string, unknown> | null;
    }>(
      `select id, week_start::text as "weekStart", genre, plan,
              plan_skipped as "planSkipped", skip_streak as "skipStreak", text, task,
              task_prompt_version as "taskPromptVersion", source,
              attempt_id as "attemptId", evaluation_id as "evaluationId",
              submitted_at as "submittedAt", chunk_usage as "chunkUsage"
         from learner.drafts where learner_id = $1 order by week_start, created_at`,
      [userId],
    );
    const attempts = await client.query<{
      id: string;
      activityType: string;
      family: string;
      examPart: string | null;
      taskRef: string | null;
      text: string | null;
      occurredAt: string;
    }>(
      `select id, activity_type as "activityType", family, exam_part as "examPart",
              response->>'taskRef' as "taskRef", response->>'text' as text,
              occurred_at as "occurredAt"
         from learner.attempts where learner_id = $1 order by occurred_at, id`,
      [userId],
    );
    const reviews = await client.query<{ n: number; itemCount: number }>(
      `select count(*)::int as n, count(distinct learner_item_id)::int as "itemCount"
         from learner.review_logs where learner_item_id in
           (select id from learner.learner_items where learner_id = $1)`,
      [userId],
    );
    const chunkAttempts = await client.query<{ n: number }>(
      `select count(*)::int as n from learner.attempts
        where learner_id = $1 and activity_type <> 'writing'`,
      [userId],
    );
    const books = await client.query<{ n: number }>(
      'select count(*)::int as n from content.books where learner_id = $1',
      [userId],
    );
    const chapters = await client.query<{ n: number; passage: number }>(
      `select count(*)::int as n,
              count(*) filter (where passage is not null and length(trim(passage)) > 0)::int as passage
         from content.chapters where learner_id = $1`,
      [userId],
    );
    const evals = await client.query<{
      id: string;
      status: string;
      taskRef: string;
      selfAssessment: Record<string, number> | null;
      bands: Record<string, number> | null;
      lowConfidence: boolean;
      runs: unknown[];
    }>(
      `select id, status, task_ref as "taskRef", self_assessment as "selfAssessment",
              bands, low_confidence as "lowConfidence", runs
         from assessment.evaluations where learner_id = $1 order by created_at, id`,
      [userId],
    );
    const ledger = await client.query<{ purpose: string; count: number }>(
      `select purpose, count(*)::int as count from ai.usage_ledger
        where learner_id = $1 or purpose in ('creative_task','chunk_use')
        group by purpose order by purpose`,
      [userId],
    );
    // H-503 no depende de H-404: en CI la migración 0026 aún no existe.
    let weeklyCount = 0;
    const weeklyTable = await client.query<{ present: boolean }>(
      "select to_regclass('coaching.weekly_reviews') is not null as present",
    );
    if (weeklyTable.rows[0]?.present) {
      const weekly = await client.query<{ n: number }>(
        `select count(*)::int as n from coaching.weekly_reviews where learner_id = $1`,
        [userId],
      );
      weeklyCount = weekly.rows[0]?.n ?? 0;
    }
    const rows = drafts.rows;
    return {
      userId,
      currentWeek,
      drafts: rows,
      current: rows.find((row) => row.weekStart === currentWeek) ?? null,
      attempts: attempts.rows,
      reviewLogCount: reviews.rows[0]?.n ?? 0,
      chunkAttemptCount: chunkAttempts.rows[0]?.n ?? 0,
      books: books.rows[0]?.n ?? 0,
      chapters: chapters.rows[0]?.n ?? 0,
      chapterPassagePresent: (chapters.rows[0]?.passage ?? 0) > 0,
      evaluations: evals.rows,
      ledger: ledger.rows,
      weeklyReviewCount: weeklyCount,
    };
  });
}

/**
 * Limpieza H-503: drafts (incl. task/chunk_usage), review logs/learner items,
 * Attempts (writing + chunks), libro/capítulo, evaluaciones, plans, ledger
 * `creative_task`/`chunk_use` (puede venir con learner_id null), consents y
 * cuenta; las cuentas e2e se limpian una vez al final.
 */
export async function cleanupH503ForEmail(email: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    // H-317: que ningún trabajo writing-evaluation de este e2e quede en la cola.
    await purgeWritingJobsForEmail(email);
    // Tanda 3: marcos de catálogo sintéticos (`fr-h503-new-*`) de este e2e.
    await client.query("delete from content.frame_details where frame_id like 'fr-h503-new-%'");
    await client.query(
      "delete from content.lexical_senses where lexical_item_id in (select id from content.lexical_items where lemma like 'catalog extra %')",
    );
    await client.query("delete from content.lexical_items where lemma like 'catalog extra %'");
    await client.query('delete from learner.drafts where learner_id = $1', [userId]);
    await client.query(
      'delete from learner.review_logs where learner_item_id in (select id from learner.learner_items where learner_id = $1)',
      [userId],
    );
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    await client.query('delete from learner.contexts where learner_id = $1', [userId]);
    await client.query('delete from learner.first_encounter_pending where learner_id = $1', [userId]);
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
    await client.query('delete from content.chapters where learner_id = $1', [userId]);
    await client.query('delete from content.books where learner_id = $1', [userId]);
    await client.query('delete from assessment.speech_outbox where learner_id = $1', [userId]);
    await client.query('delete from assessment.speech_assessments where learner_id = $1', [userId]);
    // H-504 no incluye H-613: assessment.challenges no existe en esta base.
    await client.query('delete from assessment.evaluations where learner_id = $1', [userId]);
    await client.query('delete from assessment.placement_sessions where learner_id = $1', [userId]);
    await client.query('delete from assessment.score_observations where learner_id = $1', [userId]);
    await client.query('delete from assessment.estimates where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_snapshots where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_adjustments where learner_id = $1', [userId]);
    await client.query('delete from planning.slot_completions where learner_id = $1', [userId]);
    await client.query(
      "delete from ai.usage_ledger where learner_id = $1 or purpose in ('creative_task','chunk_use')",
      [userId],
    );
    await client.query('delete from identity.invitations where lower(email) = lower($1)', [email]);
    await client.query('delete from identity.consents where user_id = $1', [userId]);
    await client.query('delete from identity.users where id = $1', [userId]);
  } finally {
    await client.end();
  }
}
