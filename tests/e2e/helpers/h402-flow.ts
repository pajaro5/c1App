import { expect, type Page } from '@playwright/test';
import { completeBlock1Vocab, openStage1FromResult } from './block1';
import { acceptPrivacyNoticeIfRequired } from './consents';
import { signInFreshLearner } from './placement';
import { settleUi } from './signin';
import { STAGE1_PLANS, answerStage1 } from './stage1';

/**
 * H-402 · preludio real del e2e de PlacementWriting: bloque 1 (perfil/vocab/
 * PHaVE/etapa 1 de H-107) → hub → Stage 2 (C-02 partes 1–5) → Listening
 * (LX1/LX3) → review → hub `Continue to Block 3` → `/app/placement/writing`.
 *
 * Reutiliza los helpers de H-107/H-401 y los mismos IDs de UI; no copia ítems
 * ni claves (rellena desde el DOM: `[data-item-id]`, radios, inputs). El
 * preludio es largo a propósito: H-402 exige bloque 2 completado y el hub de
 * H-401 es quien enlaza Writing.
 */

export type Stage1Route = 'easy' | 'hard';

export async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(120);
}

/** Bloque 1 + etapa 1 (H-107) y deja `/app` (hub H-401, bloque 1 Done). */
export async function completeBlock1AndStage1(
  page: Page,
  email: string,
  route: Stage1Route,
): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signInFreshLearner(page, email);
  await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/profile$/);
  await completeBlock1Vocab(page, { minutes: 20 });
  await openStage1FromResult(page);
  await answerStage1(page, STAGE1_PLANS[route]);
  await expect(page).toHaveURL(/\/app\/placement\/result$/);
  await ready(page);
  await page.goto('/app');
  await ready(page);
}

export async function expectBlock2Cta(
  page: Page,
  expected: { label: string; href: string },
): Promise<void> {
  const cta = page.locator('#placement-block2-cta');
  await expect(cta).toBeVisible();
  await expect(cta).toHaveAttribute('data-block', 'block2');
  await expect(cta).toHaveText(expected.label);
  await expect(cta).toHaveAttribute('href', expected.href);
}

export async function startBlock2(page: Page): Promise<void> {
  await expectBlock2Cta(page, { label: 'Start Block 2', href: '/app/placement/stage2' });
  await page.locator('#placement-block2-cta').click();
  await expect(page).toHaveURL(/\/app\/placement\/stage2$/);
  await ready(page);
  await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', '1');
}

/** Responde la parte actual de Stage 2 desde el DOM (choice: 1.ª opción; open: texto). */
export async function answerStage2Part(page: Page): Promise<void> {
  const part = Number(await page.locator('#placement-stage2').getAttribute('data-part'));
  const fieldsets = page.locator('#stage2-form fieldset[data-item-id]');
  const count = await fieldsets.count();
  for (let index = 0; index < count; index += 1) {
    const fieldset = fieldsets.nth(index);
    const type = await fieldset.getAttribute('data-item-type');
    if (type === 'choice') {
      await fieldset.locator('input[type="radio"]').first().check();
    } else {
      await fieldset
        .locator('textarea, input:not([type="radio"]):not([type="hidden"])')
        .first()
        .fill(part === 4 ? 'qa test words' : 'qa');
    }
  }
}

export async function saveStage2(page: Page, expected: number | 'listening'): Promise<void> {
  await page.locator('#stage2-save').click();
  if (expected === 'listening') {
    await expect(page).toHaveURL(/\/app\/placement\/listening$/);
  } else {
    await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', String(expected));
  }
  await ready(page);
}

/** Responde todas las preguntas del extracto actual (radio `name="option"`). */
export async function answerListening(page: Page): Promise<void> {
  const questions = page.locator('#placement-listening fieldset[data-item-id]');
  const count = await questions.count();
  expect(count, 'preguntas del extracto').toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const responsePromise = page.waitForResponse(
      (response) => response.url().includes('?/answer') && response.request().method() === 'POST',
    );
    await questions.nth(index).locator('input[type="radio"]').first().check();
    const response = await responsePromise;
    expect(response.status(), '?/answer autosave').toBe(200);
  }
  await page.waitForTimeout(120);
}

export async function submitListening(page: Page, expected: 'LX3' | 'review'): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes('?/submit') && response.request().method() === 'POST',
  );
  await page.locator('#listening-submit').click();
  const response = await responsePromise;
  expect([200, 303], '?/submit').toContain(response.status());
  if (expected === 'LX3') {
    await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX3');
  } else {
    await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
    await expect(page.locator('#placement-review')).toBeVisible();
  }
  await ready(page);
}

/**
 * Completa bloque 1 + etapa 1 + Stage 2 + Listening (LX1/LX3, sin reproducir
 * audio: el preludio solo necesita entregar; H-401 cubre plays/offline) y deja
 * la pantalla en el hub `/app` con bloque 2 completed.
 */
export async function completeBlock1AndBlock2ToHub(
  page: Page,
  email: string,
  route: Stage1Route = 'hard',
): Promise<void> {
  await completeBlock1AndStage1(page, email, route);
  await startBlock2(page);
  for (let part = 1; part <= 5; part += 1) {
    await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', String(part));
    await answerStage2Part(page);
    if (part < 5) await saveStage2(page, part + 1);
    else await saveStage2(page, 'listening');
  }
  await expect(page).toHaveURL(/\/app\/placement\/listening$/);
  await answerListening(page);
  await submitListening(page, 'LX3');
  await answerListening(page);
  await submitListening(page, 'review');
  await page.goto('/app');
  await ready(page);
}

/** Hub (bloque 2 completed) → `#placement-block3-cta` Continue to Block 3 → Writing. */
export async function continueFromHubToWriting(page: Page): Promise<void> {
  const cta = page.locator('#placement-block3-cta');
  await expect(cta, 'CTA bloque 3 en el hub').toBeVisible();
  await expect(cta).toHaveAttribute('data-block', 'block3');
  await expect(cta).toHaveText('Continue to Block 3');
  await expect(cta).toHaveAttribute('href', '/app/placement/writing');
  await cta.click();
  await expect(page).toHaveURL(/\/app\/placement\/writing$/);
  await ready(page);
  await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'writing');
}

/** Acepta `llm_transfer` por el flujo real (`/consent/llm` → "I agree"). */
export async function grantLlmTransfer(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  // H-316: en BD de test el aviso de privacidad puede saltar al pedir el
  // consentimiento; se acepta una vez y se vuelve a `/consent/llm`.
  if ((await page.locator('#privacy-consent').count()) > 0) {
    await acceptPrivacyNoticeIfRequired(page);
    await page.goto('/consent/llm');
    await ready(page);
  }
  await expect(page.locator('#llm-consent')).toBeVisible();
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}
