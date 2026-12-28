import 'dotenv/config';
import pg from 'pg';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Helpers H-411 (c1; `DATABASE_URL`):
 * - `fetchEvaluationById` / `fetchEvaluationsForEmail`: filas de
 *   `assessment.evaluations` (0021) del dueño (estado, bands, output, runs,
 *   low_confidence/source/sigma, calibrated, self_assessment, versiones,
 *   task_ref, timestamps; **sin** texto del alumno en output/bands).
 * - `fetchWritingAttemptsForEmail`: `learner.attempts` `activity_type='writing'`
 *   (familia free_production, `response={text,taskRef,genre,wordCount}`, ...).
 * - `runWritingEvaluationsOnce`: `pnpm worker -- --writing-evaluations --once`
 *   (cola y sale; resumen JSON sin PII) con el entorno dado (fake o HTTP falso).
 * - `cleanupWritingArtifactsForEmail`: borra evaluations/attempts writing/ledger
 *   del learner e2e; `h410-db` para calibration_runs/audit/ledger global.
 *
 * La limpieza de calibración H-410 (para Low confidence) reutiliza
 * `helpers/h410-calibration.ts`/`h410-db.ts` en el spec.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function dbUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h411-db');
  return url;
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: dbUrl() });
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

export interface EvaluationRow {
  id: string;
  learnerId: string;
  attemptId: string;
  kind: string;
  genre: string | null;
  taskRef: string;
  status: string;
  output: Record<string, unknown> | null;
  runs: unknown;
  lowConfidence: boolean;
  lowConfidenceSource: string | null;
  sigma: number | null;
  bands: Record<string, unknown> | null;
  selfAssessment: Record<string, unknown> | null;
  selfAssessmentAt: string | null;
  rubricVersion: string;
  promptVersion: string;
  anchorSetVersion: string;
  provider: string;
  model: string;
  calibrated: boolean;
  createdAt: string;
  completedAt: string | null;
}

const EVALUATION_COLUMNS = `id, learner_id as "learnerId", attempt_id as "attemptId", kind, genre,
  task_ref as "taskRef", status, output, runs, low_confidence as "lowConfidence",
  low_confidence_source as "lowConfidenceSource", sigma, bands,
  self_assessment as "selfAssessment", self_assessment_at as "selfAssessmentAt",
  rubric_version as "rubricVersion", prompt_version as "promptVersion",
  anchor_set_version as "anchorSetVersion", provider, model, calibrated,
  created_at as "createdAt", completed_at as "completedAt"`;

export async function fetchEvaluationById(id: string): Promise<EvaluationRow | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<EvaluationRow>(
      `select ${EVALUATION_COLUMNS} from assessment.evaluations where id = $1`,
      [id],
    );
    return rows[0] ?? null;
  });
}

export async function fetchEvaluationByAttempt(attemptId: string): Promise<EvaluationRow | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<EvaluationRow>(
      `select ${EVALUATION_COLUMNS} from assessment.evaluations where attempt_id = $1`,
      [attemptId],
    );
    return rows[0] ?? null;
  });
}

export async function fetchEvaluationsForEmail(email: string): Promise<EvaluationRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<EvaluationRow>(
      `select ${EVALUATION_COLUMNS} from assessment.evaluations
        where learner_id = $1
        order by created_at, id`,
      [userId],
    );
    return rows;
  });
}

export interface WritingAttemptRow {
  id: string;
  learnerId: string;
  activityType: string;
  family: string | null;
  examPart: string;
  subskillCodes: string[];
  verb: string;
  response: Record<string, unknown>;
  learnerItemId: string | null;
  taskId: string | null;
  examItemId: string | null;
  occurredAt: string;
}

export async function fetchWritingAttemptsForEmail(email: string): Promise<WritingAttemptRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<WritingAttemptRow>(
      `select id, learner_id as "learnerId", activity_type as "activityType", family,
              exam_part as "examPart", subskill_codes as "subskillCodes", verb, response,
              learner_item_id as "learnerItemId", task_id as "taskId",
              exam_item_id as "examItemId", occurred_at as "occurredAt"
         from learner.attempts
        where learner_id = $1 and activity_type = 'writing'
        order by occurred_at, id`,
      [userId],
    );
    return rows;
  });
}

export interface WritingWorkerOutcome {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
  /** Último resumen JSON del worker (`{processed,completed,partial,pending,...}`), si se pudo parsear. */
  summary: Record<string, unknown> | null;
}

function lastJsonObject(output: string): Record<string, unknown> | null {
  const lines = output.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!.trim();
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* sigue */
    }
  }
  return null;
}

/** Ejecuta el worker de evaluaciones Writing una vez (scan de `queued` y sale). */
export async function runWritingEvaluationsOnce(
  env: Record<string, string | undefined> = {},
): Promise<WritingWorkerOutcome> {
  return await new Promise<WritingWorkerOutcome>((resolve, reject) => {
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    // `pnpm exec tsx src/worker.ts …` evita el `--` extra que pnpm deja al
    // worker cuando se lanza desde Node con shell en Windows (el parser de
    // `worker.ts` no lo tolera; el comando manual `pnpm worker -- …` sí).
    const child = spawn('pnpm', ['exec', 'tsx', 'src/worker.ts', '--writing-evaluations', '--once'], {
      cwd: REPO_ROOT,
      env: merged as NodeJS.ProcessEnv,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('pnpm worker --writing-evaluations: timeout'));
    }, 180_000);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        status: code,
        stdout,
        stderr,
        output: `${stdout}\n${stderr}`,
        summary: lastJsonObject(stdout),
      });
    });
  });
}

