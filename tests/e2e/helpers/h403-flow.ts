import 'dotenv/config';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import pg from 'pg';
import { cleanupE2eAccounts } from './accounts';
import { cleanupWritingArtifactsForEmail } from './h411-db';
import { cleanupPlacementWritingForEmail } from './h402-db';
import {
  cleanupAuditForEmail,
  cleanupSpeechForEmail,
  fakeSpeechWorkerEnv,
  runSpeechAssessOnce,
} from './h412-db';
import {
  completeBlock1AndBlock2ToHub,
  continueFromHubToWriting,
  ready,
} from './h402-flow';

/**
 * Helpers H-403 (#216) · PlacementSpeaking.
 *
 * Preludio (H-402 real, sin evaluación Writing lista): bloque 1 + etapa 1 +
 * bloque 2 → Writing PW-1 enviado sin `llm_transfer` (estado `not_authorized`)
 * → CTA `Continue to Speaking` → `/app/placement/speaking`.
 *
 * Workers: H-412 `--speech-assess --once` (fake) y H-403
 * `--speaking-evaluations --once` (fake/HTTP falso). Sin LLM/voz real.
 *
 * Limpieza: H-412 (speech/outbox/ledger/audit/voice consent), H-402
 * (placement/obs/estimates/plan), H-411 (evaluations/attempts writing/ledger) y
 * fallback directo por FKs (attempts speaking, invitaciones/consent/usuario)
 * para no dejar cuentas huérfanas.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const SPEAKING = '/app/placement/speaking';
export const SPEAKING_RESULT = '/app/placement/result';

/** Ensayo sintético de 160 palabras para el preludio Writing (no es texto de examen). */
export function syntheticEssay(): string {
  return Array.from({ length: 160 }, (_, index) => `qa${index % 7}`).join(' ');
}

export interface WorkerOutcome {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
  summary: Record<string, unknown> | null;
}

function lastJsonObject(output: string): Record<string, unknown> | null {
  const start = output.lastIndexOf('{');
  if (start < 0) return null;
  for (let end = output.length; end > start; end -= 1) {
    if (output[end - 1] !== '}') continue;
    try {
      return JSON.parse(output.slice(start, end)) as Record<string, unknown>;
    } catch {
      // sigue
    }
  }
  return null;
}

