import { spawnSync } from 'node:child_process';
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Comprobaciones de BD para los e2e de la evaluación inicial.
 *
 * Usa `DATABASE_URL` (la base de la app en local/CI). Nunca se llama en el humo
 * contra producción (`E2E_BASE_URL`/`PROD_URL`): allí no hay BD accesible.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function isExternalTarget(): boolean {
  return Boolean(process.env.E2E_BASE_URL || process.env.PROD_URL);
}

function databaseUrl(): string | null {
  return process.env.DATABASE_URL ?? null;
}

/**
 * H-106 siembra `LearnerItem` recognized al completar PHaVE, lo que exige la
 * lista PHaVE importada en la BD de la app. Si falta (p. ej. un entorno recién
 * migrado), ejecuta `pnpm content:import phave` (idempotente). En CI el job
 * también lo hace explícitamente tras las migraciones.
 */
export async function ensurePhaveImported(): Promise<void> {
  if (isExternalTarget()) return;
  const url = databaseUrl();
  if (!url) return;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ count: string }>(
      `select count(*)::text as count
         from content.lexical_senses
        where source_list_id = 'phave-list-2014'`,
    );
    if (Number(rows[0]?.count ?? 0) === 288) return;

    const command = process.platform === 'win32' ? 'pnpm content:import phave' : 'pnpm';
    const args = process.platform === 'win32' ? [] : ['content:import', 'phave'];
    const result = spawnSync(command, args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      timeout: 120_000,
      env: { ...process.env, DATABASE_URL: url },
    });
    if (result.status !== 0) {
      throw new Error(
        `No se pudo importar PHaVE para los e2e (falta en la BD de la app).\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
      );
    }
  } finally {
    await client.end();
  }
}

export interface PlacementOutcome {
  learnerItemsRecognized: number;
  learnerItemsWithBothCards: number;
  sessionStatus: string | null;
  result: {
    vocabulary?: {
      unreliable?: boolean;
      range?: { lo?: number; hi?: number };
    };
    phave?: {
      initialBand?: number;
      recognizedCount?: number;
    };
  } | null;
}

/** Estado persistido de H-106 para el aprendiz con ese correo. */
export async function fetchPlacementOutcome(email: string): Promise<PlacementOutcome> {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const user = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = user.rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);

    const items = await client.query<{ recognized: string; both_cards: string }>(
      `select count(*) filter (where mastery_state = 'recognized' and origin = 'placement')::text as recognized,
              count(*) filter (
                where mastery_state = 'recognized' and origin = 'placement'
                  and receptive_fsrs is not null and productive_fsrs is not null
              )::text as both_cards
         from learner.learner_items
        where learner_id = $1`,
      [userId],
    );
    const session = await client.query<{
      status: string;
      result: PlacementOutcome['result'];
    }>(
      `select status, result
         from assessment.placement_sessions
        where learner_id = $1 and block = 1`,
      [userId],
    );
    return {
      learnerItemsRecognized: Number(items.rows[0]?.recognized ?? 0),
      learnerItemsWithBothCards: Number(items.rows[0]?.both_cards ?? 0),
      sessionStatus: session.rows[0]?.status ?? null,
      result: session.rows[0]?.result ?? null,
    };
  } finally {
    await client.end();
  }
}
