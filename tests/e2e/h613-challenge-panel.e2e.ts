import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { realWritingWorkerEnv } from './helpers/h411-db';
import {
  CHALLENGE_QUOTE,
  cleanupH613Accounts,
  cleanupH613ForEmail,
  grantLlmTransferForChallenge,
  openH411ForChallenge,
  runChallengesOnce,
  type H411ChallengePrelude,
} from './helpers/h613-flow';
import { startFakeChallengeLlm } from './helpers/h613-eval';
import { fetchH613ForEmail, revokeLlmTransferForEmail } from './helpers/h613-db';

/**
 * H-613 · QA e2e de impugnación con cita y panel IA Writing (`evaluacion.md`
 * §8/§8.1, docs-v0.8.60; CU-18/CU-25a; RN-74/RN-93; task-145..149).
 *
 * Preludio H-411: `/app/writing` (llm_transfer, 160 palabras, worker HTTP falso
 * con bandas iniciales) → `/app/result/[evaluationId]` → autoevaluación 4/3/3/3
 * → feedback. Después: "I disagree" por criterio; cita literal 3–200;
 * requestedBand actual+1..5; reason ≤240; `?/challenge` (queued, sin LLM);
 * worker `--challenges --once` con `challenge-v1` (HTTP falso, nunca real).
 * - **A · sube → `changed`/reemplazo**: 3→4; nueva versión/punta; original
 *   conservada `changed`/`superseded_by`; banda nueva; outcome; DB/outbox/ledger;
 *   `not_escalatable`/`not_retryable`/`criterion_challenged`; axe/scroll/targets.
 * - **B · se mantiene → panel IA 3 corridas/mediana → `panel_changed`**:
 *   `kept` (3) → `Ask the AI panel` → `panel_queued` → 3 corridas [4,4,3] →
 *   mediana 4 → `panel_changed`; versión nueva; `panel_candidate=false`;
 *   anclas/prompt en las 3 llamadas; sin texto en outbox/ledger.
 * - **C · validación + pending/retry + offline/recarga + panel_kept + una
 *   abierta/por criterio + A/B/roles/404**: cita inválida/no encontrada (UI y
 *   servidor), banda inválida, motivo largo, criterio inválido; `pending`
 *   (`Your challenge is on its way.` + `Try again`), offline shell, retry →
 *   `kept`; panel con fallo → `pending` → retry 3×[3,3,3] → `panel_kept`
 *   (`panel_candidate=true`, sin versión nueva); `criterion_challenged`,
 *   `challenge_open`; otro learner 404, admin/tutor 403, anónimo sign-in.
 * - **D · sin `llm_transfer` → `not_authorized` (0 LLM) + retry tras consentir
 *   → `changed` 4→5; banda 5 sin `I disagree` (`not_eligible`)**.
 *
 * Sin LLM/Azure reales; sin ítems/claves/PII/transcripciones (texto sintético);
 * el texto del alumno nunca se reescribe; sin tutor humano; H-411 base/H-108
 * intactos; c1 con cuentas e2e y limpieza (challenges/outbox/observaciones/
 * evaluaciones/attempts/ledger); c1 5 runs/audio 288 intactos; c1_test baseline.
 */

const CAMPAIGN = 'h613';

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H613_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

function resultUrl(evaluationId: string): string {
  return `/app/result/${evaluationId}`;
}

function challengeButton(page: Page, criterion: string) {
  return page.locator(`#result-challenge-${criterion}`);
}

function challengeStatus(page: Page) {
  return page.locator('#challenge-status');
}

async function expectStatus(page: Page, status: string, timeout = 15_000): Promise<void> {
  await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', status, { timeout });
}

async function expectNoTutorOrVerdict(page: Page): Promise<void> {
  const text = (await page.locator('#result-writing').innerText())
    .replaceAll('AI evaluation · not an official score', '')
    .replaceAll('Low confidence', '');
  expect(text, 'sin tutor humano').not.toMatch(/\btutor\b/i);
  expect(text, 'sin pass/fail/aprobado/reprobado').not.toMatch(
    /\b(pass|fail|aprobado|reprobado)\b/i,
  );
}

async function openMore(page: Page): Promise<void> {
  const more = page.locator('#feedback-more');
  if ((await more.count()) === 0) return;
  if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await more.locator('summary').first().click();
  }
}

async function openChallengeForm(page: Page, criterion: string): Promise<void> {
  // H-316: criterios/evidencia/I disagree viven en More.
  await openMore(page);
  const button = challengeButton(page, criterion);
  await expect(button).toBeVisible();
  await expect(button).toHaveText('I disagree');
  await button.click();
  await expect(page.locator('#challenge-form')).toBeVisible();
  await expect(page.locator('#challenge-quote')).toBeFocused();
}

interface ChallengeFormInput {
  quote?: string;
  band?: number;
  reason?: string;
}

async function submitChallengeForm(page: Page, input: ChallengeFormInput): Promise<void> {
  if (input.quote !== undefined) await page.locator('#challenge-quote').fill(input.quote);
  if (input.band !== undefined) {
    await page.locator('#challenge-requested-band').selectOption(String(input.band));
  }
  if (input.reason !== undefined) await page.locator('#challenge-reason').fill(input.reason);
  await page.locator('#challenge-submit').click();
}

async function runWorkerWithFake(
  fakeUrl: string,
  expectSummary: Record<string, number>,
  label: string,
): Promise<void> {
  const worker = await runChallengesOnce(realWritingWorkerEnv(fakeUrl));
  expect(worker.status, `${label}: worker --challenges --once exit 0 (${worker.output.slice(-600)})`).toBe(0);
  expect(worker.summary, `${label}: resumen JSON`).toBeTruthy();
  for (const [key, value] of Object.entries(expectSummary)) {
    expect(Number(worker.summary?.[key]), `${label}: summary.${key} (${JSON.stringify(worker.summary)} | ${worker.output.slice(-400)})`).toBe(value);
  }
}

/**
 * POST directo a una acción (para errores de servidor 400/409). Usa el
 * protocolo de acciones de SvelteKit (`x-sveltekit-action` + `accept` JSON) y
 * lee `status` del resultado, como H-411; `fail()` responde HTTP 200 con el
 * estado real dentro del JSON.
 */
