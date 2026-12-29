import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import {
  denyMicrophone,
  cleanupH403Accounts,
  cleanupH403ForEmail,
  openSpeaking,
  runSpeechAssessFake,
  runSpeakingEvaluationsOnce,
  SPEAKING,
  SPEAKING_RESULT,
} from './helpers/h403-flow';
import { fetchH403Artifacts } from './helpers/h403-db';
import { fakeSpeechWorkerEnv, grantVoiceConsent } from './helpers/h412-db';
import {
  assessmentIdOf,
  audioFixture,
  newAttemptId,
  submitSpeech,
} from './helpers/h412-voice';
import { grantLlmTransfer, ready } from './helpers/h402-flow';

/**
 * H-403 (#216) · QA e2e de PlacementSpeaking (`placement.md` §8/§8.1/§8.2/§8.3;
 * docs-v0.8.58; task-135..139). Fake mic/audio (Chromium fake device) + H-412
 * speech fake / H-403 worker fake + HTTP falso; sin LLM/Azure reales; sin
 * textos de examen/transcripciones/ítems/claves en logs/HTML.
 *
 * A · consentimiento → consentir (`?/consent`) → long turn PS-2 (auto-stop
 * 60 s) → Part 4 q1 (con Re-record 1×) → Part 4 q2 → review (3 audios) →
 * `?/submit` (multipart servidor) → pending `queued` (“We're still
 * processing…”, sin retry) → 3 `speech_assessments` `speaking_eval`/`scripted=false`/
 * sin `referenceText` + 3 attempts speaking + 1 evaluación speaking →
 * `Block 3 saved.`/CTA `/app/placement/result` → workers fake (speech +
 * speaking) → feedback 4 bandas S.GR/S.LR/S.DM/S.PRON, `AI evaluation · not an
 * official score`, `Low confidence`, sin score/pass/Provisional/IC/GA; DB
 * (estimates σ=10, observación speaking), recarga y hub `nextStep=result`.
 * B · sin micrófono 5a (`?/skip-speaking`): prior C-01 σ=25, sin audio/attempts/
 * evals/obs, `reviewSignal`, `Block 3 saved.`/CTA, hub; A/B/roles/404 con una
 * assessment H-412 directa; axe/scroll/targets.
 * C · permiso de micrófono denegado (`#placement-speaking-mic-error`, sin
 * POST) + error de envío offline (conserva review/clips, mismos attemptIds) +
 * `not_authorized` sin `llm_transfer` (0 LLM; retry tras consentir) → feedback.
 * Sin H-404/H-613/H-504; c1 solo con cuentas e2e y limpieza; c1 runs reales 5 y
 * audio 288 intactos; c1_test baseline.
 */

const CAMPAIGN = 'h403';

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H403_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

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

/** Graba un clip: Record → (auto-stop 60 s o Stop) → playback/timer detenidos. */
async function recordClip(page: Page, options: { auto?: boolean; ms?: number } = {}): Promise<void> {
  const record = recordButton(page);
  const stop = stopButton(page);
  await expect(record, 'Record habilitado').toBeEnabled();
  await expect(stop, 'Stop deshabilitado antes de grabar').toBeDisabled();
  await expect(timer(page), 'timer idle').toHaveAttribute('data-state', 'idle');
  await record.click();
  await expect(stop, 'Stop habilitado al grabar').toBeEnabled();
  await expect(record, 'Record deshabilitado al grabar').toBeDisabled();
  await expect(timer(page), 'timer recording').toHaveAttribute('data-state', 'recording');
  await expect
    .poll(async () => Number(await timer(page).getAttribute('data-remaining-ms')), {
      timeout: 6_000,
      message: 'el timer avanza',
    })
    .toBeLessThan(60_000);
  if (options.auto) {
    // Auto-stop al agotar el minuto (sin pulsar Stop).
    await expect(stop, 'auto-stop a los 60 s').toBeDisabled({ timeout: 78_000 });
  } else {
    await page.waitForTimeout(options.ms ?? 800);
    await stop.click();
    await expect(stop, 'Stop deshabilitado tras parar').toBeDisabled();
  }
  await expect(playback(page), 'playback local del clip').toBeVisible();
  await expect(playback(page)).toHaveAttribute('src', /^blob:/);
  await expect(timer(page), 'timer detenido').toHaveAttribute('data-state', 'stopped');
}

/** Pasa al siguiente clip o a review con `#placement-speaking-continue`. */
async function continueClip(page: Page, next: 'part4_1' | 'part4_2' | 'review'): Promise<void> {
  await page.locator('#placement-speaking-continue').click();
  if (next === 'review') {
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'review');
    await expect(page.locator('#placement-speaking-review')).toBeVisible();
  } else {
    await expect(page.locator('#placement-speaking-task')).toHaveAttribute('data-task', next);
  }
}

test.describe.configure({ mode: 'serial' });

