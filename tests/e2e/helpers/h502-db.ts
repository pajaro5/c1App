import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * H-502 · datos de `WritingPlan` (`/app/writing/plan`): repertorio de marcos
 * C-07 (`learner_items` recognized/produced_cued), género del plan vigente,
 * `learner.drafts` (0028), saltos previos para la racha y limpieza.
 * c1; sin ítems/claves del banco: los marcos salen de C-07 y no se copian a
 * mensajes/README (los tests usan sus ids de `learnerItemId`).
 */

export const H502_COURSE = 'h502';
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

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h502-db');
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

export interface H502FrameSeed {
  learnerItemId: string;
  senseId: string;
  frameId: string;
  state: string;
  /** true si debe aparecer entre los 6 propuestos. */
  proposed: boolean;
}

export interface H502Seeded {
  genre: string;
  proposedIds: string[];
  proposedFrames: string[];
  excludedIds: string[];
  nonFittingIds: string[];
  excludedStateIds: string[];
  seed: H502FrameSeed[];
}

function fsrsCard(cardId: string, dueAt: string): Record<string, unknown> {
  return {
    reps: 1,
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

async function insertFrameItem(
  client: pg.Client,
  learnerId: string,
  senseId: string,
  state: 'recognized' | 'produced_cued' | 'produced_free' | 'captured',
): Promise<string> {
  const id = randomUUID();
  const needsFsrs = state !== 'captured';
  const receptive = needsFsrs ? JSON.stringify(fsrsCard(`${id}:receptive`, '2026-12-27T10:00:00.000Z')) : null;
  const productive = needsFsrs ? JSON.stringify(fsrsCard(`${id}:productive`, '2026-12-28T10:00:00.000Z')) : null;
  await client.query(
    `insert into learner.learner_items
       (id, learner_id, sense_id, structure_id, mastery_state, receptive_fsrs, productive_fsrs,
        advance_days, consecutive_again, origin, version, created_at, updated_at)
     values ($1,$2,$3,null,$4,$5::jsonb,$6::jsonb,'{}'::date[],'{"receptive":0,"productive":0}'::jsonb,
             'core',1,now(),now())`,
    [id, learnerId, senseId, state, receptive, productive],
  );
  return id;
}

/**
 * Cambia el género del plan vigente (`planning.plan_snapshots.writing_genre`).
 * H-502 no elige género: lo lee del plan de la semana (RN-18).
 */
export async function setPlanGenre(email: string, genre: string): Promise<number> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const result = await client.query(
      'update planning.plan_snapshots set writing_genre = $2 where learner_id = $1',
      [userId, genre],
    );
    return result.rowCount ?? 0;
  });
}

/**
 * Siembra el repertorio de marcos C-07: 6 que encajan en el género
 * (`recognized`/`produced_cued`), 2 que no encajan (`recognized`), 2 en estados
 * excluidos (`captured`/`produced_free`). El load debe proponer exactamente los
 * 6 primeros y nunca los demás.
 */
