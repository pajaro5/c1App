import 'dotenv/config';
import { spawn } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { createInvitedAccount, cleanupE2eAccounts } from './accounts';
import { acceptPrivacyNoticeIfRequired } from './consents';
import { settleUi } from './signin';
import { signInWithMagicLink } from './placement';
import {
  cleanupWritingArtifactsForEmail,
  fetchEvaluationById,
  realWritingWorkerEnv,
  runWritingEvaluationsOnce,
} from './h411-db';
import { startFakeWritingLlm } from './h411-eval';

/**
 * Helpers H-613 · preludio H-411 (`/app/writing` → `/app/result/[evaluationId]`
 * → autoevaluación → feedback) para impugnar un criterio. Sin LLM/Azure reales
 * (`fakeWritingWorkerEnv`); el challenge/panel se añade en `h613-*` según el
 * contrato §8.1 (tabla `assessment.challenges`, worker `challenge-v1`).
 */

/** Frase del ensayo que el estudiante puede citar en la impugnación. */
export const CHALLENGE_QUOTE = 'The city has changed a lot in recent years';

const ESSAY_POOL = [
  'Public',
  'transport',
  'matters',
  'for',
  'everyone',
  'in',
  'a',
  'modern',
  'city',
  'because',
  'it',
  'connects',
  'people',
  'with',
  'work',
  'and',
  'education',
  'while',
  'reducing',
  'traffic',
  'and',
  'pollution',
  'on',
  'busy',
  'roads',
  'during',
  'the',
  'week',
  'and',
  'at',
  'weekends',
  'too',
];

/**
 * Ensayo de exactamente 160 palabras con `CHALLENGE_QUOTE` como texto literal y
 * un marcador único (para comprobar que el texto del alumno no se reescribe).
 */
export function buildChallengeEssay(marker: string, quote: string = CHALLENGE_QUOTE): string {
  const quoteWords = quote.split(/\s+/);
  const words: string[] = [];
  for (let index = 0; index < 30; index++) words.push(ESSAY_POOL[index % ESSAY_POOL.length]!);
  words.push(marker);
  words.push(...quoteWords);
  words.push('because');
  let index = 0;
  while (words.length < 160) {
    words.push(ESSAY_POOL[(index + 11) % ESSAY_POOL.length]!);
    index += 1;
  }
  return `${words.join(' ')}.`;
}

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(120);
}

/** Concede `llm_transfer` por el flujo real (`/consent/llm` → "I agree"). */
export async function grantLlmTransferForChallenge(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  // H-316: acepta el aviso de privacidad si el gate aparece antes del LLM.
  if ((await page.locator('#privacy-consent').count()) > 0) {
    await acceptPrivacyNoticeIfRequired(page);
    await page.goto('/consent/llm');
    await ready(page);
  }
  await expect(page.locator('#llm-consent')).toBeVisible();
  await expect(page.locator('#llm-consent-accept')).toHaveText('I agree');
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}

export interface H411ChallengePrelude {
  evaluationId: string;
  attemptId: string;
  essay: string;
  quote: string;
  /** Banda inicial por criterio (la que devuelve H-411 tras el worker fake). */
  bands: Record<string, number>;
}

/**
 * Crea cuenta learner, envía un ensayo de 160 palabras por `/app/writing`
 * (llm_transfer + worker fake), abre `/app/result/[evaluationId]`, completa la
 * autoevaluación 4/3/3/3 y deja el feedback visible (donde H-613 ofrece
 * "I disagree").
 */