test('A: consentimiento → 3 clips (long turn 60 s auto-stop, Re-record 1×, timer/review) → ?/submit multipart → pending/Block 3 saved → workers fake → bandas/Low confidence/estimates/hub/recarga', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
  let submitRequests = 0;
  let browserVoiceRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/app/placement/speaking?/submit') && request.method() === 'POST') {
      submitRequests += 1;
    }
    if (request.url().includes('/api/v1/voice/assessments') && request.method() === 'POST') {
      browserVoiceRequests += 1;
    }
  });
  try {
    await openSpeaking(page, email, 'easy');
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'consent');
    await expect(page.locator('#placement-speaking-consent')).toBeVisible();
    await expect(page.locator('#placement-speaking-consent-account')).toHaveAttribute('href', '/account');
    await expect(page.locator('#placement-speaking-consent-accept')).toHaveText('I agree');
    await expect(page.locator('#placement-speaking-consent-decline')).toHaveText('Not now');
    await expect(page.locator('#placement-speaking-consent-decline')).toHaveAttribute('href', '/app');
    // Sin consentimiento: no hay botones de grabación ni se sube nada.
    await expect(recordButton(page)).toHaveCount(0);
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-bands')).toHaveCount(0);
    await setViewport(page, 1280);
    await maybeShot(page, 'h403-consent-1280');
    await expectNoAxeViolations(page, 'H-403 consent @1280');
    await setViewport(page, 390);
    await maybeShot(page, 'h403-consent-390');
    await expectNoAxeViolations(page, 'H-403 consent @390');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-403 consent @${width}`);
    }
    await setViewport(page, 1280);
    for (const selector of [
      '#placement-speaking-consent-accept',
      '#placement-speaking-consent-decline',
      '#placement-speaking-consent-account',
    ]) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} visible`).toBeTruthy();
      expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
    }
    let arts = await fetchH403Artifacts(email);
    expect(arts.voiceConsent, 'sin consentimiento aún').toBeNull();
    expect(arts.speech, 'sin speech sin consent').toHaveLength(0);
    expect(submitRequests, 'sin ?/submit').toBe(0);

    // ---------- ?/consent (I agree) → record; consent activo; sin audio/attempts ----------
    await page.locator('#placement-speaking-consent-accept').click();
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
    await expect(page.locator('#placement-speaking-task')).toHaveAttribute('data-task', 'long_turn');
    await expect(page.locator('#placement-speaking-clip-progress')).toContainText('Clip 1 of 3');
    arts = await fetchH403Artifacts(email);
    expect(arts.voiceConsent, 'voice_recording voice-recording-v1').toMatchObject({
      documentVersion: 'voice-recording-v1',
      revokedAt: null,
    });
    expect(arts.llmTransferConsent, 'llm_transfer separado (no concedido)').toBe(false);
    expect(arts.speech, 'consent no crea speech').toHaveLength(0);

    // `llm_transfer` es independiente de `voice_recording`: se concede por Account
    // antes de grabar (el consentimiento de voz ya está activo) para que GR/LR/DM
    // puedan evaluarse; sin él el worker deja `not_authorized` (test C).
    await grantLlmTransfer(page);
    await page.goto(SPEAKING);
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
    await expect(recordButton(page)).toBeEnabled();
    await expect(page.locator('#placement-speaking-pictures')).toBeVisible();
    const pictures = page.locator('#placement-speaking-pictures img');
    await expect(pictures).toHaveCount(3);
    for (let index = 0; index < 3; index += 1) {
      await expect(pictures.nth(index)).toHaveAttribute('alt', /\S{5,}/);
    }
    await expect(page.locator('#placement-speaking-timer')).toHaveAttribute('role', 'timer');
    await expect(page.locator('#placement-speaking-timer')).toHaveAttribute('aria-label', /Time left:/);
    await expect(page.locator('#placement-speaking-timer')).toHaveText('Time left: 1:00');
    await expect(page.locator('#placement-speaking-timer')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#placement-speaking-playback')).toHaveCount(0);
    await expect(recordButton(page)).toBeEnabled();
    await expect(stopButton(page)).toBeDisabled();
    for (const selector of [
      '#placement-speaking-record-button',
      '#placement-speaking-stop-button',
      '#placement-speaking-skip',
    ]) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} caja`).toBeTruthy();
      expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
    }

    // ---------- Long turn PS-2: auto-stop 60 s; playback local; Re-record disponible ----------
    await recordClip(page, { auto: true });
    await expect(timer(page)).toHaveText('Time left: 0:00', { timeout: 5_000 });
    await expect(page.locator('#placement-speaking-rerecord')).toBeVisible();
    await expect(page.locator('#placement-speaking-continue')).toBeVisible();
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveCount(0);
    expect(submitRequests, 'aún sin ?/submit').toBe(0);
    expect(browserVoiceRequests, 'el navegador no sube directo a /api/v1/voice').toBe(0);
    await continueClip(page, 'part4_1');
    await expect(page.locator('#placement-speaking-pictures')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-clip-progress')).toContainText('Clip 2 of 3');
    await expect(timer(page)).toHaveText('Time left: 1:00');
    // Encargo tanda 2 · hallazgo 32: al pasar de clip no se hereda el estado del
    // anterior: sin audio ni Continue habilitado hasta grabar; las preguntas van
    // keyed y el reloj es el del clip nuevo (1:00, ya comprobado).
    await expect(page.locator('#placement-speaking-continue')).toBeVisible();
    await expect(page.locator('#placement-speaking-continue')).toBeDisabled();
    await expect(playback(page)).toHaveCount(0);
    await expect(page.locator('#placement-speaking-rerecord')).toHaveCount(0);

    // ---------- Part 4 q1: Stop manual → Re-record 1× (nuevo attemptId, descartado no sube) ----------
    await recordClip(page, { ms: 800 });
    await page.locator('#placement-speaking-rerecord').click();
    await expect(playback(page), 're-record limpia el clip').toHaveCount(0);
    await expect(recordButton(page)).toBeEnabled();
    await recordClip(page, { ms: 800 });
    await expect(page.locator('#placement-speaking-rerecord'), 'solo 1 repetición gratuita').toHaveCount(0);
    await continueClip(page, 'part4_2');
    await expect(page.locator('#placement-speaking-clip-progress')).toContainText('Clip 3 of 3');
    await expect(timer(page)).toHaveText('Time left: 1:00');
    // La segunda pregunta de Part 4 tampoco conserva audio/Continue/reloj del clip anterior.
    await expect(page.locator('#placement-speaking-continue')).toBeVisible();
    await expect(page.locator('#placement-speaking-continue')).toBeDisabled();
    await expect(playback(page)).toHaveCount(0);

    // ---------- Part 4 q2 → review (3 audios, sin Block 3 saved todavía) ----------
    await recordClip(page, { ms: 800 });
    await continueClip(page, 'review');
    await expect(page.locator('#placement-speaking-review')).toBeVisible();
    await expect(page.locator('#placement-speaking-submit')).toHaveText('Submit recordings');
    await expect(page.locator('#placement-speaking-skip')).toBeVisible();
    for (const id of [
      'placement-speaking-playback-long_turn',
      'placement-speaking-playback-part4_1',
      'placement-speaking-playback-part4_2',
    ]) {
      await expect(page.locator(`#${id}`), `audio ${id}`).toBeVisible();
      await expect(page.locator(`#${id}`)).toHaveAttribute('src', /^blob:/);
    }
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-bands')).toHaveCount(0);
    await expectNoAxeViolations(page, 'H-403 review @1280');
    await setViewport(page, 390);
    await expectNoAxeViolations(page, 'H-403 review @390');
    await maybeShot(page, 'h403-review-390');
    await setViewport(page, 1280);
    expect(submitRequests, 'sin submit antes de pulsar').toBe(0);
    arts = await fetchH403Artifacts(email);
    expect(arts.speech, 'sin speech antes de ?/submit').toHaveLength(0);
    expect(
      arts.attempts.filter((row) => row.activityType === 'speaking'),
      'sin attempts speaking antes de ?/submit',
    ).toHaveLength(0);
    expect(
      arts.evaluations.filter((row) => row.kind === 'speaking'),
      'sin evaluación speaking antes de ?/submit',
    ).toHaveLength(0);
    const estimatesBeforeSpeaking = arts.speakingEstimates.length;
    const observationsBeforeSpeaking = arts.speakingObservationCount;

    // ---------- ?/submit multipart (servidor sube a H-412): 3 audios + 3 attemptIds + durations ----------
    const submitPromise = page.waitForRequest(
      (request) =>
        request.url().includes('/app/placement/speaking?/submit') && request.method() === 'POST',
    );
    await page.locator('#placement-speaking-submit').click();
    const submitRequest = await submitPromise;
    expect(submitRequests, '1 ?/submit').toBe(1);
    // El form con archivos reales manda multipart (los bodies con File no se
    // exponen en postDataBuffer; el contenido se valida en DB: 3 speech + audios).
    const submitContentType = String(submitRequest.headers()['content-type'] ?? '');
    expect(submitContentType, '?/submit multipart/form-data').toContain('multipart/form-data');
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'pending', {
      timeout: 20_000,
    });
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute(
      'data-evaluation-status',
      'queued',
    );
    await expect(page.locator('#placement-speaking-pending')).toBeVisible();
    await expect(page.locator('#placement-speaking-status')).toHaveText(
      "We're still processing your recording. We'll let you know.",
    );
    await expect(page.locator('#placement-speaking-retry'), 'queued: sin retry').toHaveCount(0);
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveText('Block 3 saved.');
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveAttribute('role', 'status');
    await expect(page.locator('#placement-speaking-continue')).toHaveText(
      'Go to your starting point',
    );
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute(
      'href',
      SPEAKING_RESULT,
    );
    await expect(page.locator('#placement-speaking-back')).toHaveText('Back to placement');
    await expect(page.locator('#placement-speaking-back')).toHaveAttribute('href', '/app');
    await expect(page.locator('#placement-speaking-bands')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-ai-label')).toHaveCount(0);
    expect(browserVoiceRequests, 'el navegador sigue sin subir a la API de voz').toBe(0);

    // ---------- DB post-submit: 3 speech speaking_eval/scripted=false/sin referenceText, 3 attempts, 1 eval, block3 ----------
    arts = await fetchH403Artifacts(email);
    expect(arts.speech, '3 speech assessments').toHaveLength(3);
    expect(new Set(arts.speech.map((row) => row.attemptId)).size, '3 attemptIds distintos').toBe(3);
    for (const row of arts.speech) {
      expect(row.context, 'context speaking_eval').toBe('speaking_eval');
      expect(row.scripted, 'scripted=false').toBe(false);
      expect(row.referenceText, 'sin referenceText').toBeNull();
      expect(row.status, 'speech pending').toBe('pending');
      expect(row.audioPresent, 'audio guardado (H-412)').toBe(true);
      expect(row.locale, 'locale del perfil (default en-US)').toBe('en-US');
    }
    const speakingAttempts = arts.attempts.filter((row) => row.activityType === 'speaking');
    expect(speakingAttempts, '3 attempts speaking').toHaveLength(3);
    expect(speakingAttempts.every((row) => row.family === 'free_production')).toBe(true);
    expect(JSON.stringify(speakingAttempts), 'attempts speaking sin audio/transcript').not.toMatch(
      /transcript|audioLongTurn|audioPart4/i,
    );
    const speakingEvals = arts.evaluations.filter((row) => row.kind === 'speaking');
    expect(speakingEvals, '1 evaluación speaking').toHaveLength(1);
    expect(speakingEvals[0]).toMatchObject({
      kind: 'speaking',
      genre: 'long_turn',
      taskRef: 'PS-2',
      status: 'queued',
      selfAssessment: null,
    });
    expect(arts.block3, 'block 3').toMatchObject({ status: 'completed' });
    const speakingResult = (arts.block3!.result.speaking ?? {}) as Record<string, unknown>;
    expect(speakingResult.status, 'result.speaking pending').toBe('pending');
    expect(speakingResult.evaluationId, 'evaluationId').toBe(speakingEvals[0]!.id);
    const attemptMap = speakingResult.attemptIds as Record<string, string>;
    expect(Object.keys(attemptMap).sort(), 'attemptIds mapping').toEqual([
      'longTurn',
      'part4q1',
      'part4q2',
    ]);
    const byAttemptId = new Map(speakingAttempts.map((row) => [row.id, row]));
    const longAttempt = byAttemptId.get(attemptMap.longTurn);
    const q1Attempt = byAttemptId.get(attemptMap.part4q1);
    const q2Attempt = byAttemptId.get(attemptMap.part4q2);
    expect(longAttempt, 'attempt long turn').toBeTruthy();
    expect(q1Attempt, 'attempt part4 q1').toBeTruthy();
    expect(q2Attempt, 'attempt part4 q2').toBeTruthy();
    expect(longAttempt!.examPart).toBe('S2');
    expect(q1Attempt!.examPart).toBe('S4');
    expect(q2Attempt!.examPart).toBe('S4');
    expect(longAttempt!.response.taskRef).toBe('PS-2');
    expect(longAttempt!.response.questionIndex).toBeUndefined();
    expect(q1Attempt!.response.taskRef).toBe('PS-4');
    expect(q1Attempt!.response.questionIndex).toBe(0);
    expect(q2Attempt!.response.taskRef).toBe('PS-4');
    expect(q2Attempt!.response.questionIndex).toBe(1);
    expect(speakingEvals[0]!.attemptId, 'attempt_id = long turn').toBe(longAttempt!.id);
    expect(speakingResult.speechAssessmentIds, 'speechAssessmentIds').toHaveLength(3);
    expect(arts.speakingEstimates.length, 'sin estimate nuevo de Speaking aún').toBe(
      estimatesBeforeSpeaking,
    );
    expect(arts.speakingObservationCount, 'sin observación nueva de Speaking aún').toBe(
      observationsBeforeSpeaking,
    );
    expect(arts.voiceConsent, 'consent voice activo').not.toBeNull();

    // Recarga en pending: conserva cola, copia, Block 3 saved y CTA.
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'pending');
    await expect(page.locator('#placement-speaking')).toHaveAttribute(
      'data-evaluation-status',
      'queued',
    );
    await expect(page.locator('#placement-speaking-block3-saved')).toBeVisible();
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute(
      'href',
      SPEAKING_RESULT,
    );

    // ---------- H-412 speech worker fake (3) → aún queued; H-403 speaking worker fake → feedback ----------
    const speechWorker = await runSpeechAssessFake();
    expect(speechWorker.status, `worker speech-assess exit 0 (${speechWorker.output.slice(-300)})`).toBe(
      0,
    );
    arts = await fetchH403Artifacts(email);
    expect(arts.speech.every((row) => row.status === 'done'), 'speech done').toBe(true);
    expect(arts.speech.every((row) => row.pronScore !== null), 'pronScore presente').toBe(true);
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'pending');
    const speakingWorker = await runSpeakingEvaluationsOnce(fakeSpeechWorkerEnv());
    expect(
      speakingWorker.status,
      `worker speaking-evaluations exit 0 (${speakingWorker.output.slice(-400)})`,
    ).toBe(0);
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'feedback', {
      timeout: 20_000,
    });
    await expect(page.locator('#placement-speaking-feedback')).toBeVisible();
    await expect(page.locator('#placement-speaking-pending')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-ai-label')).toHaveText(
      'AI evaluation · not an official score',
    );
    await expect(page.locator('#placement-speaking-low-confidence')).toHaveText('Low confidence');
    const bandRows = page.locator('#placement-speaking-bands li[data-criterion]');
    await expect(bandRows).toHaveCount(4);
    expect(
      await bandRows.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-criterion'))),
      'criterios Speaking (sin IC/GA)',
    ).toEqual(['S.GR', 'S.LR', 'S.DM', 'S.PRON']);
    for (let index = 0; index < 4; index += 1) {
      await expect(bandRows.nth(index)).toHaveAttribute('data-band', '4');
      await expect(bandRows.nth(index)).toHaveAttribute('data-no-evidence', 'false');
    }
    const feedbackText = await page.locator('#placement-speaking-feedback').innerText();
    const feedbackWithoutLabel = feedbackText.replace('AI evaluation · not an official score', '');
    expect(feedbackWithoutLabel, 'sin score/pass/fail/Provisional/total').not.toMatch(
      /\b(score|pass|fail|Provisional|IC|Global Achievement|total)\b/i,
    );
    expect(feedbackText, 'sin transcripción').not.toContain('Azure transcript');
    await expect(page.locator('#placement-speaking-partial-note')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-retry')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveText('Block 3 saved.');
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute(
      'href',
      SPEAKING_RESULT,
    );
    await setViewport(page, 1280);
    await maybeShot(page, 'h403-feedback-1280');
    await expectNoAxeViolations(page, 'H-403 feedback @1280');
    await setViewport(page, 390);
    await maybeShot(page, 'h403-feedback-390');
    await expectNoAxeViolations(page, 'H-403 feedback @390');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-403 feedback @${width}`);
    }
    await setViewport(page, 1920);
    await maybeShot(page, 'h403-feedback-1920');
    await expectNoAxeViolations(page, 'H-403 feedback @1920');
    await setViewport(page, 1280);

    // ---------- DB post-workers: evaluación completed + low confidence + bands + estimates σ=10 + observación ----------
    arts = await fetchH403Artifacts(email);
    const completedEval = arts.evaluations.find((row) => row.kind === 'speaking');
    expect(completedEval).toMatchObject({
      status: 'completed',
      lowConfidence: true,
    });
    const bands = (completedEval!.bands ?? {}) as Record<string, unknown>;
    expect(bands, 'bandas persistidas GR/LR/DM/PRON').toMatchObject({
      grammatical_resource: 4,
      lexical_resource: 4,
      discourse_management: 4,
      pronunciation: 4,
    });
    expect(arts.speakingObservationCount, 'observación Speaking nueva').toBeGreaterThan(
      observationsBeforeSpeaking,
    );
    expect(arts.speakingObservationSds, 'observación Speaking σ=10 (H-403)').toContain(10);
    expect(arts.speakingEstimates.length, 'nuevo estimate Speaking').toBeGreaterThan(
      estimatesBeforeSpeaking,
    );
    const latest = arts.speakingEstimates[arts.speakingEstimates.length - 1]!;
    expect(latest.sd, 'estimate Speaking con σ positiva (posterior)').toBeGreaterThan(0);
    expect(latest.provisional, 'provisional').toBe(true);
    expect(Number.isFinite(latest.mean), 'mean finito').toBe(true);
    expect(arts.weeklyReviewCount ?? 0, 'H-403 no crea weekly_reviews').toBe(0);

    // Recarga en feedback: persiste; hub nextStep=result/CTA a H-404 (href; no se navega).
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'feedback');
    await expect(bandRows).toHaveCount(4);
    await expect(page.locator('#placement-speaking-block3-saved')).toBeVisible();
    await page.goto('/app');
    await ready(page);
    await expect(page.locator('#placement-block3-cta'), 'block3 ya no current').toHaveCount(0);
    const resultCta = page.locator('a.start__cta');
    await expect(resultCta, 'CTA resultado del hub').toHaveAttribute('href', SPEAKING_RESULT);
    await expect(page.locator('main#main-content')).not.toContainText('Azure transcript');
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH403ForEmail(email).catch(() => undefined);
    await cleanupH403Accounts();
  }
});

test('B: sin micrófono 5a — skip/confirmar/Escape, no_mic con prior C-01 σ=25, sin audio/attempts/evals/obs, Block 3 saved/CTA/hub; A/B/roles/404; axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
  const owner = await createInvitedAccount('learner', `${CAMPAIGN}-b-owner`);
  const other = await createInvitedAccount('learner', `${CAMPAIGN}-b-other`);
  const admin = await createInvitedAccount('admin', `${CAMPAIGN}-b-admin`);
  const tutor = await createInvitedAccount('tutor', `${CAMPAIGN}-b-tutor`);
  try {
    await openSpeaking(page, email, 'easy');
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'consent');
    await page.locator('#placement-speaking-consent-accept').click();
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');

    // ---------- Skip: confirmación (Escape/cancelar) y confirmar → no_mic ----------
    const beforeSkip = await fetchH403Artifacts(email);
    await expect(recordButton(page)).toBeEnabled();
    await page.locator('#placement-speaking-skip').click();
    await expect(page.locator('#placement-speaking-no-mic')).toBeVisible();
    await expect(page.locator('#placement-speaking-no-mic-confirm')).toHaveText('Skip speaking');
    await expect(page.locator('#placement-speaking-no-mic-cancel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#placement-speaking-no-mic')).toHaveCount(0);
    await page.locator('#placement-speaking-skip').click();
    await page.locator('#placement-speaking-no-mic-cancel').click();
    await expect(page.locator('#placement-speaking-no-mic')).toHaveCount(0);
    await page.locator('#placement-speaking-skip').click();
    await page.locator('#placement-speaking-no-mic-confirm').click();
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'no_mic', {
      timeout: 15_000,
    });
    await ready(page);
    await expect(page.locator('#placement-speaking-no-mic')).toBeVisible();
    await expect(page.locator('#placement-speaking-no-mic-note')).toHaveText(
      'Speaking will use only your self-assessment with a wide range.',
    );
    await expect(page.locator('#placement-speaking-bands')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveText('Block 3 saved.');
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveAttribute('role', 'status');
    await expect(page.locator('#placement-speaking-continue')).toHaveText('Go to your starting point');
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute('href', SPEAKING_RESULT);
    await expect(page.locator('#placement-speaking-back')).toHaveAttribute('href', '/app');
    expect(await page.locator('[data-state="no_mic"] audio').count(), 'no_mic sin audio').toBe(0);

    // ---------- DB no-mic: sin speech/attempts/evals/obs; result.speaking no_mic; σ=25; reviewSignal; sin weekly_reviews ----------
    const arts = await fetchH403Artifacts(email);
    expect(arts.speech, 'sin speech').toHaveLength(0);
    expect(
      arts.attempts.filter((row) => row.activityType === 'speaking'),
      'sin attempts speaking',
    ).toHaveLength(0);
    expect(
      arts.evaluations.filter((row) => row.kind === 'speaking'),
      'sin evaluación speaking',
    ).toHaveLength(0);
    expect(arts.speakingObservationCount, 'no-mic no añade observación Speaking').toBe(
      beforeSkip.speakingObservationCount,
    );
    expect(arts.block3, 'block 3 completed').toMatchObject({ status: 'completed' });
    expect(arts.block3!.result.speaking, 'result.speaking no_mic').toMatchObject({
      status: 'no_mic',
      noMic: true,
      selfAssessmentOnly: true,
      prior: 'self_assessment',
      sigma: 25,
    });
    expect(arts.block3!.result.reviewSignal, 'reviewSignal').toBe('speaking_self_assessment_only');
    expect(arts.speakingEstimates.length, 'estimate Speaking prior').toBeGreaterThan(
      beforeSkip.speakingEstimates.length,
    );
    const estimate = arts.speakingEstimates[arts.speakingEstimates.length - 1]!;
    expect(estimate.sd, 'σ=25').toBe(25);
    expect(estimate.provisional, 'provisional').toBe(true);
    expect(estimate.source, 'self_assessment').toBe('self_assessment');
    expect(arts.weeklyReviewCount ?? 0, 'H-403 no crea weekly_reviews').toBe(0);
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute('href', SPEAKING_RESULT);

    // Recarga no_mic + hub nextStep=result.
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'no_mic');
    await expect(page.locator('#placement-speaking-no-mic-note')).toBeVisible();
    await expect(page.locator('#placement-speaking-block3-saved')).toBeVisible();
    await page.goto('/app');
    await ready(page);
    await expect(page.locator('#placement-block3-cta')).toHaveCount(0);
    await expect(page.locator('a.start__cta')).toHaveAttribute('href', SPEAKING_RESULT);

    // ---------- A/B/roles/404: assessment H-412 directa del dueño; otro learner/admin/tutor ----------
    // Cada actor en su propio contexto (las cookies de sesión no se pisan).
    const ownerCtx = await browser.newContext();
    const otherCtx = await browser.newContext();
    const adminCtx = await browser.newContext();
    const tutorCtx = await browser.newContext();
    const anonCtx = await browser.newContext();
    contexts.push(ownerCtx, otherCtx, adminCtx, tutorCtx, anonCtx);
    const ownerPage = await ownerCtx.newPage();
    await signInWithMagicLink(ownerPage, owner);
    await grantVoiceConsent(owner);
    await ownerPage.goto(SPEAKING);
    const ownerSpeech = await submitSpeech(ownerPage, {
      audio: audioFixture('h403-ab-owner'),
      attemptId: newAttemptId(),
      context: 'speaking_eval',
      scripted: false,
    });
    expect(ownerSpeech.status, 'H-412 assess owner 202').toBe(202);
    const ownerAssessmentId = assessmentIdOf(ownerSpeech);
    const ownerRead = await ownerPage.request.get(`/api/v1/voice/assessments/${ownerAssessmentId}`);
    expect(ownerRead.status(), 'dueño lee su assessment').toBe(200);
    const otherPage = await otherCtx.newPage();
    await signInWithMagicLink(otherPage, other);
    const otherRead = await otherPage.request.get(`/api/v1/voice/assessments/${ownerAssessmentId}`);
    expect(otherRead.status(), 'otro learner → 404').toBe(404);
    const adminPage = await adminCtx.newPage();
    await signInWithMagicLink(adminPage, admin);
    const adminRead = await adminPage.request.get(`/api/v1/voice/assessments/${ownerAssessmentId}`);
    expect([403, 404], 'admin no ve assessment (403/404)').toContain(adminRead.status());
    const adminResponse = await adminPage.goto(SPEAKING);
    expect(adminResponse?.status(), 'admin /app/placement/speaking → 403').toBe(403);
    const tutorPage = await tutorCtx.newPage();
    await signInWithMagicLink(tutorPage, tutor);
    const tutorResponse = await tutorPage.goto(SPEAKING);
    expect(tutorResponse?.status(), 'tutor /app/placement/speaking → 403').toBe(403);
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(SPEAKING);
    await expect(anonPage).toHaveURL(/\/sign-in/);
    // Otro learner sin evaluación inicial: no ve datos del dueño; la ruta no le abre Speaking.
    await otherPage.goto(SPEAKING);
    expect(otherPage.url(), 'otro learner no entra en Speaking').not.toContain(SPEAKING);
    expect(otherPage.url(), 'otro learner va a su onboarding/writing').toMatch(
      /\/app\/placement\/(profile|writing)$/,
    );
    const otherHtml = await otherPage.content();
    expect(otherHtml, 'otro learner no ve assessment/transcript del dueño').not.toContain(
      ownerAssessmentId,
    );
    expect(otherHtml, 'otro learner no ve email del dueño').not.toContain(owner);
    // La assessment del dueño sigue siendo suya (no se altera por accesos ajenos).
    expect((await ownerPage.request.get(`/api/v1/voice/assessments/${ownerAssessmentId}`)).status()).toBe(
      200,
    );

    // ---------- axe/scroll/targets no-mic ----------
    await setViewport(page, 1280);
    await page.goto(SPEAKING);
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'no_mic');
    await maybeShot(page, 'h403-no-mic-1280');
    await expectNoAxeViolations(page, 'H-403 no_mic @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-403 no_mic @${width}`);
    }
    await setViewport(page, 1920);
    await maybeShot(page, 'h403-no-mic-1920');
    await expectNoAxeViolations(page, 'H-403 no_mic @1920');
    await setViewport(page, 390);
    await maybeShot(page, 'h403-no-mic-390');
    await expectNoAxeViolations(page, 'H-403 no_mic @390');
    for (const selector of ['#placement-speaking-continue', '#placement-speaking-back']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} caja`).toBeTruthy();
      expect(Math.min(box!.height, 45), `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
    }
    await setViewport(page, 1280);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    for (const emailItem of [email, owner, other, admin, tutor]) {
      await cleanupH403ForEmail(emailItem).catch(() => undefined);
    }
    await cleanupH403Accounts();
  }
});

