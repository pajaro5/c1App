import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers H-410 · lectura/limpieza de `assessment.calibration_runs` y auditoría
 * de la puerta (`public.audit_log`, acción `assessment.calibration_decided`).
 *
 * - `app` = `DATABASE_URL` (c1; lo usa `/admin`); `test` = `TEST_DATABASE_URL`
 *   (c1_test; lo usan los CLI/e2e que no deben tocar la BD de la app).
 * - No hay FK de `audit_log.actor_id` a `identity.users`: QA borra sus filas de
 *   auditoría de calibración antes de `cleanupE2eAccounts`. Las calibraciones
 *   son globales (no por learner): se guarda la línea base y se borran solo
 *   las filas creadas por el test.
 */

export type CalibrationDb = 'app' | 'test';

function dbUrl(which: CalibrationDb): string {
  // En CI el job e2e solo tiene `DATABASE_URL` (c1): los tests CLI usan c1 y
  // dejan la tabla en su baseline; en local `test` usa c1_test.
  const url = which === 'test' ? (process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL) : process.env.DATABASE_URL;
  if (!url) throw new Error(`Falta ${which === 'test' ? 'TEST_DATABASE_URL/DATABASE_URL' : 'DATABASE_URL'}`);
  return url;
}

async function withClient<T>(which: CalibrationDb, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: dbUrl(which) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export interface CalibrationRunRow {
  id: string;
  promptVersion: string;
  rubricVersion: string;
  anchorSetVersion: string;
  model: string;
  metrics: Record<string, unknown>;
  passed: boolean;
  runAt: string;
  autoTrigger: Record<string, unknown> | null;
  externalReference: Record<string, unknown>;
  decision: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionReason: string | null;
}

export async function fetchCalibrationRuns(which: CalibrationDb): Promise<CalibrationRunRow[]> {
  return withClient(which, async (client) => {
    const { rows } = await client.query<CalibrationRunRow>(
      `select id, prompt_version as "promptVersion", rubric_version as "rubricVersion",
              anchor_set_version as "anchorSetVersion", model, metrics, passed,
              run_at as "runAt", auto_trigger as "autoTrigger",
              external_reference as "externalReference", decision,
              decided_at as "decidedAt", decided_by as "decidedBy",
              decision_reason as "decisionReason"
         from assessment.calibration_runs
        order by run_at, id`,
    );
    return rows;
  });
}

export async function deleteCalibrationRuns(which: CalibrationDb, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await withClient(which, async (client) => {
    await client.query('delete from assessment.calibration_runs where id = any($1::uuid[])', [ids]);
  });
}

/** Borra todas las corridas (solo para `c1_test`, que debe quedar en baseline 0). */
export async function clearCalibrationRuns(which: CalibrationDb): Promise<void> {
  await withClient(which, async (client) => {
    await client.query('delete from assessment.calibration_runs');
  });
}

/** Limpia `ai.usage_ledger` (baseline 0; la CLI/calibración fake deja filas). */
export async function clearUsageLedger(which: CalibrationDb): Promise<void> {
  await withClient(which, async (client) => {
    await client.query('delete from ai.usage_ledger');
  });
}

export interface UsageLedgerRow {
  id: string;
  purpose: string;
  status: string;
  provider: string;
  model: string;
  promptVersion: string | null;
  attempts: number;
  learnerId: string | null;
}

/** Filas de `ai.usage_ledger` (H-410 bis: purpose external_reference). */
export async function fetchUsageLedger(which: CalibrationDb): Promise<UsageLedgerRow[]> {
  return withClient(which, async (client) => {
    const { rows } = await client.query<UsageLedgerRow>(
      `select id, purpose, status, provider, model, prompt_version as "promptVersion",
              attempts, learner_id as "learnerId"
         from ai.usage_ledger
        order by at, id`,
    );
    return rows;
  });
}

/** Borra solo las filas de ledger indicadas (preserva la linea base). */
export async function deleteUsageLedger(which: CalibrationDb, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await withClient(which, async (client) => {
    await client.query('delete from ai.usage_ledger where id = any($1::uuid[])', [ids]);
  });
}

export interface CalibrationAuditRow {
  id: string;
  action: string;
  details: Record<string, unknown>;
  at: string;
}

export async function fetchCalibrationAuditForEmail(
  email: string,
  which: CalibrationDb = 'app',
): Promise<CalibrationAuditRow[]> {
  return withClient(which, async (client) => {
    const { rows } = await client.query<CalibrationAuditRow>(
      `select a.id, a.action, a.details, a.at
         from public.audit_log a
         join identity.users u on u.id = a.actor_id
        where a.action = 'assessment.calibration_decided'
          and lower(u.email) = lower($1)
        order by a.at, a.id`,
      [email],
    );
    return rows;
  });
}

/** Borra las filas de auditoría de calibración del admin e2e (sin FK). */
export async function cleanupCalibrationAuditForEmail(
  email: string,
  which: CalibrationDb = 'app',
): Promise<void> {
  await withClient(which, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const actorId = rows[0]?.id;
    if (!actorId) return;
    await client.query(
      `delete from public.audit_log
        where actor_id = $1 and action = 'assessment.calibration_decided'`,
      [actorId],
    );
  });
}
