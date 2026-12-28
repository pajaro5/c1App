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
  reviewExtract,
  reviewPlayer,
} from './helpers/h401bis-flow';
import {
  boxOf,
  expectNoHorizontalOverflow,
  expectSideBySide,
  expectStacked,
  setViewport,
} from './helpers/layout';

/**
 * H-313 (#245) · QA e2e de Listening **review** legible en escritorio
 * (`ajustes-pruebas-r2.md` §6.1; card 245; task-168; doc docs-v0.8.69).
 *
 * - Desde **64 rem**: dos columnas por extracto — transcripción a la izquierda;
 *   audio + respuestas (y, en H-314, palabras guardadas) a la derecha, con la
 *   columna derecha `position: sticky` al hacer scroll. En móvil, una columna.
 * - Cabecera con el color de Listening (tokens `--skill-listening-*`; nombre
 *   "Listening" siempre visible, el color no es la única señal).
 * - Cada turno empieza con el **nombre completo** de `voices[].name` en
 *   negrita y separado del anterior; sin nombre (extractos sin `voices`), se
 *   mantiene la etiqueta actual (`M`/`F`/...).
 * - **Nunca durante la prueba**: en bloque no hay turnos, nombres,
 *   transcripción ni columna de revisión; el audio del bloque no cambia.
 * - Audio: `ReviewPlayer` y sus controles/ids siguen intactos (lo cubre
 *   H-401 bis; aquí se comprueba que siguen en la columna derecha).
 * - axe WCAG 2.2 AA, reflow a 320, sin overflow horizontal.
 *
 * Los nombres y turnos esperados se derivan de `content/placement/listening.yaml`
 * en tiempo de ejecución (no se hardcodean guiones ni nombres en el spec).
 */

const CAMPAIGN = 'h313';

interface RawExtract {
  id: string;
  context: string;
  voices?: Array<{ speaker: string; name?: string | null }>;
  script: Array<{ speaker: string; text: string }>;
}

const listeningContent = parseYaml(
  fs.readFileSync(path.resolve(process.cwd(), 'content', 'placement', 'listening.yaml'), 'utf8'),
) as { extracts: RawExtract[] };

function rawExtract(id: string): RawExtract {
  const found = listeningContent.extracts.find((extract) => extract.id === id);
  if (!found) throw new Error(`extracto ${id} ausente en listening.yaml`);
  return found;
}

function expectedTurns(extract: RawExtract): Array<{ speaker: string; label: string; text: string }> {
  return extract.script.map((line) => {
    const voice = extract.voices?.find((entry) => entry.speaker === line.speaker);
    const name = typeof voice?.name === 'string' ? voice.name.trim() : '';
    return { speaker: line.speaker, label: name || line.speaker, text: line.text };
  });
}

const VOICED_EXTRACT = listeningContent.extracts.find((extract) => extract.voices?.some((voice) => voice.name?.trim()))!;
const FALLBACK_EXTRACT = listeningContent.extracts.find(
  (extract) => !extract.voices || extract.voices.every((voice) => !voice.name?.trim()),
);

function extractTurns(page: Page, extractId: string) {
  return reviewExtract(page, extractId as 'LX1' | 'LX3').locator('[data-turn]');
}

async function expectTurns(page: Page, extract: RawExtract): Promise<void> {
  const expected = expectedTurns(extract);
  const turns = extractTurns(page, extract.id);
  await expect(turns, `turnos de ${extract.id}`).toHaveCount(expected.length);
  for (let index = 0; index < expected.length; index += 1) {
    const turn = turns.nth(index);
    const expectedTurn = expected[index]!;
    await expect(turn).toHaveAttribute('data-speaker', expectedTurn.speaker);
    const speaker = turn.locator('[data-turn-speaker]');
    await expect(speaker).toHaveText(expectedTurn.label);
    await expect(speaker).toHaveJSProperty('tagName', 'STRONG');
    const weight = await speaker.evaluate((el) => Number(getComputedStyle(el).fontWeight));
    expect(weight, `negrita del nombre en turno ${index + 1} de ${extract.id}`).toBeGreaterThanOrEqual(600);
    const text = (await turn.innerText()).trim();
    expect(text.startsWith(expectedTurn.label), `el turno empieza por su nombre/etiqueta`).toBe(true);
    if (index > 0) {
      const previous = await turns.nth(index - 1).boundingBox();
      const current = await turn.boundingBox();
      expect(previous && current, `cajas de turnos de ${extract.id}`).toBeTruthy();
      expect(
        current!.y,
        `turnos separados en ${extract.id}`,
      ).toBeGreaterThan(previous!.y + previous!.height + 2);
    }
  }
}

