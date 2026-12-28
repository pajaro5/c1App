import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * H-317 · datos de la tarjeta Writing de Today y del estado real del feedback.
 * Solo fixtures sintéticos (sin texto de alumnos, ítems, claves ni PII):
 * - `seedCreativeTaskForCurrentWeek`: consigna semanal fija para poder enviar
 *   sin LLM de tarea (el feedback de chunk va por el fake del worker/app).
 * - `setLatestWritingEvaluationStatus`: mueve la evaluación semanal a
 *   queued/running (en curso), pending (fallida) o completed (lista) y
 *   permite retrasar `created_at` para probar el aviso de >2 min.
 */
async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h317-db');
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

async function currentWeekFor(client: pg.Client, userId: string): Promise<string> {
  const { rows } = await client.query<{ week_start: string }>(
    `select to_char(week_start, 'YYYY-MM-DD') as week_start
       from learner.drafts
      where learner_id = $1 and kind = 'weekly_writing'
      order by week_start desc limit 1`,
    [userId],
  );
  const week = rows[0]?.week_start;
  if (!week) throw new Error('No hay draft semanal para h317-db');
  return week;
}

export async function seedCreativeTaskForCurrentWeek(email: string, chunkIds: string[]): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const week = await currentWeekFor(client, userId);
    const task = {
      version: 'creative-task-v1',
      promptVersion: 'creative-task-v1',
      genre: 'essay',
      taskText:
        'Write a short essay about a familiar question. Give two points and explain which one matters more.',
      reader: 'An educated reader who wants a clear opinion',
      purpose: 'Write a short essay that supports your view with reasons.',
      points: [
        'Explain your first point with an example.',
        'Explain your second point and compare it.',
        'Say which point matters more and why.',
      ],
      wordCount: { min: 180, max: 220 },
      chunkIds,
      generatedAt: new Date().toISOString(),
    };
    await client.query(
      `update learner.drafts
          set task = $2::jsonb,
              task_prompt_version = 'creative-task-v1',
              task_generated_at = now(),
              updated_at = now()
        where learner_id = $1 and kind = 'weekly_writing' and week_start = $3::date`,
      [userId, JSON.stringify(task), week],
    );
  });
}

/**
 * Deja el draft semanal enviado con un Attempt y una evaluación writing, sin
 * crear trabajo en `pgboss` (el worker del entorno de Pablo no debe tocarlo).
 * Sirve para probar los estados reales de la UI de forma determinista.
 */
export async function seedSubmittedCreative(
  email: string,
  input: {
    text: string;
    status: H317EvaluationStatus;
    createdAt?: Date;
    bands?: Record<string, number> | null;
  },
): Promise<{ evaluationId: string; attemptId: string }> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const week = await currentWeekFor(client, userId);
    const now = new Date();
    const createdAt = input.createdAt ?? now;
    const attemptId = randomUUID();
    const evaluationId = randomUUID();
    const ready = input.status === 'completed' || input.status === 'partial';
    const bands = ready
      ? (input.bands ?? {
          content: 3,
          communicative_achievement: 3,
          organisation: 3,
          language: 3,
        })
      : null;
    await client.query(
      `insert into learner.attempts
        (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
       values ($1,$2,'writing','productive','W1',$3::text[],'write',$4::jsonb,null,$5,'free_production')`,
      [
        attemptId,
        userId,
        ['W1.CONTENT'],
        JSON.stringify({ text: input.text, taskRef: 'WEEKLY', genre: 'essay', wordCount: input.text.trim().split(/\s+/).length }),
        now,
      ],
    );
    await client.query(
      `insert into assessment.evaluations
        (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
         low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
         prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
       values ($1,$2,$3,'writing','essay','WEEKLY',$4,null,null,false,null,null,$5::jsonb,null,null,
         'h317-test','h317-test','h317-test','fake','fake',false,$6,$7)`,
      [evaluationId, userId, attemptId, input.status, bands ? JSON.stringify(bands) : null, createdAt, ready ? now : null],
    );
    await client.query(
      `update learner.drafts
          set text = $3,
              attempt_id = $4,
              evaluation_id = $5,
              submitted_at = $6,
              genre = 'essay',
              updated_at = $6,
              chunk_usage = $7::jsonb
        where learner_id = $1 and kind = 'weekly_writing' and week_start = $2::date`,
      [
        userId,
        week,
        input.text,
        attemptId,
        evaluationId,
        createdAt,
        JSON.stringify({ state: 'ready', confirmedAt: now.toISOString(), chunks: [] }),
      ],
    );
    return { evaluationId, attemptId };
  });
}

export type H317EvaluationStatus = 'queued' | 'running' | 'pending' | 'completed' | 'partial';

export interface H317EvaluationFixture {
  evaluationId: string;
  status: H317EvaluationStatus;
  createdAt?: Date;
  bands?: Record<string, number> | null;
}

export async function setLatestWritingEvaluationStatus(
  email: string,
  fixture: H317EvaluationFixture,
): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const ready = fixture.status === 'completed' || fixture.status === 'partial';
    const bands = ready
      ? (fixture.bands ?? {
          content: 3,
          communicative_achievement: 3,
          organisation: 3,
          language: 3,
        })
      : null;
    const { rows } = await client.query<{ id: string }>(
      `select id from assessment.evaluations
        where learner_id = $1 and kind = 'writing'
        order by created_at desc limit 1`,
      [userId],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('No hay evaluación writing para h317-db');
    await client.query(
      `update assessment.evaluations
          set status = $2,
              created_at = coalesce($3::timestamptz, created_at),
              completed_at = case when $2 in ('completed','partial') then now() else null end,
              bands = $4::jsonb,
              low_confidence = false
        where id = $1`,
      [id, fixture.status, fixture.createdAt ? fixture.createdAt.toISOString() : null, bands ? JSON.stringify(bands) : null],
    );
  });
}
