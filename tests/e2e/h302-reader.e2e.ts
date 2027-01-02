import { expect, test } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchCaptureAuditForEmail, fetchCapturesForChapter } from './helpers/captures-db';
import { signInWithMagicLink } from './helpers/placement';
import {
  STATE_FILE,
  STATE_EMAIL,
  cleanupSyntheticBook,
  openNewReader,
  seedStateReader,
  selectWord,
} from './helpers/reader-new';

/**
 * H-302 · Lector rediseñado (entrega 2 · puntos 52/54 + 51/55 + CU-07a).
 *
 * Reescribe el H-302 antiguo a la UI nueva (sin Triage/Synced/High/Low/
 * Book-only/Zipf/#reader-gloss/#reader-save/#reader-passage):
 * - paginado (`#reader-page[data-page]`, `#reader-progress`, prev/next,
 *   flechas, A−/A/A+), página sin scroll interno y sin overflow;
 * - captura por toque: panel/hoja sin mover página ni scroll, foco de vuelta;
 * - significado real (`/meanings` + `/meaning/check`): elegir antes de
 *   comprobar, check deshabilitado, acierto y guardado verificado;
 * - **captura manual CU-07a** (se mantiene): validación, foco, `#reader-manual-submit`
 *   y `#reader-manual-save`, Review/Don't review, `channel:'manual'`;
 * - lista, Credits, privacidad A/B, offline→sync por outbox sin duplicado y
 *   aviso de sync solo cuando falla.
 *
 * Usa la sesión copiada del state de revision (`work/review-d2/state-reader-e2e.json`,
 * solo lectura del original) sobre `c1_nota_readertests`; cada test crea un
 * libro/capítulo sintético propio y lo borra al terminar.
 */
test.describe.configure({ timeout: 300_000 });
test.use({ storageState: STATE_FILE });