async function postAction(
  page: Page,
  evaluationId: string,
  action: string,
  form: Record<string, string>,
): Promise<{ status: () => number; text: string }> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(`${resultUrl(evaluationId)}?/${action}`, {
    headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
    form,
  });
  const text = await response.text();
  let status = response.status();
  try {
    const parsed = JSON.parse(text) as { status?: unknown };
    if (typeof parsed.status === 'number') status = parsed.status;
  } catch {
    // no JSON: HTTP status
  }
  return { status: () => status, text };
}

function rootBands(prelude: H411ChallengePrelude): Record<string, number> {
  return prelude.bands;
}

test.describe.configure({ mode: 'serial' });

test('A: impugna Language con cita literal 3→4 → challenge-v1 sube → changed/reemplazo (versión nueva, original changed), outcome, DB/outbox/ledger, sin tutor, axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
  const stamp = Date.now().toString(36);
  const marker = `h613a${stamp}`;
  try {
    const prelude = await openH411ForChallenge(page, email, marker, [3, 3, 3, 3]);
    const { evaluationId } = prelude;
    expect(rootBands(prelude), 'bandas iniciales 3/3/3/3').toEqual({
      content: 3,
      communicative_achievement: 3,
      organisation: 3,
      language: 3,
    });
    const evidencePage = page.locator('#result-writing');
    await expect(evidencePage).toHaveAttribute('data-self-assessed', 'true');
    await expect(page.locator('#feedback')).toBeVisible();
    await expect(page.locator('#result-essay')).toContainText(marker);
    await openMore(page);
    await expect(page.locator('#feedback-band-language')).toHaveAttribute('data-band', '3');
    await expect(page.locator('#result-self-assessment')).toHaveCount(0);
    for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
      await expect(challengeButton(page, criterion), `${criterion}: I disagree`).toHaveText('I disagree');
    }
    let snap = await fetchH613ForEmail(email);
    expect(snap.challenges, 'sin impugnaciones al inicio').toHaveLength(0);
    expect(snap.evaluations, '1 evaluación raíz').toHaveLength(1);
    expect(snap.root?.version).toBe(1);
    expect(snap.tip?.id).toBe(snap.root?.id);

    // ---------- formulario: cita literal, banda actual+1..5, motivo opcional ----------
    await openChallengeForm(page, 'language');
    await expect(page.locator('#challenge-criterion')).toContainText('Language');
    await expect(page.locator('#challenge-form')).toContainText('Challenge this band');
    await expect(page.locator('#challenge-quote')).toHaveAttribute('maxlength', '200');
    await expect(page.locator('#challenge-reason')).toHaveAttribute('maxlength', '240');
    const options = await page
      .locator('#challenge-requested-band option')
      .evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
    expect(options, 'solo actual+1..5').toEqual(['4', '5']);
    await page.locator('#challenge-quote').fill(CHALLENGE_QUOTE);
    await page.locator('#challenge-requested-band').selectOption('4');
    await page.locator('#challenge-reason').fill('The sentence shows a wider range than the band.');
    await page.locator('#challenge-submit').click();
    await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
      timeout: 20_000,
    });
    await expect(page.locator('#challenge-form')).toHaveCount(0);
    await expect(challengeStatus(page)).toContainText('Checking your challenge…');
    await expect(page.locator('#challenge-outcome')).toHaveCount(0);
    await expect(page.locator('#challenge-retry')).toHaveCount(0);
    await expect(page.locator('#challenge-escalate')).toHaveCount(0);
    snap = await fetchH613ForEmail(email);
    expect(snap.challenges, '1 impugnación queued').toHaveLength(1);
    let challenge = snap.challenges[0]!;
    expect(challenge.status, 'queued/running sin worker').toMatch(/^(queued|running)$/);
    expect(challenge.criterion).toBe('language');
    expect(challenge.quote).toBe(CHALLENGE_QUOTE);
    expect(challenge.quoteStart, 'quote_start UTF-16').toBe(prelude.essay.indexOf(CHALLENGE_QUOTE));
    expect(challenge.quoteEnd).toBe(prelude.essay.indexOf(CHALLENGE_QUOTE) + CHALLENGE_QUOTE.length);
    expect(challenge.reason).toBe('The sentence shows a wider range than the band.');
    expect(challenge.originalBand).toBe(3);
    expect(challenge.requestedBand).toBe(4);
    expect(challenge.evaluationId, 'evaluation_id = raíz').toBe(prelude.evaluationId);
    expect(snap.evaluations, 'sin versión antes del worker').toHaveLength(1);
    expect(snap.ledger.find((row) => row.purpose === 'challenge_eval'), 'sin LLM síncrono').toBeUndefined();
    const opened = snap.challengeOutbox.find((row) => row.eventType === 'ChallengeOpened');
    expect(opened, 'outbox ChallengeOpened').toBeTruthy();
    expect(opened!.payload).toMatchObject({ status: 'queued', criterion: 'language' });

    // Recarga con queued/running: se muestra el estado; sin retry/escalate.
    await page.reload();
    await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/);
    await expect(page.locator('#challenge-retry')).toHaveCount(0);

    // ---------- worker challenge-v1 rerun: 3 → 4 → changed ----------
    const fake = await startFakeChallengeLlm({ responses: [{ mode: 'valid', band: 4 }] });
    try {
      await runWorkerWithFake(fake.url, { scanned: 1, changed: 1 }, 'rerun changed');
      expect(fake.requests, '1 corrida challenge-v1').toHaveLength(1);
      expect(fake.requests[0]!.promptText, 'prompt challenge-v1 (segundo examinador)').toContain(
        'second, independent examiner',
      );
      expect(fake.requests[0]!.criterion).toBe('language');
      expect(fake.requests[0]!.firstBand).toBe(3);
      expect(fake.requests[0]!.requestedBand).toBe(4);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'changed');
      await expect(page.locator('#challenge-outcome')).toHaveText('The band changed from 3 to 4.');
      await expect(challengeButton(page, 'language'), 'criterio ya impugnado sin botón').toHaveCount(0);
      await expect(page.locator('#challenge-history-language')).toHaveAttribute(
        'data-challenge-history',
        'changed',
      );
      await expect(page.locator('#challenge-history-language')).toContainText(
        'This band is already challenged.',
      );
      await expect(page.locator('#challenge-retry')).toHaveCount(0);
      await expect(page.locator('#challenge-escalate')).toHaveCount(0);
      await expect(challengeButton(page, 'content'), 'otros criterios siguen impugnables').toBeVisible();

      // H-411: banda nueva mostrada (punta), autoevaluación inmutable, texto intacto.
      snap = await fetchH613ForEmail(email);
      expect(snap.evaluations, 'raíz + versión nueva').toHaveLength(2);
      const root = snap.root!;
      const tip = snap.tip!;
      expect(root.id, 'raíz').toBe(prelude.evaluationId);
      expect(root.status, 'original conservada como changed').toBe('changed');
      expect(root.supersededBy, 'original apunta a la nueva').toBe(tip.id);
      expect(root.bands?.language, 'original conserva 3').toBe(3);
      expect(root.version).toBe(1);
      expect(tip.version).toBe(2);
      expect(tip.parentEvaluationId).toBe(root.id);
      expect(tip.supersededBy).toBeNull();
      expect(tip.attemptId).toBe(root.attemptId);
      expect(tip.status).toBe('completed');
      expect(tip.changedCriterion).toBe('language');
      expect(tip.changedAt).toBeTruthy();
      expect(tip.bands, 'banda reemplazada solo en Language').toEqual({
        content: 3,
        communicative_achievement: 3,
        organisation: 3,
        language: 4,
      });
      expect(tip.selfAssessment, 'autoevaluación inmutable/copiada').toEqual(root.selfAssessment);
      expect(tip.promptVersion, 'prompt challenge@v1').toContain('challenge@v1');
      expect(tip.lowConfidence, 'low confidence de calibración').toBe(true);
      expect(tip.lowConfidenceSource).toBe('calibration');
      expect(Number(tip.sigma)).toBe(15);
      expect(snap.attempts, '1 Attempt writing').toHaveLength(1);
      expect(snap.attempts[0]!.text, 'texto del alumno intacto').toBe(prelude.essay);
      expect(snap.attempts[0]!.text).toContain(marker);
      expect(snap.attempts[0]!.text).toContain(CHALLENGE_QUOTE);

      challenge = snap.challenges[0]!;
      expect(challenge.status, 'challenge changed').toBe('changed');
      expect(challenge.rerunBand).toBe(4);
      expect(challenge.rerunEvaluationId, 'rerun = versión nueva').toBe(tip.id);
      expect(challenge.finalBand).toBe(4);
      expect(challenge.finalEvaluationId).toBe(tip.id);
      expect(challenge.failureCode).toBeNull();
      expect(challenge.escalatedAt).toBeNull();
      expect(challenge.completedAt).toBeTruthy();
      expect(challenge.panelBands).toBeNull();
      expect(challenge.panelCandidate).toBe(false);
      const completed = snap.challengeOutbox.find((row) => row.eventType === 'ChallengeCompleted');
      expect(completed, 'outbox ChallengeCompleted').toBeTruthy();
      expect(completed!.payload).toMatchObject({
        status: 'changed',
        criterion: 'language',
        originalBand: 3,
        requestedBand: 4,
        finalBand: 4,
        finalEvaluationId: tip.id,
      });
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual([
        'ChallengeOpened',
        'ChallengeCompleted',
      ]);
      for (const row of snap.challengeOutbox) {
        const payload = JSON.stringify(row.payload);
        expect(payload, 'outbox sin texto/quote/reason/PII').not.toContain(marker);
        expect(payload).not.toContain(prelude.essay);
        expect(payload).not.toContain(CHALLENGE_QUOTE);
        expect(payload).not.toContain(email);
        expect(payload).not.toContain('The sentence shows a wider range');
        expect(Object.keys(row.payload).sort()).toEqual(
          [
            'challengeId',
            'criterion',
            'evaluationId',
            'finalBand',
            'finalEvaluationId',
            'learnerId',
            'originalBand',
            'requestedBand',
            'status',
          ].sort(),
        );
      }
      expect(
        snap.ledger.find((row) => row.purpose === 'challenge_eval')?.count,
        'ledger challenge_eval = 1',
      ).toBe(1);

      // UI H-411: punta mostrada; banda 4/self 3; Low confidence/AI label; texto intacto.
      await expect(page.locator('#result-writing')).toHaveAttribute('data-evaluation-id', tip.id);
      await expect(page.locator('#result-writing')).toHaveAttribute('data-evaluation-status', 'completed');
      await openMore(page);
      await expect(page.locator('#feedback-band-language')).toHaveAttribute('data-band', '4');
      await expect(
        page.locator('#feedback-compare [data-criterion="language"]'),
      ).toHaveAttribute('data-ai-band', '4');
      await expect(
        page.locator('#feedback-compare [data-criterion="language"]'),
      ).toHaveAttribute('data-self-band', '3');
      await expect(page.locator('#feedback-low-confidence')).toBeVisible();
      await expect(page.locator('#feedback-ai-label')).toHaveText('AI evaluation · not an official score');
      await expect(page.locator('#result-essay')).toContainText(marker);
      await expectNoTutorOrVerdict(page);

      // Errores de servidor: escalate/retry sobre changed; criterio ya impugnado.
      expect((await postAction(page, evaluationId, 'escalate', { challengeId: challenge.id })).status(), 'not_escalatable').toBe(409);
      expect((await postAction(page, evaluationId, 'retry-challenge', { challengeId: challenge.id })).status(), 'not_retryable').toBe(409);
      expect(
        (
          await postAction(page, evaluationId, 'challenge', {
            criterion: 'language',
            quote: CHALLENGE_QUOTE,
            requestedBand: '5',
          })
        ).status(),
        'criterion_challenged',
      ).toBe(409);
      snap = await fetchH613ForEmail(email);
      expect(snap.challenges, 'sin impugnaciones nuevas').toHaveLength(1);
      expect(snap.evaluations, 'sin versiones nuevas').toHaveLength(2);

      // Recarga: misma punta/estado; idempotente.
      await page.reload();
      await readyPage(page);
      await expect(page.locator('#result-writing')).toHaveAttribute('data-evaluation-id', tip.id);
      await expectStatus(page, 'changed');
      await expect(page.locator('#challenge-outcome')).toHaveText('The band changed from 3 to 4.');
      snap = await fetchH613ForEmail(email);
      expect(snap.evaluations).toHaveLength(2);
      expect(snap.challenges).toHaveLength(1);

      // axe/scroll/targets (estado changed, con history).
      await setViewport(page, 1280);
      await maybeShot(page, 'h613-changed-1280');
      await expectNoAxeViolations(page, 'H-613 changed @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-613 changed @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h613-changed-390');
      await expectNoAxeViolations(page, 'H-613 changed @390');
      await setViewport(page, 1920);
      await expectNoAxeViolations(page, 'H-613 changed @1920');
      await setViewport(page, 1280);
      const contentBox = await challengeButton(page, 'content').boundingBox();
      expect(contentBox, 'I disagree caja').toBeTruthy();
      expect(contentBox!.height, 'I disagree ≥44').toBeGreaterThanOrEqual(44);
    } finally {
      await fake.close().catch(() => undefined);
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH613ForEmail(email).catch(() => undefined);
    await cleanupH613Accounts();
  }
});

