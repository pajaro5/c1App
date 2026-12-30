import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { ready } from './helpers/h402-flow';
import {
  cleanupH503Accounts,
  openCreative,
  buildCreativeText,
  CREATIVE,
  firstPassageNineGram,
  type H503Prelude,
} from './helpers/h503-flow';
import { startFakeWritingLlm } from './helpers/h411-eval';
import { fakeWritingWorkerEnv, realWritingWorkerEnv, runWritingEvaluationsOnce } from './helpers/h411-db';
import {
  cleanupH503ForEmail,
  fetchH503,
  seedCreativeCatalogFrames,
} from './helpers/h503-db';
import { H503_FAKE_PORT, startH503FakeLlm, type H503FakeLlm } from './helpers/h503-eval';

/**
 * H-503 · QA e2e de `/app/writing/creative` (`Creative`; `lectura-escritura.md`
 * §4.2/§4.2.1 docs-v0.8.62; CU-33/CU-15; card 221; task-155..159).
 *
 * Preludio: learner con capítulo **sintético** (content.books/chapters; sin
 * H-301/status; el pasaje no se copia a tests/README), historial RN-18
 * (`drafts.task` previas), plan H-502 (`drafts.plan`), repertorio C-07 con
 * tarjetas `due` y `llm_transfer`. `?/generate` y `chunk-use-v1` van por HTTP
 * falso local (app dev 5175 con `AI_MODE=real`+`DEEPSEEK_BASE_URL` al falso;
 * nunca LLM real); H-411 worker con `startFakeWritingLlm`/worker fake.
 *
 * A · email informal completo: RN-18 `[essay]`→email; plan email 2 + due 2 → 4
 * chunks; consigna; sin pasaje/9-gramas; autosave+recarga; 4 ratings (2 used +
 * 1 hard + 1 Again) → SRS/ReviewLog/Attempt por chunk; H-411 weekly
 * `taskRef=WEEKLY`/W2, pending→retry→3.ª corrida, Low; bandas 4/AI label; CTA
 * H-504; axe/scroll/targets.
 * B · RN-18 ensayo `[review,report]`→essay + consigna inválida por 9-gramas
 * (1 reintento → error, sin task) → válida; sin pasaje; idempotencia.
 * C · RN-18 ventana 6 (`[review,report,proposal,email_letter,essay]`→review),
 * plan de otro género ignorado (solo due 3 + nota), offline autosave, chunk
 * pending→retry (SRS no se toca), H-411 fake, bandas/CTA; axe.
 * D · estados: `no_chapter`, `not_authorized`, `chunks_unavailable`, empate
 * (`[essay,email_letter]`→proposal), A/B/roles/404, axe/scroll/targets.
 *
 * Sin ítems/claves/PII ni texto real del libro; sin H-504/H-501/H-612/H-613 ni
 * autoeval/Result H-411; H-411/H-502/H-402/H-108/H-233/H-207/signin/a11y/pwa
 * intactos; c1 con cuentas e2e y limpieza directa; c1 5 runs/audio 288; c1_test
 * baseline.
 */

const CAMPAIGN = 'h503';
/**
 * El e2e levanta su **propio** dev server (5176) con `AI_MODE=real` +
 * `DEEPSEEK_BASE_URL` al HTTP falso local (5198; nunca LLM real), para que
 * `?/generate`/`chunk-use-v1` sean controlables también en CI (donde el
 * webServer global arranca con `AI_MODE=fake`). `E2E_BASE_URL` sigue siendo
 * solo el de las regresiones/otros specs; aquí `test.use({ baseURL })`.
 */
