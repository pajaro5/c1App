import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoAxeViolations } from './helpers/a11y';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { ready } from './helpers/h402-flow';
import { fakeWritingWorkerEnv, realWritingWorkerEnv, runWritingEvaluationsOnce } from './helpers/h411-db';
import { startFakeWritingLlm } from './helpers/h411-eval';
import { cleanupH504ForEmail, fetchH504, UPGRADE } from './helpers/h504-db';
import {
  buildUpgradeText,
  openUpgradePrelude,
  rewriteUpgradeText,
} from './helpers/h504-flow';
import {
  H504_FAKE_PORT,
  startH504FakeLlm,
  type H504CandidateInput,
  type H504FakeConfig,
  type H504FakeLlm,
} from './helpers/h504-eval';

/**
 * H-504 · QA e2e de `/app/writing/upgrade` (`Upgrade`, CU-44; `lectura-escritura.md`
 * §4.4/§4.4.1 docs-v0.8.63; RN-89/RN-93/RN-94/RN-95/RN-25; task-164).
 *
 * Preludio: H-503 (capítulo sintético, plan H-502, C-07, borrador v1, envío y
 * evaluación H-411 v1) + seed H-504 (rasgo del plan, marcos `produced_cued` /
 * `recognized`, descartes por género, últimas 3 sugerencias). El spec levanta su
 * **dev propio 5177** con `AI_MODE=real` + `DEEPSEEK_BASE_URL` al HTTP falso
 * **5199** (`upgrade-v1` select/example/verify + `creative-task`/`chunk-use` del
 * preludio) y el worker H-411 con `startFakeWritingLlm`; nunca LLM real.
 * `E2E_BASE_URL` de regresiones/otros specs intacto.
 *
 * A · flujo completo (plan `GS.CLEFT.IT` + `fr-cause-given-that` + `fr-contrast-whereas`):
 *   6 candidatas→3 (reciente/descartado/bloqueado fuera); 3 sugerencias con
 *   rasgo+marco+ejemplo ajeno; 2 pistas y 3.ª 409 `no_more_hints`; RN-24;
 *   reescritura de 3 frases; v2 pending→retry→3.ª/Low; 2 Draft; comparación
 *   rasgos v1 false→v2 true + métricas + bandas 3→4; AI label; axe/scroll/targets.
 * B · email informal (filtros/RN-25/RN-95/RN-89/descartes/hints): plan
 *   `GS.CLEFT.IT`; `GS.INV.NOT_ONLY` formal fuera (RN-25); `fr-cause-given-that`
 *   sin email fuera (RN-95); `fr-addition-what-is-more` (also, RN-94);
 *   `fr-emphasis-it-cleft` con ejemplo compartido→regenerado (RN-89); dismissed 3;
 *   pistas 2 + 3.ª 409; dismiss (2 previos+1 UI→count 3, `data-dismissed`, sin
 *   reemplazo); nunca frase resuelta; axe.
 * C · verificación patrón vs LLM (GS.COH.SUBST), reciente (`GS.COH.REF` no
 *   seleccionado), offline autosave/recarga, validación local (<180 / v2=v1),
 *   v2 pending→worker, verify LLM caído→comparing+pending→retry, comparación
 *   v1 false/v2 true con LLM; axe.
 * D · estados: v1 pending+retry, not_authorized, insufficient (2 candidatas→
 *   retry 3), error de generación (proveedor caído), sin draft→Creative,
 *   A/B/404/roles (otro learner, admin/tutor, anónimo, suggestion ajena),
 *   axe/scroll/targets.
 *
 * Sin ítems/claves/PII ni texto de alumnos/libro (textos 100% sintéticos); sin
 * H-307 (no está en la pila), H-404/H-613/H-501/H-612; sin LLM/Azure reales.
 */

const CAMPAIGN = 'h504';
const H504_APP_PORT = Number(process.env.H504_APP_PORT ?? 5177);
const H504_APP_URL = (process.env.H504_APP_URL ?? `http://localhost:${H504_APP_PORT}`).replace(/\/+$/, '');
test.use({ baseURL: H504_APP_URL });
let fake: H504FakeLlm;
let app: ChildProcess | null = null;

async function waitForApp(url: string): Promise<void> {
  const deadline = Date.now() + 120_000;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/sign-in`);
      if (response.status < 500) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`H-504: el dev server propio no arrancó en ${url} (${last})`);
}

function stopOwnApp(): void {
  if (!app?.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      try {
        process.kill(-app.pid, 'SIGTERM');
      } catch {
        app.kill('SIGTERM');
      }
    }
  } catch {
    // ya terminado
  }
  app = null;
}

test.beforeAll(async () => {
  fake = await startH504FakeLlm(H504_FAKE_PORT);
  app = spawn('pnpm', ['dev:web', '--host', 'localhost', '--port', String(H504_APP_PORT)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      AI_MODE: 'real',
      LLM_PROVIDER: 'deepseek',
      DEEPSEEK_API_KEY: 'test-key-h504-not-real',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${H504_FAKE_PORT}`,
      LLM_MODEL: 'deepseek-flash',
      SPEECH_PRIMARY: 'fake',
      SPEECH_FALLBACK: '',
      AUTH_URL: H504_APP_URL,
      ORIGIN: H504_APP_URL,
    },
    stdio: 'ignore',
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  });
  await waitForApp(H504_APP_URL);
});

test.afterAll(async () => {
  stopOwnApp();
  await fake.close();
});

test.describe.configure({ mode: 'serial' });

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H504_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

function root(page: Page) {
  return page.locator('#upgrade');
}

async function waitSaved(page: Page): Promise<void> {
  await expect(page.locator('#upgrade-save')).toHaveAttribute('data-save-state', 'saved', {
    timeout: 15_000,
  });
}

async function suggestionIds(page: Page): Promise<string[]> {
  return page
    .locator('#upgrade-suggestions [data-suggestion-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-suggestion-id') ?? ''));
}

async function suggestionBySentence(page: Page, sentence: string): Promise<string> {
  for (const id of await suggestionIds(page)) {
    const text = await page.locator(`#upgrade-sentence-${id}`).innerText();
    if (text.trim() === sentence.trim()) return id;
  }
  throw new Error(`H-504: no hay sugerencia para la frase: ${sentence}`);
}