test('B: se mantiene (kept 3) → Ask the AI panel → 3 corridas con anclas/mediana [4,4,3] → panel_changed (4) nueva versión, panel_candidate=false, sin tutor, axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
  const marker = `h613b${Date.now().toString(36)}`;
  try {
    const prelude = await openH411ForChallenge(page, email, marker, [3, 3, 3, 3]);
    await openChallengeForm(page, 'language');
    const bOptions = await page
      .locator('#challenge-requested-band option')
      .evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
    expect(bOptions, 'solo actual+1..5').toEqual(['4', '5']);
    await submitChallengeForm(page, {
      quote: CHALLENGE_QUOTE,
      band: 4,
      reason: 'The sentence deserves a higher band.',
    });
    await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
      timeout: 20_000,
    });

    const fake = await startFakeChallengeLlm({
      responses: [
        { mode: 'valid', band: 3 },
        { mode: 'valid', band: 4 },
        { mode: 'valid', band: 4 },
        { mode: 'valid', band: 3 },
      ],
    });
    try {
      // ---------- rerun se mantiene: kept 3, sin versión nueva ----------
      await runWorkerWithFake(fake.url, { scanned: 1, kept: 1 }, 'rerun kept');
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'kept');
      await expect(page.locator('#challenge-outcome')).toHaveText('The band stayed at 3.');
      await expect(page.locator('#challenge-escalate')).toBeVisible();
      await expect(page.locator('#challenge-escalate')).toHaveText('Ask the AI panel');
      await expect(page.locator('#challenge-retry')).toHaveCount(0);
      await expect(page.locator('#challenge-history-language')).toHaveAttribute(
        'data-challenge-history',
        'kept',
      );
      await expect(challengeButton(page, 'language')).toHaveCount(0);
      let snap = await fetchH613ForEmail(email);
      let challenge = snap.challenges[0]!;
      expect(challenge.status).toBe('kept');
      expect(challenge.rerunBand).toBe(3);
      expect(challenge.rerunEvaluationId, 'kept sin versión nueva').toBeNull();
      expect(challenge.finalBand, 'banda final = original').toBe(3);
      expect(challenge.finalEvaluationId, 'punta final = raíz').toBe(prelude.evaluationId);
      expect(challenge.escalatedAt).toBeNull();
      expect(challenge.panelBands).toBeNull();
      expect(snap.evaluations, 'sin versión nueva').toHaveLength(1);
      expect(snap.evaluations[0]!.status, 'original intacta').toBe('completed');
      expect(snap.attempts[0]!.text, 'texto intacto').toBe(prelude.essay);
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual(['ChallengeOpened']);

      // ---------- escalar al panel: panel_queued ----------
      await page.locator('#challenge-escalate').click();
      await expectStatus(page, 'panel_queued');
      await expect(page.locator('#challenge-panel-status')).toHaveText(
        'The AI panel is checking three independent readings.',
      );
      await expect(page.locator('#challenge-status')).toContainText('Checking your challenge…');
      await expect(page.locator('#challenge-outcome')).toHaveCount(0);
      await expect(page.locator('#challenge-escalate')).toHaveCount(0);
      await expect(page.locator('#challenge-retry')).toHaveCount(0);
      snap = await fetchH613ForEmail(email);
      challenge = snap.challenges[0]!;
      expect(challenge.status).toBe('panel_queued');
      expect(challenge.escalatedAt).toBeTruthy();
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual([
        'ChallengeOpened',
        'ChallengeEscalated',
      ]);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'panel_queued');
      await expect(page.locator('#challenge-panel-status')).toHaveText(
        'The AI panel is checking three independent readings.',
      );

      // ---------- panel: 3 corridas independientes con anclas; mediana [4,4,3] = 4 → panel_changed ----------
      await runWorkerWithFake(fake.url, { scanned: 1, panelChanged: 1 }, 'panel changed');
      expect(fake.requests, 'rerun 1 + panel 3').toHaveLength(4);
      const panelRequests = fake.requests.slice(1);
      expect(panelRequests, '3 corridas panel').toHaveLength(3);
      for (const request of panelRequests) {
        expect(request.criterion).toBe('language');
        expect(request.firstBand, 'ancla de banda dada').toBe(3);
        expect(request.requestedBand, 'ancla de banda pedida').toBe(4);
        expect(request.promptText, 'prompt challenge-v1 panel').toContain(
          'second, independent examiner',
        );
        expect(request.promptText, 'anclas C-04').toContain('Anchor texts');
      }
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'panel_changed');
      await expect(page.locator('#challenge-outcome')).toHaveText(
        'The AI panel changed the band from 3 to 4.',
      );
      await expect(page.locator('#challenge-panel-status')).toHaveCount(0);
      await expect(page.locator('#challenge-escalate')).toHaveCount(0);
      await expect(page.locator('#challenge-retry')).toHaveCount(0);
      await expect(page.locator('#challenge-history-language')).toHaveAttribute(
        'data-challenge-history',
        'panel_changed',
      );
      await expect(challengeButton(page, 'language')).toHaveCount(0);

      snap = await fetchH613ForEmail(email);
      expect(snap.evaluations, 'raíz + versión nueva').toHaveLength(2);
      const root = snap.root!;
      const tip = snap.tip!;
      expect(root.status).toBe('changed');
      expect(root.supersededBy).toBe(tip.id);
      expect(tip.version).toBe(2);
      expect(tip.parentEvaluationId).toBe(root.id);
      expect(tip.status).toBe('completed');
      expect(tip.changedCriterion).toBe('language');
      expect(tip.bands?.language).toBe(4);
      expect(tip.selfAssessment).toEqual(root.selfAssessment);
      expect(tip.promptVersion).toContain('challenge@v1');
      challenge = snap.challenges[0]!;
      expect(challenge.status).toBe('panel_changed');
      expect(challenge.rerunBand).toBe(3);
      expect(challenge.rerunEvaluationId, 'panel_changed sin rerun versionado').toBeNull();
      expect(challenge.panelBands, '3 bandas del panel').toEqual([4, 4, 3]);
      expect(Array.isArray(challenge.panelRuns) ? challenge.panelRuns.length : 0, 'panel_runs 3').toBe(3);
      expect(challenge.panelCandidate, '3 bandas distintas → no candidate').toBe(false);
      expect(challenge.finalBand, 'mediana 4').toBe(4);
      expect(challenge.finalEvaluationId).toBe(tip.id);
      expect(challenge.escalatedAt).toBeTruthy();
      expect(challenge.completedAt).toBeTruthy();
      expect(snap.attempts[0]!.text, 'texto intacto').toBe(prelude.essay);
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual([
        'ChallengeOpened',
        'ChallengeEscalated',
        'ChallengeCompleted',
      ]);
      const finalEvent = snap.challengeOutbox[2]!;
      expect(finalEvent.payload).toMatchObject({ status: 'panel_changed', finalBand: 4, finalEvaluationId: tip.id });
      for (const row of snap.challengeOutbox) {
        const payload = JSON.stringify(row.payload);
        expect(payload).not.toContain(marker);
        expect(payload).not.toContain(prelude.essay);
        expect(payload).not.toContain(CHALLENGE_QUOTE);
        expect(payload).not.toContain(email);
      }
      expect(
        snap.ledger.find((row) => row.purpose === 'challenge_eval')?.count,
        'ledger challenge_eval = 1 rerun + 3 panel',
      ).toBe(4);

      // UI: punta con Language 4; H-411 feedback/AI label/Low confidence; sin tutor.
      await expect(page.locator('#result-writing')).toHaveAttribute('data-evaluation-id', tip.id);
      await expect(page.locator('#feedback-band-language')).toHaveAttribute('data-band', '4');
      await expect(page.locator('#feedback-low-confidence')).toBeVisible();
      await expect(page.locator('#result-essay')).toContainText(marker);
      await expectNoTutorOrVerdict(page);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'panel_changed');
      await expect(page.locator('#challenge-outcome')).toHaveText(
        'The AI panel changed the band from 3 to 4.',
      );

      await setViewport(page, 1280);
      await maybeShot(page, 'h613-panel-changed-1280');
      await expectNoAxeViolations(page, 'H-613 panel_changed @1280');
      await setViewport(page, 390);
      await maybeShot(page, 'h613-panel-changed-390');
      await expectNoAxeViolations(page, 'H-613 panel_changed @390');
      await setViewport(page, 1280);
    } finally {
      await fake.close().catch(() => undefined);
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH613ForEmail(email).catch(() => undefined);
    await cleanupH613Accounts();
  }
});

