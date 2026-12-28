import pg from 'pg';
import { fetchUserIdForEmail } from './h411-db';

/**
 * H-316 · helper de BD para el e2e de Rewrite/prioridades.
 * Solo lectura de estado del alumno e2e (creado y limpiado por el spec);
 * nunca toca `c1` real ni datos de otros alumnos.
 */
function pool(): pg.Pool {
  return new pg.Pool({ connectionString: process.env.DATABASE_URL });
}

export interface H316State {
  writingAttempts: number;
  writingEvaluations: number;
  rewrites: number;
  planSnapshots: number;
  estimates: number;
  observations: number;
}

export async function fetchH316State(email: string): Promise<H316State> {
  const userId = await fetchUserIdForEmail(email);
  if (!userId) {
    return {
      writingAttempts: 0,
      writingEvaluations: 0,
      rewrites: 0,
      planSnapshots: 0,
      estimates: 0,
      observations: 0
    };
  }
  const client = pool();
  try {
    const [attempts, evaluations, rewrites, plans, estimates, observations] = await Promise.all([
      client.query<{ n: number }>(
        `select count(*)::int as n from learner.attempts where learner_id=$1 and activity_type='writing'`,
        [userId]
      ),
      client.query<{ n: number }>(
        `select count(*)::int as n from assessment.evaluations where learner_id=$1 and kind='writing'`,
        [userId]
      ),
      client.query<{ n: number }>(
        `select count(*)::int as n from assessment.writing_rewrites where learner_id=$1`,
        [userId]
      ),
      client.query<{ n: number }>(
        `select count(*)::int as n from planning.plan_snapshots where learner_id=$1`,
        [userId]
      ),
      client.query<{ n: number }>(
        `select count(*)::int as n from assessment.estimates where learner_id=$1`,
        [userId]
      ),
      client.query<{ n: number }>(
        `select count(*)::int as n from assessment.score_observations where learner_id=$1`,
        [userId]
      )
    ]);
    return {
      writingAttempts: attempts.rows[0]?.n ?? 0,
      writingEvaluations: evaluations.rows[0]?.n ?? 0,
      rewrites: rewrites.rows[0]?.n ?? 0,
      planSnapshots: plans.rows[0]?.n ?? 0,
      estimates: estimates.rows[0]?.n ?? 0,
      observations: observations.rows[0]?.n ?? 0
    };
  } finally {
    await client.end();
  }
}

/** Retrasa `created_at` de una evaluación del alumno e2e (para probar >2 min). */
export async function backdateH316Evaluation(
  email: string,
  evaluationId: string,
  secondsAgo: number
): Promise<void> {
  const userId = await fetchUserIdForEmail(email);
  if (!userId) throw new Error('H-316: usuario e2e no encontrado');
  const client = pool();
  try {
    await client.query(
      `update assessment.evaluations
          set created_at = now() - ($3 * interval '1 second')
        where id=$1 and learner_id=$2`,
      [evaluationId, userId, secondsAgo]
    );
  } finally {
    await client.end();
  }
}
