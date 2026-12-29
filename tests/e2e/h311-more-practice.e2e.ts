import { expect, test, type Page } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { loadEncounterCards } from './helpers/practice';
import {
  fetchAttemptsDb,
  fetchLearnerItemsDb,
  fetchReviewLogsDb,
} from './helpers/practice-db';
import { cleanupH503ForEmail } from './helpers/h503-db';
import { openCreative } from './helpers/h503-flow';
import { cleanupWritingArtifactsForEmail } from './helpers/h411-db';
import { forceReviewFinished, seedFirstEncounterToday } from './helpers/h311-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-311 · más práctica de lo nuevo (ajustes-pruebas-r2.md §4; RN-101).
 *
 * (a) Ronda rápida al cierre: un recuerdo (pista + hueco) por ítem nuevo del
 *     día; guarda un Attempt `quick_round` SIN FSRS/ReviewLog; se puede saltar
 *     y el cierre sigue disponible.
 * (b) Escritura semanal: la tarea pide 2 phrasal verbs ya practicados
 *     (recognized+), muestra verbo + significado; usarlos bien cuenta en la
 *     pista productiva (Attempt `phrasal_verb_use` + ReviewLog productivo);
 *     no usarlos no penaliza. Nunca en la evaluación inicial (H-402/H-411 no
 *     se tocan).
 *
 * Datos e2e: cuenta y artefactos propios; limpieza por email/campaña.
 */

function buildWeeklyText(phrases: string[]): string {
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
  const words = Array.from({ length: 180 }, (_, index) => pool[index % pool.length]);
  return `${phrases.join(' ')} ${words.join(' ')}.`;
}

