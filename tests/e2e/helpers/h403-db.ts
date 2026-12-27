import 'dotenv/config';
import pg from 'pg';

/**
 * H-403 (#216) · lecturas de BD para el e2e de PlacementSpeaking (c1; solo
 * lectura; la limpieza la hace `cleanupH403ForEmail`).
 */

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h403-db');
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

export interface H403SpeechRow {
  id: string;
  attemptId: string;
  context: string;
  scripted: boolean;
  referenceText: string | null;
  status: string;
  pronScore: number | null;
  transcript: string | null;
  audioPresent: boolean;
  failureCode: string | null;
  retryCount: number;
  locale: string;
}

export interface H403AttemptRow {
  id: string;
  activityType: string;
  examPart: string;
  response: Record<string, unknown>;
  family: string;
}

export interface H403EvaluationRow {
  id: string;
  attemptId: string;
  kind: string;
  genre: string;
  taskRef: string;
  status: string;
  lowConfidence: boolean | null;
  selfAssessment: unknown;
  bands: Record<string, unknown> | null;
  runs: unknown;
}

export interface H403EstimateRow {
  mean: number;
  lo: number;
  hi: number;
  sd: number;
  provisional: boolean;
  source: string;
}

export interface H403Artifacts {
  userId: string;
  speech: H403SpeechRow[];
  attempts: H403AttemptRow[];
  evaluations: H403EvaluationRow[];
  block3: { status: string; result: Record<string, unknown> } | null;
  speakingEstimates: H403EstimateRow[];
  speakingObservationCount: number;
  speakingObservationSds: number[];
  voiceConsent: { documentVersion: string; revokedAt: string | null } | null;
  llmTransferConsent: boolean;
  weeklyReviewCount: number | null;
}

export async function fetchH403Artifacts(email: string): Promise<H403Artifacts> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const speech = await client.query<{
      id: string;
      attemptId: string;
      context: string;
      scripted: boolean;
      referenceText: string | null;
      status: string;
      pronScore: string | null;
      transcript: string | null;
      audioPresent: boolean;
      failureCode: string | null;
      retryCount: number;
      locale: string;
    }>(
      `select id, attempt_id as "attemptId", context, scripted, reference_text as "referenceText",
              status, pron_score::text as "pronScore", transcript,
              (audio_data is not null or audio_key is not null) as "audioPresent",
              failure_code as "failureCode", retry_count as "retryCount", locale
         from assessment.speech_assessments where learner_id = $1 order by created_at, id`,
      [userId],
    );
    const attempts = await client.query<{
      id: string;
      activityType: string;
      examPart: string;
      response: Record<string, unknown>;
      family: string;
    }>(
      `select id, activity_type as "activityType", exam_part as "examPart", response, family
         from learner.attempts where learner_id = $1 order by occurred_at, id`,
      [userId],
    );
    const evaluations = await client.query<{
      id: string;
      attemptId: string;
      kind: string;
      genre: string;
      taskRef: string;
      status: string;
      lowConfidence: boolean | null;
      selfAssessment: unknown;
      bands: Record<string, unknown> | null;
      runs: unknown;
    }>(
      `select id, attempt_id as "attemptId", kind, genre, task_ref as "taskRef", status,
              low_confidence as "lowConfidence", self_assessment as "selfAssessment", bands, runs
         from assessment.evaluations where learner_id = $1 order by created_at, id`,
      [userId],
    );
    const block3 = await client.query<{ status: string; result: Record<string, unknown> }>(
      `select status, result from assessment.placement_sessions
        where learner_id = $1 and block = 3 order by started_at desc limit 1`,
      [userId],
    );
    const estimates = await client.query<{
      mean: string;
      lo: string;
      hi: string;
      sd: string;
      provisional: boolean;
      source: string;
    }>(
      `select mean::text as mean, lo::text as lo, hi::text as hi, sd::text as sd, provisional, source
         from assessment.estimates where learner_id = $1 and skill = 'speaking'
        order by computed_at, id`,
      [userId],
    );
    const observations = await client.query<{ n: number }>(
      `select count(*)::int as n from assessment.score_observations
        where learner_id = $1 and skill = 'speaking'`,
      [userId],
    );
    const observationsSd = await client.query<{ sd: string }>(
      `select sd::text as sd from assessment.score_observations
        where learner_id = $1 and skill = 'speaking' order by recorded_at, id`,
      [userId],
    );
    const voice = await client.query<{ documentVersion: string; revokedAt: string | null }>(
      `select document_version as "documentVersion", revoked_at as "revokedAt"
         from identity.consents where user_id = $1 and kind = 'voice_recording'
        order by granted_at desc limit 1`,
      [userId],
    );
    const llm = await client.query<{ n: number }>(
      `select count(*)::int as n from identity.consents
        where user_id = $1 and kind = 'llm_transfer' and revoked_at is null`,
      [userId],
    );
    const weeklyTable = await client.query<{ t: string | null }>(
      "select to_regclass('coaching.weekly_reviews')::text as t",
    );
    let weeklyReviewCount: number | null = null;
    if (weeklyTable.rows[0]?.t) {
      const weekly = await client.query<{ n: number }>(
        'select count(*)::int as n from coaching.weekly_reviews where learner_id = $1',
        [userId],
      );
      weeklyReviewCount = weekly.rows[0]?.n ?? 0;
    }
    return {
      userId,
      speech: speech.rows.map((row) => ({
        ...row,
        pronScore: row.pronScore === null ? null : Number(row.pronScore),
      })),
      attempts: attempts.rows,
      evaluations: evaluations.rows,
      block3: block3.rows[0] ?? null,
      speakingEstimates: estimates.rows.map((row) => ({
        mean: Number(row.mean),
        lo: Number(row.lo),
        hi: Number(row.hi),
        sd: Number(row.sd),
        provisional: row.provisional,
        source: row.source,
      })),
      speakingObservationCount: observations.rows[0]?.n ?? 0,
      speakingObservationSds: observationsSd.rows.map((row) => Number(row.sd)),
      voiceConsent: voice.rows[0] ?? null,
      llmTransferConsent: (llm.rows[0]?.n ?? 0) > 0,
      weeklyReviewCount,
    };
  });
}

/** `GET /api/v1/voice/assessments/{id}` como el actor de la página (para A/B/roles). */
export async function voiceAssessmentStatus(
  page: { request: { get(url: string): Promise<{ status(): number }> } },
  assessmentId: string,
): Promise<number> {
  const response = await page.request.get(`/api/v1/voice/assessments/${assessmentId}`);
  return response.status();
}
