import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  fetchEvaluationById,
  fetchWritingAttemptsForEmail,
  cleanupWritingArtifactsForEmail,
  clearWritingUsageLedger,
  fakeWritingWorkerEnv,
  fetchUserIdForEmail,
  hasActiveLlmTransferForEmail,
  realWritingWorkerEnv,
  runWritingEvaluationsOnce,
  setEvaluationLowSourceFixture,
  textLeaksInAuditOrLedger,
} from './helpers/h411-db';
import { startFakeWritingLlm, type FakeWritingResponse } from './helpers/h411-eval';
import {
  cleanupCalibrationAuditForEmail,
  deleteCalibrationRuns,
  fetchCalibrationRuns,
} from './helpers/h410-db';
import { makeExternalDir, removeExternalDir, runCalibrate } from './helpers/h410-calibration';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { settleUi } from './helpers/signin';

/**
 * H-411 · QA e2e de evaluación Writing asíncrona, autoevaluación y feedback
 * (`evaluacion.md` §12 v1.2, contrato `docs/h411-writing`; CU-16; card #213):
 * - `/app/writing`: consigna PW-1, textarea 150–180 palabras, contador, sin
 *   timer; `?/submit` → Attempt `writing`/`free_production` + evaluación
 *   `queued` (o `not_authorized` sin `llm_transfer`, 0 LLM/0 job) → 303
 *   `/app/result/[evaluationId]`.
 * - Job `writing-evaluation`; worker `pnpm worker -- --writing-evaluations
 *   --once` (cola y sale; exit 0; resumen JSON sin PII); load/acciones nunca
 *   llaman al LLM. 2 corridas; 3.ª si difieren ≥2; media floor / mediana;
 *   JSON/criterios inválidos o proveedor caído → `pending` + retry.
 * - `/app/result/[evaluationId]` solo dueño; **autoevaluación antes de ver**:
 *   antes de `?/self-assessment` ni bandas/citas/strength/mejoras/why/
 *   lowConfidence/σ/versiones en HTML/`__data.json`; self 0–5 inmutable;
 *   después feedback `writing-feedback-v1`: `strength` primero, 0–2 mejoras,
 *   4 criterios con banda/evidencia (offsets UTF-16) y `Why this band?`
 *   (`<details>`), etiqueta `AI evaluation · not an official score`,
 *   `Low confidence` + σ15/10, `partial`; sin `I disagree` (H-413).
 * - Evidencia: cita inválida se descarta; criterio sin citas → banda omitida +
 *   `partial`; strength inválido → null + `partial`; mejora con cita inválida o
 *   suggestion con 6+ palabras seguidas → descartada; >2 mejoras → recorte a 2.
 * - Low confidence: calibración H-410 (`state!=='approved' || !run.passes ||
 *   !currentPassing`) o dispersión (rango >1 tras 3.ª); σ15/10;
 *   `lowConfidenceSource` calibration/divergence/both. e2e: (a) sin calibración
 *   → σ15/calibration; (b) aprobada+passes+external passing → σ10 sin low;
 *   (c) 3.ª dispersa → σ15/dispersion; (d) external failing → low.
 * - Privacidad/A-B: texto, citas y feedback solo dueño; nunca URL/logs/audit/
 *   admin/tutor/`__data.json` ajeno.
 *
 * Sin clave DeepSeek ni ítems/claves del banco: `AI_MODE=fake` (Writing
 * determinista) o `AI_MODE=real` + HTTP falso secuencial (`h411-eval.ts`) y
 * calibración con HTTP falso de anclas + `--external-dir` sintético (H-410).
 */

const APP_DB = process.env.DATABASE_URL;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MARKER = (stamp: string): string => `h411essay${stamp}`;

function buildEssay(marker: string, count = 160): string {
  const pool = [
    'Public',
    'transport',
    'matters',
    'for',
    'many',
    'people',
    'in',
    'large',
    'cities',
    'because',
    'it',
    'offers',
    'a',
    'reliable',
    'alternative',
    'to',
    'private',
    'cars',
    'and',
    'reduces',
    'traffic',
    'on',
    'busy',
    'roads',
    'during',
    'the',
    'week',
    'while',
    'also',
    'making',
    'journeys',
    'cheaper',
    'for',
    'families',
    'who',
    'travel',
    'every',
    'day',
  ];
  const words: string[] = [];
  for (let index = 0; index < count; index += 1) {
    words.push(index === 30 ? marker : (pool[index % pool.length] as string));
  }
  return `${words.join(' ')}.`;
}

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H411_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(120);
}

