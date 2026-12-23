/**
 * Helpers de verificación R1 (H-101..H-106) desde fuera de los módulos.
 *
 * Usa únicamente `TEST_DATABASE_URL` (base de tests): nunca cae a
 * `DATABASE_URL` de desarrollo. Los CLI se ejecutan con
 * `DATABASE_URL = TEST_DATABASE_URL`.
 *
 * Todos los archivos R1 que truncan `content`/`learner`/`assessment` toman el
 * advisory lock `c1app-r1-integration` (además de `fileParallelism: false` en
 * vitest), para no pisarse entre sí.
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error(
    'TEST_DATABASE_URL es obligatorio para los tests de integración R1. ' +
      'Copia .env.example y ejecuta `pnpm db:test:setup`.',
  );
}

/** URL de la base de tests; los CLI la reciben como DATABASE_URL. */
export const testDatabaseUrl: string = testUrl;

/** Raíz del repo (este archivo vive en tests/integration/r1/). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const pool = new pg.Pool({ connectionString: testUrl });

let lockClient: pg.Client | null = null;

/**
 * Serializa los tests R1 que truncan las mismas tablas.
 *
 * Toma dos advisory locks en orden fijo: primero el de identity/learner
 * (`c1app-identity-integration`, que usan los tests de identity y learner) y
 * después el de content/assessment (`c1app-r1-integration`). Así también se
 * serializa frente a esos archivos si por error hay más de un runner contra la
 * misma base; el orden fijo evita ciclos (nadie más toma ambos).
 */
export async function acquireR1Lock(): Promise<void> {
  if (lockClient) return;
  lockClient = new pg.Client({ connectionString: testUrl });
  await lockClient.connect();
  await lockClient.query("select pg_advisory_lock(hashtext('c1app-identity-integration')::bigint)");
  await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
}

export async function releaseR1Lock(): Promise<void> {
  if (!lockClient) return;
  const client = lockClient;
  lockClient = null;
  try {
    await client.query("select pg_advisory_unlock(hashtext('c1app-r1-integration')::bigint)");
    await client.query("select pg_advisory_unlock(hashtext('c1app-identity-integration')::bigint)");
  } finally {
    await client.end();
  }
}

export async function closeR1Pool(): Promise<void> {
  await releaseR1Lock();
  await pool.end();
}

/**
 * Vacía todas las tablas de los esquemas indicados (solo en la base de tests).
 * Se introspecciona `pg_tables` para no depender de la lista exacta de tablas
 * de cada migración.
 */
export async function truncateSchemas(schemas: string[]): Promise<void> {
  const { rows } = await pool.query<{ schemaname: string; tablename: string }>(
    `select schemaname, tablename
       from pg_tables
      where schemaname = any($1::text[])
      order by schemaname, tablename`,
    [schemas],
  );
  if (rows.length === 0) return;
  const qualified = rows.map((row) => `"${row.schemaname}"."${row.tablename}"`).join(', ');
  await pool.query(`TRUNCATE TABLE ${qualified} RESTART IDENTITY CASCADE`);
}

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** stdout + stderr juntos, para buscar mensajes. */
  output: string;
}

function quoteArg(arg: string): string {
  return /\s/.test(arg) ? `"${arg}"` : arg;
}

/**
 * Ejecuta un script de package.json con `pnpm <script> ...` contra la base de
 * tests. Devuelve código de salida y salidas; no lanza si el comando falla.
 */
export function runPnpm(args: string[], options?: { timeoutMs?: number }): CliResult {
  const command = ['pnpm', ...args.map(quoteArg)].join(' ');
  const result = spawnSync(command, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: options?.timeoutMs ?? 120_000,
    shell: true,
    env: {
      ...process.env,
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    },
  });
  if (result.error) throw result.error;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  return { status: result.status, stdout, stderr, output: `${stdout}\n${stderr}` };
}

/**
 * Restaura la lista PHaVE en la base de tests al terminar un archivo que
 * truncó `content.*`. El job `test` de CI importa PHaVE antes de `pnpm test`;
 * si un archivo lo borra y no lo repone, los tests posteriores que asuman la
 * lista importada (H-106/siembra) fallarían.
 */
export async function restorePhaveBaseline(): Promise<void> {
  const result = runPnpm(['content:import', 'phave']);
  if (result.status !== 0) {
    throw new Error(`No se pudo restaurar PHaVE tras el test:\n${result.output}`);
  }
}

/** Directorio temporal que se borra al terminar el archivo de test. */
export function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Lee una fila escalar de la base de tests. */
export async function countRows(sqlText: string, params: unknown[] = []): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(sqlText, params);
  return Number(rows[0]?.count ?? 0);
}
