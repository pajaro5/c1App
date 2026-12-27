import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { cleanupH503ForEmail, mondayInTimeZone } from './h503-db';

/**
 * H-504 · datos de `Upgrade`: seed sobre el preludio H-503 (draft v1 + H-411
 * v1), plan H-502/C1, marcos C-07 `produced_cued`/`recognized` (RN-93),
 * descartes `upgrade_dismissals` (2a), últimas 3 sugerencias
 * (`upgrade_passes` previas), y lectura/limpieza de 0030 (pass/sugerencias/v2/
 * comparación/dismissals). Sin ítems/claves/PII ni texto de alumnos/libro:
 * todo sintético.
 */

export const UPGRADE = '/app/writing/upgrade';
export const CREATIVE = '/app/writing/creative';

export interface H504DismissalSeed {
  featureCode: string;
  count: number;
  type?: 'frame' | 'structure';
  genre?: string;
}

export interface H504RecentSeed {
  featureCode: string;
  type?: 'frame' | 'structure';
  count?: number;
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h504-db');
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

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function fsrsCard(cardId: string, dueAt: string): Record<string, unknown> {
  return {
    reps: 1,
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

const C1_NAMES: Record<string, string> = {
  'GS.CLEFT.IT': 'It-cleft for emphasis',
  'GS.CLEFT.WH': 'Wh-cleft for emphasis',
  'GS.INV.NOT_ONLY': 'Not only … but also (with inversion)',
  'GS.INV.NEG_ADV': 'Inversion after a negative adverbial',
  'GS.COND.INVERTED': 'Inverted conditional',
};

/**
 * Fija `drafts.plan.c1`/`register` del H-502 actual (el preludio H-503 ya dejó
 * el plan con sus chunks) para que el rasgo del plan de H-504 sea el esperado.
 */
export async function setUpgradePlanC1(
  email: string,
  code = 'GS.CLEFT.IT',
  register: string[] = ['formal', 'neutral'],
  name = C1_NAMES[code] ?? code,
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const week = mondayInTimeZone(await timeZoneFor(client, userId));
    const { rows } = await client.query<{ plan: Record<string, unknown> | null }>(
      `select plan from learner.drafts where learner_id=$1 and kind='weekly_writing' and week_start=$2::date`,
      [userId, week],
    );
    const plan = rows[0]?.plan;
    if (!plan) throw new Error('H-504: el preludio H-503 no dejó drafts.plan');
    const updated = { ...plan, c1: { code, name }, register };
    await client.query(
      `update learner.drafts set plan=$2::jsonb, updated_at=now()
        where learner_id=$1 and kind='weekly_writing' and week_start=$3::date`,
      [userId, JSON.stringify(updated), week],
    );
  });
}

/**
 * Siembra/actualiza un marco C-07 en `learner_items`: `produced_cued` (marco
 * desbloqueado) o `recognized` (bloqueado, RN-93). Reutiliza el sense del
 * frame; si ya existía (plan/due H-503) actualiza estado/FSRS.
 */
export async function seedUpgradeFrame(
  email: string,
  frameId: string,
  state: 'recognized' | 'produced_cued' | 'produced_free' = 'produced_cued',
  due = false,
): Promise<string> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const frame = await client.query<{ senseId: string }>(
      `select fd.sense_id as "senseId"
         from content.frame_details fd
        where fd.frame_id = $1 limit 1`,
      [frameId],
    );
    const senseId = frame.rows[0]?.senseId;
    if (!senseId) throw new Error(`H-504: no existe el marco ${frameId}`);
    const dueAt = due ? '2020-01-01T00:00:00.000Z' : '2099-01-01T00:00:00.000Z';
    const existing = await client.query<{ id: string }>(
      'select id from learner.learner_items where learner_id=$1 and sense_id=$2',
      [userId, senseId],
    );
    if (existing.rows[0]) {
      const id = existing.rows[0].id;
      await client.query(
        `update learner.learner_items
            set mastery_state=$3, productive_fsrs=$4::jsonb, receptive_fsrs=$5::jsonb, updated_at=now()
          where id=$1 and learner_id=$2`,
        [
          id,
          userId,
          state,
          JSON.stringify(fsrsCard(`${id}:productive`, dueAt)),
          JSON.stringify(fsrsCard(`${id}:receptive`, dueAt)),
        ],
      );
      return id;
    }
    const id = randomUUID();
    await client.query(
      `insert into learner.learner_items
         (id, learner_id, sense_id, structure_id, mastery_state, receptive_fsrs, productive_fsrs,
          advance_days, consecutive_again, origin, version, created_at, updated_at)
       values ($1,$2,$3,null,$4,$5::jsonb,$6::jsonb,'{}'::date[],'{"receptive":0,"productive":0}'::jsonb,
               'core',1,now(),now())`,
      [
        id,
        userId,
        senseId,
        state,
        JSON.stringify(fsrsCard(`${id}:receptive`, dueAt)),
        JSON.stringify(fsrsCard(`${id}:productive`, dueAt)),
      ],
    );
    return id;
  });
}

