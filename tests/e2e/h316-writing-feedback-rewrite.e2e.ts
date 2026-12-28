import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  cleanupPlacementWritingForEmail,
  fetchPlacementWriting,
} from './helpers/h402-db';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import {
  completeBlock1AndBlock2ToHub,
  continueFromHubToWriting,
  ready,
} from './helpers/h402-flow';
import {
  cleanupWritingArtifactsForEmail,
  fetchEvaluationById,
  fetchWritingAttemptsForEmail,
  realWritingWorkerEnv,
  runWritingEvaluationsOnce,
} from './helpers/h411-db';
import { startFakeWritingLlm } from './helpers/h411-eval';
import { backdateH316Evaluation, fetchH316State } from './helpers/h316-db';
import { setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';

/**
 * H-316 · feedback útil y reescritura (CU-16/CU-44; ajustes-pruebas-r2.md §8).
 * - Prioridades 2–3 derivadas del feedback H-411 existente (sin LLM nuevo):
 *   criterios más bajos primero, qué mejorar + cita + cómo + ejemplo de otro
 *   tema si existe; sin "Group N" ni lista larga de estructuras no usadas;
 *   detalle (strength/mejoras/compare/criterios/I disagree) detrás de More.
 * - Rewrite: práctica H-411 y ensayo inicial H-402; v2 = Attempt + evaluación
 *   H-411 (worker), comparación v1→v2 con el mismo componente que H-504; v1
 *   intacta; el resultado/plan inicial no cambia. Semanal → Upgrade (H-504).
 * - Estado real: in progress / failed + Try again / >2 min.
 *
 * Textos 100% sintéticos; sin ítems/claves/PII. Los datos e2e se limpian.
 */

const CAMPAIGN = 'h316';
const BANDS = [
  ['content', 4],
  ['communicative_achievement', 3],
  ['organisation', 3],
  ['language', 3],
] as const;

function buildText(marker: string, tail: string, count = 160): string {
  const pool = [
    'Public',
    'transport',
    'plays',
    'an',
    'important',
    'role',
    'in',
    'modern',
    'cities',
    'because',
    'it',
    'reduces',
    'traffic',
    'and',
    'pollution',
    'while',
    'giving',
    'people',
    'a',
    'reliable',
    'way',
    'to',
    'travel',
    'every',
    'day',
    'without',
    'depending',
    'on',
    'private',
    'cars',
  ];
  const words = Array.from({ length: count }, (_, index) =>
    index === 0 ? marker : pool[index % pool.length],
  );
  if (tail) words.push(tail);
  return `${words.join(' ')}.`;
}

/** Acepta el aviso de privacidad si el gate aparece al pedir `/consent/llm`. */
async function grantConsent(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  if ((await page.locator('#privacy-consent').count()) > 0) {
    await acceptPrivacyNoticeIfRequired(page);
    await page.goto('/consent/llm');
    await ready(page);
  }
  await expect(page.locator('#llm-consent')).toBeVisible();
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}

async function selfAssess(page: Page): Promise<void> {
  await expect(page.locator('#result-self-assessment')).toBeVisible();
  for (const [criterion, band] of BANDS) {
    await page.locator(`#self-${criterion}-${band}`).check();
  }
  await page.locator('#self-assess-submit').click();
  await expect(page.locator('#feedback')).toBeVisible();
  await expect(page.locator('#feedback-bands')).toBeVisible();
}

async function openMore(page: Page): Promise<void> {
  const more = page.locator('#feedback-more');
  if ((await more.count()) === 0) return;
  if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await more.locator('summary').first().click();
  }
}

async function expectPriorities(page: Page, container = '#feedback-priorities'): Promise<void> {
  const root = page.locator(container);
  await expect(root).toBeVisible();
  const count = await root.locator('> ol > li').count();
  expect(count, '2–3 prioridades').toBeGreaterThanOrEqual(2);
  expect(count, '2–3 prioridades').toBeLessThanOrEqual(3);
  const text = await root.innerText();
  expect(text, 'sin Group N').not.toMatch(/Group \d/);
  expect(text, 'sin veredicto').not.toMatch(/\b(pass|fail|score|aprobado|reprobado)\b/i);
  expect(await root.locator('li').first().locator('blockquote').count(), 'cita corta').toBe(1);
  const first = root.locator('li').first();
  await expect(first).toContainText('What to improve:');
  await expect(first).toContainText('How:');
}