test('C: validación de cita/banda/motivo/criterio, pending/retry, offline/recarga, panel_kept (3×[3,3,3], candidate), una abierta y por criterio, A/B/roles/404, axe/scroll', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
  const other = await createInvitedAccount('learner', `${CAMPAIGN}-c-other`);
  const admin = await createInvitedAccount('admin', `${CAMPAIGN}-c-admin`);
  const tutor = await createInvitedAccount('tutor', `${CAMPAIGN}-c-tutor`);
  const marker = `h613c${Date.now().toString(36)}`;
  try {
    const prelude = await openH411ForChallenge(page, email, marker, [3, 3, 3, 3]);
    const { evaluationId } = prelude;

    // ---------- validación local (UI): cita corta / cita que no está ----------
    await openChallengeForm(page, 'language');
    await page.locator('#challenge-quote').fill('a');
    await page.locator('#challenge-submit').click();
    await expect(page.locator('#challenge-error')).toBeVisible();
    await expect(page.locator('#challenge-error')).toHaveAttribute('role', 'alert');
    await expect(page.locator('#challenge-error')).toHaveText(
      'Write a quote from your text (3–200 characters).',
    );
    await expect(page.locator('#challenge-error')).toBeFocused();
    await page.locator('#challenge-quote').fill('This sentence is not in my essay at all.');
    await page.locator('#challenge-submit').click();
    await expect(page.locator('#challenge-error')).toHaveText("That sentence isn't in your text.");
    await expect(page.locator('#challenge-error')).toBeFocused();
    let snap = await fetchH613ForEmail(email);
    expect(snap.challenges, 'validación local no crea impugnación').toHaveLength(0);

    // Cancel: cierra el formulario y devuelve el foco al botón.
    await page.locator('#challenge-cancel').click();
    await expect(page.locator('#challenge-form')).toHaveCount(0);
    await expect(challengeButton(page, 'language')).toBeFocused();

    // ---------- validación de servidor (POST directo): 400, 0 filas ----------
    const invalidCases: Array<[string, Record<string, string>, number]> = [
      ['invalid_quote', { criterion: 'language', quote: 'a', requestedBand: '4', reason: '' }, 400],
      [
        'quote_not_found',
        { criterion: 'language', quote: 'This sentence is not in my essay at all.', requestedBand: '4', reason: '' },
        400,
      ],
      ['invalid_band', { criterion: 'language', quote: CHALLENGE_QUOTE, requestedBand: '3', reason: '' }, 400],
      [
        'invalid_reason',
        { criterion: 'language', quote: CHALLENGE_QUOTE, requestedBand: '4', reason: 'x'.repeat(241) },
        400,
      ],
      ['invalid_criterion', { criterion: 'bogus', quote: CHALLENGE_QUOTE, requestedBand: '4', reason: '' }, 400],
    ];
    for (const [label, form, expected] of invalidCases) {
      const response = await postAction(page, evaluationId, 'challenge', form);
      expect(response.status(), `${label} → ${expected}`).toBe(expected);
    }
    snap = await fetchH613ForEmail(email);
    expect(snap.challenges, 'validaciones de servidor no crean filas').toHaveLength(0);

    // ---------- challenge pending → retry → kept ----------
    const fake = await startFakeChallengeLlm({
      // completeJson: hasta 2 reintentos transitorios (3 intentos) por corrida.
      responses: [
        { mode: 'provider-error' },
        { mode: 'provider-error' },
        { mode: 'provider-error' },
        { mode: 'valid', band: 3 },
        { mode: 'provider-error' },
        { mode: 'provider-error' },
        { mode: 'provider-error' },
        { mode: 'valid', band: 3 },
        { mode: 'valid', band: 3 },
        { mode: 'valid', band: 3 },
      ],
    });
    try {
      await openChallengeForm(page, 'language');
      await submitChallengeForm(page, {
        quote: CHALLENGE_QUOTE,
        band: 4,
        reason: 'The sentence deserves a higher band.',
      });
      await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
        timeout: 20_000,
      });
      await runWorkerWithFake(fake.url, { scanned: 1, pending: 1 }, 'rerun pending');
      expect(fake.requests, '3 llamadas fallidas (2 reintentos transitorios)').toHaveLength(3);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'pending');
      await expect(page.locator('#challenge-status')).toContainText('Your challenge is on its way.');
      await expect(page.locator('#challenge-outcome')).toHaveCount(0);
      await expect(page.locator('#challenge-retry')).toBeVisible();
      await expect(page.locator('#challenge-retry')).toHaveText('Try again');
      await expect(page.locator('#challenge-escalate')).toHaveCount(0);
      snap = await fetchH613ForEmail(email);
      expect(snap.challenges[0]!.status).toBe('pending');
      expect(snap.challenges[0]!.failureCode).toBeTruthy();

      // Offline: la ruta no está cacheada; shell/aviso offline; al volver, pending y 1 fila.
      await page.evaluate(async () => {
        if ('serviceWorker' in navigator) {
          await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((resolve) => setTimeout(resolve, 5_000)),
          ]);
        }
      });
      await ctx.setOffline(true);
      await page.goto(resultUrl(evaluationId)).catch(() => undefined);
      await page.waitForTimeout(500);
      const offlineUrl = page.url();
      const offlineBody = await page.locator('body').innerText().catch(() => '');
      expect(
        offlineUrl.includes('/offline-shell') || /offline/i.test(offlineBody),
        `offline: shell o aviso (url=${offlineUrl})`,
      ).toBe(true);
      await ctx.setOffline(false);
      await page.goto(resultUrl(evaluationId));
      await readyPage(page);
      await expectStatus(page, 'pending');
      expect(snap.challenges, 'offline no cambia filas').toHaveLength(1);

      // Retry pending → queued → kept (3 mantenida).
      await page.locator('#challenge-retry').click();
      await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
        timeout: 20_000,
      });
      await expect(page.locator('#challenge-retry')).toHaveCount(0);
      await runWorkerWithFake(fake.url, { scanned: 1, kept: 1 }, 'retry kept');
      expect(fake.requests, 'retry = 4ª llamada').toHaveLength(4);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'kept');
      await expect(page.locator('#challenge-outcome')).toHaveText('The band stayed at 3.');
      await expect(page.locator('#challenge-escalate')).toBeVisible();

      // ---------- panel pending → retry → 3×[3,3,3] → panel_kept (candidate, sin versión) ----------
      await page.locator('#challenge-escalate').click();
      await expectStatus(page, 'panel_queued');
      await expect(page.locator('#challenge-panel-status')).toHaveText(
        'The AI panel is checking three independent readings.',
      );
      await runWorkerWithFake(fake.url, { scanned: 1, pending: 1 }, 'panel pending');
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'pending');
      await expect(page.locator('#challenge-retry')).toBeVisible();
      await expect(page.locator('#challenge-outcome')).toHaveCount(0);
      snap = await fetchH613ForEmail(email);
      expect(snap.challenges[0]!.status).toBe('pending');
      expect(snap.challenges[0]!.escalatedAt).toBeTruthy();
      expect(snap.challenges[0]!.failureCode).toBeTruthy();
      await page.locator('#challenge-retry').click();
      await expectStatus(page, 'panel_queued');
      await expect(page.locator('#challenge-panel-status')).toHaveText(
        'The AI panel is checking three independent readings.',
      );
      await runWorkerWithFake(fake.url, { scanned: 1, panelKept: 1 }, 'panel kept');
      expect(fake.requests, '3 fallos rerun + 1 kept + 3 fallos panel + 3 panel').toHaveLength(10);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'panel_kept');
      await expect(page.locator('#challenge-outcome')).toHaveText('The AI panel kept the band at 3.');
      await expect(page.locator('#challenge-panel-status')).toHaveCount(0);
      await expect(page.locator('#challenge-escalate')).toHaveCount(0);
      await expect(page.locator('#challenge-retry')).toHaveCount(0);
      await expect(page.locator('#challenge-history-language')).toContainText(
        'This band is already challenged.',
      );
      await expect(challengeButton(page, 'language')).toHaveCount(0);

      snap = await fetchH613ForEmail(email);
      expect(snap.evaluations, 'panel_kept no crea versión').toHaveLength(1);
      expect(snap.evaluations[0]!.status).toBe('completed');
      expect(snap.evaluations[0]!.version).toBe(1);
      const keptChallenge = snap.challenges[0]!;
      expect(keptChallenge.status).toBe('panel_kept');
      expect(keptChallenge.rerunBand).toBe(3);
      expect(keptChallenge.rerunEvaluationId).toBeNull();
      expect(keptChallenge.panelBands, '3×3 coinciden').toEqual([3, 3, 3]);
      expect(Array.isArray(keptChallenge.panelRuns) ? keptChallenge.panelRuns.length : 0).toBe(3);
      expect(keptChallenge.panelCandidate, '3 bandas coinciden → candidate').toBe(true);
      expect(keptChallenge.finalBand, 'mediana 3').toBe(3);
      expect(keptChallenge.finalEvaluationId, 'punta final = raíz').toBe(prelude.evaluationId);
      expect(keptChallenge.escalatedAt).toBeTruthy();
      expect(keptChallenge.completedAt).toBeTruthy();
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual([
        'ChallengeOpened',
        'ChallengeEscalated',
        'ChallengeCompleted',
      ]);
      expect(
        snap.ledger.find((row) => row.purpose === 'challenge_eval')?.count,
        'ledger: 1 rerun + 3 panel (fallos no registran usage)',
      ).toBe(4);

      // `criterion_challenged` directo; `challenge_open` al abrir otro criterio.
      expect(
        (
          await postAction(page, evaluationId, 'challenge', {
            criterion: 'language',
            quote: CHALLENGE_QUOTE,
            requestedBand: '4',
          })
        ).status(),
        'criterion_challenged',
      ).toBe(409);
      await openChallengeForm(page, 'content');
      await submitChallengeForm(page, { quote: CHALLENGE_QUOTE, band: 4, reason: '' });
      await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
        timeout: 20_000,
      });
      await expect(page.locator('#challenge-history-content')).toHaveAttribute(
        'data-challenge-history',
        /^(queued|running)$/,
      );
      await expect(challengeButton(page, 'organisation'), 'otra abierta: sin botón').toHaveCount(0);
      await expect(page.locator('#result-writing')).toContainText('You have an open challenge.');
      expect(
        (
          await postAction(page, evaluationId, 'challenge', {
            criterion: 'organisation',
            quote: CHALLENGE_QUOTE,
            requestedBand: '4',
          })
        ).status(),
        'challenge_open',
      ).toBe(409);
      await page.reload();
      await readyPage(page);
      await expect(page.locator('#challenge-history-language')).toHaveAttribute(
        'data-challenge-history',
        'panel_kept',
      );
      await expect(page.locator('#challenge-history-content')).toHaveAttribute(
        'data-challenge-history',
        /^(queued|running)$/,
      );
      await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/);
      await expect(page.locator('#challenge-outcome')).toHaveCount(0);
      snap = await fetchH613ForEmail(email);
      expect(snap.challenges, '2 impugnaciones (Language final + Content abierta)').toHaveLength(2);
      expect(snap.challenges.map((row) => row.criterion).sort()).toEqual(['content', 'language']);
      expect(snap.challenges.find((row) => row.criterion === 'content')!.status).toMatch(
        /^(queued|running)$/,
      );

      // ---------- A/B/roles/404 ----------
      const otherCtx = await browser.newContext();
      const adminCtx = await browser.newContext();
      const tutorCtx = await browser.newContext();
      const anonCtx = await browser.newContext();
      contexts.push(otherCtx, adminCtx, tutorCtx, anonCtx);
      const otherPage = await otherCtx.newPage();
      await signInWithMagicLink(otherPage, other);
      const otherGet = await otherPage.goto(resultUrl(evaluationId));
      expect(otherGet?.status(), 'otro learner 404').toBe(404);
      const otherOrigin = new URL(otherPage.url()).origin;
      const otherPost = await otherPage.request.post(`${resultUrl(evaluationId)}?/challenge`, {
        headers: { origin: otherOrigin, accept: 'application/json', 'x-sveltekit-action': 'true' },
        form: { criterion: 'language', quote: CHALLENGE_QUOTE, requestedBand: '4' },
      });
      const otherPostText = await otherPost.text();
      let otherPostStatus = otherPost.status();
      try {
        const parsed = JSON.parse(otherPostText) as { status?: unknown };
        if (typeof parsed.status === 'number') otherPostStatus = parsed.status;
      } catch {
        // no JSON
      }
      expect(otherPostStatus, 'otro learner no puede impugnar (404)').toBe(404);
      const adminPage = await adminCtx.newPage();
      await signInWithMagicLink(adminPage, admin);
      const adminGet = await adminPage.goto(resultUrl(evaluationId));
      expect(adminGet?.status(), 'admin 403').toBe(403);
      const tutorPage = await tutorCtx.newPage();
      await signInWithMagicLink(tutorPage, tutor);
      const tutorGet = await tutorPage.goto(resultUrl(evaluationId));
      expect(tutorGet?.status(), 'tutor 403').toBe(403);
      const anonPage = await anonCtx.newPage();
      await anonPage.goto(resultUrl(evaluationId));
      await expect(anonPage).toHaveURL(/\/sign-in/);
      snap = await fetchH613ForEmail(email);
      expect(snap.challenges, 'roles no alteran impugnaciones').toHaveLength(2);

      // axe/scroll/targets (Content abierta; Language final en historial).
      await setViewport(page, 1280);
      await maybeShot(page, 'h613-open-1280');
      await expectNoAxeViolations(page, 'H-613 open @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-613 open @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h613-open-390');
      await expectNoAxeViolations(page, 'H-613 open @390');
      await setViewport(page, 1280);
      await expectNoTutorOrVerdict(page);
    } finally {
      await fake.close().catch(() => undefined);
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    for (const address of [email, other, admin, tutor]) {
      await cleanupH613ForEmail(address).catch(() => undefined);
    }
    await cleanupH613Accounts();
  }
});