async function openQuickRound(page: Page, email: string): Promise<void> {
  await page.goto('/app/practice/session');
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  // Pasa al cierre sin esperar el tope de tiempo (RN-03); no cierra la sesión.
  await forceReviewFinished(email);
  await page.reload();
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-311 · más práctica de las palabras nuevas', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts().catch(() => undefined);
  });

  test('A: ronda rápida al cierre — pista y hueco, Attempt sin FSRS, se puede saltar', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', 'h311-quick');
    const cards = loadEncounterCards();
    try {
      await completeBlock1ToToday(page, email);
      const items = (await fetchLearnerItemsDb(email)).filter(
        (item) => item.masteryState === 'recognized'
      );
      expect(items.length, 'ítems PHaVE de bloque 1').toBeGreaterThanOrEqual(2);
      const picked = items.slice(0, 2);
      for (const item of picked) {
        await seedFirstEncounterToday(email, item.itemId, 'seed');
      }
      const attemptsBefore = await fetchAttemptsDb(email);
      const logsBefore = await fetchReviewLogsDb(email);
      const itemsBefore = await fetchLearnerItemsDb(email);

      await openQuickRound(page, email);
      await expect(page.locator('.session-close')).toBeVisible();
      const quick = page.locator('#quick-round');
      await expect(quick).toBeVisible();
      await expect(quick.locator('[data-quick-item]')).toHaveCount(2);

      // Pista (definición) + hueco en la frase `nowYou`; responder bien el primero.
      const firstQuick = quick.locator('[data-quick-item]').first();
      const firstId = (await firstQuick.getAttribute('data-quick-item')) ?? '';
      const pickedItem = picked.find((item) => item.itemId === firstId);
      expect(pickedItem, 'primer ítem de la ronda').toBeDefined();
      const card = cards.get(pickedItem!.cardId);
      expect(card, `ficha C-08 ${pickedItem!.cardId}`).toBeDefined();
      const accepted = card!.now_you.accepted_lemmas;
      const gap = card!.now_you.gap;
      const firstTokens = (accepted[0] ?? '').split(/\s+/);
      const answer = gap === 'verb_only' && firstTokens.length > 1 ? firstTokens[0] : (accepted[0] ?? '');
      expect(answer.length, 'respuesta aceptada').toBeGreaterThan(0);
      await expect(page.locator('#quick-round-intro')).toBeVisible();
      await expect(page.locator(`#quick-round-hint-${firstId}`)).toBeVisible();
      await expect(page.locator(`#quick-round-sentence-${firstId}`)).toContainText(/_{3,}/);
      await page.locator(`#quick-round-answer-${firstId}`).fill(answer);
      await page.locator(`#quick-round-submit-${firstId}`).click();
      await expect(page.locator(`#quick-round-result-${firstId}`)).toHaveAttribute('data-correct', 'true');
      await expect(page.locator(`#quick-round-result-${firstId}`)).toContainText('Correct.');

      // Se puede saltar el resto; el cierre sigue disponible.
      await page.locator('#quick-round-skip').click();
      await expect(quick).toHaveCount(0);
      await expect(page.locator('.session-close__form')).toBeVisible();

      const attemptsAfter = await fetchAttemptsDb(email);
      const quickAttempts = attemptsAfter.filter((attempt) => attempt.activityType === 'quick_round');
      expect(quickAttempts, 'un Attempt quick_round (el segundo se saltó)').toHaveLength(1);
      expect(quickAttempts[0]?.learnerItemId).toBe(firstId);
      expect(quickAttempts[0]?.track).toBe('productive');
      expect(quickAttempts[0]?.response).toMatchObject({ quickRound: true, answer });
      expect(quickAttempts[0]?.result).toMatchObject({ quickRound: true, correct: true });
      expect(attemptsAfter.length).toBe(attemptsBefore.length + 1);
      expect((await fetchReviewLogsDb(email)).length, 'sin ReviewLog: no reprograma FSRS').toBe(
        logsBefore.length
      );
      const itemsAfter = await fetchLearnerItemsDb(email);
      for (const item of picked) {
        const before = itemsBefore.find((row) => row.itemId === item.itemId);
        const after = itemsAfter.find((row) => row.itemId === item.itemId);
        expect(after?.masteryState, 'estado sin cambios').toBe(before?.masteryState);
        expect(after?.productiveFsrs, 'FSRS productivo intacto').toEqual(before?.productiveFsrs);
        expect(after?.receptiveFsrs, 'FSRS receptivo intacto').toEqual(before?.receptiveFsrs);
      }
    } finally {
      await page.close().catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });

  test('B: escritura semanal — pide 2 phrasal verbs ya practicados, muestra verbo+significado y el uso correcto cuenta en productiva', async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', 'h311-weekly');
    const marker = `h311${Date.now().toString(36).slice(-6)}`;
    try {
      await completeBlock1ToToday(page, email);
      await openCreative(page, email, 'essay', {
        plan: { genre: 'essay', chunks: 2 },
        due: { genre: 'essay', count: 1 },
        history: [],
        marker,
      });
      await expect(page.locator('#creative')).toBeVisible();
      await page.locator('#creative-generate').click();
      await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
      await settleUi(page);

      const pvSection = page.locator('#creative-phrasal-verbs');
      await expect(pvSection).toBeVisible();
      const pvRows = pvSection.locator('[data-phrasal-verb-id]');
      await expect(pvRows).toHaveCount(2);
      const pvIds = await pvRows.evaluateAll((rows) =>
        rows.map((row) => row.getAttribute('data-phrasal-verb-id') ?? '')
      );
      const pvVerbs = await pvSection.locator('.creative__chunk-frame').allInnerTexts();
      expect(pvVerbs).toHaveLength(2);
      for (const row of await pvRows.all()) {
        const text = await row.innerText();
        expect(text.trim().length, 'verbo + significado visibles').toBeGreaterThan(3);
      }
      await expect(pvSection).toContainText('Phrasal verbs to use');
      expect(pvIds.every((id) => /^[0-9a-f-]{36}$/i.test(id)), 'ids de learner items').toBe(true);

      const itemsBefore = await fetchLearnerItemsDb(email);
      const beforeAttempts = (await fetchAttemptsDb(email)).filter(
        (attempt) => attempt.activityType === 'phrasal_verb_use'
      );
      expect(beforeAttempts, 'sin uso previo').toHaveLength(0);

      // Texto de 180+ palabras con los dos phrasal verbs; el resto de chunks
      // puede faltar (H-503 lo registra como absent sin afectar a H-311).
      const essay = buildWeeklyText(pvVerbs.map((verb) => verb.trim()));
      await page.locator('#creative-draft').fill(essay);
      const essayWords = essay.trim().split(/\s+/).length;
      await expect(page.locator('#creative-wordcount')).toContainText(
        `Words: ${essayWords} of 180–220`
      );
      await page.locator('#creative-submit').click();
      await expect(page.locator('#creative-phrasal-feedback')).toBeVisible({ timeout: 30_000 });
      const feedbackRows = page.locator('#creative-phrasal-feedback [data-phrasal-verb-id]');
      await expect(feedbackRows).toHaveCount(2);
      for (const row of await feedbackRows.all()) {
        await expect(row).toHaveAttribute('data-rating', 'good');
      }
      await expect(page.locator('#creative-phrasal-feedback')).toContainText('Good');

      const attempts = await fetchAttemptsDb(email);
      const pvAttempts = attempts.filter((attempt) => attempt.activityType === 'phrasal_verb_use');
      expect(pvAttempts, 'uno por phrasal verb bien usado').toHaveLength(2);
      for (const attempt of pvAttempts) {
        expect(attempt.track, 'pista productiva').toBe('productive');
        expect(['cued_recall', 'production']).toContain(attempt.family);
        expect(attempt.response).toMatchObject({ rating: 'good' });
      }
      const itemsAfter = await fetchLearnerItemsDb(email);
      for (const pvId of pvIds) {
        const before = itemsBefore.find((item) => item.itemId === pvId);
        const after = itemsAfter.find((item) => item.itemId === pvId);
        expect(after, `learner item ${pvId}`).toBeDefined();
        expect(after?.productiveFsrs?.lastReviewAt, 'productiva revisada').not.toBe(
          before?.productiveFsrs?.lastReviewAt ?? null
        );
      }
      expect(pvAttempts.every((attempt) => pvAttempts.some((row) => row.learnerItemId === attempt.learnerItemId)));
    } finally {
      await page.close().catch(() => undefined);
      await cleanupH503ForEmail(email).catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });

  test('C: escritura semanal — no usar los phrasal verbs no penaliza (feedback Not used, sin SRS)', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', 'h311-absent');
    const marker = `h311${Date.now().toString(36).slice(-6)}`;
    try {
      await completeBlock1ToToday(page, email);
      await openCreative(page, email, 'essay', {
        plan: { genre: 'essay', chunks: 2 },
        due: { genre: 'essay', count: 1 },
        history: [],
        marker,
      });
      await expect(page.locator('#creative')).toBeVisible();
      await page.locator('#creative-generate').click();
      await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
      await settleUi(page);
      const pvIds = await page
        .locator('#creative-phrasal-verbs [data-phrasal-verb-id]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-phrasal-verb-id') ?? ''));
      expect(pvIds).toHaveLength(2);
      const itemsBefore = await fetchLearnerItemsDb(email);

      // Texto de 180 palabras SIN los phrasal verbs.
      const essay = buildWeeklyText([]);
      await page.locator('#creative-draft').fill(essay);
      const essayWords = essay.trim().split(/\s+/).length;
      await expect(page.locator('#creative-wordcount')).toContainText(
        `Words: ${essayWords} of 180–220`
      );
      await page.locator('#creative-submit').click();
      await expect(page.locator('#creative-phrasal-feedback')).toBeVisible({ timeout: 30_000 });
      const feedbackRows = page.locator('#creative-phrasal-feedback [data-phrasal-verb-id]');
      await expect(feedbackRows).toHaveCount(2);
      for (const row of await feedbackRows.all()) {
        await expect(row).toHaveAttribute('data-rating', 'absent');
        await expect(row).toContainText('Not used');
      }
      await expect(page.locator('#creative-phrasal-feedback')).toContainText("That's okay");

      const attempts = await fetchAttemptsDb(email);
      expect(
        attempts.filter((attempt) => attempt.activityType === 'phrasal_verb_use'),
        'no usarlos no crea Attempt ni toca SRS'
      ).toHaveLength(0);
      const itemsAfter = await fetchLearnerItemsDb(email);
      for (const pvId of pvIds) {
        const before = itemsBefore.find((item) => item.itemId === pvId);
        const after = itemsAfter.find((item) => item.itemId === pvId);
        expect(after?.masteryState, 'estado intacto').toBe(before?.masteryState);
        expect(after?.productiveFsrs, 'productiva intacta').toEqual(before?.productiveFsrs);
      }
    } finally {
      await page.close().catch(() => undefined);
      await cleanupH503ForEmail(email).catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });
});
