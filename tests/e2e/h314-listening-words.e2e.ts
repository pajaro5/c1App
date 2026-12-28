import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import {
  cleanupH401bis,
  openBlockLX1,
  openReview,
  postAction,
  reviewExtract,
} from './helpers/h401bis-flow';
import {
  expectNoHorizontalOverflow,
  expectSideBySide,
  boxOf,
  setViewport,
} from './helpers/layout';
import { fetchCaptureItem, fetchListeningCaptures } from './helpers/h314-db';

/**
 * H-314 (#247) · QA e2e de guardar palabras/chunks desde la transcripción de
 * Listening review (`ajustes-pruebas-r2.md` §6.2; card 247; task-171).
 *
 * Solo review (nunca respondiendo):
 * - Tocar una palabra de la transcripción (botón `[data-word]`) → glosa sencilla
 *   en contexto (`#listening-word-panel`) → **Save**.
 * - La captura queda con **origen `listening`**, `chapter_id=null`, selección,
 *   frase del turno, glosa C-11 y triage `triage-v1` (mismo camino H-302/H-303);
 *   las palabras guardadas se listan en la columna derecha de H-313
 *   (`#listening-saved`, dentro de `[data-listening-aside]`).
 * - Reutiliza `ReaderCaptureTriage`: opciones High value/Low frequency/Book-only,
 *   selector de acepción, propuesta de chunk; al confirmar High value se crea el
 *   LearnerItem `captured` + contexto `book` (camino a primer encuentro).
 * - En bloque no hay botones de palabra, glosa, panel ni palabras guardadas; la
 *   acción directa `?/save-word` responde 409 `invalid_state`.
 * - axe/scroll/targets de los controles nuevos; audio de H-313 intacto.
 *
 * Nombres/turnos y la palabra elegida se derivan de `content/placement/listening.yaml`
 * y de la API de glosa en ejecución (sin hardcodear guiones ni frases).
 */

const CAMPAIGN = 'h314';
const LISTENING_PATH = '/app/placement/listening';
const REVIEW_EXTRACT = 'LX1';
const TURN_INDEX = 0;

interface RawExtract {
  id: string;
  script: Array<{ speaker: string; text: string }>;
}

const listeningContent = parseYaml(
  fs.readFileSync(path.resolve(process.cwd(), 'content', 'placement', 'listening.yaml'), 'utf8'),
) as { extracts: RawExtract[] };

const firstTurn =
  listeningContent.extracts.find((extract) => extract.id === REVIEW_EXTRACT)?.script[TURN_INDEX];
if (!firstTurn) throw new Error('H-314: turno de listening ausente');
const TURN_TEXT = firstTurn.text;

const WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;

async function glossOf(page: Page, selection: string): Promise<string | null> {
  return page.evaluate(async (text) => {
    const response = await fetch('/api/v1/reading/gloss', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selection: text }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { gloss?: unknown };
    return typeof data.gloss === 'string' && data.gloss.trim().length > 0 ? data.gloss.trim() : null;
  }, selection);
}

async function chooseWordWithGloss(
  page: Page,
): Promise<{ word: string; start: number; end: number; gloss: string }> {
  for (const match of TURN_TEXT.matchAll(WORD_RE)) {
    const start = match.index ?? 0;
    const gloss = await glossOf(page, match[0]);
    if (gloss) return { word: match[0], start, end: start + match[0].length, gloss };
  }
  throw new Error('H-314: ninguna palabra del primer turno tiene glosa C-11');
}

function wordButton(page: Page, start: number) {
  return reviewExtract(page, REVIEW_EXTRACT)
    .locator('[data-turn]')
    .first()
    .locator(`[data-word][data-start="${start}"]`);
}

function savedCard(page: Page, captureId: string) {
  return page.locator(`#listening-saved [data-saved-word][data-capture-id="${captureId}"]`);
}