test('D: sin llm_transfer → not_authorized (0 LLM, enlace Account) + retry tras consentir → changed 4→5; banda 5 sin I disagree (not_eligible); una versión; axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-d`);
  const marker = `h613d${Date.now().toString(36)}`;
  try {
    // Content 5 (no impugnable); Language 4 (impugnable a 5).
    const prelude = await openH411ForChallenge(page, email, marker, [5, 4, 4, 4]);
    const { evaluationId } = prelude;
    expect(rootBands(prelude), 'bandas iniciales 5/4/4/4').toEqual({
      content: 5,
      communicative_achievement: 4,
      organisation: 4,
      language: 4,
    });
    await openMore(page);
    await expect(challengeButton(page, 'content'), 'banda 5 sin I disagree').toHaveCount(0);
    await expect(challengeButton(page, 'language')).toBeVisible();
    await expect(challengeButton(page, 'language')).toBeVisible();
    await expect(challengeButton(page, 'communicative_achievement')).toBeVisible();
    await expect(challengeButton(page, 'organisation')).toBeVisible();
    expect(
      (
        await postAction(page, evaluationId, 'challenge', {
          criterion: 'content',
          quote: CHALLENGE_QUOTE,
          requestedBand: '5',
        })
      ).status(),
      'content banda 5 → not_eligible',
    ).toBe(409);
    let snap = await fetchH613ForEmail(email);
    expect(snap.challenges, 'not_eligible no crea fila').toHaveLength(0);

    // Revocar llm_transfer: la reevaluación queda not_authorized sin llamar al LLM.
    expect(await revokeLlmTransferForEmail(email), 'consentimiento revocado').toBeGreaterThanOrEqual(1);
    await page.reload();
    await readyPage(page);
    const fake = await startFakeChallengeLlm({ responses: [{ mode: 'valid', band: 5 }] });
    try {
      await openChallengeForm(page, 'language');
      await submitChallengeForm(page, { quote: CHALLENGE_QUOTE, band: 5, reason: '' });
      await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
        timeout: 20_000,
      });
      await runWorkerWithFake(fake.url, { scanned: 1, notAuthorized: 1 }, 'sin consentimiento');
      expect(fake.requests, 'not_authorized: 0 LLM').toHaveLength(0);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'not_authorized');
      await expect(page.locator('#challenge-not-authorized')).toBeVisible();
      await expect(page.locator('#challenge-not-authorized')).toContainText(
        'AI evaluation is off. Turn on AI feedback in Account to challenge your band.',
      );
      await expect(page.locator('#challenge-not-authorized a[href="/account"]')).toBeVisible();
      await expect(page.locator('#challenge-status')).toContainText(
        'AI evaluation is off. Turn on AI feedback in Account to challenge your band.',
      );
      await expect(page.locator('#challenge-retry')).toBeVisible();
      await expect(page.locator('#challenge-outcome')).toHaveCount(0);
      await expect(page.locator('#challenge-escalate')).toHaveCount(0);
      snap = await fetchH613ForEmail(email);
      const notAuthorized = snap.challenges[0]!;
      expect(notAuthorized.status).toBe('not_authorized');
      expect(notAuthorized.failureCode).toBe('llm_transfer_required');
      expect(notAuthorized.rerunBand).toBeNull();
      expect(notAuthorized.rerunEvaluationId).toBeNull();
      expect(notAuthorized.finalBand).toBeNull();
      expect(notAuthorized.finalEvaluationId).toBeNull();
      expect(notAuthorized.completedAt).toBeNull();
      expect(snap.evaluations, 'sin versión').toHaveLength(1);
      expect(snap.ledger.find((row) => row.purpose === 'challenge_eval'), '0 LLM / 0 ledger').toBeUndefined();
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual(['ChallengeOpened']);

      // Consentir de nuevo (flujo real) → retry → queued → changed 4→5.
      await grantLlmTransferForChallenge(page);
      await page.goto(resultUrl(evaluationId));
      await readyPage(page);
      await expectStatus(page, 'not_authorized');
      await page.locator('#challenge-retry').click();
      await expect(challengeStatus(page)).toHaveAttribute('data-challenge-status', /^(queued|running)$/, {
        timeout: 20_000,
      });
      await runWorkerWithFake(fake.url, { scanned: 1, changed: 1 }, 'retry tras consentir');
      expect(fake.requests, '1 corrida challenge-v1').toHaveLength(1);
      expect(fake.requests[0]!.requestedBand).toBe(5);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'changed');
      await expect(page.locator('#challenge-outcome')).toHaveText('The band changed from 4 to 5.');
      await expect(page.locator('#challenge-history-language')).toHaveAttribute(
        'data-challenge-history',
        'changed',
      );
      await expect(challengeButton(page, 'language')).toHaveCount(0);
      await expect(challengeButton(page, 'content'), 'Content 5 sigue sin botón').toHaveCount(0);
      await expect(challengeButton(page, 'communicative_achievement')).toBeVisible();

      snap = await fetchH613ForEmail(email);
      expect(snap.evaluations).toHaveLength(2);
      const root = snap.root!;
      const tip = snap.tip!;
      expect(root.status).toBe('changed');
      expect(root.supersededBy).toBe(tip.id);
      expect(tip.version).toBe(2);
      expect(tip.bands, 'Language 5, Content 5, CA/Org 4').toEqual({
        content: 5,
        communicative_achievement: 4,
        organisation: 4,
        language: 5,
      });
      expect(tip.selfAssessment).toEqual(root.selfAssessment);
      const changed = snap.challenges[0]!;
      expect(changed.status).toBe('changed');
      expect(changed.rerunBand).toBe(5);
      expect(changed.rerunEvaluationId).toBe(tip.id);
      expect(changed.finalBand).toBe(5);
      expect(changed.finalEvaluationId).toBe(tip.id);
      expect(changed.failureCode, 'failure_code limpiado en retry').toBeNull();
      expect(changed.completedAt).toBeTruthy();
      expect(snap.attempts[0]!.text, 'texto intacto').toBe(prelude.essay);
      expect(snap.challengeOutbox.map((row) => row.eventType)).toEqual([
        'ChallengeOpened',
        'ChallengeCompleted',
      ]);
      expect(
        snap.ledger.find((row) => row.purpose === 'challenge_eval')?.count,
        'ledger challenge_eval = 1',
      ).toBe(1);
      expect(
        (
          await postAction(page, evaluationId, 'challenge', {
            criterion: 'content',
            quote: CHALLENGE_QUOTE,
            requestedBand: '5',
          })
        ).status(),
        'banda 5 not_eligible',
      ).toBe(409);
      expect(
        (
          await postAction(page, evaluationId, 'challenge', {
            criterion: 'language',
            quote: CHALLENGE_QUOTE,
            requestedBand: '5',
          })
        ).status(),
        'criterion_challenged',
      ).toBe(409);

      await expect(page.locator('#feedback-band-language')).toHaveAttribute('data-band', '5');
      await expect(page.locator('#feedback-band-content')).toHaveAttribute('data-band', '5');
      await expect(page.locator('#result-essay')).toContainText(marker);
      await expectNoTutorOrVerdict(page);
      await page.reload();
      await readyPage(page);
      await expectStatus(page, 'changed');
      await expect(page.locator('#challenge-outcome')).toHaveText('The band changed from 4 to 5.');

      await setViewport(page, 390);
      await maybeShot(page, 'h613-band5-390');
      await expectNoAxeViolations(page, 'H-613 band 5 @390');
      for (const width of [320, 390, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-613 band 5 @${width}`);
      }
      await setViewport(page, 1280);
    } finally {
      await fake.close().catch(() => undefined);
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH613ForEmail(email).catch(() => undefined);
    await cleanupH613Accounts();
  }
});

async function readyPage(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(150);
  // H-316: tras recargar, el detalle (criterios/I disagree) está en More.
  await openMore(page);
}