/** Concede `llm_transfer` por el flujo real (`/consent/llm` → "I agree"). */
async function grantLlmTransfer(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  // H-316: en BD de test el aviso de privacidad puede saltar antes del LLM.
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

/** Rellena el ensayo y envía a `/app/result/[id]`; devuelve evaluationId. */
async function submitEssay(page: Page, essay: string): Promise<string> {
  await page.goto('/app/writing');
  await ready(page);
  await expect(page.locator('#writing-text')).toBeVisible();
  await page.locator('#writing-text').fill(essay);
  await expect(page.locator('#writing-word-count')).toHaveAttribute('data-words', String(essay.trim().split(/\s+/).length));
  await page.locator('#writing-submit').click();
  await expect(page).toHaveURL(/\/app\/result\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
  const evaluationId = new URL(page.url()).pathname.split('/').pop() ?? '';
  expect(evaluationId, 'evaluationId UUID en la URL').toMatch(UUID);
  return evaluationId;
}

function tag(stamp: string): string {
  return `${Date.now().toString(36)}${stamp}`.slice(-10);
}

const SELF_BANDS = [
  ['content', 4],
  ['communicative_achievement', 3],
  ['organisation', 3],
  ['language', 3],
] as const;

function calFakeEnv(): Record<string, string> {
  return {
    DATABASE_URL: APP_DB!,
    AI_MODE: 'fake',
    LLM_FAKE_PROFILE: 'pass',
    LLM_PROVIDER: '',
    DEEPSEEK_API_KEY: '',
    DEEPSEEK_BASE_URL: '',
    LLM_MODEL: '',
  };
}

/** Aprueba la corrida de calibración vigente desde `/admin` (admin real). */
async function approveCalibration(page: Page, email: string): Promise<void> {
  if (!/\/admin/.test(page.url())) {
    await signInWithMagicLink(page, email);
  }
  await page.goto('/admin');
  await ready(page);
  const section = page.locator('#admin-calibration');
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('data-calibration-gate', 'pending');
  await page.locator('#admin-calibration-approve').click();
  await expect(page.locator('#admin-calibration-confirm')).toBeVisible();
  await expect(page.locator('#admin-calibration-confirm')).toHaveAttribute('data-decision', 'approved');
  await page.locator('#admin-calibration-confirm-submit').click();
  await expect(page).toHaveURL(/\/admin(?:#.*)?$/);
  await ready(page);
  await expect(section).toHaveAttribute('data-calibration-gate', 'approved');
  // `data-low-confidence` depende también de la referencia externa: con
  // external passing queda false; con external failing sigue true aunque la
  // corrida esté aprobada (H-410 §6.4). Cada escenario lo aserta después.
}

/** Autoevaluación 0–5 (4 criterios) → feedback visible. */
async function openMore(page: Page): Promise<void> {
  const more = page.locator('#feedback-more');
  if ((await more.count()) === 0) return;
  if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await more.locator('summary').first().click();
  }
}

async function selfAssess(page: Page, bands: ReadonlyArray<readonly [string, number]> = SELF_BANDS): Promise<void> {
  await expect(page.locator('#result-self-assessment')).toBeVisible();
  for (const [criterion, band] of bands) {
    await page.locator(`#self-${criterion}-${band}`).check();
  }
  await page.locator('#self-assess-submit').click();
  await expect(page.locator('#feedback')).toBeVisible();
  await expect(page.locator('#result-writing')).toHaveAttribute('data-self-assessed', 'true');
  // H-316: el detalle (strength/mejoras/compare/criterios) vive en More.
  await openMore(page);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-411 · Writing asíncrono, autoevaluación antes de ver y feedback con evidencia', () => {
  test('A: /app/writing (150–180) → job/worker fake → Result; autoevaluación oculta feedback; self 0–5 → feedback/Why/Low confidence/σ; inmutable; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const email = await createInvitedAccount('learner', 'h411-writing-a');
    const otherEmail = await createInvitedAccount('learner', 'h411-writing-a-other');
    const marker = MARKER(tag('a'));
    const essay = buildEssay(marker, 160);
    try {
      await signInWithMagicLink(page, email);
      await ready(page);

      // --- /app/writing: sin consentimiento, contador y límites 150–180 ---
      await page.goto('/app/writing');
      await ready(page);
      await expect(page.locator('#writing')).toHaveAttribute('data-consent', 'missing');
      await expect(page.locator('#writing-consent')).toBeVisible();
      await expect(page.locator('#writing-task')).not.toBeEmpty();
      await expect(page.locator('#writing-task')).not.toContainText(marker);
      await expect(page.locator('#writing-word-count')).toHaveAttribute('data-min-words', '150');
      await expect(page.locator('#writing-word-count')).toHaveAttribute('data-max-words', '180');
      const textarea = page.locator('#writing-text');
      const error = page.locator('#writing-error');
      await textarea.fill(buildEssay(marker, 149));
      await expect(page.locator('#writing-word-count')).toHaveAttribute('data-words', '149');
      await page.locator('#writing-submit').click();
      await expect(error).toBeVisible();
      await expect(error).toHaveText('Your answer must be 150–180 words.');
      await expect(error).toBeFocused();
      await expect(page).toHaveURL(/\/app\/writing$/);
      await textarea.fill(buildEssay(marker, 181));
      await page.locator('#writing-submit').click();
      await expect(error).toBeVisible();
      await expect(page).toHaveURL(/\/app\/writing$/);
      expect(await fetchWritingAttemptsForEmail(email), 'sin Attempt si el texto no cumple').toHaveLength(0);

      // Conceder llm_transfer y enviar el ensayo de 160 palabras.
      await grantLlmTransfer(page);
      await page.goto('/app/writing');
      await ready(page);
      await expect(page.locator('#writing')).toHaveAttribute('data-consent', 'granted');
      await expect(page.locator('#writing-consent')).toHaveCount(0);
      expect(await hasActiveLlmTransferForEmail(email), 'llm_transfer activo en DB').toBe(true);
      await textarea.fill(essay);
      await expect(page.locator('#writing-word-count')).toHaveAttribute('data-words', '160');
      await expect(page.locator('#writing-hint')).not.toBeEmpty();
      await page.locator('#writing-submit').click();
      await expect(page).toHaveURL(/\/app\/result\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
      const evaluationId = new URL(page.url()).pathname.split('/').pop() ?? '';
      expect(evaluationId).toMatch(UUID);
      await ready(page);

      // Attempt writing + evaluation queued (o running), sin LLM en la carga.
      const attempt = (await fetchWritingAttemptsForEmail(email))[0];
      expect(attempt, 'Attempt writing append-only').toBeTruthy();
      expect(attempt).toMatchObject({
        activityType: 'writing',
        family: 'free_production',
        examPart: 'W1',
        verb: 'write',
        learnerItemId: null,
        taskId: null,
        examItemId: null,
      });
      expect(attempt!.subskillCodes, 'subskills Writing').toEqual(
        expect.arrayContaining(['W1.CONTENT', 'W1.CA', 'W1.ORG', 'W1.LANG']),
      );
      expect(attempt!.response).toMatchObject({
        text: essay,
        taskRef: 'PW-1',
        genre: 'essay',
        wordCount: 160,
      });
      const beforeWorker = await fetchEvaluationById(evaluationId);
      expect(beforeWorker, 'evaluation creada').toBeTruthy();
      expect(['queued', 'running'], 'estado inicial sin worker').toContain(beforeWorker!.status);
      expect(beforeWorker!.taskRef).toBe('PW-1');
      expect(beforeWorker!.kind).toBe('writing');
      expect(beforeWorker!.learnerId, 'evaluation del learner dueño').toBe(await fetchUserIdForEmail(email));
      // Antes del worker la fila está en espera (modelo/versiones placeholder;
      // low_confidence aún no se ha calculado).
      expect(beforeWorker!.model).toBe('pending');
      expect(beforeWorker!.selfAssessment).toBeNull();
      const root = page.locator('#result-writing');
      await expect(root).toHaveAttribute('data-evaluation-id', evaluationId);
      await expect(root).toHaveAttribute('data-attempt-id', attempt!.id);
      await expect(root).toHaveAttribute('data-evaluation-status', /^(queued|running)$/);
      await expect(root).toHaveAttribute('data-self-assessed', 'false');
      await expect(root).toHaveAttribute('data-low-confidence', 'false');
      await expect(root).toHaveAttribute('data-low-confidence-source', 'none');
      await expect(root).toHaveAttribute('data-sigma', '');
      await expect(page.locator('#result-essay')).toContainText(essay.slice(0, 60));
      await expect(page.locator('#result-essay')).toContainText(marker);
      await expect(page.locator('#result-evaluating')).toBeVisible();
      await expect(page.locator('#result-status')).toContainText('Your feedback is in progress.');
      await expect(page.locator('#feedback')).toHaveCount(0);
      await expect(page.locator('#result-self-assessment')).toHaveCount(0);
      await expect(page.locator('#feedback-disagree')).toHaveCount(0);

      // --- Worker (AI_MODE=fake determinista): 2 corridas → completed ---
      const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
      expect(
        worker.status,
        `worker --writing-evaluations --once exit 0 (output: ${worker.output.slice(-700)})`,
      ).toBe(0);
      expect(worker.output, 'worker sin texto del alumno').not.toContain(marker);
      expect(worker.output, 'worker sin email').not.toContain(email);
      expect(worker.summary, 'resumen JSON del worker').toBeTruthy();
      expect(Number(worker.summary?.processed), `1 evaluación procesada (${JSON.stringify(worker.summary)})`).toBe(1);
      expect(Number(worker.summary?.completed), `1 completada (${JSON.stringify(worker.summary)})`).toBe(1);

      const afterWorker = await fetchEvaluationById(evaluationId);
      expect(afterWorker, 'evaluación tras worker').toBeTruthy();
      expect(afterWorker!.status, 'completed con fake').toBe('completed');
      expect(afterWorker!.output, 'output guardado').toBeTruthy();
      expect(Array.isArray(afterWorker!.runs), 'runs guardadas').toBe(true);
      expect((afterWorker!.runs as unknown[]).length, '2 corridas').toBe(2);
      expect(afterWorker!.bands, 'bands finales').toBeTruthy();
      expect(afterWorker!.selfAssessment).toBeNull();
      expect(afterWorker!.rubricVersion, 'RN-11 rúbrica').toBe('writing-v2');
      expect(afterWorker!.promptVersion, 'RN-11 prompt').toMatch(/^writing-eval@v1\+[0-9a-f]{8}$/);
      expect(afterWorker!.anchorSetVersion, 'RN-11 anclas').toBe('anchors-writing-v1');
      expect(afterWorker!.provider, 'provider').toBe('fake');
      expect(afterWorker!.model, 'model').toBe('fake');

      // --- Recargar: autoevaluación, feedback AÚN OCULTO ---
      await page.goto(`/app/result/${evaluationId}`);
      await ready(page);
      await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
      await expect(root).toHaveAttribute('data-self-assessed', 'false');
      await expect(root).toHaveAttribute('data-low-confidence', 'false');
      await expect(root).toHaveAttribute('data-low-confidence-source', 'none');
      await expect(root).toHaveAttribute('data-sigma', '');
      await expect(page.locator('#result-self-assessment')).toBeVisible();
      await expect(page.locator('#feedback')).toHaveCount(0);
      await expect(page.locator('#feedback-strength')).toHaveCount(0);
      await expect(page.locator('#feedback-criteria')).toHaveCount(0);
      await expect(page.locator('#feedback-ai-label')).toHaveCount(0);
      await expect(page.locator('#feedback-low-confidence')).toHaveCount(0);
      await expect(page.locator('#feedback-disagree')).toHaveCount(0);
      await expect(page.locator('#result-essay mark[data-quote-start]'), 'sin citas antes de autoevaluar').toHaveCount(0);
      await expect(page.locator('#result-essay')).toContainText(marker);
      const htmlBefore = await page.content();
      for (const forbidden of ['AI evaluation', 'Low confidence', 'Why this band?', 'Strength', 'Improvements']) {
        expect(htmlBefore, `HTML antes de self sin "${forbidden}"`).not.toContain(forbidden);
      }
      const dataBefore = await (await page.request.get(`/app/result/${evaluationId}/__data.json`)).text();
      expect(dataBefore, 'data antes de self sin feedback view').not.toContain('writing-feedback-v1');
      expect(dataBefore, 'data antes de self sin feedback objeto').not.toMatch(/"feedback":\{/);
      expect(dataBefore, 'data antes de self sin bandas/citas').not.toMatch(
        /"(quote|band|strength|improvements|why)":/,
      );
      expect(dataBefore, 'data antes de self sin lowConfidence true').not.toContain('"lowConfidence":true');
      expect(dataBefore, 'data antes de self con texto propio').toContain(marker);

      // --- Autoevaluación: obligatoria, 0–5 por criterio, inmutable ---
      const selfForm = page.locator('#result-self-assessment');
      await expect(selfForm).toContainText('Before you see the AI feedback');
      await page.locator('#self-assess-submit').click();
      await expect(page.locator('#self-assess-error')).toBeVisible();
      await expect(page.locator('#feedback')).toHaveCount(0);
      for (const [criterion, band] of [
        ['content', 4],
        ['communicative_achievement', 3],
        ['organisation', 3],
        ['language', 3],
      ] as const) {
        await page.locator(`#self-${criterion}-${band}`).check();
      }
      await page.locator('#self-assess-submit').click();
      await expect(root).toHaveAttribute('data-self-assessed', 'true');
      await expect(page.locator('#result-self-assessment')).toHaveCount(0);
      await expect(page.locator('#self-assess-submit')).toHaveCount(0);
      await expect(page.locator('#feedback')).toBeVisible();
      await openMore(page);

      // --- Feedback: labels, Low confidence/σ, strength primero, mejoras 0–2,
      //     criterios con evidencia/offsets, Why, lado a lado, sin disagree ---
      await expect(page.locator('#feedback-ai-label')).toHaveText('AI evaluation · not an official score');
      await expect(page.locator('[data-label="ai-evaluation"]')).toHaveCount(1);
      await expect(root).toHaveAttribute('data-low-confidence', 'true');
      await expect(root).toHaveAttribute('data-low-confidence-source', 'calibration');
      await expect(root).toHaveAttribute('data-sigma', '15');
      await expect(page.locator('#feedback-low-confidence')).toBeVisible();
      await expect(page.locator('#feedback-low-confidence')).toContainText('Low confidence');
      await expect(page.locator('#feedback-sigma')).toContainText('σ 15');
      await expect(page.locator('#feedback-partial')).toHaveCount(0);
      await expect(page.locator('#feedback-changed')).toHaveCount(0);
      await expect(page.locator('#feedback-disagree')).toHaveCount(0);
      await expect(page.locator('#feedback-strength')).toBeVisible();
      const improvements = page.locator('#feedback-improvements ol > li');
      expect(await improvements.count(), 'mejoras 0–2').toBeLessThanOrEqual(2);
      expect(await improvements.count(), 'mejoras ≥1 con fake válido').toBeGreaterThanOrEqual(1);
      await expect(page.locator('#feedback-compare')).toBeVisible();
      const compareRows = page.locator('#feedback-compare [data-criterion]');
      await expect(compareRows).toHaveCount(4);
      for (const [criterion, band] of [
        ['content', '4'],
        ['communicative_achievement', '3'],
        ['organisation', '3'],
        ['language', '3'],
      ] as const) {
        const row = page.locator(`#feedback-compare [data-criterion="${criterion}"]`);
        await expect(row).toHaveAttribute('data-self-band', band);
        await expect(row).toHaveAttribute('data-ai-band', /^[0-5]$/);
        // Lado a lado: el criterio existe también en #feedback-criteria con su banda IA.
        await expect(page.locator(`#feedback-criterion-${criterion}`)).toBeVisible();
        await expect(page.locator(`#feedback-criterion-${criterion}`)).toHaveAttribute('data-self-band', band);
        await expect(page.locator(`#feedback-band-${criterion}`)).toHaveAttribute('data-band', /^[0-5]$/);
        await expect(page.locator(`#feedback-band-${criterion}`)).toHaveAttribute(
          'data-band',
          (await row.getAttribute('data-ai-band')) ?? '',
        );
        const why = page.locator(`#feedback-why-${criterion}`);
        await expect(why).toBeVisible();
        await expect(why.locator('summary')).toHaveText('Why this band?');
        await expect(why).not.toHaveAttribute('open', '');
        await why.locator('summary').click();
        await expect(why).toHaveAttribute('open', '');
        await expect(why).not.toBeEmpty();
      }
      // Citas verificables: mark[data-quote-start][data-quote-end] = text.slice(...).
      // Los offsets son UTF-16 sobre el texto ORIGINAL del ensayo (no sobre el
      // innerText del contenedor, que incluye título/saltos).
      const essayText = essay;
      const marks = page.locator('#feedback mark[data-quote-start], #result-essay mark[data-quote-start]');
      const markCount = await marks.count();
      expect(markCount, 'citas resaltadas (strength/criterios)').toBeGreaterThanOrEqual(4);
      for (let index = 0; index < markCount; index += 1) {
        const mark = marks.nth(index);
        const start = Number(await mark.getAttribute('data-quote-start'));
        const end = Number(await mark.getAttribute('data-quote-end'));
        expect(Number.isInteger(start), 'start entero').toBe(true);
        expect(Number.isInteger(end), 'end entero').toBe(true);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        expect(end).toBeLessThanOrEqual(essayText.length);
        const markText = (await mark.innerText()).trim();
        expect(essayText.slice(start, end), `mark ${index} = essay.slice(start,end)`).toBe(markText);
      }
      // Strength primero en el DOM y luego mejoras/criterios.
      const order = await page.evaluate(() => {
        const strength = document.getElementById('feedback-strength');
        const improvements = document.getElementById('feedback-improvements');
        const criteria = document.getElementById('feedback-criteria');
        if (!strength || !improvements || !criteria) return null;
        return {
          strengthBeforeImprovements: Boolean(
            strength.compareDocumentPosition(improvements) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
          improvementsBeforeCriteria: Boolean(
            improvements.compareDocumentPosition(criteria) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        };
      });
      expect(order, 'strength → mejoras → criterios').toEqual({
        strengthBeforeImprovements: true,
        improvementsBeforeCriteria: true,
      });

      // Persistencia: recargar mantiene self y feedback; no se puede re-autoevaluar.
      await page.reload();
      await ready(page);
      await expect(root).toHaveAttribute('data-self-assessed', 'true');
      await expect(page.locator('#result-self-assessment')).toHaveCount(0);
      await expect(page.locator('#feedback')).toBeVisible();
      await openMore(page);
      await expect(page.locator('#feedback-low-confidence')).toBeVisible();
      await expect(page.locator(`#feedback-compare [data-criterion="content"]`)).toHaveAttribute('data-self-band', '4');
      await expect(page.locator('#feedback-disagree')).toHaveCount(0);

      // Axe/scroll/teclado en WritingSubmit y Result (antes/después de feedback).
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-411 Result feedback @1280');
      await maybeShot(page, 'h411-feedback-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-411 Result @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-411 Result feedback @390');
      await maybeShot(page, 'h411-feedback-390');
      await setViewport(page, 1280);
      await page.goto('/app/writing');
      await ready(page);
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-411 WritingSubmit @1280');
      await maybeShot(page, 'h411-writing-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-411 WritingSubmit @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-411 WritingSubmit @390');
      await maybeShot(page, 'h411-writing-390');
      await setViewport(page, 1280);

      // El texto del ensayo no aparece en la URL.
      expect(page.url()).not.toContain(marker);
      // Otro learner no accede al Result (404) y no ve texto/feedback.
      await signInWithMagicLink(page, otherEmail);
      const foreign = await page.request.get(`/app/result/${evaluationId}`);
      expect(foreign.status(), 'otro learner → 404').toBe(404);
      expect(await foreign.text(), 'ajeno sin texto').not.toContain(marker);
      const foreignData = await page.request.get(`/app/result/${evaluationId}/__data.json`);
      const foreignDataStatus = foreignData.status();
      const foreignDataText = await foreignData.text();
      // SvelteKit puede servir el error de load como 404 o como 200 con
      // `{type:'error', error:{status:404}}`; lo importante es que no filtre
      // texto/feedback/bandas.
      expect([200, 403, 404], `data ajena status (${foreignDataStatus}): ${foreignDataText.slice(0, 160)}`).toContain(
        foreignDataStatus,
      );
      if (foreignDataStatus === 200) {
        expect(foreignDataText, 'data ajena = error de load, no datos').toMatch(/Not Found|"status":404/);
      }
      expect(foreignDataText, 'data ajena sin texto').not.toContain(marker);
      expect(foreignDataText, 'data ajena sin feedback').not.toMatch(/writing-feedback-v1|"feedback":\{/);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupWritingArtifactsForEmail(otherEmail).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('B: variantes HTTP falso — pending/retry, proveedor caído, partial/sin evidencia, strength null, mejoras (copia/recorte), 2 corridas floor/3.ª dispersa, y Low confidence por calibración/external (fake) y dispersión', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const learnerCtx = await browser.newContext();
    contexts.push(learnerCtx);
    const page = await learnerCtx.newPage();
    const adminCtx = await browser.newContext();
    contexts.push(adminCtx);
    const adminPage = await adminCtx.newPage();
    const email = await createInvitedAccount('learner', 'h411-writing-b');
    const adminEmail = await createInvitedAccount('admin', 'h411-writing-b-admin');
    const stamp = tag('b');
    const baseline = await fetchCalibrationRuns('app');
    const baselineIds = new Set(baseline.map((run) => run.id));
    const createdRuns: string[] = [];
    const extDirs: string[] = [];
    const fakes: Array<Awaited<ReturnType<typeof startFakeWritingLlm>>> = [];
    const markers: string[] = [];
    let counter = 0;
    const nextEssay = (): { marker: string; essay: string } => {
      const marker = MARKER(`${stamp}${counter}`);
      counter += 1;
      markers.push(marker);
      return { marker, essay: buildEssay(marker, 160) };
    };
    const root = page.locator('#result-writing');
    const startFake = async (responses: FakeWritingResponse[]) => {
      const fake = await startFakeWritingLlm({ responses });
      fakes.push(fake);
      return fake;
    };
    const calibrateAndApprove = async (
      now: string,
      externalDir: string,
      env: Record<string, string>,
    ): Promise<void> => {
      const result = await runCalibrate(
        ['--force', `--now=${now}`, `--external-dir=${externalDir}`],
        env,
      );
      expect(result.status, `calibrate ${now} exit 0`).toBe(0);
      const runs = await fetchCalibrationRuns('app');
      const created = runs.filter((run) => !baselineIds.has(run.id)).map((run) => run.id);
      for (const id of created) if (!createdRuns.includes(id)) createdRuns.push(id);
      await approveCalibration(adminPage, adminEmail);
    };
    try {
      await signInWithMagicLink(page, email);
      await ready(page);
      await grantLlmTransfer(page);

      // ================= pending (JSON inválido 2× en una corrida) + retry =================
      {
        const { marker, essay } = nextEssay();
        const fake = await startFake( [
          { mode: 'invalid-json' },
          { mode: 'invalid-json' },
          { mode: 'valid', bands: [4, 4, 4, 4] },
          { mode: 'valid', bands: [4, 4, 4, 4] },
        ]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status, 'worker con JSON inválido exit 0').toBe(0);
        expect(worker.output, 'worker sin texto').not.toContain(marker);
        expect(fake.requests, '1.ª corrida: 2 intentos inválidos → pending').toHaveLength(2);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'pending');
        await expect(page.locator('#result-pending')).toBeVisible();
        await expect(page.locator('#result-pending')).toContainText(
          "We couldn't finish checking your writing. Your writing is safe; try again.",
        );
        await expect(page.locator('#result-retry')).toHaveText('Try again');
        await expect(page.locator('#result-retry-error')).toHaveCount(0);
        await expect(page.locator('#result-self-assessment')).toHaveCount(0);
        await expect(page.locator('#feedback')).toHaveCount(0);
        await expect(page.locator('#feedback-low-confidence')).toHaveCount(0);
        await expect(page.locator('#result-essay')).toContainText(marker);
        await expect(root).toHaveAttribute('data-self-assessed', 'false');
        await expect(root).toHaveAttribute('data-low-confidence', 'false');
        const pendingRow = await fetchEvaluationById(evaluationId);
        expect(pendingRow?.status).toBe('pending');
        expect(pendingRow?.selfAssessment).toBeNull();
        expect(pendingRow?.lowConfidence, 'pending sin bandas').toBe(false);
        // Retry → queued → worker → completed.
        await page.locator('#result-retry').click();
        await expect(root).toHaveAttribute('data-evaluation-status', /^(queued|running)$/);
        await ready(page);
        const worker2 = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker2.status, 'worker retry exit 0').toBe(0);
        expect(fake.requests, '2.ª pasada: 2 corridas válidas').toHaveLength(4);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
        await expect(page.locator('#result-pending')).toHaveCount(0);
        await selfAssess(page);
        await expect(page.locator('#feedback-low-confidence')).toBeVisible();
        const retried = await fetchEvaluationById(evaluationId);
        expect(retried?.status).toBe('completed');
        expect(retried?.lowConfidence, 'sin calibración → low confidence').toBe(true);
        expect(retried?.lowConfidenceSource).toBe('calibration');
        expect(retried?.sigma).toBe(15);
        expect(retried?.calibrated).toBe(false);
      }

      // ================= proveedor caído → pending → retry con fake válido =================
      {
        const { essay } = nextEssay();
        const down = await startFake([{ mode: 'provider-error' }]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(down.url));
        expect(worker.status, 'worker con proveedor caído exit 0').toBe(0);
        expect(down.requests.length, 'proveedor caído: reintentos del cliente/evaluador').toBeGreaterThanOrEqual(2);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'pending');
        await expect(page.locator('#result-pending')).toBeVisible();
        await expect(page.locator('#feedback')).toHaveCount(0);
        const ok = await startFake([{ mode: 'valid', bands: [4, 4, 4, 4] }]);
        await page.locator('#result-retry').click();
        await expect(root).toHaveAttribute('data-evaluation-status', /^(queued|running)$/);
        await ready(page);
        const worker2 = await runWritingEvaluationsOnce(realWritingWorkerEnv(ok.url));
        expect(worker2.status, 'worker tras retry exit 0').toBe(0);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
        expect((await fetchEvaluationById(evaluationId))?.status).toBe('completed');
      }

      // ================= partial: cita inválida en language → sin banda =================
      {
        const { essay } = nextEssay();
        const fake = await startFake([
          { mode: 'no-evidence', criterion: 'language', bands: [4, 4, 4, 4] },
        ]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status).toBe(0);
        expect(fake.requests, '2 corridas (cita inválida no reintenta)').toHaveLength(2);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'partial');
        // Antes de autoevaluar, `partial`/bandas/feedback están ocultos por el
        // servidor (data-partial=false); se muestran tras `?/self-assessment`.
        await expect(root).toHaveAttribute('data-partial', 'false');
        await selfAssess(page);
        await expect(root).toHaveAttribute('data-partial', 'true');
        await expect(page.locator('#feedback-partial')).toBeVisible();
        await expect(page.locator('#feedback-criterion-language')).toHaveAttribute('data-no-evidence', 'true');
        await expect(page.locator('#feedback-criterion-language')).not.toHaveAttribute('data-band', /^[0-5]$/);
        await expect(page.locator('#feedback-band-language')).toHaveCount(0);
        await expect(page.locator('#feedback-no-evidence-language')).toContainText('Not enough evidence yet');
        await expect(page.locator('#feedback-band-content')).toHaveAttribute('data-band', '4');
        await expect(page.locator('#feedback-strength')).toBeVisible();
        await expect(page.locator('#feedback-low-confidence')).toBeVisible();
        const row = await fetchEvaluationById(evaluationId);
        expect(row?.status).toBe('partial');
        expect(row?.lowConfidence).toBe(true);
        expect(row?.lowConfidenceSource).toBe('calibration');
      }

      // ================= partial: strength inválido → sin strength =================
      {
        const { essay } = nextEssay();
        const fake = await startFake([{ mode: 'invalid-strength', bands: [4, 4, 4, 4] }]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status).toBe(0);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'partial');
        await selfAssess(page);
        await expect(page.locator('#feedback-partial')).toBeVisible();
        await expect(page.locator('#feedback-strength')).toHaveCount(0);
        await expect(page.locator('#feedback-criteria')).toBeVisible();
        await expect(page.locator('#feedback-band-content')).toHaveAttribute('data-band', '4');
        await expect(page.locator('#feedback-disagree')).toHaveCount(0);
      }

      // ================= mejoras: suggestion con 6+ palabras → descartada (0) =================
      {
        const { essay } = nextEssay();
        const fake = await startFake([{ mode: 'copy-suggestion', bands: [4, 4, 4, 4] }]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status).toBe(0);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
        await selfAssess(page);
        await expect(page.locator('#feedback-improvements ol > li')).toHaveCount(0);
        await expect(page.locator('#feedback-improvements')).toContainText(
          'No improvement suggestions this time.',
        );
        await expect(page.locator('#feedback-partial')).toHaveCount(0);
        await expect(page.locator('#feedback-strength')).toBeVisible();
        await expect(page.locator('#feedback-band-content')).toHaveAttribute('data-band', '4');
      }

      // ================= >2 mejoras → se recortan a 2 (no pending) =================
      {
        const { essay } = nextEssay();
        const fake = await startFake([{ mode: 'extra-improvement', bands: [4, 4, 4, 4] }]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status).toBe(0);
        const row = await fetchEvaluationById(evaluationId);
        expect(row?.status, '>2 mejoras no es pending').toBe('completed');
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await selfAssess(page);
        await expect(page.locator('#feedback-improvements ol > li')).toHaveCount(2);
        await expect(page.locator('#feedback-partial')).toHaveCount(0);
      }

      // ================= calibración fake + external passing → Low confidence false (σ10) =================
      {
        const passing = makeExternalDir({ model: 'fake', passing: true });
        extDirs.push(passing);
        try {
          await calibrateAndApprove('2026-03-02T15:00:00.000Z', passing, calFakeEnv());
        } finally {
          removeExternalDir(passing);
        }
        const { essay } = nextEssay();
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
        expect(worker.status).toBe(0);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
        await expect(root).toHaveAttribute('data-low-confidence', 'false');
        await expect(root).toHaveAttribute('data-sigma', '');
        await selfAssess(page);
        await expect(page.locator('#feedback-low-confidence')).toHaveCount(0);
        await expect(page.locator('#feedback-sigma')).toContainText('σ 10');
        await expect(root).toHaveAttribute('data-low-confidence', 'false');
        await expect(root).toHaveAttribute('data-sigma', '10');
        await expect(root).toHaveAttribute('data-low-confidence-source', /^(none)?$/);
        const row = await fetchEvaluationById(evaluationId);
        expect(row?.lowConfidence, 'aprobada+passes+external → sin Low confidence').toBe(false);
        expect(row?.sigma).toBe(10);
        expect(row?.lowConfidenceSource ?? null).toBeNull();
        expect(row?.calibrated, 'calibrated snapshot').toBe(true);
      }

      // ================= calibración fake + external failing → Low confidence (calibración) =================
      {
        const failing = makeExternalDir({ model: 'fake', passing: false });
        extDirs.push(failing);
        try {
          await calibrateAndApprove('2026-03-02T16:00:00.000Z', failing, calFakeEnv());
        } finally {
          removeExternalDir(failing);
        }
        const { essay } = nextEssay();
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
        expect(worker.status).toBe(0);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await selfAssess(page);
        await expect(page.locator('#feedback-low-confidence')).toBeVisible();
        await expect(page.locator('#feedback-sigma')).toContainText('σ 15');
        await expect(root).toHaveAttribute('data-low-confidence', 'true');
        await expect(root).toHaveAttribute('data-low-confidence-source', 'calibration');
        await expect(root).toHaveAttribute('data-sigma', '15');
        const row = await fetchEvaluationById(evaluationId);
        expect(row?.lowConfidence, 'external failing → low').toBe(true);
        expect(row?.lowConfidenceSource).toBe('calibration');
        expect(row?.sigma).toBe(15);
        // `calibrated` = aprobada + pasa §6.1 (run); el external failing se
        // refleja en `low_confidence`, no en `calibrated` (snapshot H-411).
        expect(row?.calibrated, 'aprobada+pasa §6.1 → calibrated true').toBe(true);
      }
      // --- 2 corridas que difieren ≤1: media floor; sin 3.ª; calibración low (external failing) σ15 ---
      {
        const { essay } = nextEssay();
        const fake = await startFake([
          { mode: 'valid', bands: [5, 4, 4, 3] },
          { mode: 'valid', bands: [4, 4, 3, 3] },
        ]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status).toBe(0);
        expect(fake.requests, '2 corridas válidas = 2 peticiones (sin 3.ª)').toHaveLength(2);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
        // Antes de autoevaluar el servidor oculta run-count/third-run/low/σ.
        await expect(root).toHaveAttribute('data-run-count', '');
        await expect(root).toHaveAttribute('data-third-run', 'false');
        await expect(root).toHaveAttribute('data-low-confidence', 'false');
        await expect(root).toHaveAttribute('data-low-confidence-source', 'none');
        await expect(root).toHaveAttribute('data-sigma', '');
        await selfAssess(page);
        await expect(root).toHaveAttribute('data-run-count', '2');
        await expect(root).toHaveAttribute('data-third-run', 'false');
        await expect(page.locator('#feedback-band-content')).toHaveAttribute('data-band', '4');
        await expect(page.locator('#feedback-band-communicative_achievement')).toHaveAttribute('data-band', '4');
        await expect(page.locator('#feedback-band-organisation')).toHaveAttribute('data-band', '3');
        await expect(page.locator('#feedback-band-language')).toHaveAttribute('data-band', '3');
        for (const [criterion, aiBand] of [
          ['content', '4'],
          ['communicative_achievement', '4'],
          ['organisation', '3'],
          ['language', '3'],
        ] as const) {
          await expect(page.locator(`#feedback-compare [data-criterion="${criterion}"]`)).toHaveAttribute(
            'data-ai-band',
            aiBand,
          );
        }
        // La calibración vigente es la fake con external failing → Low confidence
        // por calibración (no por dispersión: las 2 corridas difieren ≤1).
        await expect(page.locator('#feedback-low-confidence')).toBeVisible();
        await expect(page.locator('#feedback-sigma')).toContainText('σ 15');
        await expect(root).toHaveAttribute('data-low-confidence', 'true');
        await expect(root).toHaveAttribute('data-low-confidence-source', 'calibration');
        await expect(root).toHaveAttribute('data-sigma', '15');
        const row = await fetchEvaluationById(evaluationId);
        expect(row?.lowConfidence).toBe(true);
        expect(row?.lowConfidenceSource).toBe('calibration');
        expect(row?.sigma).toBe(15);
        // La calibración vigente es del modelo fake; esta evaluación HTTP falso
        // usa deepseek-flash → combo no vigente → calibrated false / low por calibración.
        expect(row?.calibrated).toBe(false);
        expect(Array.isArray(row?.runs) ? (row!.runs as unknown[]).length : 0, 'runs=2').toBe(2);
        expect(row?.bands, 'banda final floor(media)').toMatchObject({
          content: 4,
          communicative_achievement: 4,
          organisation: 3,
          language: 3,
        });
      }

      // --- 2 corridas difieren ≥2 → 3.ª → mediana + dispersión (Low confidence) ---
      {
        const { essay } = nextEssay();
        const fake = await startFake([
          { mode: 'valid', bands: [5, 5, 5, 5] },
          { mode: 'valid', bands: [2, 2, 2, 2] },
          { mode: 'valid', bands: [4, 4, 4, 4] },
        ]);
        const evaluationId = await submitEssay(page, essay);
        const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
        expect(worker.status).toBe(0);
        expect(fake.requests, '3 corridas (tercera por dispersión)').toHaveLength(3);
        await page.goto(`/app/result/${evaluationId}`);
        await ready(page);
        await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
        await expect(root).toHaveAttribute('data-run-count', '');
        await expect(root).toHaveAttribute('data-low-confidence', 'false');
        await selfAssess(page);
        await expect(root).toHaveAttribute('data-run-count', '3');
        await expect(root).toHaveAttribute('data-third-run', 'true');
        await expect(root).toHaveAttribute('data-low-confidence', 'true');
        // Calibración low (external failing) + dispersión → source `both`.
        await expect(root).toHaveAttribute('data-low-confidence-source', 'both');
        await expect(root).toHaveAttribute('data-sigma', '15');
        await expect(page.locator('#feedback-low-confidence')).toBeVisible();
        await expect(page.locator('#feedback-sigma')).toContainText('σ 15');
        for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
          await expect(page.locator(`#feedback-band-${criterion}`)).toHaveAttribute('data-band', '4');
        }
        const row = await fetchEvaluationById(evaluationId);
        expect(row?.lowConfidence, 'dispersión → low').toBe(true);
        expect(row?.lowConfidenceSource, 'calibración + dispersión').toBe('both');
        expect(row?.sigma).toBe(15);
        expect(row?.calibrated, 'combo fake no aplica a deepseek-flash').toBe(false);
        expect(Array.isArray(row?.runs) ? (row!.runs as unknown[]).length : 0, 'runs=3').toBe(3);
        expect(row?.bands, 'banda final mediana').toMatchObject({
          content: 4,
          communicative_achievement: 4,
          organisation: 4,
          language: 4,
        });
        // Fixture de evaluation (permitido por §12.5): con la calibración
        // aprobada, la dispersión pura se muestra como source `dispersion` y σ15.
        await setEvaluationLowSourceFixture(evaluationId, 'dispersion');
        await page.reload();
        await ready(page);
        await expect(root).toHaveAttribute('data-low-confidence', 'true');
        await expect(root).toHaveAttribute('data-low-confidence-source', 'dispersion');
        await expect(root).toHaveAttribute('data-sigma', '15');
        await expect(page.locator('#feedback-low-confidence')).toBeVisible();
        await expect(page.locator('#feedback-sigma')).toContainText('σ 15');
        await expect(page.locator('#feedback-band-content')).toHaveAttribute('data-band', '4');
        expect((await fetchEvaluationById(evaluationId))?.lowConfidenceSource).toBe('dispersion');
      }

    } finally {
      for (const fake of fakes) await fake.close().catch(() => undefined);
      for (const dir of extDirs) removeExternalDir(dir);
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      await cleanupCalibrationAuditForEmail(adminEmail).catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await deleteCalibrationRuns('app', createdRuns).catch(() => undefined);
      await clearWritingUsageLedger().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('C: not_authorized sin llm_transfer (0 LLM/0 job, retry con consentimiento), privacidad del texto/citas/feedback (A/B/admin/tutor/audit/ledger) y axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const c1Ctx = await browser.newContext();
    contexts.push(c1Ctx);
    const page = await c1Ctx.newPage();
    const c2Ctx = await browser.newContext();
    contexts.push(c2Ctx);
    const page2 = await c2Ctx.newPage();
    const adminCtx = await browser.newContext();
    contexts.push(adminCtx);
    const adminPage = await adminCtx.newPage();
    const tutorCtx = await browser.newContext();
    contexts.push(tutorCtx);
    const tutorPage = await tutorCtx.newPage();
    const emailC1 = await createInvitedAccount('learner', 'h411-writing-c1');
    const emailC2 = await createInvitedAccount('learner', 'h411-writing-c2');
    const emailAdmin = await createInvitedAccount('admin', 'h411-writing-c-admin');
    const emailTutor = await createInvitedAccount('tutor', 'h411-writing-c-tutor');
    const stamp = tag('c');
    const marker1 = MARKER(`${stamp}1`);
    const marker2 = MARKER(`${stamp}2`);
    const essay1 = buildEssay(marker1, 160);
    const essay2 = buildEssay(marker2, 160);
    const root = page.locator('#result-writing');
    const root2 = page2.locator('#result-writing');
    let fake: Awaited<ReturnType<typeof startFakeWritingLlm>> | null = null;
    try {
      // ================= C1 sin consentimiento → not_authorized =================
      await signInWithMagicLink(page, emailC1);
      await ready(page);
      await page.goto('/app/writing');
      await ready(page);
      await expect(page.locator('#writing')).toHaveAttribute('data-consent', 'missing');
      await expect(page.locator('#writing-consent')).toBeVisible();
      await expect(page.locator('#writing-consent')).toContainText('AI evaluation is off');
      await expect(page.locator('#writing-consent a[href="/consent/llm"]')).toBeVisible();
      // Sin llm_transfer el submit sigue disponible: guarda Attempt + evaluation
      // not_authorized, 0 LLM/0 job, y lleva al Result con aviso.
      await page.locator('#writing-text').fill(essay1);
      await page.locator('#writing-submit').click();
      await expect(page).toHaveURL(/\/app\/result\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
      const evaluation1 = new URL(page.url()).pathname.split('/').pop() ?? '';
      await ready(page);
      await expect(root).toHaveAttribute('data-evaluation-status', 'not_authorized');
      await expect(root).toHaveAttribute('data-self-assessed', 'false');
      await expect(root).toHaveAttribute('data-low-confidence', 'false');
      await expect(root).toHaveAttribute('data-low-confidence-source', 'none');
      await expect(root).toHaveAttribute('data-sigma', '');
      await expect(root).toHaveAttribute('data-polling', 'false');
      await expect(page.locator('#result-unauthorized')).toBeVisible();
      await expect(page.locator('#result-unauthorized')).toContainText('AI evaluation is off');
      await expect(page.locator('#result-unauthorized a[href="/consent/llm"]')).toBeVisible();
      // Sin consentimiento no hay reintento (canRetry = consent); tras
      // consentir aparece `Try again` y reencola.
      await expect(page.locator('#result-retry')).toHaveCount(0);
      await expect(page.locator('#result-evaluating')).toHaveCount(0);
      await expect(page.locator('#result-pending')).toHaveCount(0);
      await expect(page.locator('#result-self-assessment')).toHaveCount(0);
      await expect(page.locator('#feedback')).toHaveCount(0);
      await expect(page.locator('#feedback-disagree')).toHaveCount(0);
      await expect(page.locator('#result-essay')).toContainText(marker1);
      await expect(page.locator('#result-status')).toContainText(/AI evaluation/i);
      const row1 = await fetchEvaluationById(evaluation1);
      expect(row1?.status, 'evaluation not_authorized').toBe('not_authorized');
      expect(row1?.output, 'sin output').toBeNull();
      expect(row1?.runs, 'sin corridas').toBeNull();
      expect(row1?.selfAssessment).toBeNull();
      expect(row1?.lowConfidence).toBe(false);
      expect((await fetchWritingAttemptsForEmail(emailC1)).length, 'Attempt sí se guarda').toBe(1);
      // Retry directo sin consentimiento → 400 consent_required (no encola).
      const origin = new URL(page.url()).origin;
      const denied = await page.request.post(`/app/result/${evaluation1}?/retry-evaluation`, {
        form: { evaluationId: evaluation1 },
        headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
      });
      const deniedText = await denied.text();
      const deniedStatus = (() => {
        try {
          const parsed = JSON.parse(deniedText) as { status?: unknown };
          return typeof parsed.status === 'number' ? parsed.status : denied.status();
        } catch {
          return denied.status();
        }
      })();
      expect(deniedStatus, 'retry sin consentimiento → 400').toBe(400);
      expect(deniedText).toContain('consent_required');
      expect((await fetchEvaluationById(evaluation1))?.status).toBe('not_authorized');
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-411 Result not_authorized @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-411 Result not_authorized @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-411 Result not_authorized @390');
      await setViewport(page, 1280);

      // Consentir y reintentar desde el Result → queued → worker → completed.
      await grantLlmTransfer(page);
      await page.goto(`/app/result/${evaluation1}`);
      await ready(page);
      await expect(page.locator('#result-retry')).toBeVisible();
      fake = await startFakeWritingLlm({ responses: [{ mode: 'valid', bands: [4, 4, 4, 4] }] });
      await page.locator('#result-retry').click();
      await expect(root).toHaveAttribute('data-evaluation-status', /^(queued|running)$/);
      await ready(page);
      const w1 = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
      expect(w1.status).toBe(0);
      await page.goto(`/app/result/${evaluation1}`);
      await ready(page);
      await expect(root).toHaveAttribute('data-evaluation-status', 'completed');
      await expect(page.locator('#feedback')).toHaveCount(0);
      await selfAssess(page);
      await expect(page.locator('#feedback')).toBeVisible();
      await expect(page.locator('#feedback-low-confidence')).toBeVisible();
      await expect(page.locator('#feedback-sigma')).toContainText('σ 15');
      await expect(root).toHaveAttribute('data-low-confidence', 'true');
      await expect(root).toHaveAttribute('data-low-confidence-source', 'calibration');
      await expect(page.locator('#feedback-disagree')).toHaveCount(0);
      await fake.close();
      fake = null;

      // ================= C2 dueño con consentimiento; A/B/admin/tutor =================
      await signInWithMagicLink(page2, emailC2);
      await ready(page2);
      await grantLlmTransfer(page2);
      fake = await startFakeWritingLlm({ responses: [{ mode: 'valid', bands: [4, 4, 4, 4] }] });
      const evaluation2 = await submitEssay(page2, essay2);
      await page2.goto(`/app/result/${evaluation2}`);
      await ready(page2);
      await expect(root2).toHaveAttribute('data-evaluation-status', /^(queued|running)$/);
      const w2 = await runWritingEvaluationsOnce(realWritingWorkerEnv(fake.url));
      expect(w2.status).toBe(0);
      await fake.close();
      fake = null;
      await page2.goto(`/app/result/${evaluation2}`);
      await ready(page2);
      await expect(root2).toHaveAttribute('data-evaluation-status', 'completed');
      await expect(root2).toHaveAttribute('data-self-assessed', 'false');
      await expect(root2).toHaveAttribute('data-low-confidence', 'false');
      await expect(root2).toHaveAttribute('data-sigma', '');
      // Antes de autoevaluar: texto propio sí; sin feedback/bandas/citas.
      await expect(root2).toHaveAttribute('data-evaluation-id', evaluation2);
      await expect(page2.locator('#result-essay')).toContainText(marker2);
      await expect(page2.locator('#result-essay mark[data-quote-start]')).toHaveCount(0);
      await expect(page2.locator('#feedback')).toHaveCount(0);
      await expect(page2.locator('#feedback-disagree')).toHaveCount(0);
      const ownerDataBefore = await (await page2.request.get(`/app/result/${evaluation2}/__data.json`)).text();
      expect(ownerDataBefore, 'data dueña pre-self con su texto').toContain(marker2);
      expect(ownerDataBefore, 'data dueña pre-self sin feedback view').not.toContain('writing-feedback-v1');
      expect(ownerDataBefore, 'data dueña pre-self sin feedback objeto').not.toMatch(/"feedback":\{/);
      expect(ownerDataBefore, 'data dueña pre-self sin bandas/citas').not.toMatch(
        /"(quote|band|strength|improvements|why)":/,
      );
      expect(ownerDataBefore, 'data dueña pre-self sin low true').not.toContain('"lowConfidence":true');
      // Ajeno learner C1 → 404/403 sin texto ni feedback.
      for (const [label, targetPage] of [
        ['C1', page],
        ['admin', adminPage],
        ['tutor', tutorPage],
      ] as const) {
        if (label === 'admin') {
          await signInWithMagicLink(targetPage, emailAdmin);
        } else if (label === 'tutor') {
          await signInWithMagicLink(targetPage, emailTutor);
        }
        const foreign = await targetPage.request.get(`/app/result/${evaluation2}`);
        expect(['403', '404'], `${label} no accede al Result`).toContain(String(foreign.status()));
        expect(await foreign.text(), `${label} sin texto`).not.toContain(marker2);
        const foreignData = await targetPage.request.get(`/app/result/${evaluation2}/__data.json`);
        const foreignDataStatus = foreignData.status();
        const foreignDataText = await foreignData.text();
        expect([200, 403, 404], `${label} data status (${foreignDataStatus})`).toContain(foreignDataStatus);
        if (foreignDataStatus === 200) {
          expect(foreignDataText, `${label} data = error de load, no datos`).toMatch(/Not Found|"status":404/);
        }
        expect(foreignDataText, `${label} data sin texto`).not.toContain(marker2);
        expect(foreignDataText, `${label} data sin feedback`).not.toMatch(/writing-feedback-v1|"feedback":\{/);
      }
      // Admin/tutor no ven el texto en /admin ni /account; tampoco pueden escribir.
      for (const [label, targetPage, route] of [
        ['admin', adminPage, '/admin'],
        ['tutor', tutorPage, '/account'],
      ] as const) {
        const nav = await targetPage.goto(route);
        expect(nav?.status(), `${label} ${route}`).toBeLessThan(400);
        await ready(targetPage);
        expect(await targetPage.content(), `${label} HTML sin texto`).not.toContain(marker2);
        const data = await targetPage.request.get(`${route}/__data.json`);
        const dataText = await data.text();
        expect(dataText, `${label} data sin texto`).not.toContain(marker2);
        expect(dataText, `${label} data sin feedback`).not.toContain('feedback');
        const writingResp = await targetPage.request.get('/app/writing');
        expect(writingResp.status(), `${label} /app/writing denegado`).not.toBe(200);
        expect(await writingResp.text(), `${label} sin formulario`).not.toContain('writing-text');
      }
      // Texto/citas nunca en auditoría ni ledger; pending/not_authorized sin texto.
      const leaks = await textLeaksInAuditOrLedger(marker2);
      expect(leaks, 'audit/ledger no-store sin texto').toEqual({ audit: 0, ledger: 0, evaluations: 0 });

      // C2 autoevalúa → feedback solo para el dueño; C1 sigue sin acceso.
      await selfAssess(page2);
      await expect(page2.locator('#feedback')).toBeVisible();
      await expect(page2.locator('#feedback-strength')).toBeVisible();
      await expect(page2.locator('#feedback-disagree')).toHaveCount(0);
      await expect(page2.locator('#feedback-low-confidence')).toBeVisible();
      const c2Data = await (await page2.request.get(`/app/result/${evaluation2}/__data.json`)).text();
      expect(c2Data, 'data dueña tras self con feedback').toContain('writing-feedback-v1');
      expect(await page2.content(), 'HTML dueña con texto propio').toContain(marker2);
      expect(page2.url(), 'URL sin texto').not.toContain(marker2);
      const rootAttrs = await root2.evaluate((el) =>
        Array.from(el.attributes)
          .map((attr) => attr.value)
          .join(' '),
      );
      expect(rootAttrs, 'data-* sin texto').not.toContain(marker2);
      const stillForeign = await page.request.get(`/app/result/${evaluation2}`);
      expect([403, 404]).toContain(stillForeign.status());
      expect(await stillForeign.text()).not.toContain(marker2);
      for (const [label, targetPage, route] of [
        ['admin', adminPage, '/admin'],
        ['tutor', tutorPage, '/account'],
      ] as const) {
        await targetPage.goto(route);
        await ready(targetPage);
        expect(await targetPage.content(), `${label} HTML sin texto tras feedback`).not.toContain(marker2);
        const data = await targetPage.request.get(`${route}/__data.json`);
        expect(await data.text(), `${label} data sin texto tras feedback`).not.toContain(marker2);
      }
      const leaksAfter = await textLeaksInAuditOrLedger(marker2);
      expect(leaksAfter.audit, 'audit sin texto tras feedback').toBe(0);
      expect(leaksAfter.ledger, 'ledger sin texto tras feedback').toBe(0);

      // Axe/scroll en Result dueño (feedback) y en `/app/writing` de C2.
      await setViewport(page2, 1280);
      await expectNoAxeViolations(page2, 'H-411 Result dueño @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page2, width, `H-411 Result dueño @${width}`);
      }
      await setViewport(page2, 390);
      await expectNoAxeViolations(page2, 'H-411 Result dueño @390');
      await setViewport(page2, 1280);
    } finally {
      if (fake) await fake.close().catch(() => undefined);
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      await cleanupWritingArtifactsForEmail(emailC1).catch(() => undefined);
      await cleanupWritingArtifactsForEmail(emailC2).catch(() => undefined);
      await clearWritingUsageLedger().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });
});
