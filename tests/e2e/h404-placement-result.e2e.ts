import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { completeBlock1AndStage1, ready } from './helpers/h402-flow';
import {
  cleanupH404Accounts,
  cleanupH404ForEmail,
  openResultBothPending,
  openResultFull,
  openResultNoMic,
  openResultPartial,
  RESULT,
} from './helpers/h404-flow';
import { fetchH404Snapshot, mondayInTimeZone } from './helpers/h404-db';

/**
 * H-404 (#217) · QA e2e de `/app/placement/result` (punto de partida; `placement.md`
 * §9/§9.1, docs-v0.8.59; task-140..143). Misma ruta que H-108:
 * - bloque 3 `completed` → `#placement-result[data-mode="initial"]` (H-404,
 *   5 destrezas, intervalos, goal, plan 2 semanas, primera revisión semanal
 *   `initial_assessment` creada por el load e idempotente);
 * - solo bloque 1 → H-108 intacto (`.skill`/`.plan-card`, sin H-404).
 *
 * A · full (Writing+Speaking evaluados fake): 5 ready; UoE/R/L intervalos;
 * Writing/Speaking intervalos + `AI evaluation · not an official score` +
 * `Low confidence`; `Provisional · we will check your level again in week 3`;
 * goal/plan 2 semanas (`[data-week]`); CTA `Go to Today`→`/app/today`; back
 * `/app`; weekly review 1 fila `coaching.weekly_reviews` (`initial_assessment`,
 * ready/keep/`Initial placement review`/template/mensaje fijo, lunes local,
 * signals `{placementInitial:true,noMic:false,speakingEvidence:'bands',
 * writingEvidence:'bands',pendingSkills:[]}`), recarga → misma fila, 0 weekly
 * normales, plan sin snapshots nuevos; hub nextStep=result; axe/scroll/targets.
 * B · no-mic 5a (Writing `not_authorized` + Speaking `self_assessment_only`
 * σ=25): notas exactas, sin AI label/low, pending note; weekly signals
 * `{noMic:true,speakingEvidence:'self_assessment_only',writingEvidence:
 * 'not_authorized',pendingSkills:['writing']}`; recarga/offline; H-108 intacto
 * con otro learner (bloque 1); admin/tutor 403; anónimo sign-in; axe/scroll.
 * C · parcial/pending: Writing `partial` (bandas disponibles + `Low confidence`)
 * + Speaking `pending`; Writing `pending` + Speaking `pending`; sin inventar
 * bandas/intervalos IA; notas/pending note; weekly signals; recarga; axe.
 *
 * Sin LLM/Azure reales; sin ítems/claves/PII/transcripciones; c1 con cuentas
 * e2e y limpieza (direct-first + cuentas una vez; weekly review incluida);
 * H-404 no pinta weekly review (H-612); sin H-405/H-613/H-504. c1 5 runs/audio
 * 288 intactos; c1_test baseline.
 */

const CAMPAIGN = 'h404';

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H404_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

async function expectFiveSkills(page: Page): Promise<void> {
  // Tanda 3 · las 5 destrezas viven en el <details> cerrado por defecto.
  const details = page.locator('#placement-result-details');
  if ((await details.getAttribute('open')) === null) {
    await page.locator('#placement-result-details summary').click();
    await expect(details).toHaveAttribute('open', '');
  }
  const rows = page.locator('#placement-result-skills > li[data-skill]');
  await expect(rows).toHaveCount(5);
  expect(
    await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-skill'))),
    'orden UoE, Reading, Listening, Writing, Speaking',
  ).toEqual(['use_of_english', 'reading', 'listening', 'writing', 'speaking']);
}

