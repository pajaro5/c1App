import { expect, test } from '@playwright/test';
import { fetchCapturesForChapter } from './helpers/captures-db';
import {
  STATE_FILE,
  STATE_EMAIL,
  cleanupSyntheticBook,
  openNewReader,
  seedStateReader,
  selectWord,
} from './helpers/reader-new';

/**
 * H-51 · UI de significado (punto 51) contra el backend real del lector.
 *
 * Cubre:
 * - significados de la misma POS que llegan de `/meanings` (etiqueta de clase
 *   cuando aplica; sin Zipf/fuentes/licencias en la tarjeta);
 * - el estudiante elige primero: `Check meaning` deshabilitado hasta elegir;
 * - `Check meaning` con IA fake (`READING_MEANING_FAKE=default`): el primer
 *   candidato encaja → `Correct` y guardado `verified` (`meaning_checked_at`);
 * - sin IA / sin consentimiento (se aísla `not_authorized` con `page.route`
 *   para no revocar el consentimiento del state): aviso, `Save without
 *   checking`, captura `unverified` y sin afirmar verificación.
 *
 * Límite declarado: `READING_MEANING_FAKE=default` solo produce `not_fit`
 * cuando el candidato elegido no es el primero y hay un `correct` válido de la
 * misma POS; con las palabras sintéticas del pasaje hay un único candidato por
 * POS, así que la pista/reintento y el 2.º fallo no se pueden ejercitar contra
 * el fake por defecto (quedan cubiertos por unit/integración de content y se
 * reactivan si se usa `READING_MEANING_FAKE=not_fit`).
 */
test.describe.configure({ timeout: 300_000 });
test.use({ storageState: STATE_FILE });

test('H-51 · misma POS, elegir antes de comprobar, Correct→verified y fallback sin IA→unverified', async ({
  page,
}) => {
  const stamp = Date.now().toString(36);
  const reader = await seedStateReader(page, stamp);
  try {
    await openNewReader(page, reader.readerPath);

    // --- check deshabilitado hasta elegir; POS etiquetada -------------------
    await selectWord(page, 'reluctant');
    await expect(page.locator('#reader-capture-pos')).toContainText('adjective');
    const panelText = await page.locator('#reader-capture-panel').innerText();
    expect(panelText).not.toMatch(/Zipf|wordfreq|CC BY|Open English WordNet/i);
    const radios = page.locator('#reader-capture-meanings input[type="radio"]');
    expect(await radios.count()).toBeGreaterThan(0);
    for (let i = 0; i < (await radios.count()); i += 1) await expect(radios.nth(i)).not.toBeChecked();
    await expect(page.locator('#reader-capture-check')).toBeDisabled();
    await expect(page.locator('#reader-capture-save')).toHaveCount(0);

    // --- elegir el primero → check real (fake default) → Correct → guardar --
    await page.locator('#reader-capture-meanings label').first().locator('input').check();
    await expect(page.locator('#reader-capture-check')).toBeEnabled();
    await page.locator('#reader-capture-check').click();
    await expect(page.locator('#reader-capture-feedback')).toHaveText('Correct', {
      timeout: 15_000,
    });
    await expect(page.locator('#reader-capture-correct')).toBeVisible();
    await expect(page.locator('#reader-capture-save')).toBeVisible();
    await page.locator('#reader-capture-save').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.selection === 'reluctant',
          )?.meaningStatus,
        { timeout: 20_000 },
      )
      .toBe('verified');
    const verified = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.selection === 'reluctant',
    )!;
    expect(verified.meaningCheckedAt).not.toBeNull();
    expect(verified.gloss).toBeTruthy();
    expect(verified.reviewChoice).toBe('review');
    expect(verified.reviewReason).toBe('looked_up');

    // --- sin IA: se aísla not_authorized (route etiquetado) -----------------
    await page.route('**/api/v1/reading/meaning/check', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          outcome: 'not_authorized',
          fits: null,
          canRetry: false,
          correct: null,
          hint: null,
          why: null,
        }),
      });
    });
    await selectWord(page, 'quiet');
    await page.locator('#reader-capture-meanings label').first().locator('input').check();
    await page.locator('#reader-capture-check').click();
    await expect(page.locator('#reader-capture-feedback')).toContainText(
      'Turn on AI feedback',
      { timeout: 10_000 },
    );
    await expect(page.locator('#reader-capture-save')).toHaveCount(0);
    await expect(page.locator('#reader-capture-save-anyway')).toBeVisible();
    await expect(page.locator('#reader-capture-unverified')).toBeVisible();
    await expect(page.locator('#reader-capture-unverified')).toContainText(
      "We couldn't check this meaning",
    );
    await page.locator('#reader-capture-save-anyway').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.selection === 'quiet',
          )?.meaningStatus,
        { timeout: 20_000 },
      )
      .toBe('unverified');
    const unverified = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.selection === 'quiet',
    )!;
    expect(unverified.meaningCheckedAt).toBeNull();
    expect(unverified.reviewChoice).toBe('review');
    expect(unverified.reviewReason).toBe('looked_up');
  } finally {
    await cleanupSyntheticBook(reader.title);
  }
});