/** `pnpm exec tsx src/worker.ts --speaking-evaluations --once` (H-403). */
export async function runSpeakingEvaluationsOnce(
  env: Record<string, string | undefined> = {},
): Promise<WorkerOutcome> {
  return await new Promise<WorkerOutcome>((resolve, reject) => {
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    const child = spawn(
      'pnpm',
      ['exec', 'tsx', 'src/worker.ts', '--speaking-evaluations', '--once'],
      {
        cwd: REPO_ROOT,
        env: merged as NodeJS.ProcessEnv,
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('pnpm worker --speaking-evaluations: timeout'));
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

/** `--speech-assess --once` (fake; H-412) para los 3 audios de Speaking. */
export async function runSpeechAssessFake(
  env: Record<string, string | undefined> = {},
): Promise<WorkerOutcome> {
  return await runSpeechAssessOnce(fakeSpeechWorkerEnv(env));
}

/**
 * Preludio real: bloque 1+2 (H-401/H-402) → Writing enviado sin `llm_transfer`
 * (no se espera evaluación Writing) → CTA `Continue to Speaking` → Speaking.
 */
export async function openSpeaking(
  page: Page,
  email: string,
  route: 'easy' | 'hard' = 'easy',
): Promise<void> {
  await completeBlock1AndBlock2ToHub(page, email, route);
  await continueFromHubToWriting(page);
  await expect(page.locator('#placement-writing')).toBeVisible();
  const essay = syntheticEssay();
  await page.locator('#writing-draft').fill(essay);
  await expect(page.locator('#writing-wordcount')).toContainText('Words: 160 of 150–180');
  await page.locator('#writing-submit').click();
  await expect(page.locator('#placement-writing')).toHaveAttribute(
    'data-state',
    /^(not_authorized|pending|completed)$/,
    { timeout: 20_000 },
  );
  await ready(page);
  const continueLink = page.locator('#placement-continue-speaking');
  await expect(continueLink).toHaveText('Continue to Speaking');
  await expect(continueLink).toHaveAttribute('href', SPEAKING);
  await continueLink.click();
  await expect(page).toHaveURL(/\/app\/placement\/speaking$/);
  await ready(page);
  await expect(page.locator('#placement-speaking')).toBeVisible();
}

/** Contexto con permiso de micrófono (Chromium fake device por config) para H-403. */
export async function newSpeakingContext(browser: {
  newContext(options?: Record<string, unknown>): Promise<BrowserContext>;
}): Promise<BrowserContext> {
  return await browser.newContext({ permissions: ['microphone'] });
}

/** Permiso denegado: `getUserMedia` rechaza (para el test de error de micrófono). */
export async function denyMicrophone(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const md = navigator.mediaDevices;
    if (!md) return;
    Object.defineProperty(md, 'getUserMedia', {
      configurable: true,
      value: async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      },
    });
  });
}

/** Limpieza completa de un learner e2e de H-403 (sin tocar c1 real). */
export async function cleanupH403ForEmail(email: string): Promise<void> {
  // 1) Limpieza directa y autocontenida ANTES de borrar la cuenta: si un helper
  // falla (p. ej. `cleanupE2eAccounts` deja la cuenta o borra el usuario antes
  // de speech/evals/placement), no deben quedar filas huérfanas en c1.
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query(
      'delete from assessment.speech_outbox where learner_id = $1 or assessment_id in (select id from assessment.speech_assessments where learner_id = $1)',
      [userId],
    );
    await client.query('delete from assessment.speech_assessments where learner_id = $1', [userId]);
    await client.query('delete from assessment.evaluations where learner_id = $1', [userId]);
    await client.query('delete from assessment.placement_sessions where learner_id = $1', [userId]);
    await client.query('delete from assessment.score_observations where learner_id = $1', [userId]);
    await client.query('delete from assessment.estimates where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_snapshots where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_adjustments where learner_id = $1', [userId]);
    await client.query('delete from planning.slot_completions where learner_id = $1', [userId]);
    await client.query('delete from ai.usage_ledger where learner_id = $1', [userId]);
    await client.query(
      'delete from learner.review_logs where learner_item_id in (select id from learner.learner_items where learner_id = $1)',
      [userId],
    );
    await client.query('delete from learner.contexts where learner_id = $1', [userId]);
    await client.query('delete from learner.first_encounter_pending where learner_id = $1', [userId]);
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
    await client.query('delete from content.books where learner_id = $1', [userId]);
    await client.query('delete from identity.invitations where lower(email) = lower($1)', [email]);
    await client.query('delete from identity.consents where user_id = $1', [userId]);
    await client.query('delete from identity.users where id = $1', [userId]);
  } finally {
    await client.end();
  }
  // 2) Helpers H-412/H-402/H-411 (limpian auditoría/tts/caché/ledger global si
  // quedara algo) y limpieza de la cola global de cuentas e2e.
  await cleanupAuditForEmail(email).catch(() => undefined);
  await cleanupSpeechForEmail(email).catch(() => undefined);
  await cleanupPlacementWritingForEmail(email).catch(() => undefined);
  await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
}

/**
 * Limpia las cuentas e2e creadas (una sola vez, después de limpiar los datos de
 * cada email). No se llama dentro de `cleanupH403ForEmail`: `cleanupE2eAccounts`
 * borra TODAS las cuentas creadas y dejaría sin usuario a los emails aún no
 * limpiados (speech/evals/placement quedarían huérfanos).
 */
export async function cleanupH403Accounts(): Promise<void> {
  await cleanupE2eAccounts().catch(() => undefined);
}
