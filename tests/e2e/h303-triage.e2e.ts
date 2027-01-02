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
 * H-303 · decisión Review/Don't review y lista de capturas (lector rediseñado).
 *
 * El nombre del archivo se conserva para no romper scripts, pero el flujo de
 * Triage (High value / Low frequency / Book-only / Synced) ya no existe:
 * - `#reader-capture-decision[data-review="true|false"]` y una sola línea
 *   (`In your review · you looked this word up` / `… you chose…`);
 * - `Review` por defecto en una palabra buscada; `Don't review` a un toque;
 * - persistencia real con `POST /captures/{id}/review-choice`, lista y pull
 *   tras recargar;
 * - **sin** Triage/Synced/High/Low/Book-only/Zipf;
 * - `Change meaning` en captura guardada: aviso `We'll start this meaning's
 *   review again.`, `Keep current meaning` no llama API, confirmar actualiza
 *   significado/SRS; `Report a problem` → `Reported.` (`meaning_status=reported`).
 * - Sync warning: cubierto en H-302/h55 (cualquier captura sin `serverSeq`;
 *   cambio aceptado por lead: opción (a)).
 *
 * Usa la sesión del state copiado sobre `c1_nota_readertests` y un libro
 * sintético propio por test (se borra al terminar).
 */
test.describe.configure({ timeout: 300_000 });
test.use({ storageState: STATE_FILE });