async function submitPractice(page: Page, essay: string): Promise<string> {
  await page.goto('/app/writing');
  await ready(page);
  await page.locator('#writing-text').fill(essay);
  await page.locator('#writing-submit').click();
  await expect(page).toHaveURL(/\/app\/result\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
  return new URL(page.url()).pathname.split('/').pop() ?? '';
}

async function runWorker(fakeUrl: string, marker: string): Promise<void> {
  const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(fakeUrl));
  expect(worker.status, `worker exit 0 (${worker.output.slice(-200)})`).toBe(0);
  expect(worker.output, 'worker sin texto').not.toContain(marker);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-316 · feedback útil y reescritura (Rewrite)', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts().catch(() => undefined);
  });

  test('A: práctica H-411 — prioridades, More, Rewrite v2, comparación v1→v2, v1 intacta', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
    const marker = `h316a${Date.now().toString(36).slice(-6)}`;
    const essay = buildText(marker, '');
    const rewrite = buildText(marker, 'It is the plan that is expensive.');
    try {
      await signInWithMagicLink(page, email);
      await grantConsent(page);
      const evaluationId = await submitPractice(page, essay);

      // Worker fake: 2 corridas válidas → feedback con mejoras/why/next_step.
      const fake = await startFakeWritingLlm({
        responses: [{ mode: 'valid', bands: [4, 3, 3, 3] }],
      });
      try {
        await runWorker(fake.url, marker);
      } finally {
        await fake.close().catch(() => undefined);
      }
      await page.reload();
      await ready(page);
      await selfAssess(page);

      // Prioridades arriba; More cerrado; detalle dentro.
      await expectPriorities(page);
      const more = page.locator('#feedback-more');
      await expect(more).toBeVisible();
      expect(await more.evaluate((el) => (el as HTMLDetailsElement).open), 'More cerrado').toBe(false);
      await expect(page.locator('#feedback-priorities')).not.toContainText('Group ');
      await openMore(page);
      await expect(page.locator('#feedback-strength')).toBeVisible();
      await expect(page.locator('#feedback-criteria')).toBeVisible();

      const before = await fetchH316State(email);
      const baseBefore = await fetchEvaluationById(evaluationId);
      expect(baseBefore?.status).toBe('completed');

      // Rewrite: editor con prioridades a la vista; v2 distinta; worker; comparación.
      await expect(page.locator('#rewrite-open')).toBeVisible();
      await page.locator('#rewrite-open').click();
      await expect(page.locator('#rewrite-form')).toBeVisible();
      await expect(page.locator('#rewrite-text')).toHaveValue(essay);
      await expect(page.locator('#feedback-priorities')).toBeVisible();
      await page.locator('#rewrite-text').fill(rewrite);
      await expect(page.locator('#rewrite-wordcount')).toContainText(`Words: ${rewrite.trim().split(/\s+/).length}`);
      await page.locator('#rewrite-submit').click();
      await expect(page.locator('#rewrite-pending')).toBeVisible({ timeout: 20_000 });
      await ready(page);

      const v2Fake = await startFakeWritingLlm({
        responses: [{ mode: 'valid', bands: [4, 4, 4, 4] }],
      });
      try {
        await runWorker(v2Fake.url, 'It is the plan that is expensive.');
      } finally {
        await v2Fake.close().catch(() => undefined);
      }
      await page.reload();
      await ready(page);
      await expect(page.locator('#rewrite-comparison')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('#rewrite-bands li[data-criterion]')).toHaveCount(4);
      for (const criterion of ['content', 'communicative_achievement', 'organisation', 'language']) {
        const row = page.locator(`#rewrite-bands li[data-criterion="${criterion}"]`);
        await expect(row).toHaveAttribute('data-v1-band', /^[0-5]$/);
        await expect(row).toHaveAttribute('data-v2-band', /^[0-5]$/);
      }
      await expect(page.locator('#rewrite-v2')).toContainText('It is the plan that is expensive.');
      await expect(page.locator('#rewrite-ai-label')).toHaveText('AI evaluation · not an official score');
      await expect(page.locator('#result-essay')).toContainText(marker);
      await expect(page.locator('#result-essay')).not.toContainText('It is the plan that is expensive.');
      await expect(page.locator('#rewrite-pending')).toHaveCount(0);
      await expect(page.locator('#result-back-placement')).toHaveCount(0);

      // v1 intacta; 2 Attempts/evaluaciones; 1 rewrite; plan/estimaciones sin cambios.
      const after = await fetchH316State(email);
      expect(after.writingAttempts, '2 Attempts writing (v1 + v2)').toBe(2);
      expect(after.writingEvaluations, '2 evaluaciones (v1 + v2)').toBe(2);
      expect(after.rewrites, '1 rewrite').toBe(1);
      expect(after.planSnapshots, 'plan intacto').toBe(before.planSnapshots);
      expect(after.estimates, 'estimaciones intactas').toBe(before.estimates);
      expect(after.observations, 'observaciones intactas').toBe(before.observations);
      const baseAfter = await fetchEvaluationById(evaluationId);
      expect(baseAfter?.status, 'v1 completed intacta').toBe('completed');
      expect(baseAfter?.bands, 'bandas v1 intactas').toEqual(baseBefore?.bands);
      const attempts = await fetchWritingAttemptsForEmail(email);
      expect(attempts.some((attempt) => JSON.stringify(attempt).includes(marker))).toBe(true);

      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-316 Rewrite @1280');
    } finally {
      await page.close().catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });

  test('B: ensayo inicial H-402 — prioridades, sin Group N, enlace al resultado, feedback directo y Rewrite sin tocar resultado/plan', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
    const marker = `h316b${Date.now().toString(36).slice(-6)}`;
    const essay = buildText(marker, '');
    const rewrite = buildText(marker, 'What is more, the council should act now.');
    try {
      await completeBlock1AndBlock2ToHub(page, email, 'easy');
      await grantConsent(page);
      await page.goto('/app');
      await ready(page);
      await continueFromHubToWriting(page);
      await page.locator('#writing-draft').fill(essay);
      await expect(page.locator('#writing-wordcount')).toContainText('Words: 160 of 150–180');
      await page.locator('#writing-submit').click();
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(queued|running)$/);
      await ready(page);
      const fake = await startFakeWritingLlm({
        responses: [{ mode: 'valid', bands: [4, 3, 3, 3] }],
      });
      try {
        await runWorker(fake.url, marker);
      } finally {
        await fake.close().catch(() => undefined);
      }
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(completed|partial)$/);
      const evaluationId = (await fetchPlacementWriting(email))?.result?.writing?.evaluationId ?? '';
      expect(evaluationId, 'evaluation inicial').toMatch(/^[0-9a-f-]{36}$/i);

      // Feedback útil en H-402: bandas + prioridades; More cerrado; sin Group N ni avoided.
      await expect(page.locator('#placement-bands')).toBeVisible();
      await expectPriorities(page, '#placement-priorities');
      const more = page.locator('#placement-more');
      await expect(more).toBeVisible();
      expect(await more.evaluate((el) => (el as HTMLDetailsElement).open), 'More cerrado').toBe(false);
      await expect(page.locator('#placement-structures-avoided')).toHaveCount(0);
      await expect(more).not.toContainText(/Group \d/);
      await expect(page.locator('#placement-priority-1')).toContainText('What to improve:');
      await more.locator('summary').first().click();
      await expect(page.locator('#placement-structures-used')).toBeVisible();
      await expect(page.locator('#placement-structures-used')).not.toContainText(/Group \d/);

      // Enlace al resultado H-411 (no H-404).
      const link = page.locator('#placement-feedback-link');
      await expect(link).toHaveAttribute('href', `/app/result/${evaluationId}`);
      const before = await fetchH316State(email);
      const baseBefore = await fetchEvaluationById(evaluationId);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/app/result/${evaluationId}$`));
      await ready(page);

      // Ensayo inicial: feedback directo sin autoevaluación; origen placement; prioridades y Rewrite.
      await expect(page.locator('#result-writing')).toHaveAttribute('data-origin', 'placement');
      await expect(page.locator('#result-self-assessment')).toHaveCount(0);
      await expect(page.locator('#self-assessment-form')).toHaveCount(0);
      await expect(page.locator('#feedback')).toBeVisible();
      await expect(page.locator('#feedback-bands')).toBeVisible();
      await expectPriorities(page);
      await expect(page.locator('#result-back-placement')).toBeVisible();
      await expect(page.locator('#feedback-compare')).toHaveCount(0);
      await expect(page.locator('#rewrite-open')).toBeVisible();

      // Rewrite de práctica: v2 con worker; comparación; v1/resultado/plan intactos.
      await page.locator('#rewrite-open').click();
      await expect(page.locator('#rewrite-form')).toBeVisible();
      await expect(page.locator('#feedback-priorities')).toBeVisible();
      await page.locator('#rewrite-text').fill(rewrite);
      await page.locator('#rewrite-submit').click();
      await expect(page.locator('#rewrite-pending')).toBeVisible({ timeout: 20_000 });
      await ready(page);
      const v2Fake = await startFakeWritingLlm({
        responses: [{ mode: 'valid', bands: [4, 4, 4, 4] }],
      });
      try {
        await runWorker(v2Fake.url, 'What is more, the council should act now.');
      } finally {
        await v2Fake.close().catch(() => undefined);
      }
      await page.reload();
      await ready(page);
      await expect(page.locator('#rewrite-comparison')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('#rewrite-bands li[data-criterion]')).toHaveCount(4);
      await expect(page.locator('#rewrite-v2')).toContainText('What is more, the council should act now.');
      await expect(page.locator('#result-essay')).toContainText(marker);
      await expect(page.locator('#result-self-assessment')).toHaveCount(0);

      const after = await fetchH316State(email);
      expect(after.writingAttempts, 'Attempts: v1 + v2 práctica').toBe(before.writingAttempts + 1);
      expect(after.writingEvaluations, 'evaluaciones: v1 + v2 práctica').toBe(
        before.writingEvaluations + 1,
      );
      expect(after.rewrites, '1 rewrite').toBe(1);
      expect(after.planSnapshots, 'plan inicial intacto').toBe(before.planSnapshots);
      expect(after.estimates, 'estimaciones iniciales intactas').toBe(before.estimates);
      expect(after.observations, 'observaciones iniciales intactas').toBe(before.observations);
      const baseAfter = await fetchEvaluationById(evaluationId);
      expect(baseAfter?.status, 'v1 inicial intacta').toBe('completed');
      expect(baseAfter?.bands, 'bandas iniciales intactas').toEqual(baseBefore?.bands);
      const placementAfter = await fetchPlacementWriting(email);
      expect(
        placementAfter?.result?.writing?.evaluationId,
        'el ensayo inicial sigue apuntando a v1',
      ).toBe(evaluationId);

      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-316 placement feedback/result @1280');
    } finally {
      await page.close().catch(() => undefined);
      await cleanupPlacementWritingForEmail(email).catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });

  test('C: estado real H-411 — in progress, >2 min y failed con Try again', async ({ browser }) => {
    test.setTimeout(300_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
    const marker = `h316c${Date.now().toString(36).slice(-6)}`;
    const essay = buildText(marker, '');
    try {
      await signInWithMagicLink(page, email);
      await grantConsent(page);
      const evaluationId = await submitPractice(page, essay);

      // En cola >2 min: in progress + aviso de que tarda; nunca "on its way" sin fin.
      await backdateH316Evaluation(email, evaluationId, 180);
      await page.reload();
      await ready(page);
      await expect(page.locator('#result-evaluating')).toBeVisible();
      await expect(page.locator('#result-evaluating')).toContainText('Your feedback is in progress.');
      await expect(page.locator('#result-long-running')).toHaveText(
        'This is taking longer than usual. You can come back later.',
      );
      await expect(page.locator('#result-evaluating')).not.toContainText('on its way');

      // Proveedor caído → failed (pending) con Try again.
      const down = await startFakeWritingLlm({ responses: [{ mode: 'provider-error' }] });
      try {
        await runWorker(down.url, marker);
      } finally {
        await down.close().catch(() => undefined);
      }
      await page.reload();
      await ready(page);
      await expect(page.locator('#result-pending')).toBeVisible();
      await expect(page.locator('#result-pending')).toContainText(
        "We couldn't finish checking your writing. Your writing is safe; try again.",
      );
      await expect(page.locator('#result-retry')).toHaveText('Try again');
      await expect(page.locator('#result-long-running')).toHaveCount(0);
      await expect(page.locator('#feedback')).toHaveCount(0);

      // Retry → worker válido → feedback directo tras autoevaluación.
      await page.locator('#result-retry').click();
      await expect(page.locator('#result-writing')).toHaveAttribute(
        'data-evaluation-status',
        /^(queued|running)$/,
      );
      await ready(page);
      const ok = await startFakeWritingLlm({ responses: [{ mode: 'valid', bands: [4, 3, 3, 3] }] });
      try {
        await runWorker(ok.url, marker);
      } finally {
        await ok.close().catch(() => undefined);
      }
      await page.reload();
      await ready(page);
      await expect(page.locator('#result-pending')).toHaveCount(0);
      await expect(page.locator('#result-evaluating')).toHaveCount(0);
      await selfAssess(page);
      await expectPriorities(page);
    } finally {
      await page.close().catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });
});
