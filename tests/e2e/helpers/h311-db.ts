import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { fetchAttemptsDb, fetchLearnerItemsDb, type AttemptRowDb } from './practice-db';

/**
 * H-311 · helpers de BD del e2e de más práctica:
 * - sembrar un `first_encounter` de hoy para probar la ronda rápida sin
 *   recorrer todo H-207 (solo datos del alumno e2e);
 * - forzar el paso al cierre (review_finished_at) sin esperar el tope RN-03;
 * - leer Attempts/learner_items para comprobar que la ronda rápida no toca
 *   FSRS y que los phrasal verbs bien usados cuentan en productiva.
 * No toca `c1` real ni jobs: solo el alumno e2e creado por el spec.
 */
async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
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

/** Inserta un Attempt `first_encounter` de hoy para un ítem ya existente del alumno e2e. */
export async function seedFirstEncounterToday(
  email: string,
  itemId: string,
  nowYou: string
): Promise<string> {
  return await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const id = randomUUID();
    await client.query(
      `insert into learner.attempts
       (id, learner_id, learner_item_id, task_id, activity_type, track, exam_part,
        subskill_codes, verb, response, result, occurred_at, received_at, exam_item_id, family)
       values ($1,$2,$3,null,'first_encounter','productive','RUE1',$4::text[],'encountered',
               $5::jsonb,$6::jsonb,now(),now(),null,'production')`,
      [
        id,
        userId,
        itemId,
        ['RUE1.PHRV'],
        JSON.stringify({ nowYou, personalSentence: null }),
        JSON.stringify({
          firstEncounter: true,
          stateBefore: 'captured',
          stateAfter: 'noticed',
          nowYouAttempts: 1,
          copied: false,
          pendingEvaluation: false
        })
      ]
    );
    return id;
  });
}

/** Pasa la sesión activa del alumno e2e al cierre (review_finished_at) sin cerrarla. */
export async function forceReviewFinished(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      `update planning.practice_sessions
          set review_finished_at = now(), last_active_at = now()
        where learner_id = $1 and closed_at is null`,
      [userId]
    );
  });
}

export async function h311Attempts(email: string): Promise<AttemptRowDb[]> {
  return await fetchAttemptsDb(email);
}

export async function h311Items(email: string) {
  return await fetchLearnerItemsDb(email);
}