test('H-302 · lector paginado, captura sin salto, significado, manual, lista y privacidad A/B', async ({
  page,
  browser,
}) => {
  const stamp = Date.now().toString(36);
  const reader = await seedStateReader(page, stamp);
  try {
    await openNewReader(page, reader.readerPath);

    // --- paginado y layout (1366) -----------------------------------------
    await expect(page.locator('#reader-page')).toHaveAttribute('data-page', '0');
    await expect(page.locator('#reader-prev')).toBeDisabled();
    await expect(page.locator('#reader-progress')).toContainText(/Page 1 of \d+ · \d+%/);
    const pageText = page.locator('#reader-page-text');
    const fit = await pageText.evaluate(
      (el) => el.clientHeight >= el.scrollHeight && el.scrollHeight > 0,
    );
    expect(fit, 'la página no tiene scroll interno').toBe(true);
    if (await page.locator('#reader-next').isEnabled()) {
      await page.locator('#reader-next').click();
      await expect(page.locator('#reader-page')).toHaveAttribute('data-page', '1');
      await expect(page.locator('#reader-progress')).toContainText(/Page 2 of \d+/);
      await page.locator('#reader-page').focus();
      await page.keyboard.press('ArrowLeft');
      await expect(page.locator('#reader-page')).toHaveAttribute('data-page', '0');
      await expect(page.locator('#reader-prev')).toBeDisabled();
    }
    const beforeFontPage = await page.locator('#reader-page').getAttribute('data-page');
    await page.locator('#reader-font-larger').click();
    await expect(page.locator('#reader')).toHaveAttribute('data-font', 'l');
    await page.waitForTimeout(400);
    // Al cambiar el tamaño cambia el total de páginas, pero se conserva la
    // página/ancla visible (no se vuelve al inicio).
    await expect(page.locator('#reader-page')).toHaveAttribute('data-page', beforeFontPage!);
    await page.locator('#reader-font-reset').click();
    await expect(page.locator('#reader')).toHaveAttribute('data-font', 'm');

    // --- captura por toque sin mover página ni scroll ---------------------
    const before = await page.evaluate(() => ({
      page: document.querySelector('#reader-page')?.getAttribute('data-page'),
      scrollY: window.scrollY,
    }));
    await selectWord(page, 'reluctant');
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-mode', 'panel');
    await expect(page.locator('#reader')).toHaveAttribute('data-capture-open', 'true');
    expect(
      await page.evaluate(() => ({
        page: document.querySelector('#reader-page')?.getAttribute('data-page'),
        scrollY: window.scrollY,
      })),
    ).toEqual(before);

    // Sin Triage/Synced/High/Low/Book-only/Zipf en el panel.
    const panelText = await page.locator('#reader-capture-panel').innerText();
    expect(panelText).not.toMatch(/Triage|Synced|High value|Low frequency|Book-only|Zipf/i);
    await expect(page.locator('#reader-capture-decision')).toHaveAttribute('data-review', 'true');
    await expect(page.locator('#reader-capture-review-reason')).toContainText('In your review');
    await expect(page.locator('#reader-capture-check')).toBeDisabled();

    // Elegir primero → check real (consentimiento del state + fake fit).
    const radios = page.locator('#reader-capture-meanings input[type="radio"]');
    expect(await radios.count()).toBeGreaterThan(0);
    for (let i = 0; i < (await radios.count()); i += 1) await expect(radios.nth(i)).not.toBeChecked();
    await page.locator('#reader-capture-meanings label').first().locator('input').check();
    await expect(page.locator('#reader-capture-check')).toBeEnabled();
    await page.locator('#reader-capture-check').click();
    await expect(page.locator('#reader-capture-feedback')).toHaveText('Correct', {
      timeout: 15_000,
    });
    await expect(page.locator('#reader-capture-save')).toBeVisible();
    const pageBeforeSave = await page.locator('#reader-page').getAttribute('data-page');
    await page.locator('#reader-capture-save').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
    await expect(page.locator('#reader-page')).toHaveAttribute('data-page', pageBeforeSave!);
    await expect(page.locator('#reader-captures li').filter({ hasText: 'reluctant' })).toHaveCount(1);
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
            (row) => row.selection === 'reluctant',
          )?.meaningStatus,
        { timeout: 20_000 },
      )
      .toBe('verified');
    const tapRow = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.selection === 'reluctant',
    )!;
    expect(tapRow.channel).toBe('manual');
    expect(tapRow.reviewChoice).toBe('review');
    expect(tapRow.reviewReason).toBe('looked_up');
    expect(tapRow.meaningCheckedAt).not.toBeNull();

    // --- captura manual CU-07a (se mantiene) ------------------------------
    await page.locator('#reader-manual-toggle').click();
    await expect(page.locator('#reader-manual-form')).toBeVisible();
    await expect(page.locator('#reader-manual-word')).toBeFocused();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'manual');
    await page.locator('#reader-manual-save').click();
    await expect(page.locator('#reader-manual-error')).toHaveText('Write the word or expression.');
    await expect(page.locator('#reader-manual-word')).toBeFocused();
    await page.locator('#reader-manual-word').fill('harbour');
    await page.locator('#reader-manual-sentence').fill(`She found a harbour qah302s2${stamp}.`);
    await expect(page.locator('#reader-manual-sentence-count')).toContainText('/ 40 words');
    await expect(page.locator('#reader-capture-review-reason')).toHaveText(
      'In your review · you typed this word',
    );
    await page.locator('#reader-capture-dont-review').click();
    await expect(page.locator('#reader-capture-review-reason')).toHaveText(
      'Not in your review · you typed this word',
    );
    await expect(page.locator('#reader-capture-decision')).toHaveAttribute('data-review', 'false');
    await page.locator('#reader-manual-submit').click();
    await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'idle');
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
    await expect(page.locator('#reader-manual-toggle')).toBeFocused();
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).filter(
            (row) => row.selection === 'harbour',
          ).length,
        { timeout: 20_000 },
      )
      .toBe(1);
    const manualRow = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (row) => row.selection === 'harbour',
    )!;
    expect(manualRow.channel).toBe('manual');
    expect(manualRow.reviewChoice).toBe('skip');
    expect(manualRow.reviewReason).toBe('user');
    expect(manualRow.meaningStatus).toBe('unverified');
    expect(manualRow.sentence).toBe(`She found a harbour qah302s2${stamp}.`);
    await expect(page.locator('#reader-captures li')).toHaveCount(2);

    // --- Credits (fuera de la tarjeta) -------------------------------------
    await page.locator('#reader-credits-toggle').click();
    const credits = page.locator('#reader-credits');
    await expect(credits).toBeVisible();
    await expect(credits).toContainText('WordNet');
    await expect(credits).toContainText('CC BY 4.0');
    await expect(credits).toContainText('wordfreq');
    await expect(credits).toContainText('CC BY-SA 4.0');
    await page.keyboard.press('Escape');
    await expect(credits).not.toBeVisible();
    await expect(page.locator('#reader-credits-toggle')).toBeFocused();
    await expect(page.locator('#reader-capture-panel')).not.toContainText(/Zipf|CC BY/i);

    // --- privacidad A: marcadores fuera de URL/__data__/lista/auditoría ----
    expect(page.url()).not.toContain('qah302');
    const readerData = await (await page.request.get(`${reader.readerPath}/__data.json`)).text();
    expect(readerData).not.toContain('"sentence":');
    expect(readerData).not.toContain('"captures"');
    expect(readerData).not.toContain('"selection":');
    const appRead = await (await page.request.get('/app/read/__data.json')).text();
    // El listado de A puede llevar el título del libro (metadato del dueño);
    // no el pasaje ni la frase privada.
    expect(appRead).not.toContain(`qah302s1${stamp}`);
    expect(appRead).not.toContain(`qah302s2${stamp}`);
    expect(appRead).not.toContain('"passage":');
    const listText = await page.locator('#reader-captures').innerText();
    expect(listText).not.toContain('qah302');
    const audit = JSON.stringify(await fetchCaptureAuditForEmail(STATE_EMAIL));
    expect(audit).not.toContain('qah302');
    const pullA = await page.request.get('/api/v1/sync/pull?cursor=0');
    expect(pullA.status()).toBe(200);
    const pullAText = await pullA.text();
    expect(pullAText).toContain('harbour');
    expect(pullAText).toContain(`qah302s1${stamp}`);

    // --- privacidad B: otra cuenta no ve el libro/Reader de A ---------------
    const emailB = await createInvitedAccount('learner', 'h302-reader-priv-b');
    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await signInWithMagicLink(pageB, emailB);
      const foreign = await pageB.goto(reader.readerPath);
      expect(foreign?.status()).toBe(404);
      await expect(pageB.locator('#reader')).toHaveCount(0);
      const bodyB = await pageB.locator('body').innerText();
      expect(bodyB).not.toContain(`qah302s1${stamp}`);
      expect(bodyB).not.toContain(`qah302s2${stamp}`);
      const pullB = await pageB.request.get('/api/v1/sync/pull?cursor=0');
      expect(pullB.status()).toBe(200);
      const pullBText = await pullB.text();
      expect(pullBText).not.toContain(`qah302s1${stamp}`);
    } finally {
      await contextB.close();
    }
  } finally {
    await cleanupSyntheticBook(reader.title);
    await cleanupE2eAccounts().catch(() => undefined);
  }
});

