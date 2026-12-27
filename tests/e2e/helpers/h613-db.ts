import 'dotenv/config';
import pg from 'pg';

/**
 * H-613 · lecturas de BD para el e2e de impugnación/panel (`assessment.challenges`,
 * versiones de `assessment.evaluations`, `challenge_outbox`, observaciones,
 * ledger y texto del Attempt). c1; solo lectura (limpieza en `cleanupH613ForEmail`).
 */

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h613-db');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export interface H613EvaluationRow {
  id: string;
  attemptId: string;
  version: number;
  parentEvaluationId: string | null;
  supersededBy: string | null;
  status: string;
  changedCriterion: string | null;
  changedAt: string | null;
  bands: Record<string, number> | null;
  selfAssessment: Record<string, number> | null;
  lowConfidence: boolean;
  lowConfidenceSource: string | null;
  sigma: number | string | null;
  promptVersion: string | null;
  provider: string | null;
  model: string | null;
  rubricVersion: string | null;
  anchorSetVersion: string | null;
  createdAt: string;
}

export interface H613ChallengeRow {
  id: string;
  evaluationId: string;
  learnerId: string;
  criterion: string;
  quote: string;
  quoteStart: number;
  quoteEnd: number;
  reason: string | null;
  originalBand: number;
  requestedBand: number;
  status: string;
  rerunBand: number | null;
  rerunEvaluationId: string | null;
  panelBands: number[] | null;
  panelRuns: unknown;
  panelCandidate: boolean;
  finalBand: number | null;
  finalEvaluationId: string | null;
  failureCode: string | null;
  escalatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface H613Snapshot {
  userId: string;
  attempts: Array<{ id: string; text: string; activityType: string }>;
  evaluations: H613EvaluationRow[];
  root: H613EvaluationRow | null;
  tip: H613EvaluationRow | null;
  challenges: H613ChallengeRow[];
  challengeOutbox: Array<{
    eventType: string;
    challengeId: string;
    evaluationId: string;
    payload: Record<string, unknown>;
  }>;
  observations: Array<{
    id: string;
    skill: string;
    source: string;
    refId: string | null;
    scaleScore: number | null;
    sd: number | null;
    supersededBy: string | null;
  }>;
  ledger: Array<{ purpose: string; count: number }>;
  activeLlmTransfer: boolean;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapEvaluation(row: Record<string, unknown>): H613EvaluationRow {
  return {
    id: String(row.id),
    attemptId: String(row.attemptId),
    version: Number(row.version ?? 1),
    parentEvaluationId: (row.parentEvaluationId as string | null) ?? null,
    supersededBy: (row.supersededBy as string | null) ?? null,
    status: String(row.status),
    changedCriterion: (row.changedCriterion as string | null) ?? null,
    changedAt: row.changedAt ? iso(row.changedAt) : null,
    bands: (row.bands as Record<string, number> | null) ?? null,
    selfAssessment: (row.selfAssessment as Record<string, number> | null) ?? null,
    lowConfidence: row.lowConfidence === true,
    lowConfidenceSource: (row.lowConfidenceSource as string | null) ?? null,
    sigma: (row.sigma as number | string | null) ?? null,
    promptVersion: (row.promptVersion as string | null) ?? null,
    provider: (row.provider as string | null) ?? null,
    model: (row.model as string | null) ?? null,
    rubricVersion: (row.rubricVersion as string | null) ?? null,
    anchorSetVersion: (row.anchorSetVersion as string | null) ?? null,
    createdAt: iso(row.createdAt),
  };
}

export async function fetchH613ForEmail(email: string): Promise<H613Snapshot> {
  return await withClient(async (client) => {
    const users = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = users.rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);
    const attempts = await client.query<{ id: string; text: string; activityType: string }>(
      `select id, coalesce(response->>'text', '') as text, activity_type as "activityType"
         from learner.attempts where learner_id = $1 and activity_type = 'writing'
        order by occurred_at, id`,
      [userId],
    );
    const evals = await client.query(
      `select id, attempt_id as "attemptId", version, parent_evaluation_id as "parentEvaluationId",
              superseded_by as "supersededBy", status, changed_criterion as "changedCriterion",
              changed_at as "changedAt", bands, self_assessment as "selfAssessment",
              low_confidence as "lowConfidence", low_confidence_source as "lowConfidenceSource",
              sigma, prompt_version as "promptVersion", provider, model,
              rubric_version as "rubricVersion", anchor_set_version as "anchorSetVersion",
              created_at as "createdAt"
         from assessment.evaluations where learner_id = $1 and kind = 'writing'
        order by version, created_at, id`,
      [userId],
    );
    const evaluations = evals.rows.map((row) => mapEvaluation(row as Record<string, unknown>));
    const roots = evaluations.filter((row) => row.parentEvaluationId === null);
    const tips = evaluations.filter((row) => row.supersededBy === null);
    const challenges = await client.query(
      `select id, evaluation_id as "evaluationId", learner_id as "learnerId", criterion,
              quote, quote_start as "quoteStart", quote_end as "quoteEnd", reason,
              original_band as "originalBand", requested_band as "requestedBand", status,
              rerun_band as "rerunBand", rerun_evaluation_id as "rerunEvaluationId",
              panel_bands as "panelBands", panel_runs as "panelRuns",
              panel_candidate as "panelCandidate", final_band as "finalBand",
              final_evaluation_id as "finalEvaluationId", failure_code as "failureCode",
              escalated_at as "escalatedAt", created_at as "createdAt",
              updated_at as "updatedAt", completed_at as "completedAt"
         from assessment.challenges where learner_id = $1
        order by created_at, id`,
      [userId],
    );
    const outbox = await client.query<{
      eventType: string;
      challengeId: string;
      evaluationId: string;
      payload: Record<string, unknown>;
    }>(
      `select event_type as "eventType", challenge_id as "challengeId",
              evaluation_id as "evaluationId", payload
         from assessment.challenge_outbox where learner_id = $1 order by created_at, id`,
      [userId],
    );
    const observations = await client.query<{
      id: string;
      skill: string;
      source: string;
      refId: string | null;
      scaleScore: string | null;
      sd: string | null;
      supersededBy: string | null;
    }>(
      `select id, skill, source, ref_id as "refId", scale_score::text as "scaleScore",
              sd::text as sd, superseded_by as "supersededBy"
         from assessment.score_observations where learner_id = $1 order by recorded_at, id`,
      [userId],
    );
    const ledger = await client.query<{ purpose: string; count: number }>(
      `select purpose, count(*)::int as count from ai.usage_ledger
        where learner_id = $1 or purpose = 'challenge_eval' group by purpose order by purpose`,
      [userId],
    );
    const consent = await client.query(
      `select 1 from identity.consents where user_id = $1 and kind = 'llm_transfer'
          and revoked_at is null limit 1`,
      [userId],
    );
    return {
      userId,
      attempts: attempts.rows.map((row) => ({
        id: row.id,
        text: row.text,
        activityType: row.activityType,
      })),
      evaluations,
      root: roots[0] ?? null,
      tip: tips[tips.length - 1] ?? null,
      challenges: challenges.rows.map((row) => ({
        ...(row as H613ChallengeRow),
        originalBand: Number((row as { originalBand: number }).originalBand),
        requestedBand: Number((row as { requestedBand: number }).requestedBand),
        quoteStart: Number((row as { quoteStart: number }).quoteStart),
        quoteEnd: Number((row as { quoteEnd: number }).quoteEnd),
        panelCandidate: (row as { panelCandidate: boolean }).panelCandidate === true,
        rerunBand:
          (row as { rerunBand: number | null }).rerunBand === null
            ? null
            : Number((row as { rerunBand: number }).rerunBand),
        finalBand:
          (row as { finalBand: number | null }).finalBand === null
            ? null
            : Number((row as { finalBand: number }).finalBand),
        panelBands: ((row as { panelBands: number[] | null }).panelBands ?? null) as number[] | null,
      })),
      challengeOutbox: outbox.rows,
      observations: observations.rows.map((row) => ({
        id: row.id,
        skill: row.skill,
        source: row.source,
        refId: row.refId,
        scaleScore: row.scaleScore === null ? null : Number(row.scaleScore),
        sd: row.sd === null ? null : Number(row.sd),
        supersededBy: row.supersededBy,
      })),
      ledger: ledger.rows,
      activeLlmTransfer: consent.rows.length > 0,
    };
  });
}

/** Revoca `llm_transfer` del learner (para el caso `not_authorized` de H-613). */
export async function revokeLlmTransferForEmail(email: string): Promise<number> {
  return await withClient(async (client) => {
    const users = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = users.rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);
    const result = await client.query(
      `update identity.consents set revoked_at = now()
        where user_id = $1 and kind = 'llm_transfer' and revoked_at is null`,
      [userId],
    );
    return result.rowCount ?? 0;
  });
}