export async function seedFramesForGenre(email: string, genre: string): Promise<H502Seeded> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const use = useForGenre(genre);
    const registers = GENRE_REGISTER[genre] ?? ['formal', 'neutral'];
    const eligible = await client.query<{ frameId: string; senseId: string; wave: number; seedOrder: number }>(
      `select fd.frame_id as "frameId", fd.sense_id as "senseId", fd.wave as "wave",
              fd.seed_order as "seedOrder"
         from content.frame_details fd
        where $1 = any(fd.use) and fd.register && $2::text[]
        order by fd.wave asc, fd.seed_order asc, fd.function_order asc, fd.sense_id asc`,
      [use, registers],
    );
    if (eligible.rows.length < 9) {
      throw new Error(`H-502: frames elegibles insuficientes para ${genre} (${eligible.rows.length})`);
    }
    const chosen = eligible.rows.slice(0, 6);
    const otherEligible = eligible.rows.slice(6, 8);
    const capturedFrame = eligible.rows[8]!;
    const nonFitting = await client.query<{ frameId: string; senseId: string }>(
      `select fd.frame_id as "frameId", fd.sense_id as "senseId"
         from content.frame_details fd
        where not ($1 = any(fd.use))
        order by fd.wave asc, fd.seed_order asc, fd.function_order asc, fd.sense_id asc
        limit 2`,
      [use],
    );
    const seed: H502FrameSeed[] = [];
    for (const [index, frame] of chosen.entries()) {
      const state = index % 2 === 0 ? 'recognized' : 'produced_cued';
      const id = await insertFrameItem(client, userId, frame.senseId, state);
      seed.push({
        learnerItemId: id,
        senseId: frame.senseId,
        frameId: frame.frameId,
        state,
        proposed: true,
      });
    }
    const excludedIds: string[] = [];
    for (const frame of [...otherEligible, ...nonFitting.rows]) {
      const isEligibleShape = eligible.rows.some((row) => row.senseId === frame.senseId);
      const state = isEligibleShape ? 'produced_free' : 'recognized';
      const id = await insertFrameItem(client, userId, frame.senseId, state);
      excludedIds.push(id);
      seed.push({
        learnerItemId: id,
        senseId: frame.senseId,
        frameId: frame.frameId,
        state,
        proposed: false,
      });
    }
    // Un `captured` de un marco elegible (estado excluido, no debe salir).
    const capturedId = await insertFrameItem(client, userId, capturedFrame.senseId, 'captured');
    seed.push({
      learnerItemId: capturedId,
      senseId: capturedFrame.senseId,
      frameId: capturedFrame.frameId,
      state: 'captured',
      proposed: false,
    });
    const proposedIds = seed.filter((row) => row.proposed).map((row) => row.learnerItemId);
    const nonFittingIds = seed
      .filter((row) => !row.proposed && nonFitting.rows.some((frame) => frame.senseId === row.senseId))
      .map((row) => row.learnerItemId);
    const excludedStateIds = seed
      .filter((row) => !row.proposed && !nonFittingIds.includes(row.learnerItemId))
      .map((row) => row.learnerItemId);
    return {
      genre,
      proposedIds,
      proposedFrames: seed.filter((row) => row.proposed).map((row) => row.frameId),
      excludedIds,
      nonFittingIds,
      excludedStateIds,
      seed,
    };
  });
}

/** Lunes local (YYYY-MM-DD) según la timezone del perfil. */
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

export interface H502SkipSeed {
  timeZone: string | null;
  currentWeek: string;
  previousWeeks: string[];
}

/**
 * Siembra las dos semanas anteriores con `plan_skipped=true` y racha 1/2 para
 * que un `?/skip` en la semana actual llegue a 3 seguidos (sin viajar en el
 * tiempo). Devuelve las semanas insertadas.
 */
export async function seedPreviousSkips(email: string, genre: string): Promise<H502SkipSeed> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const profile = await client.query<{ timezone: string | null }>(
      'select timezone from learner.profiles where learner_id = $1 limit 1',
      [userId],
    );
    const timeZone = profile.rows[0]?.timezone ?? null;
    const currentWeek = mondayInTimeZone(timeZone);
    const previousWeeks = [addDays(currentWeek, -14), addDays(currentWeek, -7)];
    for (const [index, week] of previousWeeks.entries()) {
      const streak = index + 1;
      await client.query(
        `insert into learner.drafts
           (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, created_at, updated_at)
         values ($1,$2,'weekly_writing',$3::date,$4,null,true,$5,null,now(),now())
         on conflict (learner_id, kind, week_start) do update
           set plan = null, plan_skipped = true, skip_streak = excluded.skip_streak, updated_at = now()`,
        [randomUUID(), userId, week, genre, streak],
      );
    }
    return { timeZone, currentWeek, previousWeeks };
  });
}

export interface H502DraftRow {
  id: string;
  weekStart: string;
  genre: string;
  plan: Record<string, unknown> | null;
  planSkipped: boolean;
  skipStreak: number;
  text: string | null;
  updatedAt: string;
}

export interface H502Snapshot {
  userId: string;
  timeZone: string | null;
  currentWeek: string;
  drafts: H502DraftRow[];
  planSnapshotCount: number;
  planGenres: string[];
  itemCount: number;
  weeklyReviewCount: number;
  ledger: Array<{ purpose: string; count: number }>;
  attemptCount: number;
}