/** Entorno del worker con `AI_MODE=real` + HTTP falso de DeepSeek (modelo deepseek-flash). */
export function realWritingWorkerEnv(baseUrl: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...process.env,
    DATABASE_URL: dbUrl(),
    AI_MODE: 'real',
    LLM_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: 'test-key-h411-not-real',
    DEEPSEEK_BASE_URL: baseUrl,
    LLM_MODEL: 'deepseek-flash',
    LLM_RETRY_BASE_MS: '1',
    LLM_TIMEOUT_RUBRIC_MS: '5000',
    LLM_TIMEOUT_SHORT_MS: '2000',
    ...extra,
  };
}

/** Entorno del worker con `AI_MODE=fake` (Writing determinista). */
export function fakeWritingWorkerEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...process.env,
    DATABASE_URL: dbUrl(),
    AI_MODE: 'fake',
    LLM_PROVIDER: '',
    DEEPSEEK_API_KEY: '',
    DEEPSEEK_BASE_URL: '',
    LLM_MODEL: '',
    ...extra,
  };
}

async function pgbossAvailable(client: pg.Client): Promise<boolean> {
  const { rows } = await client.query<{ table: string | null }>(
    "select to_regclass('pgboss.job')::text as table",
  );
  return Boolean(rows[0]?.table);
}

async function purgeWritingJobsForLearner(client: pg.Client, userId: string): Promise<number> {
  if (!(await pgbossAvailable(client))) return 0;
  const { rowCount } = await client.query(
    `delete from pgboss.job
      where name = 'writing-evaluation'
        and data->>'evaluationId' in (
          select id::text from assessment.evaluations where learner_id = $1
        )`,
    [userId],
  );
  return rowCount ?? 0;
}

/**
 * H-317: borra los trabajos `writing-evaluation` del learner e2e (incluidos
 * los que siguen en cola si el worker no llegó a correrlos). Devuelve cuántos
 * borró; no falla si `pgboss` no existe (p. ej. c1_test).
 */
export async function purgeWritingJobsForEmail(email: string): Promise<number> {
  return await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return 0;
    return await purgeWritingJobsForLearner(client, userId);
  });
}

/** H-317: trabajos de una evaluación concreta que quedan en `pgboss.job` (cualquier estado). */
export async function countWritingJobsForEvaluationIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  return await withClient(async (client) => {
    if (!(await pgbossAvailable(client))) return 0;
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from pgboss.job
        where name = 'writing-evaluation' and data->>'evaluationId' = any($1::text[])`,
      [ids],
    );
    return rows[0]?.n ?? 0;
  });
}

/**
 * Limpia evaluations + attempts `writing` + ledger del learner e2e (antes de
 * `cleanupE2eAccounts`; el ledger es por learner). No toca otros módulos.
 * H-317: también purga sus trabajos de `pgboss.job` antes de borrar las
 * evaluaciones, para no dejar nada en la cola de la base de Pablo.
 */
export async function cleanupWritingArtifactsForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await purgeWritingJobsForLearner(client, userId);
    await client.query('delete from assessment.evaluations where learner_id = $1', [userId]);
    await client.query(
      "delete from learner.attempts where learner_id = $1 and activity_type = 'writing'",
      [userId],
    );
    await client.query('delete from ai.usage_ledger where learner_id = $1', [userId]);
  });
}

export async function fetchUserIdForEmail(email: string): Promise<string> {
  return withClient((client) => userIdFor(client, email));
}

/** ¿Tiene `llm_transfer` activo el usuario e2e? (para depurar/verificar el worker). */
export async function hasActiveLlmTransferForEmail(email: string): Promise<boolean> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from identity.consents
        where user_id = $1 and kind = 'llm_transfer' and revoked_at is null`,
      [userId],
    );
    return (rows[0]?.n ?? 0) > 0;
  });
}

/**
 * Fixture de evaluation (permitido por `evaluacion.md` §12.5): ajusta el
 * snapshot `low_confidence_source`/`calibrated` sin cambiar bandas/feedback.
 * Se usa para mostrar la dispersión pura (`source='dispersion'`) cuando la
 * calibración vigente es low por external failing; el algoritmo de dispersión
 * se prueba con HTTP falso (`3.ª` corrida → `both`/`dispersion`).
 */
export async function setEvaluationLowSourceFixture(
  evaluationId: string,
  source: 'calibration' | 'dispersion' | 'both',
): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `update assessment.evaluations
          set low_confidence = true, low_confidence_source = $2, calibrated = true, sigma = 15
        where id = $1`,
      [evaluationId, source],
    );
  });
}

/** Cuenta apariciones del texto del alumno en auditoría y ledger (deben ser 0). */
export async function textLeaksInAuditOrLedger(
  marker: string,
): Promise<{ audit: number; ledger: number; evaluations: number }> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ audit: number; ledger: number; evaluations: number }>(
      `select
         (select count(*)::int from public.audit_log where details::text like '%' || $1 || '%') as audit,
         (select count(*)::int from ai.usage_ledger u where row_to_json(u)::text like '%' || $1 || '%') as ledger,
         (select count(*)::int from assessment.evaluations e
           where e.status in ('queued','running','pending','not_authorized','changed')
             and (coalesce(e.output::text,'') like '%' || $1 || '%'
                  or coalesce(e.runs::text,'') like '%' || $1 || '%'
                  or coalesce(e.bands::text,'') like '%' || $1 || '%')) as evaluations`,
      [marker],
    );
    return rows[0] ?? { audit: 0, ledger: 0, evaluations: 0 };
  });
}

/** Limpia TODO el ledger (baseline 0; la calibración fake/HTTP también escribe filas). */
export async function clearWritingUsageLedger(): Promise<void> {
  await withClient(async (client) => {
    await client.query('delete from ai.usage_ledger');
  });
}
