import { expect, type Page } from '@playwright/test';
import {
  fillEncounterAnswer,
  submitEncounter,
  waitForFirstEncounter,
  type EncounterTurn,
} from './encounter';
import { deferPracticeItemsForEmail } from './h305-db';
import { settleUi } from './signin';
import { completeBlock1ToToday } from './session';

/**
 * H-307 · preludio y acciones del FirstEncounter para `sentence_feedback`.
 *
 * A-G usan el **FirstEncounter PHaVE (H-207)** (misma acción `?/first-encounter`
 * y misma tarjeta que captura; H-307 aplica a ambas). El preludio es el de
 * H-304: bloque 1 hasta Today + `deferPracticeItemsForEmail` → `/app/practice/session`
 * sirve el primer FirstEncounter PHaVE.
 *
 * Para llegar al estado de frase propia sin depender de ítems/claves del banco:
 * 2 fallos → reveal → copia exacta (el flujo H-207 ya probado), se rellena
 * `#encounter-own-sentence` y se pulsa `Check and continue`; el submit devuelve
 * data sin redirect y la UI pinta `#encounter-sentence-feedback` (o
 * `#encounter-pending` si RN-01 está lleno; 0 LLM/0 feedback).
 */

export interface OwnEncounterHandle {
  senseId: string;
  learnerItemId: string;
  attemptId: string;
  source: string;
}

export async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(120);
}

/** Concede `llm_transfer` por el flujo real (`/consent/llm` → "I agree"). */
export async function grantLlmTransfer(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  await expect(page.locator('#llm-consent')).toBeVisible();
  await expect(page.locator('#llm-consent-accept')).toHaveText('I agree');
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}

export async function onboard(page: Page, email: string): Promise<void> {
  await completeBlock1ToToday(page, email);
  await deferPracticeItemsForEmail(email);
  await ready(page);
}

/** Abre `/app/practice/session` y espera el FirstEncounter (PHaVE por defecto). */
export async function openFirstEncounter(
  page: Page,
  options: { source?: 'phave' | 'capture' } = {},
): Promise<{ turn: EncounterTurn; handle: OwnEncounterHandle }> {
  await page.goto('/app/practice/session');
  await ready(page);
  const article = page.locator('article.first-encounter');
  await expect(article).toBeVisible({ timeout: 30_000 });
  if (options.source) {
    await expect(article).toHaveAttribute('data-encounter-source', options.source);
  }
  const turn = await waitForFirstEncounter(page);
  const senseId = await article.getAttribute('data-sense-id');
  const source = (await article.getAttribute('data-encounter-source')) ?? '';
  const learnerItemId = await article
    .locator('input[name="learnerItemId"]')
    .first()
    .inputValue();
  const attemptId = await article.locator('input[name="attemptId"]').first().inputValue();
  if (!senseId) throw new Error('FirstEncounter sin data-sense-id');
  if (!learnerItemId || !attemptId) throw new Error('FirstEncounter sin learnerItemId/attemptId');
  return { turn, handle: { senseId, learnerItemId, attemptId, source } };
}

export interface ActionPostResult {
  httpStatus: number;
  text: string;
  parsed: unknown;
  /** `parsed.status` si el wrapper de acción lo trae; si no, `httpStatus`. */
  actionStatus: number;
}