export async function fetchH502(email: string): Promise<H502Snapshot> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const profile = await client.query<{ timezone: string | null }>(
      'select timezone from learner.profiles where learner_id = $1 limit 1',
      [userId],
    );
    const timeZone = profile.rows[0]?.timezone ?? null;
    const drafts = await client.query<{
      id: string;
      weekStart: string;
      genre: string;
      plan: Record<string, unknown> | null;
      planSkipped: boolean;
      skipStreak: number;
      text: string | null;
      updatedAt: string;
    }>(
      `select id, week_start::text as "weekStart", genre, plan,
              plan_skipped as "planSkipped", skip_streak as "skipStreak", text,
              updated_at as "updatedAt"
         from learner.drafts where learner_id = $1 order by week_start, created_at`,
      [userId],
    );
    const plans = await client.query<{ genre: string }>(
      'select writing_genre as genre from planning.plan_snapshots where learner_id = $1',
      [userId],
    );
    const items = await client.query<{ n: number }>(
      'select count(*)::int as n from learner.learner_items where learner_id = $1',
      [userId],
    );
    // H-502 no depende de H-404: en CI la migración 0026 aún no existe.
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
    const attempts = await client.query<{ n: number }>(
      'select count(*)::int as n from learner.attempts where learner_id = $1',
      [userId],
    );
    const ledger = await client.query<{ purpose: string; count: number }>(
      `select purpose, count(*)::int as count from ai.usage_ledger
        where learner_id = $1 group by purpose order by purpose`,
      [userId],
    );
    return {
      userId,
      timeZone,
      currentWeek: mondayInTimeZone(timeZone),
      drafts: drafts.rows,
      planSnapshotCount: plans.rowCount ?? 0,
      planGenres: plans.rows.map((row) => row.genre),
      itemCount: items.rows[0]?.n ?? 0,
      weeklyReviewCount: weeklyCount,
      ledger: ledger.rows,
      attemptCount: attempts.rows[0]?.n ?? 0,
    };
  });
}

export async function countDraftsForEmail(email: string): Promise<number> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const rows = await client.query<{ n: number }>(
      'select count(*)::int as n from learner.drafts where learner_id = $1',
      [userId],
    );
    return rows.rows[0]?.n ?? 0;
  });
}

/**
 * Limpieza H-502: borra drafts/learner_items/plan/estimaciones/observaciones/
 * attempts/placement/evaluaciones/ledger/consentimientos y la cuenta; las
 * cuentas e2e se limpian una vez al final (`cleanupH502Accounts`).
 */
export async function cleanupH502ForEmail(email: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from learner.drafts where learner_id = $1', [userId]);
    await client.query(
      'delete from learner.review_logs where learner_item_id in (select id from learner.learner_items where learner_id = $1)',
      [userId],
    );
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    await client.query('delete from learner.contexts where learner_id = $1', [userId]);
    await client.query('delete from learner.first_encounter_pending where learner_id = $1', [userId]);
    await client.query('delete from assessment.speech_outbox where learner_id = $1', [userId]);
    await client.query('delete from assessment.speech_assessments where learner_id = $1', [userId]);
    await client.query('delete from assessment.challenges where learner_id = $1', [userId]);
    await client.query('delete from assessment.challenge_outbox where learner_id = $1', [userId]);
    await client.query('delete from assessment.evaluations where learner_id = $1', [userId]);
    await client.query('delete from assessment.placement_sessions where learner_id = $1', [userId]);
    await client.query('delete from assessment.score_observations where learner_id = $1', [userId]);
    await client.query('delete from assessment.estimates where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_snapshots where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_adjustments where learner_id = $1', [userId]);
    await client.query('delete from planning.slot_completions where learner_id = $1', [userId]);
    await client.query('delete from ai.usage_ledger where learner_id = $1', [userId]);
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
    await client.query('delete from content.books where learner_id = $1', [userId]);
    await client.query('delete from identity.invitations where lower(email) = lower($1)', [email]);
    await client.query('delete from identity.consents where user_id = $1', [userId]);
    await client.query('delete from identity.users where id = $1', [userId]);
  } finally {
    await client.end();
  }
}