const H503_APP_PORT = Number(process.env.H503_APP_PORT ?? 5176);
const H503_APP_URL = (process.env.H503_APP_URL ?? `http://localhost:${H503_APP_PORT}`).replace(/\/+$/, '');
test.use({ baseURL: H503_APP_URL });
let fake: H503FakeLlm;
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
  throw new Error(`H-503: el dev server propio no arrancó en ${url} (${last})`);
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
  fake = await startH503FakeLlm(H503_FAKE_PORT);
  app = spawn('pnpm', ['dev:web', '--host', 'localhost', '--port', String(H503_APP_PORT)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      AI_MODE: 'real',
      LLM_PROVIDER: 'deepseek',
      DEEPSEEK_API_KEY: 'test-key-h503-not-real',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${H503_FAKE_PORT}`,
      LLM_MODEL: 'deepseek-flash',
      SPEECH_PRIMARY: 'fake',
      SPEECH_FALLBACK: '',
      AUTH_URL: H503_APP_URL,
      ORIGIN: H503_APP_URL,
    },
    stdio: 'ignore',
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  });
  await waitForApp(H503_APP_URL);
});

test.afterAll(async () => {
  stopOwnApp();
  await fake.close();
});

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H503_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

function root(page: Page) {
  return page.locator('#creative');
}

function chunks(page: Page) {
  return page.locator('#creative-chunks [data-chunk-id]');
}

function chunkFeedback(page: Page, chunkId: string) {
  return page.locator(`#creative-chunk-feedback [data-chunk-id="${chunkId}"]`);
}

async function waitSaved(page: Page): Promise<void> {
  await expect(page.locator('#creative-saving')).toHaveAttribute('data-save-state', 'saved', {
    timeout: 15_000,
  });
}

/** `?/generate` por la UI: espera task o error y refresco. */
async function generateTask(page: Page, expectTask = true): Promise<void> {
  await page.locator('#creative-generate').click();
  if (expectTask) {
    await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
    await ready(page);
  } else {
    await expect(page.locator('#creative-error')).toBeVisible({ timeout: 30_000 });
  }
}

/** `?/save` no bloquea; espera a que el autosave termine. */
async function fillDraft(page: Page, text: string): Promise<void> {
  await page.locator('#creative-draft').fill(text);
  await waitSaved(page);
}

test.describe.configure({ mode: 'serial' });

test('A: email informal — RN-18 [essay]→email, plan+due 4 chunks, consigna sin pasaje, autosave/recarga, Good/Easy/Hard/Again + SRS/ReviewLog, H-411 weekly pending→retry→3.ª/Low, bandas/CTA/axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
  const marker = `h503a${Date.now().toString(36)}`;
  try {
    const prelude: H503Prelude = await openCreative(page, email, 'email_letter', {
      history: ['essay'],
      plan: { genre: 'email_letter', chunks: 2 },
      due: { genre: 'email_letter', count: 2 },
      marker,
    });
    const { planChunkIds, dueChunkIds, lemmas, passage } = prelude;
    expect(planChunkIds, '2 plan chunks').toHaveLength(2);
    expect(dueChunkIds, '2 due chunks').toHaveLength(2);
    const present = [planChunkIds[0]!, dueChunkIds[0]!, dueChunkIds[1]!];
    const absent = planChunkIds[1]!;
    const presentLemmas = present.map((id) => lemmas[id]!);
    const absentLemma = lemmas[absent]!;
    expect(presentLemmas.every(Boolean), 'lemas de chunks presentes').toBe(true);
    expect(absentLemma, 'lema del chunk ausente').toBeTruthy();
    fake.reset({
      task: [{ mode: 'valid' }],
      chunks: [
        {
          mode: 'valid',
          results: [
            {
              chunkId: present[0]!,
              rating: 'good',
              feedback: 'The frame is used correctly and naturally.',
              example: null,
            },
            {
              chunkId: present[1]!,
              rating: 'easy',
              feedback: 'Correct use inside a complex sentence.',
              example: null,
            },
            {
              chunkId: present[2]!,
              rating: 'hard',
              feedback: 'The frame does not fit the meaning you intended here.',
              example: null,
            },
          ],
        },
      ],
    });

    await expect(root(page)).toHaveAttribute('data-state', 'writing');
    await expect(root(page)).toHaveAttribute('data-genre', 'email_letter');
    await expect(page.locator('#creative-title')).toHaveText('Weekly writing');
    await expect(page.locator('#creative-genre')).toContainText(/email/i);
    await expect(page.locator('#creative-back')).toHaveText('Back to Today');
    await expect(page.locator('#creative-back')).toHaveAttribute('href', '/app');
    await expect(page.locator('#creative-plan-note')).toHaveCount(0);
    await expect(page.locator('#creative-task')).toHaveCount(0);
    await expect(page.locator('#creative-generate')).toHaveText("Get this week's task");
    const requiredIds = await chunks(page).evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-chunk-id')),
    );
    expect(new Set(requiredIds), '4 chunks obligatorios').toEqual(
      new Set([...planChunkIds, ...dueChunkIds]),
    );
    const sources = await chunks(page).evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-chunk-source')),
    );
    expect(sources, 'plan primero, luego due').toEqual(['plan', 'plan', 'due', 'due']);
    await expect(page.locator('#creative-chunks')).not.toContainText(lemmas[prelude.repertoire!.nonEligibleDueId] ?? '¬¬¬');

    // ---------- consigna: task válida, sin pasaje/9-gramas ----------
    await generateTask(page);
    expect(fake.requests.filter((row) => row.kind === 'task'), '1 llamada creative-task').toHaveLength(1);
    expect(fake.requests[0]!.promptText, 'prompt creative-task-v1').toContain('<chapter_passage>');
    const taskText = await page.locator('#creative-task').innerText();
    expect(taskText, 'task con marcador').toContain('h503taskmark');
    expect(taskText, 'task sin el pasaje/marker').not.toContain(marker);
    expect(taskText, 'task sin 9-gramas del pasaje').not.toContain(firstPassageNineGram(passage));
    await expect(page.locator('#creative-task')).toContainText('The editor of the local newspaper');
    await expect(page.locator('#creative-task')).toContainText('Present the different views');
    await expect(page.locator('#creative-task')).toContainText('Describe the proposed plan');
    await expect(page.locator('#creative-generate')).toHaveCount(0);
    let snap = await fetchH503(email);
    const taskJson = JSON.stringify(snap.current?.task ?? {});
    expect(snap.current?.task, 'task guardada en drafts.task').toBeTruthy();
    expect(snap.current?.task?.version).toBe('creative-task-v1');
    expect(snap.current?.task?.taskText).toContain('h503taskmark');
    expect(taskJson, 'task sin pasaje/marker').not.toContain(marker);
    expect(snap.current?.task?.genre).toBe('email_letter');
    expect(snap.current?.task?.chunkIds).toEqual([...planChunkIds, ...dueChunkIds]);
    expect(snap.current?.task?.wordCount).toEqual({ min: 180, max: 220 });
    const taskBefore = JSON.stringify(snap.current?.task);
    // Idempotente: si ya hay task, `?/generate` no llama otra vez al LLM.
    const reqBefore = fake.requests.length;
    const again = await page.request.post(`${CREATIVE}?/generate`, {
      headers: {
        origin: new URL(page.url()).origin,
        accept: 'application/json',
        'x-sveltekit-action': 'true',
        'content-type': 'application/x-www-form-urlencoded',
      },
      data: '',
    });
    expect([200, 303]).toContain(again.status());
    expect(fake.requests.length, 'generate idempotente sin LLM').toBe(reqBefore);
    snap = await fetchH503(email);
    expect(JSON.stringify(snap.current?.task), 'misma task').toBe(taskBefore);

    // ---------- borrador + autosave + recarga ----------
    const text = buildCreativeText(presentLemmas, [absentLemma]);
    expect(text.split(/\s+/).length, '190 palabras').toBe(190);
    await fillDraft(page, text);
    await expect(page.locator('#creative-wordcount')).toContainText('Words: 190 of 180–220');
    await expect(page.locator('#creative-hint')).toHaveText('Within the target length.');
    await expect(page.locator('#creative-saving')).toHaveText('Saved.');
    snap = await fetchH503(email);
    expect(snap.current?.text, 'texto autoguardado en drafts.text').toBe(text);
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'writing');
    await expect(page.locator('#creative-task')).toContainText('h503taskmark');
    await expect(page.locator('#creative-draft')).toHaveValue(text);
    await expect(page.locator('#creative-wordcount')).toContainText('Words: 190 of 180–220');

    // ---------- envío: chunk-use (Good/Easy/Hard/Again) + H-411 weekly ----------
    await page.locator('#creative-submit').click();
    await expect(page.locator('#creative-evaluation')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'evaluating');
    await expect(page.locator('#creative-pending')).toContainText('Your feedback is in progress.');
    await expect(page.locator('#creative-pending')).toHaveAttribute('data-status', 'in_progress');
    await expect(page.locator('#creative-retry-evaluation')).toHaveCount(0);
    await expect(page.locator('#creative-upgrade')).toHaveText('Upgrade');
    await expect(page.locator('#creative-upgrade')).toHaveAttribute('href', '/app/writing/upgrade');
    await expect(page.locator('#creative-chunk-feedback')).toBeVisible();
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(4);
    for (const [id, rating, source, label] of [
      [present[0]!, 'good', 'good', 'Good'],
      [present[1]!, 'easy', 'easy', 'Easy'],
      [present[2]!, 'hard', 'hard', 'Hard'],
      [absent, 'again', 'absent', 'Again'],
    ] as const) {
      const row = chunkFeedback(page, id);
      await expect(row, `${label}: fila`).toBeVisible();
      await expect(row).toHaveAttribute('data-rating', rating);
      await expect(row).toHaveAttribute('data-rating-source', source);
      await expect(row).toContainText(label);
      await expect(row.locator('p').first(), `${label}: feedback`).not.toBeEmpty();
    }
    await expect(chunkFeedback(page, absent), 'Again propone frase').toContainText('Example:');
    await expect(page.locator('#creative-chunks [data-chunk-id]')).toHaveCount(4);
    expect(fake.requests.filter((row) => row.kind === 'chunks'), '1 llamada chunk-use').toHaveLength(1);
    expect(fake.requests.filter((row) => row.kind === 'chunks')[0]!.promptText).toContain(present[0]!);
    expect(
      fake.requests.filter((row) => row.kind === 'chunks')[0]!.promptText,
      'chunk-use solo presentes',
    ).not.toContain(absent);

    snap = await fetchH503(email);
    expect(snap.current?.text, 'texto intacto en drafts').toBe(text);
    expect(snap.current?.submittedAt, 'submitted_at').toBeTruthy();
    expect(snap.current?.attemptId, 'attempt_id').toBeTruthy();
    expect(snap.current?.evaluationId, 'evaluation_id').toBeTruthy();
    expect(snap.attempts.filter((row) => row.activityType === 'writing'), '1 Attempt writing').toHaveLength(1);
    const writingAttempt = snap.attempts.find((row) => row.activityType === 'writing')!;
    expect(writingAttempt.examPart, 'email → W2').toBe('W2');
    expect(writingAttempt.taskRef).toBe('WEEKLY');
    expect(writingAttempt.text).toBe(text);
    expect(snap.chunkAttemptCount, '4 Attempts de chunk (SRS)').toBe(4);
    expect(snap.reviewLogCount, '4 ReviewLog de chunk').toBe(4);
    const usage = snap.current?.chunkUsage as {
      confirmedAt?: string;
      chunks?: Array<{ chunkId: string; rating: string; attemptId?: string; reviewLogId?: string; feedback?: string; example?: string }>;
    } | null;
    expect(usage?.chunks, 'chunk_usage 4').toHaveLength(4);
    expect(usage?.chunks?.map((row) => row.rating).sort()).toEqual(['absent', 'easy', 'good', 'hard']);
    for (const chunk of usage?.chunks ?? []) {
      expect(chunk.attemptId, `${chunk.chunkId}: attemptId`).toBeTruthy();
      expect(chunk.reviewLogId, `${chunk.chunkId}: reviewLogId`).toBeTruthy();
    }
    expect(snap.evaluations, '1 evaluación H-411').toHaveLength(1);
    let evaluation = snap.evaluations[0]!;
    expect(evaluation.taskRef, 'evaluación weekly').toBe('WEEKLY');
    expect(['queued', 'running'], 'evaluación en cola').toContain(evaluation.status);
    expect(evaluation.selfAssessment, 'sin autoevaluación').toBeNull();
    expect(evaluation.runs ?? [], 'sin corridas aún').toHaveLength(0);

    // Worker H-411 con proveedor caído → pending → retry → 3.ª corrida → completed/Low.
    const down = await startFakeWritingLlm({ responses: [{ mode: 'provider-error' }] });
    try {
      const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(down.url));
      expect(worker.status, `worker down exit 0 (${worker.output.slice(-400)})`).toBe(0);
    } finally {
      await down.close().catch(() => undefined);
    }
    snap = await fetchH503(email);
    evaluation = snap.evaluations[0]!;
    expect(evaluation.status, 'pending tras proveedor caído').toBe('pending');
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'evaluating');
    await expect(page.locator('#creative-pending')).toContainText(
      "We couldn't finish checking your writing. Your writing is safe; try again.",
    );
    await expect(page.locator('#creative-pending')).toHaveAttribute('data-status', 'failed');
    await expect(page.locator('#creative-retry-evaluation')).toBeVisible();
    await expect(page.locator('#creative-retry-evaluation')).toHaveText('Try again');
    await expect(page.locator('#creative-bands')).toHaveCount(0);
    await expect(page.locator('#creative-upgrade')).toBeVisible();
    await page.locator('#creative-retry-evaluation').click();
    await expect(page.locator('#creative-retry-evaluation')).toHaveCount(0, { timeout: 15_000 });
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
      expect(worker.status, `worker 3.ª corrida exit 0 (${worker.output.slice(-500)})`).toBe(0);
      expect(up.requests, '2 corridas + 3.ª').toHaveLength(3);
      expect(up.requests[0]!.promptText, 'taskText custom weekly en el prompt H-411').toContain(
        'h503taskmark',
      );
    } finally {
      await up.close().catch(() => undefined);
    }
    snap = await fetchH503(email);
    evaluation = snap.evaluations[0]!;
    expect(evaluation.status, 'completed tras 3.ª').toBe('completed');
    expect(Array.isArray(evaluation.runs) ? evaluation.runs.length : 0, '3 corridas').toBe(3);
    expect(evaluation.bands, 'bandas 4').toEqual({
      content: 4,
      communicative_achievement: 4,
      organisation: 4,
      language: 4,
    });
    expect(evaluation.lowConfidence, 'Low confidence de calibración').toBe(true);
    expect(evaluation.selfAssessment, 'sin autoevaluación').toBeNull();
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'feedback');
    await expect(page.locator('#creative-bands [data-criterion]')).toHaveCount(4);
    for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
      await expect(
        page.locator(`#creative-bands [data-criterion="${criterion}"]`),
        `${criterion}: banda 4`,
      ).toHaveAttribute('data-band', '4');
    }
    await expect(page.locator('#creative-ai-label')).toHaveText('AI evaluation · not an official score');
    await expect(page.locator('#creative-low-confidence')).toContainText('Low confidence');
    await expect(page.locator('#creative-pending')).toHaveCount(0);
    await expect(page.locator('#creative-retry-evaluation')).toHaveCount(0);
    await expect(page.locator('#creative-feedback')).toHaveCount(0);
    await expect(page.locator('#creative-self-assessment')).toHaveCount(0);
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(4);
    await expect(page.locator('#creative-upgrade')).toHaveText('Upgrade');
    await expect(page.locator('#creative-upgrade')).toHaveAttribute('href', '/app/writing/upgrade');
    await expect(page.locator('#result-writing')).toHaveCount(0);
    const pageText = await root(page).innerText();
    expect(pageText, 'sin tutor ni veredicto').not.toMatch(/\btutor\b/i);
    expect(pageText, 'sin pass/fail').not.toMatch(/\b(pass|fail)\b/i);

    // Texto del alumno intacto; sin pasaje en task/draft; ledger por purpose.
    expect(snap.current?.text).toBe(text);
    expect(JSON.stringify(snap.current?.task ?? {})).not.toContain(marker);
    expect(snap.attempts.find((row) => row.activityType === 'writing')!.text).toBe(text);
    const purposes = Object.fromEntries(snap.ledger.map((row) => [row.purpose, row.count]));
    expect(purposes.creative_task).toBe(1);
    expect(purposes.chunk_use).toBe(1);

    // Recarga idempotente: mismas bandas/chunks; CTA visible.
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'feedback');
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(4);
    snap = await fetchH503(email);
    expect(snap.evaluations).toHaveLength(1);
    expect(snap.chunkAttemptCount, 'sin duplicar SRS').toBe(4);
    expect(snap.reviewLogCount).toBe(4);

    // axe/scroll/targets.
    await setViewport(page, 1280);
    await maybeShot(page, 'h503-feedback-1280');
    await expectNoAxeViolations(page, 'H-503 feedback @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-503 feedback @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h503-feedback-390');
    await expectNoAxeViolations(page, 'H-503 feedback @390');
    await setViewport(page, 1920);
    await expectNoAxeViolations(page, 'H-503 feedback @1920');
    await setViewport(page, 1280);
    for (const selector of ['#creative-upgrade', '#creative-back']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} caja`).toBeTruthy();
      expect(box!.height, `${selector} ≥44`).toBeGreaterThanOrEqual(44);
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH503ForEmail(email).catch(() => undefined);
    await cleanupH503Accounts();
  }
});

test('B: RN-18 [review,report]→essay; consigna inválida por 9-gramas (1 reintento → error, sin task) → válida; sin pasaje; idempotencia; axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
  const marker = `h503b${Date.now().toString(36)}`;
  try {
    const prelude = await openCreative(page, email, 'essay', {
      history: ['review', 'report'],
      plan: { genre: 'essay', chunks: 3 },
      due: null,
      marker,
    });
    fake.reset({ task: [{ mode: 'valid', overlapWords: firstPassageNineGram(prelude.passage) }] });
    await expect(root(page)).toHaveAttribute('data-genre', 'essay');
    await expect(page.locator('#creative-genre')).toContainText(/essay/i);
    await expect(page.locator('#creative-plan-note')).toHaveCount(0);
    await expect(page.locator('#creative-chunks [data-chunk-id]')).toHaveCount(3);
    expect(
      await page.locator('#creative-chunks [data-chunk-id]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-chunk-source')),
      ),
      'solo plan (3)',
    ).toEqual(['plan', 'plan', 'plan']);

    // 9-gramas del pasaje → content invalida, 1 reintento, sigue inválida → error.
    await page.locator('#creative-generate').click();
    await expect(page.locator('#creative-error')).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('#creative-error')).toHaveAttribute('role', 'alert');
    await expect(page.locator('#creative-error')).toHaveText(
      "We couldn't get your task this time. Try again.",
    );
    await expect(root(page)).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#creative-task')).toHaveCount(0);
    await expect(page.locator('#creative-generate')).toBeVisible();
    const taskCalls = fake.requests.filter((row) => row.kind === 'task').length;
    expect(taskCalls, 'reintento de task inválida (≥2 llamadas)').toBeGreaterThanOrEqual(2);
    let snap = await fetchH503(email);
    expect(snap.current?.task ?? null, 'task inválida no se guarda').toBeNull();

    // Reintento manual con consigna válida.
    fake.reset({ task: [{ mode: 'valid' }] });
    await page.locator('#creative-generate').click();
    await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'writing');
    await expect(page.locator('#creative-error')).toHaveCount(0);
    await expect(page.locator('#creative-generate')).toHaveCount(0);
    const taskText = await page.locator('#creative-task').innerText();
    expect(taskText).toContain('h503taskmark');
    expect(taskText).not.toContain(marker);
    expect(taskText).not.toContain(firstPassageNineGram(prelude.passage));
    snap = await fetchH503(email);
    expect(snap.current?.task?.taskText).toContain('h503taskmark');
    expect(JSON.stringify(snap.current?.task ?? {})).not.toContain(marker);
    expect(snap.current?.task?.genre).toBe('essay');
    expect(snap.current?.task?.chunkIds).toEqual(prelude.planChunkIds);
    const taskBefore = JSON.stringify(snap.current?.task);
    // Generar de nuevo con task existente: idempotente, sin LLM.
    const reqBefore = fake.requests.length;
    const again = await page.request.post(`${CREATIVE}?/generate`, {
      headers: {
        origin: new URL(page.url()).origin,
        accept: 'application/json',
        'x-sveltekit-action': 'true',
        'content-type': 'application/x-www-form-urlencoded',
      },
      data: '',
    });
    expect([200, 303]).toContain(again.status());
    expect(fake.requests.length, 'idempotente').toBe(reqBefore);
    snap = await fetchH503(email);
    expect(JSON.stringify(snap.current?.task)).toBe(taskBefore);
    await expect(page.locator('#creative-submit')).toBeVisible();
    await expect(page.locator('#creative-upgrade')).toHaveCount(0);

    // axe/scroll/targets (writing con task).
    await setViewport(page, 1280);
    await expectNoAxeViolations(page, 'H-503 writing @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-503 writing @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h503-writing-390');
    await expectNoAxeViolations(page, 'H-503 writing @390');
    await setViewport(page, 1280);
    const submitBox = await page.locator('#creative-submit').boundingBox();
    expect(submitBox).toBeTruthy();
    expect(submitBox!.height, 'Submit ≥44').toBeGreaterThanOrEqual(44);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH503ForEmail(email).catch(() => undefined);
    await cleanupH503Accounts();
  }
});

test('C: RN-18 ventana 6 → review, plan de otro género ignorado (solo due 3 + nota), offline autosave/retry, chunk pending→retry sin SRS y luego SRS, H-411/Low, CTA; axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
  const marker = `h503c${Date.now().toString(36)}`;
  try {
    const prelude = await openCreative(page, email, 'review', {
      history: ['review', 'report', 'proposal', 'email_letter', 'essay'],
      plan: { genre: 'essay', chunks: 2 },
      due: { genre: 'review', count: 3 },
      marker,
    });
    const { dueChunkIds, lemmas } = prelude;
    expect(dueChunkIds, '3 due').toHaveLength(3);
    await expect(root(page)).toHaveAttribute('data-genre', 'review');
    await expect(page.locator('#creative-genre')).toContainText(/review/i);
    await expect(page.locator('#creative-plan-note')).toHaveText(
      'Your plan is for a different genre; this week uses your due chunks.',
    );
    const requiredIds = await page.locator('#creative-chunks [data-chunk-id]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-chunk-id')),
    );
    expect(new Set(requiredIds), 'solo los 3 due (plan ignorado)').toEqual(new Set(dueChunkIds));
    expect(
      await page.locator('#creative-chunks [data-chunk-id]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-chunk-source')),
      ),
    ).toEqual(['due', 'due', 'due']);
    for (const planId of prelude.planChunkIds) {
      await expect(page.locator(`#creative-chunks [data-chunk-id="${planId}"]`)).toHaveCount(0);
    }

    const present = [dueChunkIds[0]!, dueChunkIds[1]!];
    const absent = dueChunkIds[2]!;
    // Primero consigna válida; chunk-use fallará al enviar.
    fake.reset({
      task: [{ mode: 'valid' }],
      chunks: [{ mode: 'provider-error' }],
    });
    await generateTask(page);
    await expect(page.locator('#creative-task')).toContainText('h503taskmark');
    const text = buildCreativeText(
      present.map((id) => lemmas[id]!),
      [lemmas[absent]!],
    );
    await expect(page.locator('#creative-task')).toBeVisible();

    // ---------- offline: el texto se conserva y el autosave falla; online reintenta ----------
    await ctx.setOffline(true);
    await page.locator('#creative-draft').fill(text);
    await expect(page.locator('#creative-saving')).toHaveAttribute('data-save-state', 'error', {
      timeout: 15_000,
    });
    await expect(page.locator('#creative-saving')).toContainText("We couldn't save your draft. Try again.");
    await expect(page.locator('#creative-draft')).toHaveValue(text);
    await expect(page.locator('#creative-retry-save')).toBeVisible();
    expect((await fetchH503(email)).current?.text ?? null, 'offline no guarda en servidor').toBeNull();
    // Al volver online el listener `online` relanza `?/save`; no se pulsa
    // `#creative-retry-save` (el botón desaparece al pasar a `saving`).
    await ctx.setOffline(false);
    await waitSaved(page);
    let snap = await fetchH503(email);
    expect(snap.current?.text, 'online guarda texto').toBe(text);
    await page.reload();
    await ready(page);
    await expect(page.locator('#creative-draft')).toHaveValue(text);
    await expect(page.locator('#creative-task')).toContainText('h503taskmark');

    // ---------- envío: chunk-use pendiente, SRS intacto; H-411 sigue ----------
    await page.locator('#creative-submit').click();
    await expect(page.locator('#creative-evaluation')).toBeVisible({ timeout: 30_000 });
    await ready(page);
    await expect(page.locator('#creative-chunk-pending')).toContainText(
      'Chunk feedback is still being checked.',
    );
    await expect(page.locator('#creative-retry-chunks')).toBeVisible();
    await expect(page.locator('#creative-retry-chunks')).toHaveText('Try again');
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(0);
    await expect(page.locator('#creative-upgrade')).toBeVisible();
    await expect(page.locator('#creative-pending')).toContainText('Your feedback is in progress.');
    snap = await fetchH503(email);
    const usagePending = snap.current?.chunkUsage as { state?: string; chunks?: unknown[] } | null;
    expect(usagePending?.state, 'chunk_usage pending').toBe('pending');
    expect(usagePending?.chunks ?? [], 'chunk_usage pending sin chunks').toHaveLength(0);
    expect(snap.chunkAttemptCount, 'SRS no se toca si chunk pending').toBe(0);
    expect(snap.reviewLogCount, 'sin ReviewLog si chunk pending').toBe(0);
    const chunkCallsPending = fake.requests.filter((row) => row.kind === 'chunks').length;
    expect(chunkCallsPending, 'llamada chunk-use fallida').toBeGreaterThanOrEqual(1);

    // Retry chunks con resultados válidos para los 2 presentes; el ausente → Again.
    fake.reset({
      chunks: [
        {
          mode: 'valid',
          results: [
            {
              chunkId: present[0]!,
              rating: 'good',
              feedback: 'Correct and natural in this context.',
              example: null,
            },
            {
              chunkId: present[1]!,
              rating: 'easy',
              feedback: 'Correct inside a complex sentence.',
              example: null,
            },
          ],
        },
      ],
    });
    await page.locator('#creative-retry-chunks').click();
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(3, {
      timeout: 20_000,
    });
    await ready(page);
    await expect(page.locator('#creative-chunk-pending')).toHaveCount(0);
    await expect(page.locator('#creative-retry-chunks')).toHaveCount(0);
    await expect(chunkFeedback(page, present[0]!)).toHaveAttribute('data-rating', 'good');
    await expect(chunkFeedback(page, present[1]!)).toHaveAttribute('data-rating', 'easy');
    await expect(chunkFeedback(page, absent)).toHaveAttribute('data-rating', 'again');
    await expect(chunkFeedback(page, absent)).toHaveAttribute('data-rating-source', 'absent');
    await expect(chunkFeedback(page, absent)).toContainText('Again');
    await expect(chunkFeedback(page, absent)).toContainText('Example:');
    snap = await fetchH503(email);
    expect(snap.current?.chunkUsage, 'chunk_usage confirmado').toBeTruthy();
    expect((snap.current?.chunkUsage as { chunks?: unknown[] }).chunks, '3 chunks').toHaveLength(3);
    expect(snap.chunkAttemptCount, '3 Attempts de chunk').toBe(3);
    expect(snap.reviewLogCount, '3 ReviewLog').toBe(3);
    expect(fake.requests.filter((row) => row.kind === 'chunks').length, 'retry re-llama').toBe(1);

    // H-411 con worker fake (2 corridas) → bandas/Low; sin autoeval/Result.
    const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
    expect(worker.status, `worker writing exit 0 (${worker.output.slice(-400)})`).toBe(0);
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'feedback');
    await expect(page.locator('#creative-bands [data-criterion]')).toHaveCount(4);
    for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
      await expect(
        page.locator(`#creative-bands [data-criterion="${criterion}"]`),
      ).toHaveAttribute('data-band', '3');
    }
    await expect(page.locator('#creative-ai-label')).toHaveText('AI evaluation · not an official score');
    await expect(page.locator('#creative-low-confidence')).toBeVisible();
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(3);
    await expect(page.locator('#creative-upgrade')).toHaveAttribute('href', '/app/writing/upgrade');
    await expect(page.locator('#creative-chunk-pending')).toHaveCount(0);
    await expect(page.locator('#creative-pending')).toHaveCount(0);
    snap = await fetchH503(email);
    expect(snap.chunkAttemptCount, 'retry idempotente: sigue 3').toBe(3);
    expect(snap.reviewLogCount, 'retry idempotente: sigue 3').toBe(3);
    expect(snap.evaluations, '1 evaluación').toHaveLength(1);
    const evaluation = snap.evaluations[0]!;
    expect(evaluation.taskRef).toBe('WEEKLY');
    expect(evaluation.status).toBe('completed');
    expect(Array.isArray(evaluation.runs) ? evaluation.runs.length : 0, '2 corridas').toBe(2);
    expect(evaluation.selfAssessment).toBeNull();
    expect(evaluation.lowConfidence).toBe(true);
    expect(snap.attempts.filter((row) => row.activityType === 'writing')).toHaveLength(1);
    await page.reload();
    await ready(page);
    await expect(root(page)).toHaveAttribute('data-state', 'feedback');
    await expect(page.locator('#creative-chunk-feedback [data-chunk-id]')).toHaveCount(3);

    // axe/scroll/targets.
    await setViewport(page, 1280);
    await maybeShot(page, 'h503-review-feedback-1280');
    await expectNoAxeViolations(page, 'H-503 C feedback @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-503 C feedback @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h503-review-feedback-390');
    await expectNoAxeViolations(page, 'H-503 C feedback @390');
    await setViewport(page, 1280);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH503ForEmail(email).catch(() => undefined);
    await cleanupH503Accounts();
  }
});