async function expectInterval(page: Page, skill: string): Promise<{ lo: number; hi: number }> {
  const interval = page.locator(`#placement-result-interval-${skill}`);
  await expect(interval, `intervalo ${skill}`).toBeVisible();
  const lo = Number(await interval.getAttribute('data-lo'));
  const hi = Number(await interval.getAttribute('data-hi'));
  expect(Number.isFinite(lo), `${skill} lo numérico`).toBe(true);
  expect(Number.isFinite(hi), `${skill} hi numérico`).toBe(true);
  expect(lo, `${skill} lo ≤ hi`).toBeLessThanOrEqual(hi);
  await expect(interval).toHaveText(`${lo}–${hi}`);
  return { lo, hi };
}

async function expectNoPassFail(page: Page): Promise<void> {
  const text = (await page.locator('#placement-result').innerText())
    .replaceAll('AI evaluation · not an official score', '')
    .replaceAll('Provisional · we will check your level again in week 3', '')
    .replaceAll('Low confidence', '');
  expect(text, 'sin pass/fail/aprobado/reprobado/global score').not.toMatch(
    /\b(pass|fail|aprobado|reprobado|total score|overall score|official score)\b/i,
  );
  expect(await page.locator('#placement-result-weekly-review').count(), 'weekly review no se pinta').toBe(0);
}

test.describe.configure({ mode: 'serial' });