async function action(
  page: Page,
  name: string,
  fields: Record<string, string> = {},
): Promise<{ status: number; json: Record<string, unknown> | null; code: string | null }> {
  const response = await page.request.post(`${UPGRADE}?/${name}`, {
    headers: {
      origin: new URL(page.url()).origin,
      accept: 'application/json',
      'x-sveltekit-action': 'true',
      'content-type': 'application/x-www-form-urlencoded',
    },
    data: new URLSearchParams(fields).toString(),
  });
  let json: Record<string, unknown> | null;
  try {
    json = (await response.json()) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const data = (json?.data ?? {}) as Record<string, unknown>;
  // Con `x-sveltekit-action`, `data` viaja serializado con devalue y el estado
  // real del `fail(...)` va en `json.status` (HTTP suele ser 200).
  const raw = JSON.stringify(json ?? {});
  const match = /no_more_hints|invalid_suggestion|invalid_v2|too_short|not_authorized|no_draft|invalid_state/.exec(
    raw,
  );
  const code =
    (typeof data.error === 'string' && data.error) ||
    (typeof json?.error === 'string' && json.error) ||
    match?.[0] ||
    null;
  const status = typeof json?.status === 'number' ? json.status : response.status();
  return { status, json, code };
}

const candidate = (input: H504CandidateInput): H504CandidateInput => input;

const PLAN_SENTENCE = 'I think the plan is expensive.';
const CAUSE_SENTENCE = 'Families need help because the council has delayed the plan.';
const CONTRAST_SENTENCE = 'The library is quiet, but the market is busy.';
const REF_SENTENCE = 'The library is old and the roof leaks.';
const SUBST_SENTENCE = 'The council should act and the mayor should act too.';
const RN89_SENTENCE = 'I really think the library is important.';
const COND_SENTENCE = 'If the council acted, families would benefit.';
const ROOTS_SENTENCE = 'The problem has deep roots.';
const ALT_SENTENCE = 'I believe the plan is expensive.';

const PLAN_CANDIDATE = candidate({
  sentence: PLAN_SENTENCE,
  featureType: 'structure',
  featureCode: 'GS.CLEFT.IT',
  featureName: 'It-cleft for emphasis',
  example: 'The museum opened a new gallery last spring.',
  hint: 'Put the focus first with It is ... that ....',
  why: 'An it-cleft gives the key idea more emphasis.',
});
const CAUSE_CANDIDATE = candidate({
  sentence: CAUSE_SENTENCE,
  featureType: 'frame',
  featureCode: 'fr-cause-given-that',
  featureName: 'Given that …, …',
  frame: 'Given that …, …',
  example: 'The festival committee met to discuss the programme.',
  hint: 'Start with Given that ... and then give the result.',
  why: 'Given that introduces the reason before the main point.',
});
const CONTRAST_CANDIDATE = candidate({
  sentence: CONTRAST_SENTENCE,
  featureType: 'frame',
  featureCode: 'fr-contrast-whereas',
  featureName: '…, whereas …',
  frame: '…, whereas …',
  example: 'The orchestra rehearsed in the concert hall before the tour began.',
  hint: 'Link two contrasting facts with whereas.',
  why: 'Whereas makes the contrast between two facts explicit.',
});
const REF_CANDIDATE = candidate({
  sentence: REF_SENTENCE,
  featureType: 'structure',
  featureCode: 'GS.COH.REF',
  featureName: "Reference: summary nouns and 'the former / the latter'",
  example: 'The new bridge opened last spring, and this approach reduced traffic.',
  hint: 'Use this + summary noun to refer back.',
  why: 'A summary noun links ideas and avoids repetition.',
});
const SUBST_CANDIDATE = candidate({
  sentence: SUBST_SENTENCE,
  featureType: 'structure',
  featureCode: 'GS.COH.SUBST',
  featureName: 'Substitution: one(s), do so, so / not',
  example: 'The new bridge opened last spring, and this approach reduced traffic.',
  hint: 'Use do so to avoid repeating the verb phrase.',
  why: 'Substitution keeps the sentence concise and cohesive.',
});
const COND_CANDIDATE = candidate({
  sentence: COND_SENTENCE,
  featureType: 'structure',
  featureCode: 'GS.COND.INVERTED',
  featureName: 'Inverted conditional',
  example: 'The stubborn donkey carried heavy baskets across the dusty bridge at noon.',
  hint: 'Start with Had ... and then the result.',
  why: 'An inverted conditional sounds formal and concise.',
});
const ROOTS_CANDIDATE = candidate({
  sentence: ROOTS_SENTENCE,
  featureType: 'frame',
  featureCode: 'fr-cause-stems-from',
  featureName: 'The problem stems from …',
  frame: 'The problem stems from …',
  example: 'A patient gardener trimmed the tangled hedge while swallows circled above the orchard.',
  hint: 'Use stems from to name the origin of a problem.',
  why: 'Stems from presents a cause precisely.',
});
const ALT_CANDIDATE = candidate({
  sentence: ALT_SENTENCE,
  featureType: 'structure',
  featureCode: 'GS.INV.NOT_ONLY',
  featureName: 'Not only … but also (with inversion)',
  example: 'The stubborn donkey carried heavy baskets across the dusty bridge at noon.',
  hint: 'Start with Not only and invert the auxiliary.',
  why: 'Inversion adds emphasis.',
});
const ADDI_CANDIDATE = candidate({
  sentence: 'The plan is expensive and also slow.',
  featureType: 'frame',
  featureCode: 'fr-addition-what-is-more',
  featureName: 'What is more, …',
  frame: 'What is more, …',
  example: 'The festival committee met to discuss the programme.',
  hint: 'Add a further point with What is more.',
  why: 'What is more adds emphasis to an additional point.',
});
const RN89_CANDIDATE = candidate({
  sentence: RN89_SENTENCE,
  featureType: 'frame',
  featureCode: 'fr-emphasis-it-cleft',
  featureName: 'It is … that …',
  frame: 'It is … that …',
  example: 'The library is important for many families.',
  hint: 'Use It is ... that ... to focus on the key idea.',
  why: 'This frame gives emphasis to the key idea.',
});
const EMAIL_PLAN_SENTENCE = 'I think the plan is expensive.';
const EMAIL_PLAN_CANDIDATE = candidate({
  sentence: EMAIL_PLAN_SENTENCE,
  featureType: 'structure',
  featureCode: 'GS.CLEFT.IT',
  featureName: 'It-cleft for emphasis',
  example: 'The orchestra rehearsed in the concert hall before the tour began.',
  hint: 'Put the focus first with It is ... that ....',
  why: 'An it-cleft gives the key idea more emphasis.',
});

const HINT_A = 'A cheerful baker arranged fresh loaves beside the window before sunrise.';
const HINT_B = 'Two neighbours planted lavender along the fence and shared the harvest with friends.';
const RN89_GOOD_EXAMPLE = 'The orchestra rehearsed in the concert hall before the tour began.';
const HINT_HINT = 'Focus the sentence on one idea, then add the supporting detail.';

async function resetForUpgrade(config: Partial<H504FakeConfig> = {}): Promise<void> {
  fake.reset({
    task: [{ mode: 'valid' }],
    chunks: [{ mode: 'valid', results: [] }],
    ...config,
  });
}

test('A: flujo completo — plan + because→Given that + but→whereas, 6→3, hints 2, RN-24, v2 pending→retry→3.ª/Low, 2 Draft, comparación rasgos/métricas/bandas, CTA/axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
  const v1 = buildUpgradeText(
    [PLAN_SENTENCE, CAUSE_SENTENCE, CONTRAST_SENTENCE, REF_SENTENCE, COND_SENTENCE, ROOTS_SENTENCE],
    190,
  );
  const v2 = rewriteUpgradeText(v1, [
    { from: PLAN_SENTENCE, to: 'It is the plan that is expensive.' },
    { from: CAUSE_SENTENCE, to: 'Given that families need help, the council has delayed the plan.' },
    { from: CONTRAST_SENTENCE, to: 'The library is quiet, whereas the market is busy.' },
  ]);
  try {
    await resetForUpgrade({});
    const prelude = await openUpgradePrelude(page, email, {
      genre: 'essay',
      v1Text: v1,
      history: [],
      planChunks: 2,
      dueCount: 1,
      c1Code: 'GS.CLEFT.IT',
      frames: [
        { frameId: 'fr-cause-given-that', state: 'produced_cued' },
        { frameId: 'fr-cause-stems-from', state: 'recognized' },
      ],
      dismissals: [{ featureCode: 'GS.COND.INVERTED', count: 3, type: 'structure' }],
      viaCreativeCta: true,
    });
    expect(prelude.h503.dueChunkIds).toHaveLength(1);
    await expect(root(page)).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#upgrade-title')).toHaveText('Upgrade your writing');
    await expect(page.locator('#upgrade-back')).toHaveText('Back to Today');
    await expect(page.locator('#upgrade-back')).toHaveAttribute('href', '/app');
    await expect(page.locator('#upgrade-suggestions')).toHaveCount(0);
    await expect(page.locator('#upgrade-generate')).toHaveText('Get suggestions');
    await resetForUpgrade({
      select: [
        {
          mode: 'valid',
          candidates: [
            PLAN_CANDIDATE,
            CAUSE_CANDIDATE,
            CONTRAST_CANDIDATE,
            REF_CANDIDATE,
            COND_CANDIDATE,
            ROOTS_CANDIDATE,
          ],
        },
      ],
      example: [
        { mode: 'valid', example: HINT_A, hint: HINT_HINT },
        { mode: 'valid', example: HINT_B, hint: HINT_HINT },
      ],
    });

    await page.locator('#upgrade-generate').click();
    await expect(page.locator('#upgrade-suggestions')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(page.locator('#upgrade-suggestions-title')).toBeFocused();
    await expect(page.locator('#upgrade-v1')).toContainText(v1);
    expect(fake.requests.filter((row) => row.kind === 'select'), '1 select').toHaveLength(1);
    expect(await suggestionIds(page), '3 sugerencias').toHaveLength(3);
    const choices = await page.locator('#upgrade-suggestions [data-suggestion-id]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-suggestion-id')),
    );
    for (const id of choices) {
      for (const forbidden of [COND_SENTENCE, ROOTS_SENTENCE]) {
        await expect(page.locator(`#upgrade-sentence-${id}`)).not.toContainText(forbidden);
      }
    }
    const planId = await suggestionBySentence(page, PLAN_SENTENCE);
    const causeId = await suggestionBySentence(page, CAUSE_SENTENCE);
    const contrastId = await suggestionBySentence(page, CONTRAST_SENTENCE);
    expect(new Set([planId, causeId, contrastId]).size, '3 frases distintas').toBe(3);
    await expect(page.locator(`#upgrade-feature-${planId}`)).toContainText('It-cleft for emphasis');
    await expect(page.locator(`#upgrade-feature-${causeId}`)).toContainText('Given that');
    await expect(page.locator(`#upgrade-feature-${causeId}`)).toContainText('Frame:');
    await expect(page.locator(`#upgrade-feature-${contrastId}`)).toContainText('whereas');
    await expect(page.locator(`#upgrade-feature-${contrastId}`)).toContainText('Frame:');
    for (const id of [planId, causeId, contrastId]) {
      await expect(page.locator(`#upgrade-example-${id}`)).toContainText('Example:');
      const example = await page.locator(`#upgrade-example-${id}`).innerText();
      const sentence = await page.locator(`#upgrade-sentence-${id}`).innerText();
      expect(example).not.toContain(sentence.trim());
    }
    const pageBefore = await page.locator('#upgrade').innerText();
    expect(pageBefore, 'sin frase resuelta').not.toContain('It is the plan that is expensive.');
    expect(pageBefore, 'sin frases del alumno reescritas').not.toContain('Given that families need help');
    expect(pageBefore, 'sin frases del alumno reescritas').not.toContain('whereas the market is busy');

    // Idempotente: `?/generate` con sugerencias no vuelve a llamar al LLM.
    const selectCalls = fake.requests.filter((row) => row.kind === 'select').length;
    const again = await action(page, 'generate');
    expect([200, 303]).toContain(again.status);
    expect(fake.requests.filter((row) => row.kind === 'select').length, 'generate idempotente').toBe(
      selectCalls,
    );

    // 2 pistas (Show another example), 3.ª directa → 409 no_more_hints; RN-24.
    await page.locator(`#upgrade-hint-${planId}`).click();
    await expect(page.locator(`#upgrade-hints-${planId} li`)).toHaveCount(1, { timeout: 20_000 });
    await ready(page);
    await expect(page.locator(`#upgrade-hint-count-${planId}`)).toHaveText('Hints: 1 of 2');
    await page.locator(`#upgrade-hint-${planId}`).click();
    await expect(page.locator(`#upgrade-hints-${planId} li`)).toHaveCount(2, { timeout: 20_000 });
    await ready(page);
    await expect(page.locator(`#upgrade-hint-count-${planId}`)).toHaveText('Hints: 2 of 2');
    await expect(page.locator(`#upgrade-hint-${planId}`)).toBeDisabled();
    await expect(page.locator(`#upgrade-no-more-hints-${planId}`)).toHaveText(
      'No more hints for this sentence.',
    );
    const hintText = await page.locator(`#upgrade-hints-${planId}`).innerText();
    expect(hintText, 'pista 1').toContain(HINT_A);
    expect(hintText, 'pista 2').toContain(HINT_B);
    expect(hintText, 'nunca frase resuelta').not.toContain('It is the plan that is expensive.');
    const thirdHint = await action(page, 'hint', { suggestionId: planId });
    expect(thirdHint.code, `no_more_hints (status ${thirdHint.status})`).toBe('no_more_hints');
    expect(JSON.stringify(thirdHint.json), '3.ª pista rechazada').toContain('no_more_hints');
    expect(fake.requests.filter((row) => row.kind === 'example'), '2 llamadas example').toHaveLength(2);

    // v2: autosave + recarga.
    await expect(page.locator('#upgrade-draft')).toHaveValue(v1);
    await page.locator('#upgrade-draft').fill(v2);
    await waitSaved(page);
    await expect(page.locator('#upgrade-wordcount')).toHaveText('Words: 192');
    let snap = await fetchH504(email);
    expect(snap.pass?.v2Text, 'v2 autosaved en upgrade_passes').toBe(v2);
    await page.reload();
    await ready(page);
    await expect(page.locator('#upgrade-draft')).toHaveValue(v2);
    await expect(page.locator(`#upgrade-hints-${planId}`)).toContainText(HINT_A);

    // Submit v2 → pending/comparing; Attempt writing v2 + evaluación H-411 v2.
    await page.locator('#upgrade-submit').click();
    await expect(page.locator('#upgrade-v2')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'comparing');
    await expect(page.locator('#upgrade-pending')).toContainText('Your feedback is in progress.');
    await expect(page.locator('#upgrade-comparison')).toHaveCount(0);
    await expect(page.locator('#upgrade-v1')).toContainText(v1);
    await expect(page.locator('#upgrade-v2')).toContainText(v2);
    await expect(page.locator('#upgrade-draft')).toHaveCount(0);
    await expect(page.locator('#upgrade-submit')).toHaveCount(0);
    await expect(page.locator('#upgrade-suggestions')).toHaveCount(0);
    snap = await fetchH504(email);
    expect(snap.draft?.text, 'v1 intacto en drafts').toBe(v1);
    expect(snap.pass?.v2Text, 'v2 en upgrade_passes').toBe(v2);
    expect(snap.pass?.submittedAt, 'submitted_at v2').toBeTruthy();
    expect(snap.pass?.v2AttemptId, 'v2_attempt_id').toBeTruthy();
    expect(snap.pass?.v2EvaluationId, 'v2_evaluation_id').toBeTruthy();
    expect(snap.pass?.baseEvaluationId, 'base_evaluation_id v1').toBe(snap.draft?.evaluationId);
    const writing = snap.attempts.filter((row) => row.activityType === 'writing');
    expect(writing, '2 Attempts writing (v1+v2)').toHaveLength(2);
    const attemptV1 = writing[0]!;
    const attemptV2 = writing[1]!;
    expect(attemptV1.text).toBe(v1);
    expect(attemptV1.taskRef).toBe('WEEKLY');
    expect(attemptV2.text).toBe(v2);
    expect(attemptV2.taskRef).toBe('WEEKLY');
    expect(attemptV2.examPart).toBe('W1');
    expect(snap.evaluations, 'v1 + v2').toHaveLength(2);
    const evalV1 = snap.evaluations.find((row) => row.id === snap.draft?.evaluationId)!;
    const evalV2 = snap.evaluations.find((row) => row.id === snap.pass?.v2EvaluationId)!;
    expect(evalV1.status).toBe('completed');
    expect(evalV1.taskRef).toBe('WEEKLY');
    expect(evalV1.selfAssessment).toBeNull();
    expect(['queued', 'running'], 'v2 en cola').toContain(evalV2.status);
    expect(evalV2.taskRef).toBe('WEEKLY');
    expect(evalV2.selfAssessment).toBeNull();

    // Worker H-411 v2 con proveedor caído → pending → retry → 3.ª corrida → completed.
    const down = await startFakeWritingLlm({ responses: [{ mode: 'provider-error' }] });
    try {
      const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(down.url));
      expect(worker.status, `worker v2 down (${worker.output.slice(-300)})`).toBe(0);
    } finally {
      await down.close().catch(() => undefined);
    }
    snap = await fetchH504(email);
    expect(snap.evaluations.find((row) => row.id === snap.pass?.v2EvaluationId)?.status, 'v2 pending').toBe(
      'pending',
    );
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'comparing');
    await expect(page.locator('#upgrade-pending')).toContainText(
      "We couldn't finish checking your writing. Your writing is safe; try again.",
    );
    await expect(page.locator('#upgrade-pending')).toHaveAttribute('data-status', 'pending');
    await expect(page.locator('#upgrade-retry-evaluation')).toBeVisible();
    await expect(page.locator('#upgrade-retry-evaluation')).toHaveText('Try again');
    await page.locator('#upgrade-retry-evaluation').click();
    await expect(page.locator('#upgrade-retry-evaluation')).toHaveCount(0, { timeout: 15_000 });
    await ready(page);

    const up = await startFakeWritingLlm({
      responses: [
        { mode: 'valid', bands: [4, 4, 4, 4] },
        { mode: 'valid', bands: [2, 2, 2, 2] },
        { mode: 'valid', bands: [4, 4, 4, 4] },
      ],
    });
    try {
      const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(up.url));
      expect(worker.status, `worker v2 3.ª (${worker.output.slice(-400)})`).toBe(0);
      expect(up.requests, '2 corridas + 3.ª').toHaveLength(3);
      expect(up.requests[0]!.promptText, 'taskText custom en v2').toContain('h504taskmark');
    } finally {
      await up.close().catch(() => undefined);
    }
    // La comparación se calcula/persiste al cargar Upgrade cuando v2 ya está evaluada.
    await page.reload();
    await ready(page);
    snap = await fetchH504(email);
    const evalV2Done = snap.evaluations.find((row) => row.id === snap.pass?.v2EvaluationId)!;
    expect(evalV2Done.status, 'v2 completed').toBe('completed');
    expect(evalV2Done.runs ?? [], '3 corridas').toHaveLength(3);
    expect(evalV2Done.bands).toEqual({
      content: 4,
      communicative_achievement: 4,
      organisation: 4,
      language: 4,
    });
    expect(evalV2Done.lowConfidence, 'Low confidence v2').toBe(true);
    expect(evalV2Done.selfAssessment).toBeNull();
    expect(snap.evaluations.find((row) => row.id === snap.draft?.evaluationId)?.status, 'v1 intacta').toBe(
      'completed',
    );
    expect(snap.pass?.comparison, 'comparison guardada').toBeTruthy();
    const comparison = snap.pass?.comparison as {
      targetFeatures?: Array<{ code: string; v1: boolean; v2: boolean }>;
      metrics?: { v1: { words: number }; v2: { words: number } };
      bands?: { v1: Record<string, number>; v2: Record<string, number> };
    };
    expect(comparison.targetFeatures?.map((row) => row.code).sort()).toEqual([
      'GS.CLEFT.IT',
      'fr-cause-given-that',
      'fr-contrast-whereas',
    ]);
    for (const feature of comparison.targetFeatures ?? []) {
      expect(feature.v1, `${feature.code} v1`).toBe(false);
      expect(feature.v2, `${feature.code} v2`).toBe(true);
    }
    expect(comparison.metrics?.v1.words).toBe(190);
    expect(comparison.metrics?.v2.words, 'v2 añade 2 palabras').toBe(192);
    expect(comparison.bands?.v1.language).toBe(3);
    expect(comparison.bands?.v2.language).toBe(4);

    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'submitted');
    await expect(page.locator('#upgrade-comparison')).toBeVisible();
    await expect(page.locator('#upgrade-pending')).toHaveCount(0);
    await expect(page.locator('#upgrade-retry-evaluation')).toHaveCount(0);
    await expect(page.locator('#upgrade-target-features li')).toHaveCount(3);
    for (const code of ['GS.CLEFT.IT', 'fr-cause-given-that', 'fr-contrast-whereas']) {
      const row = page.locator(`#upgrade-target-features li[data-feature-code="${code}"]`);
      await expect(row, `${code}: fila`).toBeVisible();
      await expect(row, `${code}: v1 false`).toHaveAttribute('data-v1', 'false');
      await expect(row, `${code}: v2 true`).toHaveAttribute('data-v2', 'true');
      await expect(row, `${code}: pending`).toHaveAttribute('data-pending', 'false');
    }
    await expect(page.locator('#upgrade-metrics tr[data-metric]')).toHaveCount(5);
    for (const metric of ['words', 'sentences', 'avgSentenceLength', 'longSentencePct', 'contentLemmaDiversity']) {
      await expect(page.locator(`#upgrade-metrics tr[data-metric="${metric}"]`)).toBeVisible();
    }
    const wordsRow = page.locator('#upgrade-metrics tr[data-metric="words"]');
    await expect(wordsRow).toHaveAttribute('data-v1', '190');
    await expect(wordsRow).toHaveAttribute('data-v2', '192');
    await expect(page.locator('#upgrade-bands li[data-criterion]')).toHaveCount(4);
    for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
      const row = page.locator(`#upgrade-bands li[data-criterion="${criterion}"]`);
      await expect(row, `${criterion}: v1`).toHaveAttribute('data-v1-band', '3');
      await expect(row, `${criterion}: v2`).toHaveAttribute('data-v2-band', '4');
    }
    await expect(page.locator('#upgrade-ai-label')).toHaveText('AI evaluation · not an official score');
    await expect(page.locator('#upgrade-low-confidence')).toBeVisible();
    const pageText = await root(page).innerText();
    expect(pageText, 'sin pass/fail/tutor').not.toMatch(/\b(pass|fail|tutor)\b/i);
    await expect(page.locator('#upgrade-v1')).toContainText(v1);
    await expect(page.locator('#upgrade-v2')).toContainText(v2);
    await expect(page.locator('#upgrade-back')).toHaveAttribute('href', '/app');
    await expect(page.locator('#upgrade-comparison')).toContainText('Version 1');
    await expect(page.locator('#upgrade-comparison')).toContainText('Version 2');

    // Ledger por purpose; sin pasaje/texto en task? (v1/v2 sintéticos; no libro).
    const purposes = Object.fromEntries(snap.ledger.map((row) => [row.purpose, row.count]));
    expect(purposes.creative_task).toBe(1);
    expect(purposes.upgrade_select).toBe(1);
    expect(purposes.upgrade_example).toBe(2);
    expect(JSON.stringify(snap.draft?.task ?? {})).not.toContain('h504bookmark');

    // Recarga idempotente; sin duplicar evaluación/Attempt/comparación.
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'submitted');
    await expect(page.locator('#upgrade-comparison')).toBeVisible();
    snap = await fetchH504(email);
    expect(snap.evaluations).toHaveLength(2);
    expect(snap.attempts.filter((row) => row.activityType === 'writing')).toHaveLength(2);

    // axe/scroll/targets.
    await setViewport(page, 1280);
    await maybeShot(page, 'h504-comparison-1280');
    await expectNoAxeViolations(page, 'H-504 comparison @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-504 comparison @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h504-comparison-390');
    await expectNoAxeViolations(page, 'H-504 comparison @390');
    await setViewport(page, 1920);
    await expectNoAxeViolations(page, 'H-504 comparison @1920');
    await setViewport(page, 1280);
    const backBox = await page.locator('#upgrade-back').boundingBox();
    expect(backBox).toBeTruthy();
    expect(backBox!.height, 'Back ≥44').toBeGreaterThanOrEqual(44);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH504ForEmail(email).catch(() => undefined);
    await cleanupE2eAccounts().catch(() => undefined);
  }
});

