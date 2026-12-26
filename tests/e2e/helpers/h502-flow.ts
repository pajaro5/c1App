import 'dotenv/config';
import { expect, type Page } from '@playwright/test';
import { cleanupE2eAccounts } from './accounts';
import { completeBlock1AndStage1, ready } from './h402-flow';
import {
  seedFramesForGenre,
  seedPreviousSkips,
  setPlanGenre,
  type H502Seeded,
  type H502SkipSeed,
} from './h502-db';

/**
 * Helpers H-502 · preludio de `/app/writing/plan`: learner con bloque 1
 * (H-107/H-108: plan vigente) → género del plan (`writing_genre`) → repertorio
 * de marcos C-07 sembrado (`recognized`/`produced_cued`, 6 elegibles + no
 * elegibles/estados excluidos). Sin LLM; los marcos no se copian a tests/README.
 */

export interface H502Prelude {
  seeded: H502Seeded;
}

export const WRITING_PLAN = '/app/writing/plan';

/**
 * Completa bloque 1 + etapa 1 (H-107/H-108, plan vigente), fija el género del
 * plan, siembra el repertorio y abre `/app/writing/plan`.
 */
export async function openWritingPlan(
  page: Page,
  email: string,
  genre: 'essay' | 'email_letter',
): Promise<H502Prelude> {
  await completeBlock1AndStage1(page, email, 'easy');
  let updated = await setPlanGenre(email, genre);
  if (updated === 0) {
    // H-108 crea/asegura el plan provisional; si el hub aún no lo tenía.
    await page.goto('/app/placement/result');
    await ready(page);
    updated = await setPlanGenre(email, genre);
  }
  expect(updated, 'plan vigente con writing_genre actualizado').toBeGreaterThan(0);
  const seeded = await seedFramesForGenre(email, genre);
  await page.goto(WRITING_PLAN);
  await ready(page);
  await expect(page.locator('#writing-plan')).toHaveAttribute('data-state', /^(plan|saved)$/);
  return { seeded };
}

/** Siembra las dos semanas anteriores con saltos (racha 1/2). */
export async function seedSkips(email: string, genre: 'essay' | 'email_letter'): Promise<H502SkipSeed> {
  return await seedPreviousSkips(email, genre);
}

export async function cleanupH502Accounts(): Promise<void> {
  await cleanupE2eAccounts().catch(() => undefined);
}

/** Espera a que la UI de H-502 esté lista (red + microtareas). */
export async function waitPlan(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(150);
}