test('C: permiso de micrófono denegado (sin POST) + envío offline conserva review/clips y reintenta con mismos attemptIds + not_authorized/0 LLM/retry tras llm_transfer → feedback', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const contexts: BrowserContext[] = [];
  const emailDenied = await createInvitedAccount('learner', `${CAMPAIGN}-c-denied`);
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
  try {
    // ---------- C1: permiso denegado ----------
    const deniedCtx = await browser.newContext();
    contexts.push(deniedCtx);
    await denyMicrophone(deniedCtx);
    const deniedPage = await deniedCtx.newPage();
    let deniedSubmits = 0;
    deniedPage.on('request', (request) => {
      if (request.url().includes('/app/placement/speaking?/submit')) deniedSubmits += 1;
    });
    await openSpeaking(deniedPage, emailDenied, 'easy');
    await deniedPage.locator('#placement-speaking-consent-accept').click();
    await expect(deniedPage.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
    await deniedPage.locator('#placement-speaking-record-button').click();
    await expect(deniedPage.locator('#placement-speaking-mic-error')).toBeVisible({ timeout: 10_000 });
    await expect(deniedPage.locator('#placement-speaking-mic-error')).toContainText(
      'Microphone access is needed to record. Check your browser settings.',
    );
    await expect(deniedPage.locator('#placement-speaking-playback')).toHaveCount(0);
    await expect(recordButton(deniedPage), 'Record sigue habilitado tras el error').toBeEnabled();
    await expect(stopButton(deniedPage)).toBeDisabled();
    await expect(deniedPage.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
    expect(deniedSubmits, 'sin ?/submit con permiso denegado').toBe(0);
    const denied = await fetchH403Artifacts(emailDenied);
    expect(denied.speech, 'sin speech con permiso denegado').toHaveLength(0);
    expect(
      denied.attempts.filter((row) => row.activityType === 'speaking'),
      'sin attempts speaking',
    ).toHaveLength(0);
    await expectNoAxeViolations(deniedPage, 'H-403 mic error @1280');
    await deniedCtx.close();

    // ---------- C2: offline en review → error conserva clips; online → pending; not_authorized/retry ----------
    const ctx = await browser.newContext({ permissions: ['microphone'] });
    contexts.push(ctx);
    const page = await ctx.newPage();
    let submitRequests = 0;
    page.on('request', (request) => {
      if (request.url().includes('/app/placement/speaking?/submit') && request.method() === 'POST') {
      submitRequests += 1;
    }
    });
    await openSpeaking(page, email, 'easy');
    await page.locator('#placement-speaking-consent-accept').click();
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'record');
    await recordClip(page, { ms: 700 });
    await continueClip(page, 'part4_1');
    await recordClip(page, { ms: 700 });
    await continueClip(page, 'part4_2');
    await recordClip(page, { ms: 700 });
    await continueClip(page, 'review');
    await expect(page.locator('#placement-speaking-submit')).toBeVisible();
    const beforeOffline = await fetchH403Artifacts(email);
    expect(beforeOffline.speech, 'sin speech antes de enviar').toHaveLength(0);

    // Offline: `?/submit` falla; se conserva review y los 3 clips; error exacto; 0 speech.
    await ctx.setOffline(true);
    await page.waitForTimeout(200);
    await page.locator('#placement-speaking-submit').click();
    await expect(page.locator('#placement-speaking-error')).toContainText(
      "We couldn't save your recording. Try again.",
      { timeout: 15_000 },
    );
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#placement-speaking-review')).toBeVisible();
    for (const id of [
      'placement-speaking-playback-long_turn',
      'placement-speaking-playback-part4_1',
      'placement-speaking-playback-part4_2',
    ]) {
      await expect(page.locator(`#${id}`), `clip conservado ${id}`).toBeVisible();
    }
    const offlineArtifacts = await fetchH403Artifacts(email);
    expect(offlineArtifacts.speech, 'offline no crea speech').toHaveLength(0);
    expect(
      offlineArtifacts.attempts.filter((row) => row.activityType === 'speaking'),
      'offline no crea attempts speaking',
    ).toHaveLength(0);
    await ctx.setOffline(false);
    await page.waitForTimeout(250);

    // Online: reintento con los mismos attemptIds → pending; 3 speech.
    const retrySubmit = page.waitForRequest(
      (request) =>
        request.url().includes('/app/placement/speaking?/submit') && request.method() === 'POST',
    );
    await page.locator('#placement-speaking-submit').click();
    await retrySubmit;
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'pending', {
      timeout: 20_000,
    });
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute(
      'data-evaluation-status',
      'queued',
    );
    expect(submitRequests, '2 intentos de envío (offline + online)').toBe(2);
    let arts = await fetchH403Artifacts(email);
    expect(arts.speech, '3 speech tras reintento').toHaveLength(3);
    expect(
      arts.attempts.filter((row) => row.activityType === 'speaking'),
      '3 attempts speaking',
    ).toHaveLength(3);
    expect(
      arts.evaluations.filter((row) => row.kind === 'speaking'),
      '1 evaluación speaking',
    ).toHaveLength(1);
    expect(arts.speech.every((row) => row.status === 'pending')).toBe(true);
    const estimatesBeforeSpeakingC = arts.speakingEstimates.length;

    // Speech worker fake; speaking worker fake SIN llm_transfer → not_authorized (0 LLM).
    const speechWorker = await runSpeechAssessFake();
    expect(speechWorker.status, 'worker speech-assess exit 0').toBe(0);
    const speakingWorker = await runSpeakingEvaluationsOnce(fakeSpeechWorkerEnv());
    expect(speakingWorker.status, 'worker speaking-evaluations (sin consent) exit 0').toBe(0);
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'not_authorized', {
      timeout: 20_000,
    });
    await expect(page.locator('#placement-speaking-not-authorized')).toContainText(
      'AI evaluation is off. Turn on AI feedback in Account to get your Speaking bands.',
    );
    await expect(page.locator('#placement-speaking-bands')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-ai-label')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveText('Block 3 saved.');
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute('href', SPEAKING_RESULT);
    await expect(
      page.locator('#placement-speaking-retry'),
      'not_authorized sin llm_transfer: sin retry',
    ).toHaveCount(0);
    arts = await fetchH403Artifacts(email);
    const notAuthorizedEval = arts.evaluations.find((row) => row.kind === 'speaking');
    expect(notAuthorizedEval).toMatchObject({ status: 'not_authorized' });
    expect(notAuthorizedEval!.bands, 'sin bandas').toBeNull();
    expect(arts.speakingEstimates.length, 'sin estimate nuevo aún').toBe(estimatesBeforeSpeakingC);
    expect(arts.llmTransferConsent).toBe(false);
    expect(arts.speech.every((row) => row.status === 'done')).toBe(true);

    // Consentir llm_transfer → retry visible → ?/retry-evaluation → queued → worker fake → feedback.
    await grantLlmTransfer(page);
    await page.goto(SPEAKING);
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'not_authorized');
    await expect(page.locator('#placement-speaking-retry')).toBeVisible();
    await page.locator('#placement-speaking-retry').click();
    await expect(page.locator('#placement-speaking')).toHaveCount(1);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'pending', {
      timeout: 15_000,
    });
    await ready(page);
    const retryWorker = await runSpeakingEvaluationsOnce(fakeSpeechWorkerEnv());
    expect(retryWorker.status, 'worker speaking-evaluations (retry) exit 0').toBe(0);
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-speaking')).toHaveAttribute('data-state', 'feedback', {
      timeout: 20_000,
    });
    await expect(page.locator('#placement-speaking-ai-label')).toHaveText(
      'AI evaluation · not an official score',
    );
    await expect(page.locator('#placement-speaking-low-confidence')).toBeVisible();
    const bandRows = page.locator('#placement-speaking-bands li[data-criterion]');
    await expect(bandRows).toHaveCount(4);
    expect(
      await bandRows.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-criterion'))),
    ).toEqual(['S.GR', 'S.LR', 'S.DM', 'S.PRON']);
    for (let index = 0; index < 4; index += 1) {
      await expect(bandRows.nth(index)).toHaveAttribute('data-band', '4');
    }
    await expect(page.locator('#placement-speaking-partial-note')).toHaveCount(0);
    await expect(page.locator('#placement-speaking-block3-saved')).toHaveText('Block 3 saved.');
    await expect(page.locator('#placement-speaking-continue')).toHaveAttribute('href', SPEAKING_RESULT);
    arts = await fetchH403Artifacts(email);
    expect(arts.evaluations.find((row) => row.kind === 'speaking')).toMatchObject({
      status: 'completed',
      lowConfidence: true,
    });
    expect(arts.llmTransferConsent).toBe(true);
    expect(arts.speakingEstimates.length).toBeGreaterThan(estimatesBeforeSpeakingC);
    expect(arts.speakingObservationSds, 'observación Speaking σ=10').toContain(10);
    await maybeShot(page, 'h403-feedback-after-retry-1280');
    await expectNoAxeViolations(page, 'H-403 feedback (retry) @1280');
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH403ForEmail(emailDenied).catch(() => undefined);
    await cleanupH403ForEmail(email).catch(() => undefined);
    await cleanupH403Accounts();
  }
});
