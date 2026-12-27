import 'dotenv/config';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { cleanupH403Accounts, cleanupH403ForEmail, openSpeaking, runSpeechAssessFake, runSpeakingEvaluationsOnce, SPEAKING, syntheticEssay } from './h403-flow';
import { completeBlock1AndBlock2ToHub, continueFromHubToWriting, grantLlmTransfer, ready } from './h402-flow';
import { fakeWritingWorkerEnv, realWritingWorkerEnv, runWritingEvaluationsOnce } from './h411-db';
import { startFakeWritingLlm } from './h411-eval';
import { fakeSpeechWorkerEnv } from './h412-db';

/**
 * Helpers H-404 (#217) · preludios de `/app/placement/result` (punto de
 * partida). Reutiliza H-401/H-402/H-403:
 * - `openResultFull`: bloque 1+2 → Writing evaluado (llm_transfer + worker
 *   fake) → Speaking evaluado (3 clips + workers fake) → CTA H-403
 *   `Go to your starting point` → `/app/placement/result`.
 * - `openResultNoMic`: Writing enviado sin evaluación (`not_authorized`) →
 *   Speaking 5a (`?/skip-speaking`) → H-404 (Speaking σ=25).
 * - `openResultSpeakingPending`: Writing `not_authorized` + Speaking enviado
 *   sin workers (`pending`) → H-404 sin bandas inventadas.
 * - `openResultWritingPending`: Writing con llm_transfer enviado sin worker →
 *   `pending` → Speaking no-mic → H-404.
 * Sin LLM/Azure reales; c1 con cuentas e2e y limpieza.
 */

export const RESULT = '/app/placement/result';
export const WRITING = '/app/placement/writing';

function recordButton(page: Page) {
  return page.locator('#placement-speaking-record-button');
}
function stopButton(page: Page) {
  return page.locator('#placement-speaking-stop-button');
}
function timer(page: Page) {
  return page.locator('#placement-speaking-timer');
}
function playback(page: Page) {
  return page.locator('#placement-speaking-playback');
}

/** Graba un clip corto (Stop manual) en H-403. */
export async function recordClip(page: Page, ms = 700): Promise<void> {
  await expect(recordButton(page)).toBeEnabled();
  await expect(stopButton(page)).toBeDisabled();
  await expect(timer(page)).toHaveAttribute('data-state', 'idle');
  await recordButton(page).click();
  await expect(stopButton(page)).toBeEnabled();
  await expect(timer(page)).toHaveAttribute('data-state', 'recording');
  await page.waitForTimeout(ms);
  await stopButton(page).click();
  await expect(stopButton(page)).toBeDisabled();
  await expect(playback(page)).toBeVisible();
  await expect(playback(page)).toHaveAttribute('src', /^blob:/);
}

export async function continueClip(page: Page, next: 'part4_1' | 'part4_2' | 'review'): Promise<void> {
  await page.locator('#placement-speaking-continue').click();
  if (next === 'review') {
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'review');
  } else {
    await expect(page.locator('#placement-speaking-task')).toHaveAttribute('data-task', next);
  }
}

/** Graba 3 clips cortos y envía Speaking (sin workers); deja pending. */
export async function submitSpeakingShort(page: Page): Promise<void> {
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
  await recordClip(page);
  await continueClip(page, 'part4_1');
  await recordClip(page);
  await continueClip(page, 'part4_2');
  await recordClip(page);
  await continueClip(page, 'review');
  const submit = page.waitForRequest(
    (request) =>
      request.url().includes('/app/placement/speaking?/submit') && request.method() === 'POST',
  );
  await page.locator('#placement-speaking-submit').click();
  await submit;
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'pending', {
    timeout: 20_000,
  });
  await ready(page);
}

/** Acepta el consentimiento de voz y deja la pantalla en record. */
export async function acceptVoice(page: Page): Promise<void> {
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'consent');
  await page.locator('#placement-speaking-consent-accept').click();
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
}

