import 'dotenv/config';
import pg from 'pg';

/**
 * Helper de BD de H-312: fija el nivel de un ítem del learner e2e para probar
 * etiquetas de distintos niveles en el cierre. Solo toca el usuario e2e dado.
 */
export async function setH312ItemState(
  email: string,
  itemId: string,
  state: 'recognized' | 'produced_cued' | 'produced_free' | 'transferred'
): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      `update learner.learner_items li
          set mastery_state = $3, updated_at = now()
         from identity.users u
        where li.learner_id = u.id
          and li.id = $2
          and lower(u.email) = lower($1)`,
      [email, itemId, state]
    );
    if (rowCount !== 1) throw new Error('No se pudo fijar el nivel del ítem e2e H-312');
  } finally {
    await client.end();
  }
}