test('A: punto de partida completo (Writing+Speaking evaluados): 5 destrezas con intervalos, AI labels/Low confidence, provisional exacto, goal, plan 2 semanas, weekly inicial idempotente, CTA/back/hub, recarga, axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
  try {
    await openResultFull(page, email);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    await expect(page.locator('#placement-result')).toHaveAttribute('data-completed-blocks', '3');
    await expect(page.locator('#placement-result-title')).toHaveText('Your starting point');
    await expect(page.locator('#placement-result-provisional')).toHaveText(
      'Provisional · we will check your level again in week 3',
    );
    // Tanda 3 · resumen: nivel C1 Advanced, 2 prioridades y See details cerrado.
    const details = page.locator('#placement-result-details');
    await expect(details).not.toHaveAttribute('open', '');
    await expect(details.locator('summary')).toContainText('See details');
    await expect(page.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.result-summary__level-value')).toContainText('C1');
    await expect(page.locator('.result-summary__level-value')).toContainText('Advanced');
    await expect(page.locator('#placement-result-goal')).toContainText('Goal');
    await expect(page.locator('#placement-result-goal')).toContainText('193 in each skill');
    const priorityRows = page.locator('#placement-result-priorities li[data-skill]');
    await expect(priorityRows, '2 prioridades').toHaveCount(2);
    await expect(priorityRows.nth(0)).toHaveAttribute('data-priority', '1');
    await expect(priorityRows.nth(1)).toHaveAttribute('data-priority', '2');
    for (const row of [priorityRows.nth(0), priorityRows.nth(1)]) {
      await expect(row).toContainText('Starting estimate · Goal 193');
      await expect(row).toContainText('Provisional');
    }
    await expect(page.locator('#placement-result-week')).toContainText('This week');
    await expect(page.locator('#placement-result-week-activities li').first()).toBeVisible();
    await expect(page.locator('#placement-result-back')).toHaveText('Back to Progress');
    await expect(page.locator('#placement-result-back')).toHaveAttribute('href', '/app/progress');
    await expectFiveSkills(page);
    for (const skill of ['use_of_english', 'reading', 'listening', 'writing', 'speaking']) {
      await expect(
        page.locator(`#placement-result-skills [data-skill="${skill}"]`),
        `${skill}: ready`,
      ).toHaveAttribute('data-status', 'ready');
      await expectInterval(page, skill);
      await expect(page.locator(`#placement-result-estimate-${skill}`)).toBeVisible();
    }
    // Writing/Speaking: AI label + Low confidence solo con bandas IA; sin notas de estado.
    for (const skill of ['writing', 'speaking']) {
      await expect(page.locator(`#placement-result-ai-label-${skill}`)).toHaveText(
        'AI evaluation · not an official score',
      );
      await expect(page.locator(`#placement-result-low-confidence-${skill}`)).toHaveText(
        'Low confidence',
      );
      await expect(page.locator(`#placement-result-note-${skill}`)).toHaveCount(0);
    }
    for (const skill of ['use_of_english', 'reading', 'listening']) {
      await expect(page.locator(`#placement-result-ai-label-${skill}`)).toHaveCount(0);
      await expect(page.locator(`#placement-result-low-confidence-${skill}`)).toHaveCount(0);
    }
    await expect(page.locator('#placement-result-pending-note')).toHaveCount(0);
    await expect(page.locator('#placement-result-goal')).toBeVisible();
    await expect(page.locator('#placement-result-goal')).toContainText('Goal');
    await expect(page.locator('#placement-result-goal')).toContainText(/\d{2,3}/);
    const plan = page.locator('#placement-result-plan');
    await expect(plan).toBeVisible();
    await expect(plan).toContainText('Your next 2 weeks');
    const weeks = plan.locator('[data-week]');
    await expect(weeks).toHaveCount(2);
    expect(
      await weeks.evaluateAll((els) => els.map((el) => el.getAttribute('data-week'))),
      'plan de 2 semanas',
    ).toEqual(['1', '2']);
    await expect(page.locator('#placement-result-continue')).toHaveText('Go to Today');
    await expect(page.locator('#placement-result-continue')).toHaveAttribute('href', '/app/today');
    await expectNoPassFail(page);
    await expect(page.locator('#placement-result-weekly-review')).toHaveCount(0);

    // ---------- DB: 1 revisión inicial idempotente, plan/snapshots sin regenerar, estimaciones ----------
    let snapshot = await fetchH404Snapshot(email);
    expect(snapshot.weeklyReviews, '1 revisión inicial').toHaveLength(1);
    const initial = snapshot.weeklyReviews[0]!;
    expect(initial.mode).toBe('initial_assessment');
    expect(initial.status).toBe('ready');
    expect(initial.decision).toBe('keep');
    expect(initial.decisionReason).toBe('Initial placement review');
    expect(initial.planAdjustmentId).toBeNull();
    expect(initial.messageSource).toBe('template');
    expect(initial.message).toBe(
      'Your starting point is ready. We will check your level again in week 3.',
    );
    expect(initial.noProduction).toBe(false);
    expect(initial.studentNote).toBeNull();
    expect(initial.openedAt).toBeNull();
    expect(initial.completedAt).toBeNull();
    expect(initial.weekStart, 'week_start = lunes local').toBe(
      mondayInTimeZone(snapshot.signedTimeZone),
    );
    expect(initial.signals, 'signals full').toEqual({
      placementInitial: true,
      noMic: false,
      speakingEvidence: 'bands',
      writingEvidence: 'bands',
      pendingSkills: [],
    });
    expect(snapshot.normalWeeklyCount, '0 weekly normales').toBe(0);
    expect(snapshot.planSnapshotCount, 'plan 2 semanas (sin snapshot nuevo)').toBe(2);
    expect(snapshot.writingEstimates.length, 'estimate Writing').toBeGreaterThanOrEqual(1);
    expect(snapshot.speakingEstimates.length, 'estimate Speaking').toBeGreaterThanOrEqual(1);
    expect(
      snapshot.writingObservationSds.some((sd) => sd === 10 || sd === 15),
      'observación Writing σ=10/15 (low → 15)',
    ).toBe(true);
    expect(snapshot.writingObservationSds, 'Writing low confidence → σ=15').toContain(15);
    expect(snapshot.speakingObservationSds, 'observación Speaking σ=10').toContain(10);
    expect(snapshot.speakingNoMic).toBe(false);

    // Recarga → misma fila (idempotente), mismo plan, sin duplicados.
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    await expect(page.locator('#placement-result-provisional')).toHaveText(
      'Provisional · we will check your level again in week 3',
    );
    await expectFiveSkills(page);
    snapshot = await fetchH404Snapshot(email);
    expect(snapshot.weeklyReviews, 'recarga no duplica la inicial').toHaveLength(1);
    expect(snapshot.weeklyReviews[0]!.id).toBe(initial.id);
    expect(snapshot.weeklyReviews[0]!.weekStart).toBe(initial.weekStart);
    expect(snapshot.planSnapshotCount, 'recarga no crea snapshots').toBe(2);

    // Hub: nextStep=result → CTA a `/app/placement/result`; block3 ya no current.
    await page.goto('/app');
    await ready(page);
    await expect(page.locator('#placement-block3-cta')).toHaveCount(0);
    await expect(page.locator('a.start__cta')).toHaveAttribute('href', '/app/placement/result');

    // ---------- axe/scroll/targets ----------
    await page.goto(RESULT);
    await ready(page);
    await setViewport(page, 1280);
    await maybeShot(page, 'h404-initial-1280');
    await expectNoAxeViolations(page, 'H-404 initial @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-404 initial @${width}`);
    }
    await setViewport(page, 1920);
    await maybeShot(page, 'h404-initial-1920');
    await expectNoAxeViolations(page, 'H-404 initial @1920');
    await setViewport(page, 390);
    await maybeShot(page, 'h404-initial-390');
    await expectNoAxeViolations(page, 'H-404 initial @390');
    for (const selector of ['#placement-result-continue', '#placement-result-back']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} caja`).toBeTruthy();
      expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
    }
    await setViewport(page, 1280);
    snapshot = await fetchH404Snapshot(email);
    expect(snapshot.weeklyReviews, 'sin duplicados tras varias visitas').toHaveLength(1);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH404ForEmail(email).catch(() => undefined);
    await cleanupH404Accounts();
  }
});

test('B: no-mic 5a (Writing not_authorized + Speaking self_assessment_only σ=25): notas exactas, sin AI labels, weekly signals, recarga/offline; H-108 intacto (otro learner), roles/404, axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
  const other = await createInvitedAccount('learner', `${CAMPAIGN}-b-other`);
  const admin = await createInvitedAccount('admin', `${CAMPAIGN}-b-admin`);
  const tutor = await createInvitedAccount('tutor', `${CAMPAIGN}-b-tutor`);
  try {
    await openResultNoMic(page, email);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    await expectFiveSkills(page);
    for (const skill of ['use_of_english', 'reading', 'listening']) {
      await expect(
        page.locator(`#placement-result-skills [data-skill="${skill}"]`),
      ).toHaveAttribute('data-status', 'ready');
      await expectInterval(page, skill);
    }
    // Writing not_authorized: prior, sin AI label/low; nota exacta.
    const writing = page.locator('#placement-result-skills [data-skill="writing"]');
    await expect(writing).toHaveAttribute('data-status', 'not_authorized');
    await expectInterval(page, 'writing');
    await expect(page.locator('#placement-result-ai-label-writing')).toHaveCount(0);
    await expect(page.locator('#placement-result-low-confidence-writing')).toHaveCount(0);
    await expect(page.locator('#placement-result-note-writing')).toHaveText(
      'AI evaluation is off. Turn on AI feedback in Account to get your Writing estimate.',
    );
    // Speaking self_assessment_only/noMic σ=25: prior, sin AI label/low; nota exacta.
    const speaking = page.locator('#placement-result-skills [data-skill="speaking"]');
    await expect(speaking).toHaveAttribute('data-status', 'self_assessment_only');
    await expect(speaking).toHaveAttribute('data-no-mic', 'true');
    const speakingInterval = await expectInterval(page, 'speaking');
    expect(speakingInterval.hi - speakingInterval.lo, 'intervalo muy amplio (σ=25)').toBeGreaterThan(40);
    await expect(page.locator('#placement-result-ai-label-speaking')).toHaveCount(0);
    await expect(page.locator('#placement-result-low-confidence-speaking')).toHaveCount(0);
    await expect(page.locator('#placement-result-note-speaking')).toHaveText(
      'Speaking uses only your self-assessment with a wide range.',
    );
    // Sin estados `pending` (Writing not_authorized, Speaking self_assessment_only):
    // no hay aviso de pendientes; las notas por destreza sí.
    await expect(page.locator('#placement-result-pending-note')).toHaveCount(0);
    await expect(page.locator('#placement-result-continue')).toHaveText('Go to Today');
    await expect(page.locator('#placement-result-continue')).toHaveAttribute('href', '/app/today');
    await expect(page.locator('#placement-result-back')).toHaveAttribute('href', '/app/progress');
    await expectNoPassFail(page);

    // DB: weekly signals no-mic; Speaking estimate σ=25 prior; sin observaciones de Speaking/Writing nuevas.
    let snapshot = await fetchH404Snapshot(email);
    expect(snapshot.weeklyReviews, '1 inicial').toHaveLength(1);
    expect(snapshot.weeklyReviews[0]!.signals, 'signals no-mic').toEqual({
      placementInitial: true,
      noMic: true,
      speakingEvidence: 'self_assessment_only',
      writingEvidence: 'not_authorized',
      pendingSkills: ['writing'],
    });
    expect(snapshot.weeklyReviews[0]!.weekStart).toBe(mondayInTimeZone(snapshot.signedTimeZone));
    expect(snapshot.normalWeeklyCount).toBe(0);
    expect(snapshot.planSnapshotCount, 'plan 2 semanas').toBe(2);
    expect(snapshot.speakingNoMic, 'noMic en result.speaking').toBe(true);
    expect(snapshot.reviewSignal, 'reviewSignal H-403').toBe('speaking_self_assessment_only');
    const speakingEst = snapshot.speakingEstimates[snapshot.speakingEstimates.length - 1]!;
    expect(speakingEst.sd, 'Speaking σ=25').toBe(25);
    expect(speakingEst.source, 'prior C-01').toBe('self_assessment');
    // Puede existir la observación previa de C-01 (σ15); no debe haber la de H-403
    // (σ10) ni una nueva por el no-mic.
    expect(snapshot.speakingObservationSds, 'sin observación IA de Speaking (σ=10)').not.toContain(10);

    // Recarga → 1 inicial.
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    await expect(page.locator('#placement-result-note-speaking')).toHaveText(
      'Speaking uses only your self-assessment with a wide range.',
    );
    snapshot = await fetchH404Snapshot(email);
    expect(snapshot.weeklyReviews, 'recarga no duplica').toHaveLength(1);

    // Offline: la ruta no está cacheada; el SW sirve el shell offline; al volver, H-404 y 1 inicial.
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) await navigator.serviceWorker.ready;
    });
    await page.waitForTimeout(400);
    await ctx.setOffline(true);
    await page.goto(RESULT).catch(() => undefined);
    await page.waitForTimeout(500);
    const offlineUrl = page.url();
    const offlineBody = await page.locator('body').innerText().catch(() => '');
    expect(
      offlineUrl.includes('/offline-shell') || /offline/i.test(offlineBody),
      `offline: shell o aviso (url=${offlineUrl})`,
    ).toBe(true);
    await ctx.setOffline(false);
    await page.goto(RESULT);
    await ready(page);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    snapshot = await fetchH404Snapshot(email);
    expect(snapshot.weeklyReviews, 'offline/online no duplica').toHaveLength(1);

    // ---------- H-108 intacto (otro learner, solo bloque 1) + roles/404 ----------
    const otherCtx = await browser.newContext();
    const adminCtx = await browser.newContext();
    const tutorCtx = await browser.newContext();
    const anonCtx = await browser.newContext();
    contexts.push(otherCtx, adminCtx, tutorCtx, anonCtx);
    const otherPage = await otherCtx.newPage();
    await completeBlock1AndStage1(otherPage, other, 'easy');
    await otherPage.goto(RESULT);
    await ready(otherPage);
    // H-108: sin raíz H-404; mismas clases H-108 (`.skill`, `.plan-card`).
    await expect(otherPage.locator('#placement-result')).toHaveCount(0);
    await expect(otherPage.locator('ul.skills .skill')).toHaveCount(5);
    await expect(otherPage.locator('.plan-card').first()).toBeVisible();
    await expect(otherPage.locator('ul.skills .skill__tag')).toHaveCount(5);
    const otherText = await otherPage.locator('main#main-content').innerText();
    expect(otherText, 'H-108 sin H-404').not.toContain('Your next 2 weeks');
    expect(otherText, 'otro learner no ve datos del dueño').not.toContain(email);
    const otherSnapshot = await fetchH404Snapshot(other);
    expect(otherSnapshot.weeklyReviews, 'H-108 no crea revisión inicial').toHaveLength(0);
    await expect(otherPage.locator('#placement-result-continue')).toHaveCount(0);
    await expect(otherPage.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');

    const adminPage = await adminCtx.newPage();
    await signInWithMagicLink(adminPage, admin);
    const adminResponse = await adminPage.goto(RESULT);
    expect(adminResponse?.status(), 'admin 403').toBe(403);
    const tutorPage = await tutorCtx.newPage();
    await signInWithMagicLink(tutorPage, tutor);
    const tutorResponse = await tutorPage.goto(RESULT);
    expect(tutorResponse?.status(), 'tutor 403').toBe(403);
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(RESULT);
    await expect(anonPage).toHaveURL(/\/sign-in/);

    // ---------- axe/scroll/targets no-mic ----------
    await setViewport(page, 1280);
    await maybeShot(page, 'h404-no-mic-1280');
    await expectNoAxeViolations(page, 'H-404 no-mic @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-404 no-mic @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h404-no-mic-390');
    await expectNoAxeViolations(page, 'H-404 no-mic @390');
    await setViewport(page, 1920);
    await expectNoAxeViolations(page, 'H-404 no-mic @1920');
    await setViewport(page, 1280);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    for (const address of [email, other, admin, tutor]) {
      await cleanupH404ForEmail(address).catch(() => undefined);
    }
    await cleanupH404Accounts();
  }
});

