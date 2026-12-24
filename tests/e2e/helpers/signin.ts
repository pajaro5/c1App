import { expect, type Page } from '@playwright/test';

/** Copy de `src/lib/i18n/en.json` que fija el contrato de SignIn (CU-01, RN-59). */
export const NEUTRAL_MESSAGE =
  "If this email has an invitation or an account, we've sent you a sign-in link.";
export const EXPIRED_LINK_MESSAGE =
  'This link has expired. Enter your email to get a new one.';

/** Espera a dos frames: deja que Svelte monte adjuntos (`{@attach}`) y efectos. */
export async function settleUi(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/**
 * Abre `/sign-in` y espera a que la página esté hidratada antes de teclear o
 * pulsar (en dev, el HTML SSR aparece antes de que Svelte monte los
 * formularios; interactuar en esa ventana pierde lo tecleado o hace un POST
 * nativo). `networkidle` espera a que carguen los módulos del cliente.
 */
export async function gotoSignIn(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sign in', exact: true }),
  ).toBeVisible();
  // Acotado: en build (e2e offline PR3) con SW/sync puede no llegar `networkidle`.
  const idleTimeout = process.env.E2E_OFFLINE_BUILD ? 1_000 : 8_000;
  await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => undefined);
  await settleUi(page);
}

/** Rellena el correo y envía el formulario; espera a `/sign-in/check-email`. */
export async function submitEmailForLink(page: Page, email: string): Promise<void> {
  // Puede llamarse sobre un `/sign-in` recién cargado (p. ej. tras un enlace
  // vencido): espera a la hidratación para no teclear sobre el HTML SSR.
  const idleTimeout = process.env.E2E_OFFLINE_BUILD ? 1_000 : 8_000;
  await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => undefined);
  await settleUi(page);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\/check-email/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Check your email', exact: true }),
  ).toBeVisible();
  await settleUi(page);
}

/**
 * Comprueba el estado neutral de check-email: mismo mensaje exista o no
 * invitación/cuenta (RN-59), con el correo pendiente en la pantalla.
 */
export async function expectNeutralCheckEmail(page: Page, email: string): Promise<void> {
  // H-205: los banners globales de la PWA (`#pwa-update`, `#network-status`,
  // `#ios-install-notice`, role=status) van fuera de `main`; el estado de
  // check-email se busca dentro de `main` para no confundirlo con el banner de
  // "Update ready · Restart" cuando hay un SW esperando.
  await expect(page.locator('main').getByRole('status').first()).toContainText(NEUTRAL_MESSAGE);
  await expect(page.getByText(`Check the inbox for ${email}.`)).toBeVisible();
}

/**
 * Abre el enlace mágico del correo (camino de éxito). El callback de Auth.js
 * encadena redirects (callback → /auth/complete → landing) y Chromium puede
 * marcar la navegación inicial como abortada (ERR_ABORTED) cuando la siguiente
 * ya está en curso; `page.url()` puede estar en cualquier punto de la cadena
 * (incluso ya en la landing). Se ignora ese abort y se espera a salir de
 * `/auth/*`; cualquier otro error se propaga.
 */
export async function openMagicLink(page: Page, link: string): Promise<void> {
  const gotoMagic = async (): Promise<void> => {
    try {
      await page.goto(link);
    } catch (error) {
      // Chromium puede abortar la navegación inicial cuando el callback ya
      // encadena el siguiente redirect (o cuando el submit del formulario aún
      // está navegando a check-email).
      const aborted =
        error instanceof Error && /ERR_ABORTED|interrupted|Navigation failed/i.test(error.message);
      if (!aborted) throw error;
    }
  };
  await gotoMagic();
  const pathname = (): string => new URL(page.url()).pathname;
  // Si el `goto` se abortó porque el formulario aún navegaba a check-email, el
  // enlace no llegó a consumirse: se reintenta ya con la página asentada.
  if (/^\/sign-in(?:\/|$)/.test(pathname())) {
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    await gotoMagic();
  }
  await expect.poll(pathname, { timeout: 15_000 }).not.toMatch(/^\/auth\//);
  await expect.poll(pathname, { timeout: 15_000 }).not.toMatch(/^\/sign-in(?:\/|$)/);
}

/** El botón de Google no debe existir en local (sin AUTH_GOOGLE_ID/SECRET, ADR-037). */
export async function expectNoGoogleButton(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
}

/**
 * Pulsa Tab hasta que el foco esté en el elemento que cumple `predicate`
 * (evaluado en el navegador). Sirve para los tests de teclado sin depender del
 * orden exacto de todos los controles.
 */
export async function tabUntilFocused(
  page: Page,
  predicate: string,
  maxPresses = 12,
): Promise<void> {
  for (let index = 0; index < maxPresses; index += 1) {
    await page.keyboard.press('Tab');
    const matched = await page.evaluate((expression) => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return false;
      // `expression` es un selector CSS o un texto exacto precedido de 'text:'.
      if (expression.startsWith('text:')) {
        return active.textContent?.trim() === expression.slice(5);
      }
      return active.matches(expression);
    }, predicate);
    if (matched) return;
  }
  throw new Error(`El foco no llegó a "${predicate}" tras ${maxPresses} Tab.`);
}