async function expectTwoColumns(page: Page): Promise<void> {
  for (const id of ['LX1', 'LX3'] as const) {
    const extract = reviewExtract(page, id);
    const transcript = extract.locator('.listening__transcript');
    const aside = extract.locator('[data-listening-aside]');
    await expect(aside, `${id}: columna derecha`).toBeVisible();
    const transcriptBox = await boxOf(transcript, `${id}: transcripción`);
    const asideBox = await boxOf(aside, `${id}: audio y respuestas`);
    expectSideBySide(transcriptBox, asideBox, `${id}: transcripción izquierda y audio/respuestas derecha`, {
      minGap: 20,
      rowTolerance: 12,
    });
    const position = await aside.evaluate((el) => getComputedStyle(el).position);
    expect(position, `${id}: columna derecha fija al hacer scroll`).toBe('sticky');
    await expect(aside.locator('[data-review-player]'), `${id}: audio en la columna derecha`).toBeVisible();
    await expect(aside.locator('[data-review-answers]'), `${id}: respuestas en la columna derecha`).toBeVisible();
    await expect(reviewPlayer(page, id), `${id}: reproductor intacto`).toBeVisible();
    await expect(page.locator(`#listening-review-audio-${id}`), `${id}: audio intacto`).toHaveCount(1);
  }
}

async function expectOneColumn(page: Page): Promise<void> {
  const extract = reviewExtract(page, 'LX1');
  const transcript = extract.locator('.listening__transcript');
  const aside = extract.locator('[data-listening-aside]');
  const transcriptBox = await boxOf(transcript, 'móvil: transcripción');
  const asideBox = await boxOf(aside, 'móvil: audio y respuestas');
  expectStacked(transcriptBox, asideBox, 'móvil: una columna (transcripción y luego audio/respuestas)', {
    minGap: 8,
    columnTolerance: 8,
  });
  const position = await aside.evaluate((el) => getComputedStyle(el).position);
  expect(position, 'móvil: sin sticky').not.toBe('sticky');
}

async function expectHeaderSkillColor(page: Page): Promise<void> {
  const root = page.locator('#placement-listening');
  await expect(root).toHaveAttribute('data-skill', 'listening');
  await expect(root).toHaveClass(/tone-listening/);
  const header = page.locator('#placement-listening .listening__header');
  await expect(header).toBeVisible();
  // El nombre de la destreza va siempre escrito; el color no es la única señal.
  await expect(header).toContainText('Listening');
  const colors = await header.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      border: style.borderInlineStartColor,
      background: style.backgroundColor,
    };
  });
  expect(colors.border, 'cabecera: borde con el color de Listening').toBe('rgb(0, 122, 73)');
  expect(colors.background, 'cabecera: fondo suave de Listening').toBe('rgb(221, 247, 235)');
}

test.describe.configure({ mode: 'serial' });