test('C: partial/pending sin inventar: Writing partial (bandas disponibles + Low confidence) + Speaking pending; Writing pending + Speaking pending; notas/pending note/signals; recarga; axe', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  const emailPartial = await createInvitedAccount('learner', `${CAMPAIGN}-c-partial`);
  const emailPending = await createInvitedAccount('learner', `${CAMPAIGN}-c-pending`);

  // ---------- C1: Writing partial + Speaking pending ----------
  try {
    await openResultPartial(page, emailPartial);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    await expectFiveSkills(page);
    const writing = page.locator('#placement-result-skills [data-skill="writing"]');
    await expect(writing).toHaveAttribute('data-status', 'partial');
    await expectInterval(page, 'writing');
    await expect(page.locator('#placement-result-ai-label-writing')).toHaveText(
      'AI evaluation · not an official score',
    );
    await expect(page.locator('#placement-result-low-confidence-writing')).toHaveText(
      'Low confidence',
    );
    const speaking = page.locator('#placement-result-skills [data-skill="speaking"]');
    await expect(speaking).toHaveAttribute('data-status', 'pending');
    await expectInterval(page, 'speaking');
    await expect(page.locator('#placement-result-ai-label-speaking')).toHaveCount(0);
    await expect(page.locator('#placement-result-low-confidence-speaking')).toHaveCount(0);
    await expect(page.locator('#placement-result-note-speaking')).toHaveText(
      'Speaking feedback is still being checked.',
    );
    await expect(page.locator('#placement-result-pending-note')).toBeVisible();
    await expect(page.locator('#placement-result-pending-note')).toHaveText(
      'Some feedback is still being checked.',
    );
    await expectNoPassFail(page);
    let snap = await fetchH404Snapshot(emailPartial);
    expect(snap.weeklyReviews, '1 inicial (partial)').toHaveLength(1);
    expect(snap.weeklyReviews[0]!.signals, 'signals partial+pending').toEqual({
      placementInitial: true,
      noMic: false,
      speakingEvidence: 'pending',
      writingEvidence: 'bands',
      pendingSkills: ['writing', 'speaking'],
    });
    expect(snap.weeklyReviews[0]!.weekStart).toBe(mondayInTimeZone(snap.signedTimeZone));
    expect(snap.normalWeeklyCount).toBe(0);
    expect(snap.planSnapshotCount).toBe(2);
    expect(
      snap.writingObservationSds.some((sd) => sd === 10 || sd === 15),
      'observación Writing σ=10/15 (parcial low → 15)',
    ).toBe(true);
    expect(snap.writingObservationSds, 'Writing parcial low → σ=15').toContain(15);
    await page.reload();
    await ready(page);
    await expect(page.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    snap = await fetchH404Snapshot(emailPartial);
    expect(snap.weeklyReviews, 'recarga no duplica').toHaveLength(1);
    await maybeShot(page, 'h404-partial-1280');
    await expectNoAxeViolations(page, 'H-404 partial @1280');
  } finally {
    await page.close().catch(() => undefined);
    await cleanupH404ForEmail(emailPartial).catch(() => undefined);
  }

  // ---------- C2: Writing pending + Speaking pending (sin workers) ----------
  const page2 = await ctx.newPage();
  try {
    await openResultBothPending(page2, emailPending);
    await expect(page2.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    await expectFiveSkills(page2);
    for (const skill of ['writing', 'speaking']) {
      await expect(
        page2.locator(`#placement-result-skills [data-skill="${skill}"]`),
        `${skill} pending`,
      ).toHaveAttribute('data-status', 'pending');
      await expectInterval(page2, skill);
      await expect(page2.locator(`#placement-result-ai-label-${skill}`)).toHaveCount(0);
      await expect(page2.locator(`#placement-result-low-confidence-${skill}`)).toHaveCount(0);
    }
    await expect(page2.locator('#placement-result-note-writing')).toHaveText(
      'Writing feedback is still being checked.',
    );
    await expect(page2.locator('#placement-result-note-speaking')).toHaveText(
      'Speaking feedback is still being checked.',
    );
    await expect(page2.locator('#placement-result-pending-note')).toBeVisible();
    await expect(page2.locator('#placement-result-pending-note')).toHaveText(
      'Some feedback is still being checked.',
    );
    await expect(page2.locator('#placement-result-pending-note')).toHaveAttribute('role', 'status');
    await expectNoPassFail(page2);
    let snap = await fetchH404Snapshot(emailPending);
    expect(snap.weeklyReviews, '1 inicial (pending)').toHaveLength(1);
    expect(snap.weeklyReviews[0]!.signals, 'signals pending').toEqual({
      placementInitial: true,
      noMic: false,
      speakingEvidence: 'pending',
      writingEvidence: 'pending',
      pendingSkills: ['writing', 'speaking'],
    });
    expect(snap.normalWeeklyCount).toBe(0);
    expect(snap.planSnapshotCount).toBe(2);
    await expect(page2.locator('#placement-result-continue')).toHaveText('Go to Today');
    await expect(page2.locator('#placement-result-continue')).toHaveAttribute('href', '/app/today');
    await page2.reload();
    await ready(page2);
    await expect(page2.locator('#placement-result')).toHaveAttribute('data-mode', 'initial');
    snap = await fetchH404Snapshot(emailPending);
    expect(snap.weeklyReviews, 'recarga no duplica').toHaveLength(1);
    await maybeShot(page2, 'h404-pending-1280');
    await expectNoAxeViolations(page2, 'H-404 pending @1280');
    await setViewport(page2, 390);
    await maybeShot(page2, 'h404-pending-390');
    await expectNoAxeViolations(page2, 'H-404 pending @390');
    await setViewport(page2, 1280);
  } finally {
    await page2.close().catch(() => undefined);
    await cleanupH404ForEmail(emailPending).catch(() => undefined);
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH404Accounts();
  }
});