test('B: email informal — RN-25/RN-95 fuera, RN-94 (also), RN-89 ejemplo compartido→regenerado, 2 pistas + 3.ª 409, dismiss 2+1→3 sin reemplazo, sin frase resuelta; axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
  const addiSentence = 'The plan is expensive and also slow.';
  const v1 = buildUpgradeText(
    [EMAIL_PLAN_SENTENCE, addiSentence, RN89_SENTENCE, ALT_SENTENCE, CAUSE_SENTENCE, COND_SENTENCE],
    190,
  );
  try {
    await resetForUpgrade({});
    await openUpgradePrelude(page, email, {
      genre: 'email_letter',
      v1Text: v1,
      history: ['essay'],
      planChunks: 2,
      dueCount: 1,
      c1Code: 'GS.CLEFT.IT',
      c1Register: ['informal'],
      frames: [
        { frameId: 'fr-addition-what-is-more', state: 'produced_cued' },
        { frameId: 'fr-emphasis-it-cleft', state: 'produced_cued' },
        { frameId: 'fr-cause-given-that', state: 'produced_cued' },
      ],
      dismissals: [
        { featureCode: 'GS.INV.NEG_ADV', count: 3, type: 'structure' },
        { featureCode: 'GS.CLEFT.IT', count: 2, type: 'structure' },
      ],
    });
    await expect(root(page)).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#upgrade-generate')).toBeVisible();
    await resetForUpgrade({
      select: [
        {
          mode: 'valid',
          candidates: [
            EMAIL_PLAN_CANDIDATE,
            ALT_CANDIDATE,
            CAUSE_CANDIDATE,
            ADDI_CANDIDATE,
            RN89_CANDIDATE,
            COND_CANDIDATE,
          ],
        },
      ],
      example: [
        { mode: 'valid', example: RN89_GOOD_EXAMPLE, hint: HINT_HINT },
        { mode: 'valid', example: HINT_A, hint: HINT_HINT },
        { mode: 'valid', example: HINT_B, hint: HINT_HINT },
      ],
    });
    await page.locator('#upgrade-generate').click();
    await expect(page.locator('#upgrade-suggestions')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(page.locator('#upgrade-suggestions-title')).toBeFocused();
    expect(await suggestionIds(page), '3 sugerencias').toHaveLength(3);
    const planId = await suggestionBySentence(page, EMAIL_PLAN_SENTENCE);
    const addiId = await suggestionBySentence(page, addiSentence);
    const rn89Id = await suggestionBySentence(page, RN89_SENTENCE);
    const sentencesText = await page.locator('#upgrade-suggestions').innerText();
    expect(sentencesText, 'RN-25 fuera').not.toContain(ALT_SENTENCE);
    expect(sentencesText, 'RN-95 fuera').not.toContain(CAUSE_SENTENCE);
    expect(sentencesText, 'descartado 3× fuera').not.toContain(COND_SENTENCE);
    await expect(page.locator(`#upgrade-feature-${addiId}`)).toContainText('What is more');
    await expect(page.locator(`#upgrade-feature-${addiId}`)).toContainText('Frame:');
    await expect(page.locator(`#upgrade-feature-${rn89Id}`)).toContainText('It is');
    // RN-89: el ejemplo compartido ("library"/"important") se regenera una vez.
    const rn89Example = await page.locator(`#upgrade-example-${rn89Id}`).innerText();
    expect(rn89Example, 'ejemplo regenerado').toContain(RN89_GOOD_EXAMPLE);
    expect(rn89Example, 'sin contenido de la frase').not.toMatch(/\b(library|important|families)\b/i);
    expect(fake.requests.filter((row) => row.kind === 'example'), '1 example de regeneración').toHaveLength(1);
    expect(fake.requests.filter((row) => row.kind === 'select'), '1 select').toHaveLength(1);

    // 2 pistas en la sugerencia del plan; 3.ª directa 409 no_more_hints.
    await page.locator(`#upgrade-hint-${planId}`).click();
    await expect(page.locator(`#upgrade-hints-${planId} li`)).toHaveCount(1, { timeout: 20_000 });
    await ready(page);
    await page.locator(`#upgrade-hint-${planId}`).click();
    await expect(page.locator(`#upgrade-hints-${planId} li`)).toHaveCount(2, { timeout: 20_000 });
    await ready(page);
    await expect(page.locator(`#upgrade-hint-${planId}`)).toBeDisabled();
    await expect(page.locator(`#upgrade-no-more-hints-${planId}`)).toHaveText(
      'No more hints for this sentence.',
    );
    const hintText = await page.locator(`#upgrade-hints-${planId}`).innerText();
    expect(hintText).toContain(HINT_A);
    expect(hintText).toContain(HINT_B);
    expect(hintText, 'RN-24: nunca frase resuelta').not.toContain('It is the plan that is expensive.');
    const thirdHint = await action(page, 'hint', { suggestionId: planId });
    expect(thirdHint.code, `no_more_hints (status ${thirdHint.status})`).toBe('no_more_hints');
    expect(fake.requests.filter((row) => row.kind === 'example'), '2 hints').toHaveLength(3);

    // Dismiss: 2 previos + 1 UI → count 3; sin reemplazo ni duplicado.
    await page.locator(`#upgrade-dismiss-${planId}`).click();
    await expect(page.locator(`#upgrade-suggestions [data-suggestion-id="${planId}"]`)).toHaveAttribute(
      'data-dismissed',
      'true',
    );
    await ready(page);
    await expect(page.locator(`#upgrade-dismissed-${planId}`)).toContainText('Dismissed');
    expect(await suggestionIds(page), 'sin reemplazo').toHaveLength(3);
    let snap = await fetchH504(email);
    expect(
      snap.dismissals.find((row) => row.featureKey === 'structure:GS.CLEFT.IT')?.count,
      'dismissals 3',
    ).toBe(3);
    const planSuggestion = snap.pass?.suggestions.find(
      (row) => (row as { id?: string }).id === planId,
    ) as { dismissed?: boolean; target?: boolean; feature?: { code?: string } };
    expect(planSuggestion?.dismissed).toBe(true);
    expect(planSuggestion?.target).toBe(false);
    const again = await action(page, 'dismiss', { suggestionId: planId });
    expect(JSON.stringify(again.json)).not.toContain('error');
    snap = await fetchH504(email);
    expect(
      snap.dismissals.find((row) => row.featureKey === 'structure:GS.CLEFT.IT')?.count,
      'dismiss idempotente',
    ).toBe(3);

    // La sugerencia descartada sigue visible (sin reemplazo); resto intacto.
    await expect(page.locator(`#upgrade-sentence-${planId}`)).toHaveText(EMAIL_PLAN_SENTENCE);
    await expect(page.locator(`#upgrade-sentence-${addiId}`)).toHaveText(addiSentence);
    await expect(page.locator(`#upgrade-sentence-${rn89Id}`)).toHaveText(RN89_SENTENCE);
    await expect(page.locator('#upgrade-v1')).toContainText(v1);
    await expect(page.locator('#upgrade-draft')).toHaveValue(v1);
    await expect(page.locator('#upgrade-submit')).toBeVisible();
    await expect(page.locator('#upgrade-comparison')).toHaveCount(0);
    await expect(page.locator('#upgrade-error')).toHaveCount(0);
    const body = await page.locator('#upgrade').innerText();
    expect(body, 'sin frase resuelta').not.toContain('It is the plan that is expensive.');
    expect(body, 'sin contenido del ejemplo malo').not.toContain('The library is important for many families.');

    await setViewport(page, 1280);
    await maybeShot(page, 'h504-ready-1280');
    await expectNoAxeViolations(page, 'H-504 ready @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-504 ready @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h504-ready-390');
    await expectNoAxeViolations(page, 'H-504 ready @390');
    await setViewport(page, 1280);
    for (const selector of ['#upgrade-back', `#upgrade-dismiss-${addiId}`]) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} caja`).toBeTruthy();
      expect(box!.height, `${selector} ≥44`).toBeGreaterThanOrEqual(44);
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH504ForEmail(email).catch(() => undefined);
    await cleanupE2eAccounts().catch(() => undefined);
  }
});

test('C: verificación patrón vs LLM (GS.COH.SUBST), reciente fuera de las 3, validación local (<180 / v2=v1), offline autosave, v2 pending→worker, verify caído→comparing+pending→retry, comparación; axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
  const v1 = buildUpgradeText(
    [PLAN_SENTENCE, CONTRAST_SENTENCE, SUBST_SENTENCE, REF_SENTENCE, COND_SENTENCE, ROOTS_SENTENCE],
    190,
  );
  const v2 = rewriteUpgradeText(v1, [
    { from: PLAN_SENTENCE, to: 'It is the plan that is expensive.' },
    { from: CONTRAST_SENTENCE, to: 'The library is quiet, whereas the market is busy.' },
    { from: SUBST_SENTENCE, to: 'The council should act and the mayor does so too.' },
  ]);
  try {
    await resetForUpgrade({});
    await openUpgradePrelude(page, email, {
      genre: 'essay',
      v1Text: v1,
      history: [],
      planChunks: 2,
      dueCount: 1,
      c1Code: 'GS.CLEFT.IT',
      frames: [{ frameId: 'fr-cause-stems-from', state: 'recognized' }],
      dismissals: [{ featureCode: 'GS.INV.NEG_ADV', count: 3, type: 'structure' }],
      recent: [{ featureCode: 'GS.COH.REF', type: 'structure' }],
    });
    await expect(root(page)).toHaveAttribute('data-state', 'ready');
    await resetForUpgrade({
      select: [
        {
          mode: 'valid',
          candidates: [PLAN_CANDIDATE, CONTRAST_CANDIDATE, REF_CANDIDATE, SUBST_CANDIDATE, COND_CANDIDATE, ROOTS_CANDIDATE],
        },
      ],
      verify: [{ mode: 'provider-error' }],
    });
    await page.locator('#upgrade-generate').click();
    await expect(page.locator('#upgrade-suggestions')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    expect(await suggestionIds(page), '3 sugerencias').toHaveLength(3);
    const planId = await suggestionBySentence(page, PLAN_SENTENCE);
    await suggestionBySentence(page, CONTRAST_SENTENCE);
    const substId = await suggestionBySentence(page, SUBST_SENTENCE);
    const suggestionsText = await page.locator('#upgrade-suggestions').innerText();
    expect(suggestionsText, 'cohesión reciente fuera de las 3 (prioridad)').not.toContain(REF_SENTENCE);
    expect(suggestionsText, 'descartado 3× fuera').not.toContain(COND_SENTENCE);
    expect(suggestionsText, 'bloqueado RN-93 fuera').not.toContain(ROOTS_SENTENCE);
    await expect(page.locator(`#upgrade-feature-${substId}`)).toContainText('Substitution');
    await expect(page.locator(`#upgrade-feature-${planId}`)).toContainText('It-cleft');
    expect(fake.requests.filter((row) => row.kind === 'verify'), 'sin verify en generate').toHaveLength(0);

    // Validación local: v2 = v1 y <180 sin Attempt/LLM.
    await expect(page.locator('#upgrade-draft')).toHaveValue(v1);
    await page.locator('#upgrade-submit').click();
    await expect(page.locator('#upgrade-error')).toHaveText(
      'Write a new version that is different from version 1.',
    );
    await expect(root(page)).toHaveAttribute('data-state', 'ready');
    await page.locator('#upgrade-draft').fill('Too short.');
    await page.locator('#upgrade-submit').click();
    await expect(page.locator('#upgrade-error')).toHaveText('Write at least 180 words.');
    await expect(root(page)).toHaveAttribute('data-state', 'ready');
    let snap = await fetchH504(email);
    expect(snap.pass?.v2AttemptId ?? null, 'sin Attempt v2 local').toBeNull();
    expect(snap.evaluations, 'solo evaluación v1').toHaveLength(1);

    // Offline: conserva v2 y el autosave falla; online guarda; recarga restaura.
    await ctx.setOffline(true);
    await page.locator('#upgrade-draft').fill(v2);
    await expect(page.locator('#upgrade-save')).toHaveAttribute('data-save-state', 'error', {
      timeout: 15_000,
    });
    await expect(page.locator('#upgrade-save')).toContainText("We couldn't save your draft. Try again.");
    await expect(page.locator('#upgrade-draft')).toHaveValue(v2);
    await expect(page.locator('#upgrade-retry-save')).toBeVisible();
    snap = await fetchH504(email);
    // El autosave puede haber guardado antes el texto corto de la validación
    // local; lo que se comprueba aquí es que el v2 offline NO llega al servidor.
    expect(snap.pass?.v2Text ?? null, 'offline no guarda v2 en servidor').not.toBe(v2);
    await ctx.setOffline(false);
    await waitSaved(page);
    snap = await fetchH504(email);
    expect(snap.pass?.v2Text, 'online guarda v2').toBe(v2);
    await page.reload();
    await ready(page);
    await expect(page.locator('#upgrade-draft')).toHaveValue(v2);
    await expect(page.locator('#upgrade-wordcount')).toHaveText('Words: 191');
    await expect(page.locator(`#upgrade-suggestion-${substId}`)).toBeVisible();

    // v2: queued/comparing → worker fake → completed; verify LLM caído → comparing + retry.
    await page.locator('#upgrade-submit').click();
    await expect(page.locator('#upgrade-v2')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'comparing');
    await expect(page.locator('#upgrade-pending')).toContainText('Your feedback is in progress.');
    await expect(page.locator('#upgrade-retry-evaluation')).toHaveCount(0);
    const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
    expect(worker.status, `worker v2 (${worker.output.slice(-300)})`).toBe(0);
    snap = await fetchH504(email);
    expect(snap.evaluations.find((row) => row.id === snap.pass?.v2EvaluationId)?.status, 'v2 completed').toBe(
      'completed',
    );
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'comparing');
    await expect(page.locator('#upgrade-pending')).toContainText('Your feedback is in progress.');
    await expect(page.locator('#upgrade-retry-evaluation')).toBeVisible();
    await expect(page.locator('#upgrade-comparison')).toHaveCount(0);
    expect(fake.requests.filter((row) => row.kind === 'verify').length, 'verify v1 falló').toBeGreaterThanOrEqual(1);

    await resetForUpgrade({
      verify: [{ mode: 'valid', present: 'auto', autoV2Marker: 'does so' }],
    });
    await page.locator('#upgrade-retry-evaluation').click();
    await expect(page.locator('#upgrade-comparison')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'submitted');
    await expect(page.locator('#upgrade-target-features li')).toHaveCount(3);
    for (const code of ['GS.CLEFT.IT', 'fr-contrast-whereas', 'GS.COH.SUBST']) {
      const row = page.locator(`#upgrade-target-features li[data-feature-code="${code}"]`);
      await expect(row, `${code}: fila`).toBeVisible();
      await expect(row, `${code}: v1`).toHaveAttribute('data-v1', 'false');
      await expect(row, `${code}: v2`).toHaveAttribute('data-v2', 'true');
    }
    await expect(page.locator('#upgrade-target-features li[data-feature-code="GS.COH.REF"]')).toHaveCount(0);
    await expect(page.locator('#upgrade-metrics tr[data-metric]')).toHaveCount(5);
    await expect(page.locator('#upgrade-metrics tr[data-metric="words"]')).toHaveAttribute('data-v1', '190');
    await expect(page.locator('#upgrade-metrics tr[data-metric="words"]')).toHaveAttribute('data-v2', '191');
    for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
      const row = page.locator(`#upgrade-bands li[data-criterion="${criterion}"]`);
      await expect(row, `${criterion}: v1`).toHaveAttribute('data-v1-band', '3');
      await expect(row, `${criterion}: v2`).toHaveAttribute('data-v2-band', '3');
    }
    await expect(page.locator('#upgrade-ai-label')).toHaveText('AI evaluation · not an official score');
    await expect(page.locator('#upgrade-low-confidence')).toBeVisible();
    const text = await root(page).innerText();
    expect(text, 'sin pass/fail/tutor').not.toMatch(/\b(pass|fail|tutor)\b/i);
    const verifyCalls = fake.requests.filter((row) => row.kind === 'verify');
    expect(verifyCalls.length, 'verify v1+v2 de GS.COH.SUBST').toBeGreaterThanOrEqual(2);
    expect(verifyCalls.some((row) => row.promptText.includes('does so')), 'verify v2 con la frase reescrita').toBe(
      true,
    );

    await setViewport(page, 1280);
    await maybeShot(page, 'h504-comparison-cohesion-1280');
    await expectNoAxeViolations(page, 'H-504 C comparison @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-504 C comparison @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h504-comparison-cohesion-390');
    await expectNoAxeViolations(page, 'H-504 C comparison @390');
    await setViewport(page, 1280);
    const backBox = await page.locator('#upgrade-back').boundingBox();
    expect(backBox).toBeTruthy();
    expect(backBox!.height).toBeGreaterThanOrEqual(44);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH504ForEmail(email).catch(() => undefined);
    await cleanupE2eAccounts().catch(() => undefined);
  }
});