test.describe('H-313 · Listening review legible en escritorio (dos columnas, nombres por turno, cabecera de destreza)', () => {
  test('A: ≥64rem dos columnas con columna derecha sticky; móvil una columna; turnos con nombre/etiqueta; cabecera de Listening; axe/reflow', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
    try {
      await openReview(page, email, 'easy');

      // ---------- Escritorio: 64 rem = 1024 px con raíz 16 px ----------
      await setViewport(page, 1024, 900);
      await expectHeaderSkillColor(page);
      await expectTwoColumns(page);
      await expect(page.locator('[data-review-extract]'), 'review: dos extractos').toHaveCount(2);

      // Cada turno empieza por el nombre completo en negrita y va separado.
      await expectTurns(page, rawExtract('LX1'));
      await expectTurns(page, rawExtract('LX3'));
      if (FALLBACK_EXTRACT) {
        // Sin `voices[].name` se mantiene la etiqueta actual del hablante.
        await expectTurns(page, FALLBACK_EXTRACT);
        const fallbackLabels = await extractTurns(page, FALLBACK_EXTRACT.id)
          .locator('[data-turn-speaker]')
          .allInnerTexts();
        expect(fallbackLabels.every((label) => label.trim().length > 0)).toBe(true);
      }
      // names del contenido visible en la transcripción (no hay nombres inventados por UI).
      const voicedTurns = await extractTurns(page, VOICED_EXTRACT.id)
        .locator('[data-turn-speaker]')
        .allInnerTexts();
      expect(voicedTurns.some((label) => label.trim().length > 0)).toBe(true);
      await expect(
        reviewExtract(page, VOICED_EXTRACT.id as 'LX1' | 'LX3').locator('.listening__transcript'),
      ).toContainText(voicedTurns[0]!.trim());
      await expectNoAxeViolations(page, 'H-313 review a 1024 px');
      await expectNoHorizontalOverflow(page, 1024, 'H-313 review escritorio');

      // ---------- Cerca del umbral: 63,9 rem sigue en una columna ----------
      await setViewport(page, 1023, 900);
      await expectOneColumn(page);

      // ---------- Móvil: una columna, sin sticky, sin overflow ----------
      await setViewport(page, 390, 844);
      await expectOneColumn(page);
      await expectHeaderSkillColor(page);
      await expectTurns(page, rawExtract('LX1'));
      await expectNoAxeViolations(page, 'H-313 review móvil 390');
      await expectNoHorizontalOverflow(page, 390, 'H-313 review móvil');
      await expectNoHorizontalOverflow(page, 320, 'H-313 review reflow 320');
    } finally {
      await ctx.close();
      await cleanupH401bis(email).catch(() => undefined);
    }
  });

  test('B: durante la prueba no hay turnos, nombres ni transcripción; el audio del bloque sigue igual', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
    try {
      await openBlockLX1(page, email);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      const names = listeningContent.extracts
        .flatMap((extract) => extract.voices ?? [])
        .map((voice) => voice.name?.trim() ?? '')
        .filter((name) => name.length > 0);
      expect(names.length, 'el contenido tiene nombres de hablante').toBeGreaterThan(0);
      // Nada de revisión en el bloque.
      await expect(page.locator('[data-turn]')).toHaveCount(0);
      await expect(page.locator('#listening-transcript')).toHaveCount(0);
      await expect(page.locator('[data-listening-aside]')).toHaveCount(0);
      await expect(page.locator('[data-review-extract]')).toHaveCount(0);
      const bodyText = await page.locator('body').innerText();
      for (const name of names) {
        expect(bodyText, `nombre de hablante durante la prueba`).not.toContain(name);
      }
      // `context` existente puede nombrar al entrevistado (contenido previo, no
      // transcripción); lo que no debe filtrarse es el nombre de `voices[].name`
      // que solo aparece en la transcripción/turnos de review.
      const contextText = listeningContent.extracts.map((extract) => extract.context).join(' ');
      const transcriptOnlyNames = names.filter((name) => !contextText.includes(name));
      expect(transcriptOnlyNames.length, 'hay nombres solo de transcripción').toBeGreaterThan(0);
      const html = await page.content();
      for (const name of transcriptOnlyNames) {
        expect(html, `nombre de hablante en HTML del bloque`).not.toContain(name);
      }
      const data = await page.evaluate(async () => {
        const response = await fetch('/app/placement/listening/__data.json');
        return response.text();
      });
      for (const name of transcriptOnlyNames) {
        expect(data, 'nombre de hablante en __data.json del bloque').not.toContain(name);
      }
      // El audio del bloque conserva su único botón/ID (el reproductor de review no aparece).
      await expect(page.locator('#listening-audio')).toBeVisible();
      await expect(page.locator('#listening-review-audio-LX1')).toHaveCount(0);
      await expect(page.locator('[data-review-player]')).toHaveCount(0);
      await expectNoAxeViolations(page, 'H-313 bloque LX1');
    } finally {
      await ctx.close();
      await cleanupH401bis(email).catch(() => undefined);
    }
  });
});
