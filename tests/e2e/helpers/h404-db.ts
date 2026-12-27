import 'dotenv/config';
import pg from 'pg';

/**
 * H-404 (#217) · lecturas de BD para el e2e de `/app/placement/result`
 * (`coaching.weekly_reviews` 0026, plan/snapshots, estimaciones, observaciones).
 * c1; solo lectura (la limpieza la hace `cleanupH404ForEmail`).
 */

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h404-db');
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

export interface WeeklyReviewRow {
  id: string;
  weekStart: string;
  mode: string;
  status: string;
  decision: string;
  decisionReason: string;
  planAdjustmentId: string | null;
  message: string;
  messageSource: string;
  noProduction: boolean;
  studentNote: string | null;
  openedAt: string | null;
  completedAt: string | null;
  signals: Record<string, unknown>;
}

export interface H404Snapshot {
  userId: string;
  weeklyReviews: WeeklyReviewRow[];
  normalWeeklyCount: number;
  planSnapshotCount: number;
  planSnapshotWeeks: string[];
  writingEstimates: Array<{ mean: number; lo: number; hi: number; sd: number; source: string }>;
  speakingEstimates: Array<{ mean: number; lo: number; hi: number; sd: number; source: string }>;
  writingObservationSds: number[];
  speakingObservationSds: number[];
  speakingNoMic: boolean;
  reviewSignal: string | null;
  signedTimeZone: string | null;
}

export async function fetchH404Snapshot(email: string): Promise<H404Snapshot> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const weekly = await client.query<{
      id: string;
      weekStart: string;
      mode: string;
      status: string;
      decision: string;
      decisionReason: string;
      planAdjustmentId: string | null;
      message: string;
      messageSource: string;
      noProduction: boolean;
      studentNote: string | null;
      openedAt: string | null;
      completedAt: string | null;
      signals: Record<string, unknown>;
    }>(
      `select id, week_start::text as "weekStart", mode, status, decision,
              decision_reason as "decisionReason", plan_adjustment_id as "planAdjustmentId",
              message, message_source as "messageSource", no_production as "noProduction",
              student_note as "studentNote", opened_at as "openedAt",
              completed_at as "completedAt", signals
         from coaching.weekly_reviews where learner_id = $1 order by created_at, id`,
      [userId],
    );
    const plans = await client.query<{ weekStart: string }>(
      `select week_start::text as "weekStart" from planning.plan_snapshots
        where learner_id = $1 order by week_start, created_at`,
      [userId],
    );
    const writingEst = await client.query<{ mean: string; lo: string; hi: string; sd: string; source: string }>(
      `select mean::text as mean, lo::text as lo, hi::text as hi, sd::text as sd, source
         from assessment.estimates where learner_id = $1 and skill = 'writing'
        order by computed_at, id`,
      [userId],
    );
    const speakingEst = await client.query<{ mean: string; lo: string; hi: string; sd: string; source: string }>(
      `select mean::text as mean, lo::text as lo, hi::text as hi, sd::text as sd, source
         from assessment.estimates where learner_id = $1 and skill = 'speaking'
        order by computed_at, id`,
      [userId],
    );
    const writingObs = await client.query<{ sd: string }>(
      `select sd::text as sd from assessment.score_observations
        where learner_id = $1 and skill = 'writing' order by recorded_at, id`,
      [userId],
    );
    const speakingObs = await client.query<{ sd: string }>(
      `select sd::text as sd from assessment.score_observations
        where learner_id = $1 and skill = 'speaking' order by recorded_at, id`,
      [userId],
    );
    const block = await client.query<{ result: Record<string, unknown> }>(
      `select result from assessment.placement_sessions
        where learner_id = $1 and block = 3 order by started_at desc limit 1`,
      [userId],
    );
    const profile = await client.query<{ timezone: string | null }>(
      `select timezone from learner.profiles where learner_id = $1 limit 1`,
      [userId],
    );
    const speaking = (block.rows[0]?.result?.speaking ?? {}) as Record<string, unknown>;
    return {
      userId,
      weeklyReviews: weekly.rows,
      normalWeeklyCount: weekly.rows.filter((row) => row.mode !== 'initial_assessment').length,
      planSnapshotCount: plans.rows.length,
      planSnapshotWeeks: plans.rows.map((row) => row.weekStart),
      writingEstimates: writingEst.rows.map((row) => ({
        mean: Number(row.mean),
        lo: Number(row.lo),
        hi: Number(row.hi),
        sd: Number(row.sd),
        source: row.source,
      })),
      speakingEstimates: speakingEst.rows.map((row) => ({
        mean: Number(row.mean),
        lo: Number(row.lo),
        hi: Number(row.hi),
        sd: Number(row.sd),
        source: row.source,
      })),
      writingObservationSds: writingObs.rows.map((row) => Number(row.sd)),
      speakingObservationSds: speakingObs.rows.map((row) => Number(row.sd)),
      speakingNoMic: speaking.noMic === true || speaking.status === 'no_mic',
      reviewSignal:
        typeof block.rows[0]?.result?.reviewSignal === 'string'
          ? (block.rows[0]!.result.reviewSignal as string)
          : null,
      signedTimeZone: profile.rows[0]?.timezone ?? null,
    };
  });
}

/** Lunes (YYYY-MM-DD) de la semana local del learner según su timezone (o UTC). */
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
  const weekday = local.getUTCDay(); // 0 dom … 6 sáb
  const offset = weekday === 0 ? -6 : 1 - weekday;
  local.setUTCDate(local.getUTCDate() + offset);
  return local.toISOString().slice(0, 10);
}