async function expectTarget44(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} caja visible`).toBeTruthy();
  expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
  expect(box!.width, `${selector} ancho ≥44`).toBeGreaterThanOrEqual(44);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-314 · guardar palabras desde la transcripción de Listening review', () => {
  test('A: tocar palabra → glosa en contexto → Save → captura origen listening + triage + ítem/contexto + columna derecha; recarga; axe/targets', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
    try {
      await openReview(page, email, 'easy');
      await setViewport(page, 1024, 900);

      // ---------- Columna derecha de H-313 aloja las palabras guardadas ----------
      await expect(
        reviewExtract(page, REVIEW_EXTRACT).locator('[data-listening-aside] #listening-saved'),
        'palabras guardadas en la columna derecha',
      ).toBeVisible();
      await expect
        .poll(async () => (await fetchListeningCaptures(email)).length, {
          message: 'sin capturas listening al empezar',
        })
        .toBe(0);
      await expect(page.locator('#listening-saved [data-saved-word]')).toHaveCount(0);

      // ---------- Tocar una palabra de la transcripción ----------
      const chosen = await chooseWordWithGloss(page);
      const word = wordButton(page, chosen.start);
      await expect(word, 'palabra tocable en la transcripción').toHaveText(chosen.word);
      await expect(word).toBeVisible();
      await word.click();

      const panel = page.locator('#listening-word-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('#listening-word-selection')).toHaveText(chosen.word);
      await expect
        .poll(async () => (await panel.locator('#listening-word-gloss').innerText()).trim(), {
          message: 'glosa C-11 visible',
        })
        .toBe(chosen.gloss);
      await expect(panel.locator('#listening-word-context')).toContainText(chosen.word);
      await expect(panel.locator('#listening-word-context')).toContainText(TURN_TEXT.slice(0, 20));
      await expect(page.locator('#listening-word-save')).toBeVisible();
      await expect(page.locator('#listening-word-close')).toBeVisible();
      await expectTarget44(page, '#listening-word-save');
      await expectTarget44(page, '#listening-word-close');
      await expectNoAxeViolations(page, 'H-314 panel de palabra a 1024 px');

      // ---------- Save: captura con origen listening, frase del turno y glosa ----------
      await page.locator('#listening-word-save').click();
      await expect.poll(async () => (await fetchListeningCaptures(email)).length).toBe(1);
      let capture = (await fetchListeningCaptures(email))[0]!;
      expect(capture.origin).toBe('listening');
      expect(capture.chapterId).toBeNull();
      expect(capture.selection).toBe(chosen.word);
      expect(capture.sentence).toBe(TURN_TEXT);
      expect(capture.gloss).toBe(chosen.gloss);
      expect(capture.triageRulesVersion).toBe('triage-v1');
      expect(capture.triageSuggested).toBeTruthy();
      // El triage sugerido (reglas del lector) se aplica al guardar; el estudiante
      // puede cambiarlo en la tarjeta (mismo componente H-303).
      expect(capture.triageFinal).toBe(capture.triageSuggested);
      await expect(panel).toHaveCount(0);

      const card = savedCard(page, capture.id);
      await expect(card).toBeVisible();
      await expect(card.locator('.listening-saved__word')).toHaveText(chosen.word);
      await expect(card.locator('.listening-saved__gloss')).toContainText(chosen.gloss);
      await expect(card.locator('.reader-triage')).toBeVisible();
      await expect(card.locator('.reader-triage-option[data-triage="high_value"]')).toBeVisible();
      await expect(page.locator('#listening-word-status')).toHaveText('Saved.');

      // ---------- Camino a primer encuentro: High value → ítem captured + contexto ----------
      if (capture.triageFinal !== 'high_value') {
        await card.locator('.reader-triage-option[data-triage="high_value"]').click();
        await expect
          .poll(async () => (await fetchListeningCaptures(email))[0]?.triageFinal)
          .toBe('high_value');
        capture = (await fetchListeningCaptures(email))[0]!;
      }
      const senseOption = card.locator('.reader-sense-option');
      if ((await senseOption.count()) > 0) {
        // Varias acepciones: el estudiante elige (como en el lector).
        await senseOption.first().click();
      }
      await expect
        .poll(async () => {
          const current = (await fetchListeningCaptures(email))[0];
          if (!current) return null;
          return (await fetchCaptureItem(email, current.id))?.masteryState ?? null;
        })
        .toBe('captured');
      capture = (await fetchListeningCaptures(email))[0]!;
      const item = await fetchCaptureItem(email, capture.id);
      expect(item, 'ítem captured + contexto del turno').toBeTruthy();
      expect(item).toMatchObject({
        masteryState: 'captured',
        origin: 'capture',
        contextKind: 'book',
        contextText: TURN_TEXT,
        contextSource: capture.id,
      });
      await expect(card).toHaveAttribute('data-capture-status', /captured|resolved|triaged/);
      await expect(card.locator('.reader-triage')).toHaveAttribute('data-triage', 'high_value');

      // ---------- Persistencia: recargar conserva glosa y palabras guardadas ----------
      await page.reload();
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
      await expect(reviewExtract(page, REVIEW_EXTRACT).locator('[data-listening-aside] #listening-saved')).toBeVisible();
      const reloadedCard = savedCard(page, capture.id);
      await expect(reloadedCard).toBeVisible();
      await expect(reloadedCard.locator('.listening-saved__word')).toHaveText(chosen.word);
      await expect(reloadedCard.locator('.listening-saved__gloss')).toContainText(chosen.gloss);

      // ---------- Móvil: la columna derecha (audio + palabras guardadas) apila; axe/scroll ----------
      await setViewport(page, 390, 844);
      await expect(savedCard(page, capture.id)).toBeVisible();
      await expectNoAxeViolations(page, 'H-314 review móvil 390');
      await expectNoHorizontalOverflow(page, 390, 'H-314 móvil');
      await expectNoHorizontalOverflow(page, 320, 'H-314 reflow 320');

      // ---------- Audio de H-313 intacto y columna derecha sticky en escritorio ----------
      await setViewport(page, 1024, 900);
      const aside = reviewExtract(page, REVIEW_EXTRACT).locator('[data-listening-aside]');
      const asideBox = await boxOf(aside, 'columna derecha');
      const transcriptBox = await boxOf(
        reviewExtract(page, REVIEW_EXTRACT).locator('.listening__transcript'),
        'transcripción',
      );
      expectSideBySide(transcriptBox, asideBox, 'H-314: transcripción izquierda / derecha', {
        minGap: 20,
        rowTolerance: 12,
      });
      expect(await aside.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
      await expect(reviewExtract(page, REVIEW_EXTRACT).locator('[data-review-player]')).toBeVisible();
      await expect(page.locator('#listening-review-play-LX1')).toBeVisible();
      await expectNoAxeViolations(page, 'H-314 review escritorio 1024');
    } finally {
      await ctx.close();
      await cleanupH401bis(email).catch(() => undefined);
    }
  });

  test('B: durante la prueba no hay botones de palabra, glosa, panel ni palabras guardadas; ?/save-word → 409 invalid_state', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
    try {
      await openBlockLX1(page, email);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      await expect(page.locator('[data-word]')).toHaveCount(0);
      await expect(page.locator('#listening-word-panel')).toHaveCount(0);
      await expect(page.locator('#listening-saved')).toHaveCount(0);
      await expect(page.locator('#listening-transcript')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText('Saved words');
      await expect.poll(async () => (await fetchListeningCaptures(email)).length).toBe(0);

      // Acción directa durante la prueba: rechazada, sin captura ni glosa.
      const direct = await postAction(page, `${LISTENING_PATH}?/save-word`, {
        extractId: REVIEW_EXTRACT,
        turnIndex: String(TURN_INDEX),
        start: '0',
        end: '1',
      });
      expect(direct.status, 'save-word en bloque').toBe(409);
      expect(direct.text).toContain('invalid_state');
      expect((await fetchListeningCaptures(email)).length, 'sin captura en bloque').toBe(0);

      // Tampoco se puede triagear una captura inexistente/ajena desde el bloque.
      const triage = await postAction(page, `${LISTENING_PATH}?/triage`, {
        captureId: '00000000-0000-4000-8000-000000000000',
        triageFinal: 'high_value',
      });
      expect(triage.status).toBe(409);
      expect(triage.text).toContain('invalid_state');
      await expectNoAxeViolations(page, 'H-314 bloque LX1');
    } finally {
      await ctx.close();
      await cleanupH401bis(email).catch(() => undefined);
    }
  });
});