export async function openH411ForChallenge(
  page: Page,
  email: string,
  marker: string,
  initialBands: number[] = [3, 3, 3, 3],
): Promise<H411ChallengePrelude> {
  await signInWithMagicLink(page, email);
  await ready(page);
  await grantLlmTransferForChallenge(page);
  await page.goto('/app/writing');
  await ready(page);
  await expect(page.locator('#writing')).toBeVisible();
  const essay = buildChallengeEssay(marker);
  expect(essay.split(/\s+/), 'ensayo de 160 palabras').toHaveLength(160);
  await page.locator('#writing-text').fill(essay);
  await expect(page.locator('#writing-word-count')).toHaveAttribute('data-words', '160');
  await page.locator('#writing-submit').click();
  await expect(page).toHaveURL(/\/app\/result\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
  await ready(page);
  const evaluationId = new URL(page.url()).pathname.split('/').pop() ?? '';
  const writingFake = await startFakeWritingLlm({
    responses: [
      { mode: 'valid', bands: initialBands },
      { mode: 'valid', bands: initialBands },
    ],
  });
  try {
    const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(writingFake.url));
    expect(
      worker.status,
      `worker --writing-evaluations --once exit 0 (${worker.output.slice(-500)})`,
    ).toBe(0);
  } finally {
    await writingFake.close().catch(() => undefined);
  }
  await page.goto(`/app/result/${evaluationId}`);
  await ready(page);
  await expect(page.locator('#result-writing')).toHaveAttribute('data-evaluation-status', 'completed', {
    timeout: 20_000,
  });
  await expect(page.locator('#result-self-assessment')).toBeVisible();
  for (const [criterion, band] of [
    ['content', 4],
    ['communicative_achievement', 3],
    ['organisation', 3],
    ['language', 3],
  ] as const) {
    await page.locator(`#self-${criterion}-${band}`).check();
  }
  await page.locator('#self-assess-submit').click();
  await expect(page.locator('#result-writing')).toHaveAttribute('data-self-assessed', 'true');
  await expect(page.locator('#feedback')).toBeVisible();
  await ready(page);
  const evaluation = await fetchEvaluationById(evaluationId);
  const bands = (evaluation?.bands ?? {}) as Record<string, number>;
  return {
    evaluationId,
    attemptId: evaluation?.attemptId ?? '',
    essay,
    quote: CHALLENGE_QUOTE,
    bands,
  };
}

/** Crea una cuenta learner nueva y devuelve su email (para A/B). */
export async function newH613Learner(suffix: string): Promise<string> {
  return await createInvitedAccount('learner', `h613-${suffix}`);
}

export async function cleanupH613Accounts(): Promise<void> {
  await cleanupE2eAccounts().catch(() => undefined);
}

/**
 * Limpieza H-613: borra `assessment.challenges` (FK a evaluations) y luego
 * evaluaciones/attempts writing/ledger de H-411; cuentas e2e una vez al final.
 * Las tablas de panel/observaciones se amplían cuando product/auth fijen §8.1.
 */
export async function cleanupH613ForEmail(email: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (userId) {
      await client.query('delete from assessment.challenge_outbox where learner_id = $1', [userId]);
      await client.query('delete from assessment.challenges where learner_id = $1', [userId]);
      await client.query('delete from assessment.score_observations where learner_id = $1', [userId]);
      // El worker de challenge registra `challenge_eval` con learner_id null (sin
      // texto/quote); se limpia por purpose (c1 baseline ledger 0).
      await client.query("delete from ai.usage_ledger where purpose = 'challenge_eval'");
    }
  } finally {
    await client.end();
  }
  await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
}

export interface ChallengeWorkerOutcome {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
  summary: Record<string, unknown> | null;
}

/** Ejecuta `pnpm exec tsx src/worker.ts --challenges --once` con el entorno dado. */
export async function runChallengesOnce(
  env: Record<string, string | undefined> = {},
): Promise<ChallengeWorkerOutcome> {
  return await new Promise<ChallengeWorkerOutcome>((resolve, reject) => {
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    const child = spawn('pnpm', ['exec', 'tsx', 'src/worker.ts', '--challenges', '--once'], {
      cwd: process.cwd(),
      env: merged,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const output = `${stdout}\n${stderr}`;
      let summary: Record<string, unknown> | null = null;
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
          try {
            summary = JSON.parse(trimmed) as Record<string, unknown>;
          } catch {
            // línea no JSON
          }
        }
      }
      resolve({ status: code, stdout, stderr, output, summary });
    });
  });
}
