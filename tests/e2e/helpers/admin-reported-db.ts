import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers de BD para H-207 bis (`/admin` · lista de fichas reportadas). Solo
 * toca `content.encounter_cards` de la BD de la app (c1):
 * - deja el catálogo sin reportadas para probar el estado vacío;
 * - elige una ficha C-08 no reportada y la marca `reported`
 *   (`status` + `image_status`) para que aparezca en la lista del admin;
 * - restaura la ficha a `unreviewed`/`pending` al terminar.
 *
 * Los datos de la ficha (form/definition/now_you/...) se leen de C-08 en
 * runtime en el spec; nunca se copian a los asserts ni a los mensajes.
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

export interface ReportedCardSeed {
  senseId: string;
  cardId: string;
  rank: number;
  sense: number;
  form: string;
  definition: string;
}

/** Deja todas las fichas C-08 sin reportar (vacío determinista para el e2e). */
export async function resetReportedEncounterCards(): Promise<number> {
  return withClient(async (client) => {
    const result = await client.query(
      `update content.encounter_cards
          set status = 'unreviewed', image_status = 'pending'
        where status = 'reported' or image_status = 'reported'`,
    );
    return result.rowCount ?? 0;
  });
}

/** Primera ficha C-08 no reportada (orden rank/sense) y sus datos de resumen. */
export async function pickReportableCard(): Promise<ReportedCardSeed> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      sense_id: string;
      source_rank: number;
      source_sense_no: number;
      form: string;
      definition: string;
    }>(
      `select ec.sense_id, ls.source_rank, ls.source_sense_no, ec.form, ec.definition
         from content.encounter_cards ec
         join content.lexical_senses ls on ls.id = ec.sense_id
        where ec.status <> 'reported'
        order by ls.source_rank, ls.source_sense_no
        limit 1`,
    );
    const row = rows[0];
    if (!row) throw new Error('No hay fichas C-08 no reportadas para el e2e');
    return {
      senseId: row.sense_id,
      cardId: `PHV-${String(row.source_rank).padStart(3, '0')}-${row.source_sense_no}`,
      rank: row.source_rank,
      sense: row.source_sense_no,
      form: row.form,
      definition: row.definition,
    };
  });
}

/** Marca/desmarca una ficha como reportada (status e image_status). */
export async function setEncounterReported(senseId: string, reported: boolean): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `update content.encounter_cards
          set status = $2, image_status = $3
        where sense_id = $1`,
      [senseId, reported ? 'reported' : 'unreviewed', reported ? 'reported' : 'pending'],
    );
  });
}

/** Ficha concreta marcada como reportada (para el listado del admin). */
export async function seedReportedCard(): Promise<ReportedCardSeed> {
  const card = await pickReportableCard();
  await setEncounterReported(card.senseId, true);
  return card;
}

export async function countReportedEncounterCards(): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: string }>(
      "select count(*)::text as n from content.encounter_cards where status = 'reported'",
    );
    return Number(rows[0]?.n ?? 0);
  });
}