test('D: estados — v1 pending+retry, not_authorized, insufficient (2→retry 3), error de generación, sin draft→Creative, A/B/404/roles, axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const pendingCtx = await browser.newContext();
  const notAuthCtx = await browser.newContext();
  const insufficientCtx = await browser.newContext();
  const errorCtx = await browser.newContext();
  const otherCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  const tutorCtx = await browser.newContext();
  const anonCtx = await browser.newContext();
  contexts.push(pendingCtx, notAuthCtx, insufficientCtx, errorCtx, otherCtx, adminCtx, tutorCtx, anonCtx);
  const emailPending = await createInvitedAccount('learner', `${CAMPAIGN}-d-pending`);
  const emailNotAuth = await createInvitedAccount('learner', `${CAMPAIGN}-d-not-auth`);
  const emailInsufficient = await createInvitedAccount('learner', `${CAMPAIGN}-d-insufficient`);
  const emailError = await createInvitedAccount('learner', `${CAMPAIGN}-d-error`);
  const emailOther = await createInvitedAccount('learner', `${CAMPAIGN}-d-other`);
  const admin = await createInvitedAccount('admin', `${CAMPAIGN}-d-admin`);
  const tutor = await createInvitedAccount('tutor', `${CAMPAIGN}-d-tutor`);
  const v1 = buildUpgradeText([PLAN_SENTENCE, CAUSE_SENTENCE, CONTRAST_SENTENCE], 190);
  const preludeOptions = {
    genre: 'essay' as const,
    v1Text: v1,
    history: [] as string[],
    planChunks: 2,
    dueCount: 1,
    c1Code: 'GS.CLEFT.IT',
    frames: [{ frameId: 'fr-cause-given-that', state: 'produced_cued' as const }],
    dismissals: [{ featureCode: 'GS.COND.INVERTED', count: 3, type: 'structure' as const }],
  };
  try {
    // ---------- v1 pending + retry ----------
    await resetForUpgrade({});
    const pendingPage = await pendingCtx.newPage();
    await openUpgradePrelude(pendingPage, emailPending, { ...preludeOptions, v1Pending: true });
    await expect(root(pendingPage)).toHaveAttribute('data-state', 'pending');
    await expect(pendingPage.locator('#upgrade-pending')).toContainText(
      "We couldn't finish checking your writing. Your writing is safe; try again.",
    );
    await expect(pendingPage.locator('#upgrade-pending')).toHaveAttribute('data-status', 'pending');
    await expect(pendingPage.locator('#upgrade-retry-evaluation')).toBeVisible();
    await expect(pendingPage.locator('#upgrade-generate')).toHaveCount(0);
    await pendingPage.locator('#upgrade-retry-evaluation').click();
    await expect(pendingPage.locator('#upgrade-retry-evaluation')).toHaveCount(0, { timeout: 15_000 });
    await ready(pendingPage);
    const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
    expect(worker.status, `worker v1 pending→completed (${worker.output.slice(-300)})`).toBe(0);
    await pendingPage.reload();
    await ready(pendingPage);
    await expect(root(pendingPage)).toHaveAttribute('data-state', 'ready');
    await expect(pendingPage.locator('#upgrade-generate')).toBeVisible();
    await expect(pendingPage.locator('#upgrade-suggestions')).toHaveCount(0);

    // ---------- not_authorized (sin llm_transfer; 0 LLM de Upgrade) ----------
    await resetForUpgrade({});
    const notAuthPage = await notAuthCtx.newPage();
    await openUpgradePrelude(notAuthPage, emailNotAuth, { ...preludeOptions, revokeConsent: true });
    await expect(root(notAuthPage)).toHaveAttribute('data-state', 'not_authorized');
    await expect(notAuthPage.locator('#upgrade-not-authorized')).toContainText(
      'AI feedback is off. Turn on AI feedback in Account to upgrade your writing.',
    );
    await expect(notAuthPage.locator('#upgrade-not-authorized a[href="/account"]')).toBeVisible();
    await expect(notAuthPage.locator('#upgrade-generate')).toHaveCount(0);
    await expect(notAuthPage.locator('#upgrade-suggestions')).toHaveCount(0);

    // ---------- insufficient: 2 candidatas → 1 reintento → insufficient; luego 3 → ready ----------
    await resetForUpgrade({});
    const insuffPage = await insufficientCtx.newPage();
    await openUpgradePrelude(insuffPage, emailInsufficient, preludeOptions);
    await expect(root(insuffPage)).toHaveAttribute('data-state', 'ready');
    await resetForUpgrade({
      select: [{ mode: 'valid', candidates: [PLAN_CANDIDATE, CAUSE_CANDIDATE] }],
    });
    await insuffPage.locator('#upgrade-generate').click();
    await expect(insuffPage.locator('#upgrade-insufficient')).toBeVisible({ timeout: 30_000 });
    await ready(insuffPage);
    await expect(root(insuffPage)).toHaveAttribute('data-state', 'insufficient');
    await expect(insuffPage.locator('#upgrade-insufficient')).toHaveText(
      "We couldn't find three useful sentences this time. Try again.",
    );
    await expect(insuffPage.locator('#upgrade-generate')).toBeVisible();
    await expect(insuffPage.locator('#upgrade-suggestions')).toHaveCount(0);
    expect(fake.requests.filter((row) => row.kind === 'select'), '2 select (2 rondas)').toHaveLength(2);
    await setViewport(insuffPage, 390);
    await maybeShot(insuffPage, 'h504-insufficient-390');
    await expectNoAxeViolations(insuffPage, 'H-504 insufficient @390');
    await resetForUpgrade({
      select: [
        {
          mode: 'valid',
          candidates: [PLAN_CANDIDATE, CAUSE_CANDIDATE, CONTRAST_CANDIDATE],
        },
      ],
    });
    await insuffPage.locator('#upgrade-generate').click();
    await expect(insuffPage.locator('#upgrade-suggestions')).toBeVisible({ timeout: 30_000 });
    await ready(insuffPage);
    await expect(root(insuffPage)).toHaveAttribute('data-state', 'ready');
    expect(await suggestionIds(insuffPage), '3 tras reintento').toHaveLength(3);
    expect(fake.requests.filter((row) => row.kind === 'select'), '1 select del reintento').toHaveLength(1);

    // ---------- error de generación (proveedor caído) → reintento válido ----------
    await resetForUpgrade({});
    const errorPage = await errorCtx.newPage();
    await openUpgradePrelude(errorPage, emailError, preludeOptions);
    await expect(root(errorPage)).toHaveAttribute('data-state', 'ready');
    await resetForUpgrade({ select: [{ mode: 'provider-error' }] });
    await errorPage.locator('#upgrade-generate').click();
    await expect(errorPage.locator('#upgrade-error')).toBeVisible({ timeout: 45_000 });
    await expect(errorPage.locator('#upgrade-error')).toHaveAttribute('role', 'alert');
    await expect(errorPage.locator('#upgrade-error')).toHaveText(
      "We couldn't prepare your suggestions. Try again.",
    );
    await expect(root(errorPage)).toHaveAttribute('data-state', 'error');
    await expect(errorPage.locator('#upgrade-generate')).toBeVisible();
    await expect(errorPage.locator('#upgrade-suggestions')).toHaveCount(0);
    await expect(errorPage.locator('#upgrade-insufficient')).toHaveCount(0);
    const errSelects = fake.requests.filter((row) => row.kind === 'select').length;
    expect(errSelects, 'reintento de select (≥2)').toBeGreaterThanOrEqual(2);
    await setViewport(errorPage, 390);
    await maybeShot(errorPage, 'h504-error-390');
    await expectNoAxeViolations(errorPage, 'H-504 error @390');
    await resetForUpgrade({
      select: [
        {
          mode: 'valid',
          candidates: [PLAN_CANDIDATE, CAUSE_CANDIDATE, CONTRAST_CANDIDATE],
        },
      ],
    });
    await errorPage.locator('#upgrade-generate').click();
    await expect(errorPage.locator('#upgrade-suggestions')).toBeVisible({ timeout: 30_000 });
    await ready(errorPage);
    await expect(root(errorPage)).toHaveAttribute('data-state', 'ready');
    await expect(errorPage.locator('#upgrade-error')).toHaveCount(0);
    const ownerSuggestionId = await suggestionBySentence(errorPage, PLAN_SENTENCE);

    // ---------- sin draft → /app/writing/creative; A/B/404/roles ----------
    const otherPage = await otherCtx.newPage();
    await signInWithMagicLink(otherPage, emailOther);
    await ready(otherPage);
    await acceptPrivacyNoticeIfRequired(otherPage);
    await ready(otherPage);
    await otherPage.goto(UPGRADE);
    await ready(otherPage);
    expect(new URL(otherPage.url()).pathname, 'otro learner sin draft → Creative').toBe(
      '/app/writing/creative',
    );
    await expect(otherPage.locator('#upgrade')).toHaveCount(0);
    await expect(otherPage.locator('#creative')).toBeVisible();
    await expect(otherPage.locator('#creative')).not.toContainText(v1);
    const crossHint = await action(otherPage, 'hint', { suggestionId: ownerSuggestionId });
    expect(JSON.stringify(crossHint.json ?? {})).not.toContain('hintCount');
    expect(JSON.stringify(crossHint.json ?? {})).not.toContain('GS.CLEFT.IT');
    const crossDismiss = await action(otherPage, 'dismiss', { suggestionId: ownerSuggestionId });
    expect(JSON.stringify(crossDismiss.json ?? {})).not.toContain('dismissed');
    const ownerAfterCross = await fetchH504(emailError);
    expect(
      (ownerAfterCross.pass?.suggestions[0] as { hintCount?: number } | undefined)?.hintCount ?? 0,
      'intento ajeno no toca la sugerencia del dueño',
    ).toBe(0);
    const randomHint = await action(errorPage, 'hint', { suggestionId: '00000000-0000-4000-8000-000000000000' });
    expect(randomHint.code, 'suggestion inexistente').toBe('invalid_suggestion');
    const ownerBefore = await fetchH504(emailError);
    await expect(errorPage.locator('#upgrade-suggestions [data-suggestion-id]')).toHaveCount(3);
    expect(await suggestionIds(errorPage), 'dueño conserva sus 3').toHaveLength(3);
    expect(ownerBefore.pass?.suggestions, 'dueño conserva sugerencias').toHaveLength(3);

    const adminPage = await adminCtx.newPage();
    await signInWithMagicLink(adminPage, admin);
    await ready(adminPage);
    await acceptPrivacyNoticeIfRequired(adminPage);
    await ready(adminPage);
    const adminGet = await adminPage.goto(UPGRADE);
    expect(adminGet?.status(), 'admin 403').toBe(403);
    const tutorPage = await tutorCtx.newPage();
    await signInWithMagicLink(tutorPage, tutor);
    await ready(tutorPage);
    await acceptPrivacyNoticeIfRequired(tutorPage);
    await ready(tutorPage);
    const tutorGet = await tutorPage.goto(UPGRADE);
    expect(tutorGet?.status(), 'tutor 403').toBe(403);
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(UPGRADE);
    await expect(anonPage).toHaveURL(/\/sign-in/);
    await expect(anonPage).not.toHaveURL(/\/app\/writing\/upgrade/);

    // axe/scroll/targets en estados (not_authorized, error, pending, insufficient).
    await setViewport(notAuthPage, 1280);
    await maybeShot(notAuthPage, 'h504-not-authorized-1280');
    await expectNoAxeViolations(notAuthPage, 'H-504 not_authorized @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(notAuthPage, width, `H-504 not_authorized @${width}`);
    }
    await setViewport(notAuthPage, 390);
    await maybeShot(notAuthPage, 'h504-not-authorized-390');
    await expectNoAxeViolations(notAuthPage, 'H-504 not_authorized @390');
    await setViewport(notAuthPage, 1920);
    await expectNoAxeViolations(notAuthPage, 'H-504 not_authorized @1920');
    await setViewport(errorPage, 1280);
    await expectNoAxeViolations(errorPage, 'H-504 error @1280');
    for (const width of [320, 390, 1280]) {
      await expectNoHorizontalOverflow(errorPage, width, `H-504 error @${width}`);
    }
    await setViewport(errorPage, 1280);
    const backBox = await errorPage.locator('#upgrade-back').boundingBox();
    expect(backBox).toBeTruthy();
    expect(backBox!.height, 'Back ≥44').toBeGreaterThanOrEqual(44);
    const dismissBox = await errorPage.locator('[id^="upgrade-dismiss-"]').first().boundingBox().catch(() => null);
    if (dismissBox) expect(dismissBox.height, 'Dismiss ≥44').toBeGreaterThanOrEqual(44);
    await setViewport(pendingPage, 390);
    if ((await pendingPage.locator('#upgrade').count()) > 0) {
      await maybeShot(pendingPage, 'h504-pending-390');
    }
    void v1;
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    for (const address of [emailPending, emailNotAuth, emailInsufficient, emailError, emailOther, admin, tutor]) {
      await cleanupH504ForEmail(address).catch(() => undefined);
    }
    await cleanupE2eAccounts().catch(() => undefined);
  }
});
