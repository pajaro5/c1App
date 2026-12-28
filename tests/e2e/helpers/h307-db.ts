import pg from 'pg';

/**
 * H-307 · helpers de BD del e2e `sentence_feedback` (solo learners e2e).
 *
 * - `learner.sentence_feedback` (0024): una fila por Attempt; **sin la frase**
 *   del alumno (vive en `learner.attempts`).
 * - `ai.usage_ledger`: `purpose='sentence_feedback'`, sin texto.
 * - `public.audit_log`: `sentence_feedback.reported` solo ids.
 * - Admin: filas `reported=true` que pinta `#admin-sentence-feedback`.
 * - Limpieza: feedback/ledger/audit/review_logs + `cleanupH304LearnerData`
 *   (contexts, pending, attempts, learner_items, capturas/libros).
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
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

export interface SentenceFeedbackRow {
  id: string;
  attemptId: string;
  learnerItemId: string | null;
  senseId: string | null;
  status: 'done' | 'failed' | 'not_authorized';
  verdict: 'correct' | 'minor' | 'incorrect' | null;
  explanation: string | null;
  example: string | null;
  /** H-309: tip de naturalidad (ambos o ninguno). */
  tipFragment: string | null;
  tipNote: string | null;
  /** H-309: 0 = inicial; 1/2 = reintentos; retryOf = Attempt raíz. */
  retryOf: string | null;
  retryIndex: number;
  failureCode: 'timeout' | 'network' | 'invalid_output' | 'provider_error' | null;
  promptVersion: string;
  reported: boolean;
  reportedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FeedbackDbRow {
  id: string;
  attempt_id: string;
  learner_item_id: string | null;
  sense_id: string | null;
  status: 'done' | 'failed' | 'not_authorized';
  verdict: 'correct' | 'minor' | 'incorrect' | null;
  explanation: string | null;
  example: string | null;
  tip_fragment: string | null;
  tip_note: string | null;
  retry_of: string | null;
  retry_index: number;
  failure_code: 'timeout' | 'network' | 'invalid_output' | 'provider_error' | null;
  prompt_version: string;
  reported: boolean;
  reported_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapFeedback(row: FeedbackDbRow): SentenceFeedbackRow {
  return {
    id: row.id,
    attemptId: row.attempt_id,
    learnerItemId: row.learner_item_id,
    senseId: row.sense_id,
    status: row.status,
    verdict: row.verdict,
    explanation: row.explanation,
    example: row.example,
    tipFragment: row.tip_fragment,
    tipNote: row.tip_note,
    retryOf: row.retry_of,
    retryIndex: row.retry_index,
    failureCode: row.failure_code,
    promptVersion: row.prompt_version,
    reported: row.reported,
    reportedAt: row.reported_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FEEDBACK_COLUMNS = `id, attempt_id, learner_item_id, sense_id, status, verdict, explanation,
  example, tip_fragment, tip_note, retry_of, retry_index, failure_code, prompt_version, reported,
  reported_at, created_at, updated_at`;

export async function fetchSentenceFeedbackForEmail(
  email: string,
): Promise<SentenceFeedbackRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<FeedbackDbRow>(
      `select ${FEEDBACK_COLUMNS} from learner.sentence_feedback
        where learner_id = $1 order by created_at, id`,
      [userId],
    );
    return rows.map(mapFeedback);
  });
}

export async function fetchSentenceFeedbackByAttempt(
  attemptId: string,
): Promise<SentenceFeedbackRow | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<FeedbackDbRow>(
      `select ${FEEDBACK_COLUMNS} from learner.sentence_feedback
        where attempt_id = $1 limit 1`,
      [attemptId],
    );
    return rows[0] ? mapFeedback(rows[0]) : null;
  });
}

/** Filas `reported=true` que ve el admin (global; sin frase/email). */
export async function fetchReportedSentenceFeedback(): Promise<
  Array<{
    attemptId: string;
    learnerItemId: string | null;
    senseId: string | null;
    verdict: string | null;
    explanation: string | null;
    example: string | null;
    reportedAt: string | null;
  }>
> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      attempt_id: string;
      learner_item_id: string | null;
      sense_id: string | null;
      verdict: string | null;
      explanation: string | null;
      example: string | null;
      reported_at: string | null;
    }>(
      `select attempt_id, learner_item_id, sense_id, verdict, explanation, example, reported_at
         from learner.sentence_feedback
        where reported = true
        order by reported_at nulls last, id`,
    );
    return rows.map((row) => ({
      attemptId: row.attempt_id,
      learnerItemId: row.learner_item_id,
      senseId: row.sense_id,
      verdict: row.verdict,
      explanation: row.explanation,
      example: row.example,
      reportedAt: row.reported_at,
    }));
  });
}

/** Auditoría `sentence_feedback.reported` del learner (solo ids; sin texto/PII). */
export async function fetchSentenceFeedbackAudit(email: string): Promise<
  Array<{
    id: string;
    action: string;
    actorId: string | null;
    subjectType: string | null;
    subjectId: string | null;
    details: Record<string, unknown> | null;
  }>
> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      action: string;
      actor_id: string | null;
      subject_type: string | null;
      subject_id: string | null;
      details: Record<string, unknown> | null;
    }>(
      `select id, action, actor_id, subject_type, subject_id, details
         from public.audit_log
        where action = 'sentence_feedback.reported' and actor_id = $1
        order by at`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorId: row.actor_id,
      subjectType: row.subject_type,
      subjectId: row.subject_id,
      details: row.details,
    }));
  });
}

/** Filas del ledger con `purpose='sentence_feedback'` (sin texto). */
export async function fetchSentenceFeedbackLedger(email: string): Promise<
  Array<{
    purpose: string;
    status: string;
    errorCode: string | null;
    attempts: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    model: string;
  }>
> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      purpose: string;
      status: string;
      error_code: string | null;
      attempts: number;
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
      model: string;
    }>(
      `select purpose, status, error_code, attempts, prompt_tokens, completion_tokens,
              total_tokens, model
         from ai.usage_ledger
        where learner_id = $1 and purpose = 'sentence_feedback'
        order by at, id`,
      [userId],
    );
    return rows.map((row) => ({
      purpose: row.purpose,
      status: row.status,
      errorCode: row.error_code,
      attempts: row.attempts,
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      totalTokens: row.total_tokens,
      model: row.model,
    }));
  });
}

/** Nº de ReviewLogs del learner (H-307 no debe crear ninguno). */
export async function countReviewLogsForEmail(email: string): Promise<number> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n
         from learner.review_logs rl
         join learner.learner_items li on li.id = rl.learner_item_id
        where li.learner_id = $1`,
      [userId],
    );
    return rows[0]?.n ?? 0;
  });
}

/**
 * Limpia todo lo creado por H-307 para un learner e2e y **también su cuenta**
 * (invitación/consentimientos/usuario): el ledger `sentence_feedback` y las
 * filas de intento/ítem se borran antes de eliminar al usuario, de modo que
 * `cleanupE2eAccounts` (que se llama después) no deje huérfanos si falla un
 * paso intermedio. No toca otros usuarios ni calibración/audio.
 */
export async function cleanupH307ForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    // Orden por FKs: feedback antes de attempts; review_logs antes de items;
    // ledger/auditoría independientes; usuario al final (invitación/consents antes).
    await client.query("delete from ai.usage_ledger where learner_id = $1 and purpose = 'sentence_feedback'", [
      userId,
    ]);
    await client.query(
      "delete from public.audit_log where action = 'sentence_feedback.reported' and actor_id = $1",
      [userId],
    );
    await client.query('delete from learner.sentence_feedback where learner_id = $1', [userId]);
    await client.query(
      'delete from learner.review_logs where learner_item_id in (select id from learner.learner_items where learner_id = $1)',
      [userId],
    );
    await client.query('delete from learner.contexts where learner_id = $1', [userId]);
    await client.query('delete from learner.first_encounter_pending where learner_id = $1', [userId]);
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
    await client.query('delete from content.books where learner_id = $1', [userId]);
    await client.query('delete from identity.invitations where lower(email) = lower($1)', [email]);
    await client.query(
      'delete from identity.consents where user_id = (select id from identity.users where id = $1)',
      [userId],
    );
    await client.query('delete from identity.users where id = $1', [userId]);
  });
}