/** Upsert directo de `upgrade_dismissals` (featureKey=`frame:<id>`/`structure:<code>`). */
export async function seedUpgradeDismissal(
  email: string,
  featureCode: string,
  genre: string,
  count: number,
  type: 'frame' | 'structure' = 'structure',
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `insert into learner.upgrade_dismissals (learner_id, feature_key, genre, count, updated_at)
       values ($1,$2,$3,$4,now())
       on conflict (learner_id, feature_key, genre) do update
         set count=excluded.count, updated_at=now()`,
      [userId, `${type}:${featureCode}`, genre, count],
    );
  });
}

/**
 * Siembra `count` pases previos (por defecto 3) con una sugerencia del rasgo
 * dado para que cuente como "sugerido en los últimos 3 textos". Crea drafts
 * previos con `task=null` (no alteran el historial RN-18 de H-503) y
 * `upgrade_passes` con `suggestions[].feature`.
 */
export async function seedRecentUpgradeSuggestion(
  email: string,
  featureCode: string,
  type: 'frame' | 'structure' = 'structure',
  count = 3,
  genre = 'essay',
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const week = mondayInTimeZone(await timeZoneFor(client, userId));
    for (let index = 0; index < count; index += 1) {
      const previousWeek = addDays(week, -7 * (index + 1));
      await client.query(
        `insert into learner.drafts
           (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text,
            task, source, created_at, updated_at)
         values ($1,$2,'weekly_writing',$3::date,$4,null,false,0,null,null,'book',now(),now())
         on conflict (learner_id, kind, week_start) do nothing`,
        [randomUUID(), userId, previousWeek, genre],
      );
      const draft = await client.query<{ id: string }>(
        `select id from learner.drafts where learner_id=$1 and kind='weekly_writing' and week_start=$2::date`,
        [userId, previousWeek],
      );
      const draftId = draft.rows[0]!.id;
      const suggestions = [
        {
          id: randomUUID(),
          sentence: 'Synthetic previous sentence.',
          start: 0,
          end: 27,
          feature: { type, code: featureCode, name: featureCode },
          example: 'Synthetic previous example.',
          hint: 'Synthetic previous hint.',
          why: 'Synthetic previous why.',
          hints: [],
          hintCount: 0,
          maxHints: 2,
          dismissed: false,
          target: false,
        },
      ];
      await client.query(
        `insert into learner.upgrade_passes
           (id, learner_id, draft_id, week_start, genre, base_evaluation_id, status, suggestions,
            created_at, updated_at)
         values ($1,$2,$3,$4::date,$5,$6,'ready',$7::jsonb,
                 now() - ($8::int * interval '1 minute'), now())
         on conflict (draft_id) do nothing`,
        [
          randomUUID(),
          userId,
          draftId,
          previousWeek,
          genre,
          randomUUID(),
          JSON.stringify(suggestions),
          index,
        ],
      );
    }
  });
}

export async function revokeLlmConsent(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `update identity.consents set revoked_at=now()
        where user_id=$1 and kind='llm_transfer' and revoked_at is null`,
      [userId],
    );
  });
}

export interface H504DraftRow {
  id: string;
  weekStart: string;
  genre: string;
  text: string | null;
  task: Record<string, unknown> | null;
  plan: Record<string, unknown> | null;
  evaluationId: string | null;
  submittedAt: string | null;
  attemptId: string | null;
}

export interface H504PassRow {
  id: string;
  draftId: string;
  weekStart: string;
  genre: string;
  baseEvaluationId: string;
  status: string;
  suggestions: Array<Record<string, unknown>>;
  v2Text: string | null;
  v2AttemptId: string | null;
  v2EvaluationId: string | null;
  comparison: Record<string, unknown> | null;
  submittedAt: string | null;
}

export interface H504Snapshot {
  userId: string;
  currentWeek: string;
  draft: H504DraftRow | null;
  pass: H504PassRow | null;
  upgrades: Array<{ draftId: string; status: string; featureCodes: string[] }>;
  dismissals: Array<{ featureKey: string; genre: string; count: number }>;
  attempts: Array<{
    id: string;
    activityType: string;
    examPart: string | null;
    taskRef: string | null;
    text: string | null;
    occurredAt: string;
  }>;
  evaluations: Array<{
    id: string;
    status: string;
    taskRef: string;
    bands: Record<string, number> | null;
    lowConfidence: boolean;
    selfAssessment: Record<string, number> | null;
    runs: unknown[] | null;
  }>;
  ledger: Array<{ purpose: string; count: number }>;
  reviewLogCount: number;
}

