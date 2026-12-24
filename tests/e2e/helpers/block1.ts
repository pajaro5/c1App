import { expect, type Page } from '@playwright/test';
import { scoreVocabulary } from '../../../src/lib/server/modules/assessment/domain/scoring';
import {
  answerAndWaitForNext,
  currentItemId,
  fillProfileAndContinue,
} from './placement';
import { loadPhaveBank, loadVocabBank } from './placement-content';
import { settleUi } from './signin';

/**
 * Helpers para completar el bloque 1 de la evaluación inicial en los e2e de
 * H-107/H-108: perfil → vocabulario (80) → PHaVE (20) → resultado de H-106.
 *
 * El banco se lee en runtime (`content/placement/*.yaml`); no se copian
 * palabras, ítems, opciones ni claves. La pantalla de cada fase se identifica
 * por sus headings y por el campo oculto `itemId` (palabra o PV-xx).
 */

export interface PhaveHeaderCheck {
  id: string;
  verb: string;
  expected: string;
  shown: string;
  hasDisplayVerb: boolean;
}

export interface Block1Outcome {
  /** Scoring esperado del vocabulario con el plan de respuestas usado. */
  expectedVocabulary: ReturnType<typeof scoreVocabulary>;
  /** Aciertos por banda PHaVE con el plan usado (1: 9, 2: 4 → banda inicial 2). */
  phaveCorrectByBand: Record<number, number>;
  /** Encabezados comprobados en la fase phrases (solo si `checkPhaveHeader`). */
  phaveHeaders?: PhaveHeaderCheck[];
}

/** Plan de respuestas de vocabulario: f=0,30 (6 pseudo) y h=0,5 por banda. */
const KNOW_PSEUDOWORDS = 6;
const PHAVE_CORRECT_TARGET: Record<number, number> = { 1: 9, 2: 4 };

/** Fase de palabras (80): 'Yes' a la mitad inicial de cada banda y a 6 pseudo. */
async function answerWords(page: Page): Promise<string[]> {
  const vocabBank = loadVocabBank();
  const pseudowords = new Set(vocabBank.pseudowords.map((word) => word.toLowerCase()));
  const realYes = new Set(
    vocabBank.bands.flatMap((band) =>
      band.words.slice(0, Math.ceil(band.words.length / 2)).map((word) => word.toLowerCase()),
    ),
  );
  const knownWords: string[] = [];
  let pseudoYes = 0;

  for (let index = 0; index < 80; index += 1) {
    await expect(
      page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true }),
    ).toBeVisible();
    const itemId = await currentItemId(page);
    let answer: 'yes' | 'no';
    if (pseudowords.has(itemId.toLowerCase())) {
      answer = pseudoYes < KNOW_PSEUDOWORDS ? 'yes' : 'no';
      if (answer === 'yes') pseudoYes += 1;
    } else {
      answer = realYes.has(itemId.toLowerCase()) ? 'yes' : 'no';
    }
    if (answer === 'yes') knownWords.push(itemId);

    if (index < 79) {
      await answerAndWaitForNext(page, answer, itemId);
    } else {
      await page.locator(`button[name="answer"][value="${answer}"]`).click();
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: 'What does the phrasal verb mean here?',
          exact: true,
        }),
      ).toBeVisible();
    }
  }
  expect(pseudoYes, 'se marcaron 6 pseudopalabras como conocidas').toBe(KNOW_PSEUDOWORDS);
  return knownWords;
}

