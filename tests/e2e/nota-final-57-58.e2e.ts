import { expect, test } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { openStage1FromResult } from './helpers/block1';
import { ensurePhaveImported } from './helpers/content-db';
import {
  answerAndWaitForNext,
  currentItemId,
  fillProfileAndContinue,
  signInFreshLearner
} from './helpers/placement';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';
import { STAGE1_PLANS, answerStage1 } from './helpers/stage1';

/**
 * Encargo final · entrega 1 · puntos 57 y 58.
 *
 * 57 · Un aprendiz que responde «No» a todas las palabras y completa PHaVE
 * termina con rango 0–0: en `/app/placement/vocab` y en `/app/placement/result`
 * no debe aparecer «Between 0 and 0 words» ni una estimación «solid»; sí el
 * mensaje honesto de que no se pudo estimar. El recorrido es real (perfil →
 * vocabulario → PHaVE → Stage 1 → resultado H-108), sin simular el resultado en
 * el componente. Las palabras/ítems se leen en runtime desde `content/`.
 *
 * 58 · En Today la etiqueta de la meta es una etiqueta del design system:
 * sin sombra, radio de etiqueta (6 px), fondo suave (no blanco) y texto de
 * 12 px; a 1366 queda a la derecha del h1 y a 390 no desborda.
 */

test.describe('Encargo final · 57 (vocabulario 0–0)', () => {
  test.beforeAll(async () => {
    await ensurePhaveImported();
  });

  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('57 · todo «No»: sin «Between 0 and 0 words» ni «solid» en vocabulario y resultado', async ({
    page
  }) => {
    test.setTimeout(360_000);
    const email = await createInvitedAccount('learner', 'final-57-allno');
    await signInFreshLearner(page, email);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    await fillProfileAndContinue(page, { minutes: 20 });

    // Palabras (80): todas «No».
    for (let index = 0; index < 80; index += 1) {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true })
      ).toBeVisible();
      const itemId = await currentItemId(page);
      if (index < 79) {
        await answerAndWaitForNext(page, 'no', itemId);
      } else {
        await page.locator('button[name="answer"][value="no"]').click();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'What does the phrasal verb mean here?',
            exact: true
          })
        ).toBeVisible();
      }
    }

    // PHaVE (20): cualquier opción; solo interesa que el flujo termine.
    await settleUi(page);
    for (let index = 0; index < 20; index += 1) {
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: 'What does the phrasal verb mean here?',
          exact: true
        })
      ).toBeVisible();
      const itemId = await currentItemId(page);
      if (index < 19) {
        await answerAndWaitForNext(page, '0', itemId);
      } else {
        await page.locator('button[name="answer"][value="0"]').click();
        await expect(
          page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true })
        ).toBeVisible();
      }
    }
    await settleUi(page);

    // --- Resultado de vocabulario (H-106) ---
    const resultBody = await page.locator('body').innerText();
    expect(resultBody, 'sin rango 0–0').not.toContain('Between 0 and 0 words');
    expect(resultBody, 'sin «solid»').not.toMatch(/\bsolid\b/i);
    await expect(page.locator('#vocab-result-unavailable')).toBeVisible();
    await expect(page.locator('#vocab-result-unavailable')).toHaveText(
      "We couldn't estimate your vocabulary size from these answers."
    );
    await expect(page.locator('#vocab-result-unavailable-note')).toHaveText(
      'You can still continue. Your plan will start from what it has.'
    );
    await expect(page.getByText('Vocabulary size', { exact: true })).toBeVisible();
    // Solo la tarjeta de Vocabulary (la de Phrasal verbs también usa
    // .vocab-result__value): no debe tener fila de rango.
    await expect(
      page.locator('#vocab-result-unavailable').locator('..').locator('.vocab-result__value')
    ).toHaveCount(0);
    await expect(page.getByText('Phrasal verbs', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Continue Block 1', exact: true })
    ).toBeVisible();

    // --- Resultado H-108: el tile de vocabulario usa el mismo mensaje ---
    await openStage1FromResult(page);
    await answerStage1(page, STAGE1_PLANS.hard);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await settleUi(page);
    const placementBody = await page.locator('body').innerText();
    expect(placementBody, 'resultado sin rango 0–0').not.toContain('Between 0 and 0 words');
    expect(placementBody, 'resultado sin «solid»').not.toMatch(/\bsolid\b/i);
    await expect(page.locator('#result-vocab-unavailable')).toHaveText(
      "We couldn't estimate your vocabulary size from these answers."
    );
    await expect(page.locator('#result-vocab-unavailable-note')).toHaveText(
      'You can still continue. Your plan will start from what it has.'
    );
    await expect(page.getByText('Vocabulary size', { exact: true })).toBeVisible();
  });
});

test.describe('Encargo final · 58 (etiqueta de la meta en Today)', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('58 · la meta es una etiqueta del design system a 390 y 1366', async ({ page }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'final-58-goal');
    await completeBlock1ToToday(page, email);
    const goal = page.locator('.today__goal');
    await expect(goal).toBeVisible();
    await expect(goal).toContainText('Goal:');
    await expect(goal).toContainText('in each skill');

    const styles = await goal.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        boxShadow: cs.boxShadow,
        borderRadius: cs.borderRadius,
        backgroundColor: cs.backgroundColor,
        fontSize: cs.fontSize,
        color: cs.color
      };
    });
    expect(styles.boxShadow, 'sin sombra de tarjeta').toBe('none');
    expect(styles.borderRadius, 'radio de etiqueta (--radius-sm)').toBe('6px');
    expect(styles.backgroundColor, 'fondo suave, no blanco').not.toBe('rgb(255, 255, 255)');
    expect(styles.fontSize, 'tamaño de etiqueta (--text-xs)').toBe('12px');
    expect(styles.color).not.toBe('rgb(255, 255, 255)');

    // 1366: misma fila que el h1, a la derecha por el flex de la cabecera.
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.waitForTimeout(300);
    const headingBox = await page.locator('.today__heading h1').boundingBox();
    const goal1366 = await goal.boundingBox();
    expect(headingBox).not.toBeNull();
    expect(goal1366).not.toBeNull();
    if (headingBox && goal1366) {
      expect(goal1366.x, 'etiqueta a la derecha del h1').toBeGreaterThan(
        headingBox.x + headingBox.width / 2
      );
      expect(Math.abs(goal1366.y - headingBox.y), 'misma fila que el h1').toBeLessThan(40);
    }
    const noOverflow1366 = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow1366, 'sin overflow horizontal a 1366').toBe(true);

    // 390: visible y sin overflow; la cabecera puede envolver.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await expect(goal).toBeVisible();
    const noOverflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow390, 'sin overflow horizontal a 390').toBe(true);
  });
});