export async function fetchH504(email: string): Promise<H504Snapshot> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const currentWeek = mondayInTimeZone(await timeZoneFor(client, userId));
    const draftRows = await client.query<{
      id: string;
      weekStart: string;
      genre: string;
      text: string | null;
      task: Record<string, unknown> | null;
      plan: Record<string, unknown> | null;
      evaluationId: string | null;
      submittedAt: string | null;
      attemptId: string | null;
    }>(
      `select id, week_start::text as "weekStart", genre, text, task, plan,
              evaluation_id as "evaluationId", submitted_at as "submittedAt", attempt_id as "attemptId"
         from learner.drafts
        where learner_id=$1 and kind='weekly_writing' and week_start=$2::date limit 1`,
      [userId, currentWeek],
    );
    const draft = draftRows.rows[0] ?? null;
    let pass: H504PassRow | null = null;
    if (draft) {
      const passRows = await client.query<{
        id: string;
        draftId: string;
        weekStart: string;
        genre: string;
        baseEvaluationId: string;
        status: string;
        suggestions: Array<Record<string, unknown>>;
        v2Text: string | null;
        v2AttemptId: string | null;
        v2EvaluationId: string | null;
        comparison: Record<string, unknown> | null;
        submittedAt: string | null;
      }>(
        `select id, draft_id as "draftId", week_start::text as "weekStart", genre,
                base_evaluation_id as "baseEvaluationId", status, suggestions,
                v2_text as "v2Text", v2_attempt_id as "v2AttemptId",
                v2_evaluation_id as "v2EvaluationId", comparison,
                submitted_at as "submittedAt"
           from learner.upgrade_passes where learner_id=$1 and draft_id=$2 limit 1`,
        [userId, draft.id],
      );
      pass = passRows.rows[0] ?? null;
    }
    const passes = await client.query<{ draftId: string; status: string; suggestions: Array<Record<string, unknown>> }>(
      `select draft_id as "draftId", status, suggestions
         from learner.upgrade_passes where learner_id=$1 order by created_at`,
      [userId],
    );
    const dismissals = await client.query<{ featureKey: string; genre: string; count: number }>(
      `select feature_key as "featureKey", genre, count
         from learner.upgrade_dismissals where learner_id=$1 order by feature_key`,
      [userId],
    );
    const attempts = await client.query<{
      id: string;
      activityType: string;
      examPart: string | null;
      taskRef: string | null;
      text: string | null;
      occurredAt: string;
    }>(
      `select id, activity_type as "activityType", exam_part as "examPart",
              response->>'taskRef' as "taskRef", response->>'text' as text,
              occurred_at as "occurredAt"
         from learner.attempts where learner_id=$1 order by occurred_at, id`,
      [userId],
    );
    const evals = await client.query<{
      id: string;
      status: string;
      taskRef: string;
      bands: Record<string, number> | null;
      lowConfidence: boolean;
      selfAssessment: Record<string, number> | null;
      runs: unknown[] | null;
    }>(
      `select id, status, task_ref as "taskRef", bands, low_confidence as "lowConfidence",
              self_assessment as "selfAssessment", runs
         from assessment.evaluations where learner_id=$1 order by created_at, id`,
      [userId],
    );
    const ledger = await client.query<{ purpose: string; count: number }>(
      `select purpose, count(*)::int as count from ai.usage_ledger
        where learner_id=$1
           or purpose in ('creative_task','chunk_use','upgrade_select','upgrade_example','upgrade_verify')
        group by purpose order by purpose`,
      [userId],
    );
    const reviews = await client.query<{ n: number }>(
      `select count(*)::int as n from learner.review_logs
        where learner_item_id in (select id from learner.learner_items where learner_id=$1)`,
      [userId],
    );
    return {
      userId,
      currentWeek,
      draft,
      pass,
      upgrades: passes.rows.map((row) => ({
        draftId: row.draftId,
        status: row.status,
        featureCodes: (row.suggestions ?? []).map((suggestion) => {
          const feature = suggestion.feature as { code?: string } | undefined;
          return feature?.code ?? '';
        }),
      })),
      dismissals: dismissals.rows,
      attempts: attempts.rows,
      evaluations: evals.rows,
      ledger: ledger.rows,
      reviewLogCount: reviews.rows[0]?.n ?? 0,
    };
  });
}

/**
 * Limpieza H-504: `upgrade_passes`, `upgrade_dismissals`, ledger `upgrade_*`
 * (puede venir con learner_id null) y después la limpieza H-503 (drafts,
 * items, attempts, evaluaciones, libros/capítulos, ledger creative/chunk,
 * consentimientos y cuenta).
 */
export async function cleanupH504ForEmail(email: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (userId) {
      await client.query('delete from learner.upgrade_passes where learner_id = $1', [userId]);
      await client.query('delete from learner.upgrade_dismissals where learner_id = $1', [userId]);
      await client.query(
        `delete from ai.usage_ledger where learner_id=$1
            or purpose in ('upgrade_select','upgrade_example','upgrade_verify')`,
        [userId],
      );
    }
  } finally {
    await client.end();
  }
  await cleanupH503ForEmail(email);
}