test('H-302 · offline → sync: captura por toque en outbox, aviso solo en fallo, sin duplicado', async ({
  page,
}) => {
  const stamp = Date.now().toString(36);
  const reader = await seedStateReader(page, stamp);
  try {
    await openNewReader(page, reader.readerPath);
    await page.context().setOffline(true);
    // Tocar palabra sin red: /meanings falla; se guarda no verificado por outbox.
    await page.locator('.reader__token').filter({ hasText: /^reluctant$/ }).first().click();
    await expect(page.locator('#reader-capture-word')).toHaveText('reluctant');
    await expect(page.locator('#reader-capture-meanings-error')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#reader-capture-save-anyway')).toBeVisible();
    await page.locator('#reader-capture-save-anyway').click();
    await expect(page.locator('#reader-capture-status')).toHaveText('Saved on this device.');
    await expect(page.locator('#reader-capture-offline-notice')).toBeVisible();
    await expect(page.locator('#reader-capture-sync-warning')).toBeVisible();
    await expect(page.locator('#reader-captures li').filter({ hasText: 'reluctant' })).toHaveCount(1);
    expect(
      (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).filter(
        (row) => row.selection === 'reluctant',
      ),
    ).toHaveLength(0);

    // Volver online y reintentar sync; una sola fila, sin duplicado.
    await page.context().setOffline(false);
    await page.waitForTimeout(500);
    const retry = page.locator('#reader-capture-sync-retry');
    if (await retry.count()) await retry.click();
    await expect
      .poll(
        async () =>
          (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).filter(
            (row) => row.selection === 'reluctant',
          ).length,
        { timeout: 30_000 },
      )
      .toBe(1);
    await expect
      .poll(
        async () => page.locator('#reader-captures li').filter({ hasText: 'reluctant' }).count(),
        { timeout: 20_000 },
      )
      .toBe(1);
    const row = (await fetchCapturesForChapter(STATE_EMAIL, reader.chapterId)).find(
      (entry) => entry.selection === 'reluctant',
    )!;
    expect(row.channel).toBe('manual');
    expect(row.sentence).toContain(`qah302s1${stamp}`);
    expect(row.serverSeq).not.toBeNull();
    await expect.poll(async () => page.locator('#reader-capture-sync-warning').count()).toBe(0);
  } finally {
    await cleanupSyntheticBook(reader.title);
  }
});