/** Fase PHaVE (20): 9/10 en banda 1 y 4/10 en banda 2 → banda inicial 2. */
async function answerPhrasalVerbs(
  page: Page,
  options: { checkHeader?: boolean } = {},
): Promise<{ correctByBand: Record<number, number>; headers: PhaveHeaderCheck[] }> {
  await settleUi(page);
  const phaveItems = new Map(loadPhaveBank().map((item) => [item.id, item]));
  const correctSoFar: Record<number, number> = { 1: 0, 2: 0 };
  const headers: PhaveHeaderCheck[] = [];

  for (let index = 0; index < 20; index += 1) {
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'What does the phrasal verb mean here?',
        exact: true,
      }),
    ).toBeVisible();
    const itemId = await currentItemId(page);
    const item = phaveItems.get(itemId);
    if (!item) throw new Error(`Ítem PHaVE desconocido en el DOM: ${itemId}`);
    if (options.checkHeader) {
      // #192: el encabezado debe mostrar la forma completa (`display_verb`) o,
      // si el ítem no tiene partícula extra, el verbo base; nunca claves.
      const shown = (await page.locator('.vocab__verb').innerText())
        .replace(/\s+/g, ' ')
        .trim();
      const expected = item.display_verb ?? item.verb;
      headers.push({
        id: item.id,
        verb: item.verb,
        expected,
        shown,
        hasDisplayVerb: Boolean(item.display_verb),
      });
    }
    const target = PHAVE_CORRECT_TARGET[item.band] ?? 0;
    const soFar = correctSoFar[item.band] ?? 0;
    const pickCorrect = soFar < target;
    const answerIndex = pickCorrect ? item.answer : (item.answer + 1) % item.options.length;
    if (pickCorrect) correctSoFar[item.band] = soFar + 1;

    if (index < 19) {
      await answerAndWaitForNext(page, String(answerIndex), itemId);
    } else {
      await page.locator(`button[name="answer"][value="${answerIndex}"]`).click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
      ).toBeVisible();
    }
  }
  return { correctByBand: correctSoFar, headers };
}

/**
 * Completa vocabulario + PHaVE desde la fase de palabras y deja la pantalla en
 * el resultado de H-106 (`/app/placement/vocab`, h1 "Your starting point").
 * Con `checkPhaveHeader`, verifica el encabezado de cada ítem (#192) contra el
 * YAML en runtime y devuelve lo mostrado en `phaveHeaders`.
 */
export async function completeVocabAndPhave(
  page: Page,
  options: { checkPhaveHeader?: boolean } = {},
): Promise<Block1Outcome> {
  const vocabBank = loadVocabBank();
  const knownWords = await answerWords(page);
  const { correctByBand, headers } = await answerPhrasalVerbs(page, {
    checkHeader: options.checkPhaveHeader,
  });
  const expectedVocabulary = scoreVocabulary(
    { bands: vocabBank.bands, pseudowords: vocabBank.pseudowords },
    knownWords,
  );
  await settleUi(page);
  return {
    expectedVocabulary,
    phaveCorrectByBand: correctByBand,
    ...(options.checkPhaveHeader ? { phaveHeaders: headers } : {}),
  };
}

/**
 * Desde el perfil H-105 (ya cargado): guarda perfil y completa vocabulario +
 * PHaVE. Deja la pantalla en el resultado de H-106.
 */
export async function completeBlock1Vocab(
  page: Page,
  options: { minutes?: number; checkPhaveHeader?: boolean } = {},
): Promise<Block1Outcome> {
  await fillProfileAndContinue(page, { minutes: options.minutes ?? 20 });
  return completeVocabAndPhave(page, { checkPhaveHeader: options.checkPhaveHeader });
}

/**
 * Desde el resultado de H-106 va a `/app` y entra en la etapa 1 por el CTA
 * "Continue block 1" (contrato R1.2: tras H-106 el hub lo ofrece).
 */
export async function openStage1FromResult(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Back to your starting point', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
  ).toBeVisible();
  const continueLink = page.getByRole('link', { name: 'Continue block 1', exact: true });
  await expect(continueLink).toHaveAttribute('href', '/app/placement/stage1');
  await settleUi(page);
  await continueLink.click();
  await expect(page).toHaveURL(/\/app\/placement\/stage1$/);
}