test('D: estados no_chapter / not_authorized / chunks_unavailable, empate RN-18 [essay,email_letter]→proposal, A/B/roles/404, axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const noChapterCtx = await browser.newContext();
  const notAuthCtx = await browser.newContext();
  const chunksCtx = await browser.newContext();
  const tieCtx = await browser.newContext();
  const otherCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  const tutorCtx = await browser.newContext();
  const anonCtx = await browser.newContext();
  contexts.push(noChapterCtx, notAuthCtx, chunksCtx, tieCtx, otherCtx, adminCtx, tutorCtx, anonCtx);
  const emailNoChapter = await createInvitedAccount('learner', `${CAMPAIGN}-d-no-chapter`);
  const emailNotAuth = await createInvitedAccount('learner', `${CAMPAIGN}-d-not-auth`);
  const emailChunks = await createInvitedAccount('learner', `${CAMPAIGN}-d-chunks`);
  const emailTie = await createInvitedAccount('learner', `${CAMPAIGN}-d-tie`);
  const emailOther = await createInvitedAccount('learner', `${CAMPAIGN}-d-other`);
  const admin = await createInvitedAccount('admin', `${CAMPAIGN}-d-admin`);
  const tutor = await createInvitedAccount('tutor', `${CAMPAIGN}-d-tutor`);
  try {
    fake.reset({});
    // ---------- no_chapter ----------
    const noChapterPage = await noChapterCtx.newPage();
    await openCreative(noChapterPage, emailNoChapter, 'essay', { book: false, due: null });
    await expect(root(noChapterPage)).toHaveAttribute('data-state', 'no_chapter');
    await expect(noChapterPage.locator('#creative-no-chapter')).toContainText(
      'Add a chapter in Reading now to get your weekly task.',
    );
    await expect(noChapterPage.locator('#creative-generate')).toHaveCount(0);
    await expect(noChapterPage.locator('#creative-task')).toHaveCount(0);
    await expect(noChapterPage.locator('#creative-back')).toHaveAttribute('href', '/app');
    await expect(noChapterPage.locator('#creative-upgrade')).toHaveCount(0);

    // ---------- not_authorized (sin llm_transfer; 0 LLM) ----------
    const notAuthPage = await notAuthCtx.newPage();
    await openCreative(notAuthPage, emailNotAuth, 'essay', {
      grant: false,
      history: ['essay'],
      due: { genre: 'essay', count: 3 },
    });
    await expect(root(notAuthPage)).toHaveAttribute('data-state', 'not_authorized');
    await expect(notAuthPage.locator('#creative-not-authorized')).toContainText(
      'AI feedback is off. Turn on AI feedback in Account to get your weekly task.',
    );
    await expect(notAuthPage.locator('#creative-not-authorized a[href="/account"]')).toBeVisible();
    await expect(notAuthPage.locator('#creative-generate')).toHaveCount(0);
    await expect(notAuthPage.locator('#creative-task')).toHaveCount(0);

    // ---------- menos de 3 due: marcos nuevos de C-07 completan la tarea ----------
    await seedCreativeCatalogFrames('essay', 2);
    const chunksPage = await chunksCtx.newPage();
    await openCreative(chunksPage, emailChunks, 'essay', {
      history: [],
      due: { genre: 'essay', count: 1 },
    });
    await expect(root(chunksPage)).toHaveAttribute('data-state', 'writing');
    await expect(chunksPage.locator('#creative-chunks-unavailable')).toHaveCount(0);
    await expect(chunksPage.locator('#creative-chunks [data-chunk-id]')).toHaveCount(3);
    const chunksSources = await chunksPage
      .locator('#creative-chunks [data-chunk-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-chunk-source')));
    expect(chunksSources.filter((source) => source === 'due')).toHaveLength(1);
    expect(chunksSources.filter((source) => source === 'new')).toHaveLength(2);
    await expect(chunksPage.locator('#creative-chunks')).toContainText('New');
    await expect(chunksPage.locator('#creative-chunks')).toContainText('Example:');
    await expect(chunksPage.locator('#creative-generate')).toHaveCount(1);
    await expect(chunksPage.locator('#creative-task')).toHaveCount(0);

    // ---------- empate RN-18: [essay,email_letter] → proposal ----------
    await seedCreativeCatalogFrames('proposal', 2);
    const tiePage = await tieCtx.newPage();
    await openCreative(tiePage, emailTie, 'proposal', {
      history: ['essay', 'email_letter'],
      due: { genre: 'proposal', count: 1 },
    });
    await expect(root(tiePage)).toHaveAttribute('data-genre', 'proposal');
    await expect(tiePage.locator('#creative-genre')).toContainText(/proposal/i);
    await expect(root(tiePage)).toHaveAttribute('data-state', 'writing');
    await expect(tiePage.locator('#creative-chunks-unavailable')).toHaveCount(0);
    await expect(tiePage.locator('#creative-chunks [data-chunk-id]')).toHaveCount(3);
    await expect(tiePage.locator('#creative-generate')).toHaveCount(1);

    // ---------- A/B/roles/404 ----------
    const otherPage = await otherCtx.newPage();
    await openCreative(otherPage, emailOther, 'essay', { book: false, grant: false });
    await expect(root(otherPage)).toHaveAttribute('data-state', 'no_chapter');
    await expect(otherPage.locator('#creative')).not.toContainText(emailNoChapter);
    await expect(otherPage.locator('#creative-task')).toHaveCount(0);

    const adminPage = await adminCtx.newPage();
    await signInWithMagicLink(adminPage, admin);
    const adminGet = await adminPage.goto(CREATIVE);
    expect(adminGet?.status(), 'admin 403').toBe(403);
    const tutorPage = await tutorCtx.newPage();
    await signInWithMagicLink(tutorPage, tutor);
    const tutorGet = await tutorPage.goto(CREATIVE);
    expect(tutorGet?.status(), 'tutor 403').toBe(403);
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(CREATIVE);
    await expect(anonPage).toHaveURL(/\/sign-in/);
    // Sin consignas ni LLM en los estados de D.
    expect(fake.requests, 'estados sin LLM').toHaveLength(0);

    // ---------- axe/scroll/targets ----------
    await setViewport(noChapterPage, 1280);
    await maybeShot(noChapterPage, 'h503-no-chapter-1280');
    await expectNoAxeViolations(noChapterPage, 'H-503 no_chapter @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(noChapterPage, width, `H-503 no_chapter @${width}`);
    }
    await setViewport(noChapterPage, 390);
    await maybeShot(noChapterPage, 'h503-no-chapter-390');
    await expectNoAxeViolations(noChapterPage, 'H-503 no_chapter @390');
    await setViewport(noChapterPage, 1920);
    await expectNoAxeViolations(noChapterPage, 'H-503 no_chapter @1920');
    await setViewport(noChapterPage, 1280);
    const backBox = await noChapterPage.locator('#creative-back').boundingBox();
    expect(backBox).toBeTruthy();
    expect(backBox!.height, 'Back ≥44').toBeGreaterThanOrEqual(44);
    await setViewport(tiePage, 390);
    await expectNoAxeViolations(tiePage, 'H-503 new frames @390');
    for (const width of [320, 390, 1280, 1920]) {
      await expectNoHorizontalOverflow(tiePage, width, `H-503 new frames @${width}`);
    }
    await setViewport(notAuthPage, 390);
    await expectNoAxeViolations(notAuthPage, 'H-503 not_authorized @390');
    await expectNoHorizontalOverflow(notAuthPage, 320, 'H-503 not_authorized @320');
    void chunksPage;
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    for (const address of [emailNoChapter, emailNotAuth, emailChunks, emailTie, emailOther, admin, tutor]) {
      await cleanupH503ForEmail(address).catch(() => undefined);
    }
    await cleanupH503Accounts();
  }
});
