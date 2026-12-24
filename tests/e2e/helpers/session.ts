import { expect, type Page } from '@playwright/test';
import { completeBlock1Vocab, openStage1FromResult } from './block1';
import { signInFreshLearner } from './placement';
import { STAGE1_PLANS, answerStage1 } from './stage1';
import { settleUi } from './signin';

/**
 * Helpers de H-204 (sesión diaria) sobre el flujo real ya existente:
 * perfil → vocabulario → PHaVE → etapa 1 → PlacementResult → Today.
 *
 * Reutiliza los helpers de H-104..H-108; no copia ítems ni claves.
 */

export interface Block1ToTodayResult {
  vocabularyRange: { lo: number; hi: number };
  /** Encabezados PHaVE comprobados (si se pidió `checkPhaveHeader`). */
  phaveHeaders?: Array<{
    id: string;
    verb: string;
    expected: string;
    shown: string;
    hasDisplayVerb: boolean;
  }>;
}

/**
 * Learner nuevo: completa el bloque 1 con el plan de respuestas estándar
 * (T=20 → 10 nuevos/día; PHaVE 9/10 y 4/10 → banda 2; etapa 1 8/12 → hard) y
 * termina en `/app/today` (Today hub de H-204, con las tareas guiadas H-108).
 */
export async function completeBlock1ToToday(
  page: Page,
  email: string,
  options: { minutes?: number; checkPhaveHeader?: boolean } = {},
): Promise<Block1ToTodayResult> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signInFreshLearner(page, email);
  await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/profile$/);
  const block1 = await completeBlock1Vocab(page, {
    minutes: options.minutes ?? 20,
    checkPhaveHeader: options.checkPhaveHeader,
  });
  await openStage1FromResult(page);
  await answerStage1(page, STAGE1_PLANS.hard);
  await expect(page).toHaveURL(/\/app\/placement\/result$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
  ).toBeVisible();
  await settleUi(page);
  // H-108: CTA del resultado a Today.
  const startPlan = page.getByRole('link', { name: 'Start my plan', exact: true });
  await expect(startPlan).toBeVisible();
  await startPlan.click();
  await expect(page).toHaveURL(/\/app\/today$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Today', exact: true })).toBeVisible();
  await settleUi(page);
  return {
    vocabularyRange: block1.expectedVocabulary.range,
    ...(block1.phaveHeaders ? { phaveHeaders: block1.phaveHeaders } : {}),
  };
}
