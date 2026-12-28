import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * H-315 · helper de BD para derivar el nivel de andamiaje en el e2e.
 * Inserta evaluaciones de escritura de PRÁCTICA (`task_ref='WEEKLY'`) del
 * alumno e2e para simular textos corregidos; nunca toca la evaluación inicial
 * ni `c1` real ni jobs. La cuenta e2e se limpia con `cleanupE2eAccounts`.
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

export async function seedPracticeEvaluation(
  email: string,
  orgBand: number,
  secondsAgo: number
): Promise<string> {
  return await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email]
    );
    const userId = rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);
    const id = randomUUID();
    await client.query(
      `insert into assessment.evaluations
       (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
        low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
        prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
       values ($1,$2,$3,'writing','essay','WEEKLY','completed',null,null,false,null,null,$4::jsonb,
               null,null,'test','test','test','fake','fake',false,
               now() - ($5 * interval '1 second'), now() - ($5 * interval '1 second'))`,
      [
        id,
        userId,
        randomUUID(),
        JSON.stringify({ content: 4, communicative_achievement: 4, organisation: orgBand, language: 4 }),
        secondsAgo
      ]
    );
    return id;
  });
}
