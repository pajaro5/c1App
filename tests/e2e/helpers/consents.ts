import { expect, type Page } from '@playwright/test';
import { settleUi } from './signin';

/**
 * Helpers H-306 para el **gate de aviso de privacidad** (`/consent/privacy`).
 *
 * - `isPrivacyConsentPath`: true si la página está en `/consent/privacy`.
 * - `acceptPrivacyNoticeIfRequired`: tras un login (o al visitar una ruta de la
 *   app) el gate puede llevar a `/consent/privacy`; marca `#privacy-accept` y
 *   pulsa `#privacy-accept-submit`, y espera a salir de la pantalla (learner →
 *   `/app`, admin → `/admin`). Si la cuenta ya tiene el aviso vigente aceptado,
 *   no hace nada. El aviso es de toda cuenta autenticada (learner y admin); la
 *   versión aceptada queda en `identity.consents` (`privacy_notice`).
 *
 * No se copia el texto del aviso ni la versión aquí: los tests leen la versión
 * de la BD y comprueban enlace legal/estados.
 */
export function isPrivacyConsentPath(page: Page): boolean {
  return new URL(page.url()).pathname === '/consent/privacy';
}

export async function acceptPrivacyNoticeIfRequired(page: Page): Promise<boolean> {
  // Si se llama justo tras un submit de SignIn/check-email, la navegación aún
  // puede estar en curso: primero se espera a salir de `/sign-in*`/`/auth/*`
  // (el enlace mágico y el código aterrizan en `/consent/privacy` o en la
  // landing del rol). Sin esto el helper veía `/sign-in/check-email`, no
  // detectaba el gate y el test esperaba `/account` mientras la URL era ya
  // `/consent/privacy`.
  if (/^\/(auth|sign-in)(\/|$)/.test(new URL(page.url()).pathname)) {
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
      .not.toMatch(/^\/(auth|sign-in)(\/|$)/);
  }
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  if (!isPrivacyConsentPath(page)) return false;
  await expect(page.locator('#privacy-consent')).toBeVisible({ timeout: 20_000 });
  const checkbox = page.locator('#privacy-accept');
  if ((await checkbox.count()) > 0 && !(await checkbox.isChecked())) {
    await checkbox.check();
  }
  await page.locator('#privacy-accept-submit').click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 25_000 })
    .not.toBe('/consent/privacy');
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  return true;
}

/**
 * Abre `/consent/privacy` directamente (p. ej. para probar el aviso sin pasar
 * por una ruta gated). Quien llama decide si ya está aceptado.
 */
export async function gotoPrivacyConsent(page: Page): Promise<void> {
  await page.goto('/consent/privacy');
  await settleUi(page);
}