/** CTA H-403 post-envío → H-404. */
export async function goToResultFromSpeaking(page: Page): Promise<void> {
  await expect(page.locator('#placement-speaking-continue')).toHaveAttribute('href', RESULT);
  await page.locator('#placement-speaking-continue').click();
  await expect(page).toHaveURL(/\/app\/placement\/result$/);
  await ready(page);
}

/**
 * Preludio completo: bloque 1+2 → Writing evaluado (llm_transfer + worker
 * fake) → Speaking evaluado (3 clips + workers fake) → H-404.
 */
export async function openResultFull(page: Page, email: string): Promise<void> {
  await completeBlock1AndBlock2ToHub(page, email, 'easy');
  await continueFromHubToWriting(page);
  await grantLlmTransfer(page);
  await page.goto(WRITING);
  await ready(page);
  await expect(page.locator('#placement-writing')).toBeVisible();
  const essay = syntheticEssay();
  await page.locator('#writing-draft').fill(essay);
  await expect(page.locator('#writing-wordcount')).toContainText('Words: 160 of 150–180');
  await page.locator('#writing-submit').click();
  await expect(page.locator('#placement-writing')).toHaveAttribute(
    'data-state',
    /^(pending|queued|running|completed)$/,
    { timeout: 20_000 },
  );
  await ready(page);
  const writingWorker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
  expect(
    writingWorker.status,
    `worker writing-evaluations exit 0 (${writingWorker.output.slice(-300)})`,
  ).toBe(0);
  await page.reload();
  await ready(page);
  await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'completed', {
    timeout: 20_000,
  });
  const continueSpeaking = page.locator('#placement-continue-speaking');
  await expect(continueSpeaking).toHaveText('Continue to Speaking');
  await continueSpeaking.click();
  await expect(page).toHaveURL(/\/app\/placement\/speaking$/);
  await ready(page);
  await acceptVoice(page);
  await submitSpeakingShort(page);
  const speechWorker = await runSpeechAssessFake();
  expect(speechWorker.status, 'worker speech-assess exit 0').toBe(0);
  const speakingWorker = await runSpeakingEvaluationsOnce(fakeSpeechWorkerEnv());
  expect(
    speakingWorker.status,
    `worker speaking-evaluations exit 0 (${speakingWorker.output.slice(-300)})`,
  ).toBe(0);
  await page.reload();
  await ready(page);
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'feedback', {
    timeout: 20_000,
  });
  await goToResultFromSpeaking(page);
}

/** No-mic 5a: Writing `not_authorized` + Speaking σ=25 → H-404. */
export async function openResultNoMic(page: Page, email: string): Promise<void> {
  await openSpeaking(page, email, 'easy');
  await acceptVoice(page);
  await page.locator('#placement-speaking-skip').click();
  await page.locator('#placement-speaking-no-mic-confirm').click();
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'no_mic', {
    timeout: 15_000,
  });
  await ready(page);
  await goToResultFromSpeaking(page);
}

/** Writing `not_authorized` + Speaking enviado sin workers (`pending`) → H-404. */
export async function openResultSpeakingPending(page: Page, email: string): Promise<void> {
  await openSpeaking(page, email, 'easy');
  await acceptVoice(page);
  await submitSpeakingShort(page);
  await goToResultFromSpeaking(page);
}

/** Writing partial (sin evidencia en `language`, bandas disponibles) + Speaking pending (sin workers) → H-404. */
export async function openResultPartial(page: Page, email: string): Promise<void> {
  await completeBlock1AndBlock2ToHub(page, email, 'easy');
  await continueFromHubToWriting(page);
  await grantLlmTransfer(page);
  await page.goto(WRITING);
  await ready(page);
  await page.locator('#writing-draft').fill(syntheticEssay());
  await expect(page.locator('#writing-wordcount')).toContainText('Words: 160 of 150–180');
  const fake = await startFakeWritingLlm({
    responses: [{ mode: 'no-evidence', criterion: 'language', bands: [4, 4, 4, 4] }],
  });
  try {
    await page.locator('#writing-submit').click();
    await expect(page.locator('#placement-writing')).toHaveAttribute(
      'data-state',
      /^(pending|queued|running)$/,
      { timeout: 20_000 },
    );
    await ready(page);
    const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
    expect(worker.status, `worker writing partial exit 0 (${worker.output.slice(-300)})`).toBe(0);
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'partial', {
      timeout: 20_000,
    });
    const continueSpeaking = page.locator('#placement-continue-speaking');
    await expect(continueSpeaking).toHaveText('Continue to Speaking');
    await continueSpeaking.click();
    await expect(page).toHaveURL(/\/app\/placement\/speaking$/);
    await ready(page);
    await acceptVoice(page);
    await submitSpeakingShort(page);
    await goToResultFromSpeaking(page);
  } finally {
    await fake.close().catch(() => undefined);
  }
}