/** POST directo a una acción (`x-sveltekit-action`) para 400/409/idempotencia. */
export async function postAction(
  page: Page,
  url: string,
  form: Record<string, string>,
): Promise<ActionPostResult> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(url, {
    headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
    form,
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const wrapped =
    parsed !== undefined && parsed !== null && typeof parsed === 'object' && 'status' in parsed
      ? (parsed as { status?: unknown }).status
      : null;
  return {
    httpStatus: response.status(),
    text,
    parsed,
    actionStatus: typeof wrapped === 'number' ? wrapped : response.status(),
  };
}

/** Campos ocultos actuales de `#encounter-answer-form` (para posts directos). */
export async function encounterFormFields(page: Page): Promise<Record<string, string>> {
  return await page.locator('#encounter-answer-form').evaluate((form) => {
    const data = new FormData(form as HTMLFormElement);
    const out: Record<string, string> = {};
    data.forEach((value, key) => {
      out[String(key)] = typeof value === 'string' ? value : value.name;
    });
    return out;
  });
}

/**
 * Deja el FirstEncounter listo para enviar la frase propia: 2 fallos → reveal
 * → copia exacta → rellena `#encounter-own-sentence`; **no** pulsa el submit
 * (útil para el caso offline: el submit falla antes de guardar). Devuelve los
 * campos ocultos del formulario para posts directos (idempotencia/300).
 */
export async function prepareOwnSentence(
  page: Page,
  ownSentence: string,
): Promise<{ handle: OwnEncounterHandle; fields: Record<string, string> }> {
  const article = page.locator('article.first-encounter');
  await expect(article).toBeVisible({ timeout: 30_000 });
  const senseId = await article.getAttribute('data-sense-id');
  const source = (await article.getAttribute('data-encounter-source')) ?? '';
  const learnerItemId = await article
    .locator('input[name="learnerItemId"]')
    .first()
    .inputValue();
  const attemptId = await article.locator('input[name="attemptId"]').first().inputValue();
  if (!senseId || !learnerItemId || !attemptId) {
    throw new Error('FirstEncounter sin ids para la frase propia');
  }
  const feedback = article.locator('#encounter-feedback');

  // 1.er fallo (reintentando si el submit cae antes de hidratar).
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await settleUi(page);
    await fillEncounterAnswer(page, 'not the missing words');
    await submitEncounter(page);
    await expect(feedback.locator('.alert__title')).toHaveText('Not quite');
    const attemptText = await article.locator('#encounter-attempt').innerText().catch(() => '');
    if (attemptText.trim() === 'Attempt 2 of 2') break;
    await page.waitForTimeout(150);
  }
  await expect(article.locator('#encounter-attempt')).toHaveText('Attempt 2 of 2');

  // 2.º fallo → reveal + copia obligatoria.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await settleUi(page);
    await fillEncounterAnswer(page, 'still not the missing words');
    await submitEncounter(page);
    if (await article.locator('#encounter-reveal').isVisible().catch(() => false)) break;
    await page.waitForTimeout(150);
  }
  const reveal = article.locator('#encounter-reveal');
  await expect(reveal, 'tras 2 fallos se muestra la respuesta').toBeVisible();
  const answer = (await article.locator('#encounter-reveal-answer').innerText()).trim();
  expect(answer.length, 'respuesta revelada no vacía').toBeGreaterThan(0);

  // Copia incorrecta no consume intento; copia exacta (con puntuación final).
  await fillEncounterAnswer(page, 'not the revealed answer');
  await submitEncounter(page);
  await expect(article.locator('#encounter-error')).toContainText(
    'Type the answer exactly as shown.',
  );
  await fillEncounterAnswer(page, `${answer}.`);
  await expect(page.locator('#encounter-own-sentence')).toBeEditable();
  await page.locator('#encounter-own-sentence').fill(ownSentence);
  await expect(page.locator('#encounter-own-sentence')).toHaveValue(ownSentence);
  const fields = await encounterFormFields(page);
  return { handle: { senseId, learnerItemId, attemptId, source }, fields };
}

/**
 * Como `prepareOwnSentence` pero pulsa `Check and continue`. **No** espera a
 * que avance: con frase propia el servidor devuelve data sin redirect y la UI
 * pasa a `sentence_feedback`/`pending`.
 */
export async function submitOwnSentenceByFailure(
  page: Page,
  ownSentence: string,
): Promise<OwnEncounterHandle> {
  const { handle } = await prepareOwnSentence(page, ownSentence);
  await submitEncounter(page);
  return handle;
}

export type FeedbackUiState =
  | 'checking'
  | 'result'
  | 'fallback'
  | 'consent'
  | 'reported'
  | 'pending';

/** Espera la salida del submit con frase: feedback (cualquier estado) o pending. */
export async function waitOwnSentenceOutcome(
  page: Page,
  expected: FeedbackUiState | FeedbackUiState[],
): Promise<FeedbackUiState> {
  const wanted = Array.isArray(expected) ? expected : [expected];
  const feedback = page.locator('#encounter-sentence-feedback');
  const pending = page.locator('#encounter-pending');
  const seen: FeedbackUiState[] = [];
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await feedback.isVisible().catch(() => false)) {
      const state = ((await feedback.getAttribute('data-state')) ?? '') as FeedbackUiState;
      if (state) {
        seen.push(state);
        if (wanted.includes(state)) return state;
      }
    }
    if (await pending.isVisible().catch(() => false)) {
      seen.push('pending');
      if (wanted.includes('pending')) return 'pending';
    }
    await page.waitForTimeout(80);
  }
  const errText = await page.locator('#encounter-error').innerText().catch(() => '');
  throw new Error(
    `H-307: no llegó ${wanted.join('/')} (visto: ${seen.join(',') || 'nada'}; url: ${page.url()}; error: ${errText.slice(0, 120)})`,
  );
}

/** Cierra el tour de feedback con Continue → `/app/practice/session`. */
export async function continueFromFeedback(page: Page): Promise<void> {
  const link = page.locator('#encounter-sentence-feedback-continue');
  await expect(link).toHaveAttribute('href', '/app/practice/session');
  await link.click();
  await expect(page).toHaveURL(/\/app\/practice\/session$/);
  await ready(page);
}