test("H-303 · Review/Don't review persiste, lista sin Triage, Change meaning con aviso y Report", async ({
  page,
}) => {
  const stamp = Date.now().toString(36);
  const reader = await seedStateReader(page, stamp);
  try {
    await openNewReader(page, reader.readerPath);

    // --- palabra buscada: Review por defecto, una línea, sin triage ---------
    await selectWord(page, 'reluctant');
    const panelText = await page.locator('#reader-capture-panel').innerText();
    expect(panelText).not.toMatch(/Triage|Synced|High value|Low frequency|Book-only|Zipf/i);
    await expect(page.locator('#reader-capture-decision')).toHaveAttribute('data-review', 'true');
    await expect(page.locator('#reader-capture-review')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#reader-capture-dont-review')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#reader-capture-review-reason')).toContainText(
      'In your review · you looked this word up',
    );
    await page.locator('#reader-capture-meanings label').first().locator('input').check();
    await page.locator('#reader-capture-save-anyway').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.selection === 'reluctant',
          ),
        { timeout: 20_000 },
      )
      .toBeTruthy();
    const captureReluctant = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.selection === 'reluctant',
    )!;
    expect(captureReluctant.reviewChoice).toBe('review');
    expect(captureReluctant.reviewReason).toBe('looked_up');

    // --- Don't review a un toque en la lista: persiste y sobrevive recarga ---
    const rowReluctant = page.locator('#reader-captures li').filter({ hasText: 'reluctant' });
    await expect(rowReluctant).toHaveCount(1);
    await rowReluctant.locator(`#reader-capture-dont-review-${captureReluctant.id}`).click();
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.id === captureReluctant.id,
          )?.reviewChoice,
        { timeout: 20_000 },
      )
      .toBe('skip');
    const skipped = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.id === captureReluctant.id,
    )!;
    expect(skipped.reviewReason).toBe('user');
    await expect(
      rowReluctant.locator(`#reader-capture-dont-review-${captureReluctant.id}`),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(rowReluctant.locator('.reader__decision-line')).toHaveText(
      'Not in your review · you chose not to review it',
    );
    await expect(rowReluctant.locator('.reader__decision-line')).toHaveAttribute(
      'data-review',
      'false',
    );

    await page.reload();
    await expect(page.locator('#reader')).toBeVisible();
    await expect(page.locator('#reader-captures li').filter({ hasText: 'reluctant' })).toHaveCount(
      1,
      { timeout: 20_000 },
    );
    await expect(
      page
        .locator('#reader-captures li')
        .filter({ hasText: 'reluctant' })
        .locator(`#reader-capture-dont-review-${captureReluctant.id}`),
    ).toHaveAttribute('aria-pressed', 'true');

    // --- Review de vuelta: persiste review/user -----------------------------
    await page
      .locator('#reader-captures li')
      .filter({ hasText: 'reluctant' })
      .locator(`#reader-capture-review-${captureReluctant.id}`)
      .click();
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.id === captureReluctant.id,
          )?.reviewChoice,
        { timeout: 20_000 },
      )
      .toBe('review');
    const reviewed = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.id === captureReluctant.id,
    )!;
    expect(reviewed.reviewReason).toBe('user');

    // --- captura manual (`way`, con 2 candidatos) para Change meaning ------
    // La captura manual sin significado no crea ítem SRS (decisión lead); aquí
    // se usa para probar el aviso de reinicio y el cambio de significado.
    await page.locator('#reader-manual-toggle').click();
    await expect(page.locator('#reader-manual-form')).toBeVisible();
    await page.locator('#reader-manual-word').fill('way');
    await page.locator('#reader-manual-sentence').fill('She felt way about the plan.');
    await page.locator('#reader-capture-dont-review').click();
    await page.locator('#reader-manual-submit').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.selection === 'way',
          ),
        { timeout: 20_000 },
      )
      .toBeTruthy();
    const wayRow = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.selection === 'way',
    )!;
    expect(wayRow.channel).toBe('manual');
    expect(wayRow.reviewChoice).toBe('skip');
    expect(wayRow.meaningStatus).toBe('unverified');

    const wayItem = page.locator('#reader-captures li').filter({ hasText: 'way' }).first();
    await expect(wayItem).toBeVisible();
    await wayItem.locator('[id^="reader-capture-change-"]').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'saved');
    const wayRadios = page.locator('#reader-capture-meanings input[type="radio"]');
    await expect(wayRadios.first()).toBeVisible({ timeout: 20_000 });
    const wayCount = await wayRadios.count();
    expect(wayCount, 'way debe tener al menos 2 significados para cambiar').toBeGreaterThanOrEqual(2);
    await page.locator('#reader-capture-meanings label').nth(1).locator('input').check();
    await page.locator('#reader-capture-save-anyway').click();
    const warning = page.locator('#reader-capture-change-warning');
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("We'll start this meaning's review again.");
    // Keep current meaning: no llama a la API; el aviso desaparece.
    await page.locator('#reader-capture-keep').click();
    await expect(warning).toHaveCount(0);
    expect(
      (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
        (row) => row.id === wayRow.id,
      )?.gloss,
    ).toBe(wayRow.gloss);
    // Confirmar: cambia el significado y el servidor reinicia el repaso.
    await page.locator('#reader-capture-meanings label').nth(1).locator('input').check();
    await page.locator('#reader-capture-save-anyway').click();
    await page.locator('#reader-capture-change-confirm').click();
    await expect(page.locator('#reader-capture-status')).toHaveText(
      'Meaning changed. Its review starts again.',
    );
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.id === wayRow.id,
          )?.gloss,
        { timeout: 20_000 },
      )
      .not.toBe(wayRow.gloss);
    const changedWay = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.id === wayRow.id,
    )!;
    expect(changedWay.gloss).not.toBe(wayRow.gloss);

    // --- Report a problem: estado Reported en UI y en BD -------------------
    const reportRow = page.locator('#reader-captures li').filter({ hasText: 'way' }).first();
    await reportRow.locator('[id^="reader-capture-report-"]').click();
    const form = reportRow.locator('[id^="reader-capture-report-form-"]');
    await expect(form).toBeVisible();
    await form.locator('textarea').fill('The definition does not fit this sentence.');
    await form.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('#reader-capture-status')).toHaveText('Reported.');
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.id === wayRow.id,
          )?.meaningStatus,
        { timeout: 20_000 },
      )
      .toBe('reported');
    const reported = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.id === wayRow.id,
    )!;
    expect(reported.reportedAt).not.toBeNull();
    await expect(
      page
        .locator('#reader-captures li')
        .filter({ hasText: 'way' })
        .first()
        .locator(`#reader-capture-reported-${wayRow.id}`),
    ).toHaveText('Reported.');

    // La lista nunca muestra Triage/Synced/High/Low/Book-only/Zipf.
    const listText = await page.locator('#reader-captures').innerText();
    expect(listText).not.toMatch(/Triage|Synced|High value|Low frequency|Book-only|Zipf/i);
  } finally {
    await cleanupSyntheticBook(reader.title);
  }
});