/** Writing pending (llm_transfer, sin worker) + Speaking pending (sin workers) → H-404. */
export async function openResultBothPending(page: Page, email: string): Promise<void> {
  await completeBlock1AndBlock2ToHub(page, email, 'easy');
  await continueFromHubToWriting(page);
  await grantLlmTransfer(page);
  await page.goto(WRITING);
  await ready(page);
  await page.locator('#writing-draft').fill(syntheticEssay());
  await expect(page.locator('#writing-wordcount')).toContainText('Words: 160 of 150–180');
  await page.locator('#writing-submit').click();
  await expect(page.locator('#placement-writing')).toHaveAttribute(
    'data-state',
    /^(pending|queued|running)$/,
    { timeout: 20_000 },
  );
  await ready(page);
  // Evaluación Writing `queued`: H-402 no muestra el CTA (solo pending/partial/
  // completed/not_authorized), pero H-403 admite Speaking con Writing enviado.
  await page.goto(SPEAKING);
  await ready(page);
  await acceptVoice(page);
  await submitSpeakingShort(page);
  await goToResultFromSpeaking(page);
}

/** Writing con llm_transfer enviado sin worker (`pending`) + Speaking no-mic → H-404. */
export async function openResultWritingPending(page: Page, email: string): Promise<void> {
  await completeBlock1AndBlock2ToHub(page, email, 'easy');
  await continueFromHubToWriting(page);
  await grantLlmTransfer(page);
  await page.goto(WRITING);
  await ready(page);
  await page.locator('#writing-draft').fill(syntheticEssay());
  await expect(page.locator('#writing-wordcount')).toContainText('Words: 160 of 150–180');
  await page.locator('#writing-submit').click();
  await expect(page.locator('#placement-writing')).toHaveAttribute(
    'data-state',
    /^(pending|queued|running)$/,
    { timeout: 20_000 },
  );
  await ready(page);
  // Evaluación Writing `queued`: H-402 no muestra el CTA (solo pending/partial/
  // completed/not_authorized), pero H-403 admite Speaking con Writing enviado.
  await page.goto(SPEAKING);
  await ready(page);
  await acceptVoice(page);
  await page.locator('#placement-speaking-skip').click();
  await page.locator('#placement-speaking-no-mic-confirm').click();
  await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'no_mic', {
    timeout: 15_000,
  });
  await ready(page);
  await goToResultFromSpeaking(page);
}

/**
 * Limpieza H-404: H-403 (speech/evals/attempts/placement/ledger/consents/user) y
 * las cuentas e2e una sola vez. El borrado de la primera revisión semanal se
 * añade en `h404-db`/spec según la tabla real del contrato.
 */
export async function cleanupH404ForEmail(email: string): Promise<void> {
  // La primera revisión semanal (0026) referencia al learner; se borra antes
  // de que `cleanupH403ForEmail` elimine la cuenta (y también las cuentas).
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (userId) {
      await client.query('delete from coaching.weekly_reviews where learner_id = $1', [userId]);
    }
  } finally {
    await client.end();
  }
  await cleanupH403ForEmail(email).catch(() => undefined);
}

export async function cleanupH404Accounts(): Promise<void> {
  await cleanupH403Accounts();
}

/** `openSpeaking` reexport para conveniencia del spec. */
export { openSpeaking, SPEAKING };
