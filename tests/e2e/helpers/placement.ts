import { expect, type Page } from '@playwright/test';
import {
  extractMagicLink,
  getMessage,
  knownMessageIds,
  waitForNewMessageTo,
} from './mailpit';
import { loadSelfAssessmentDescriptors } from './placement-content';
import { acceptPrivacyNoticeIfRequired } from './consents';
import {
  expectNeutralCheckEmail,
  gotoSignIn,
  openMagicLink,
  settleUi,
  submitEmailForLink,
} from './signin';

/**
 * Entra con un enlace mágico real leído de Mailpit (sin atajos de sesión) y
 * espera a que la app esté hidratada. El llamador comprueba la landing de su
 * rol: learner → `/app`, tutor → `/account`, admin → `/admin`.
 */
export async function signInWithMagicLink(page: Page, email: string): Promise<void> {
  const known = await knownMessageIds(email);
  await gotoSignIn(page);
  await submitEmailForLink(page, email);
  await expectNeutralCheckEmail(page, email);
  const summary = await waitForNewMessageTo(email, known);
  const link = extractMagicLink(await getMessage(summary.ID), new URL(page.url()).origin);
  await openMagicLink(page, link);
  // En build (e2e offline PR3) la app con SW/sync puede no alcanzar `networkidle`
  // (peticiones periódicas); se acota y se sigue con las esperas explícitas de
  // cada test (URL/heading). En dev se mantiene el margen amplio.
  const idleTimeout = process.env.E2E_OFFLINE_BUILD ? 1_000 : 8_000;
  await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => undefined);
  await settleUi(page);
  // H-306: cuenta sin `privacy_notice` vigente → el gate lleva a
  // `/consent/privacy`; se acepta una vez (la fila `privacy_notice` queda en
  // `identity.consents` y los siguientes logins ya no pasan por el aviso).
  await acceptPrivacyNoticeIfRequired(page);
}

/** Learner nuevo: tras el login entra por `/app` (H-104). */
export async function signInFreshLearner(page: Page, email: string): Promise<void> {
  await signInWithMagicLink(page, email);
  // En frío el dev server compila `/app` + el motor de sync (H-205 PR2): margen
  // amplio para el heading antes de considerarlo un fallo real.
  await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
  await expect(
    page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await settleUi(page);
}

/**
 * Rellena el perfil H-105 como lo haría un aprendiz con ratón/teclado normal:
 * "I don't have a date yet", minutos, "Quite well" (3) en los 10 descriptores y
 * Continue → `/app/placement/vocab`. Los ids de descriptor se leen del YAML.
 */
export async function fillProfileAndContinue(
  page: Page,
  options: { minutes?: number } = {},
): Promise<void> {
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your profile and goals', exact: true }),
  ).toBeVisible();
  await page.getByRole('radio', { name: "I don't have a date yet", exact: true }).check();
  await page.getByLabel('Minutes a day', { exact: true }).fill(String(options.minutes ?? 20));
  for (const descriptor of loadSelfAssessmentDescriptors()) {
    await page.locator(`input[name="${descriptor.id}"][value="3"]`).check();
  }
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/vocab$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true }),
  ).toBeVisible();
  await settleUi(page);
}

/** Id del ítem pendiente actual (palabra o PV-xx) desde el campo oculto del formulario. */
export async function currentItemId(page: Page): Promise<string> {
  const input = page.locator('input[name="itemId"]');
  await expect(input).toHaveValue(/\S/);
  return input.inputValue();
}

/**
 * Responde la palabra/pregunta actual y espera a que el servidor sirva la
 * siguiente (el campo oculto `itemId` cambia). No vale para el último ítem de
 * una fase: allí el llamador espera el heading de la fase siguiente.
 */
export async function answerAndWaitForNext(
  page: Page,
  answer: string,
  previousItemId: string,
): Promise<void> {
  // En frío (dev compilando la ruta) el primer click puede caer antes de que
  // Svelte hidrate: el formulario hace submit nativo y recarga la misma URL con
  // el mismo ítem. Se espera a que la página esté asentada (networkidle) y, si
  // aun así el click no avanza, se reintenta con la página ya hidratada.
  const clickAndWait = async (): Promise<void> => {
    await page.locator(`button[name="answer"][value="${answer}"]`).click();
    await expect(page.locator('input[name="itemId"]')).not.toHaveValue(previousItemId, {
      timeout: 8_000,
    });
  };
  // En build la app con SW/sync puede no llegar a `networkidle`; el margen es
  // corto (la página ya está hidratada al venir del paso anterior) y la espera
  // real es el cambio de `itemId` en `clickAndWait`.
  const idleTimeout = process.env.E2E_OFFLINE_BUILD ? 400 : 15_000;
  await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => undefined);
  await settleUi(page);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await clickAndWait();
      await settleUi(page);
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => undefined);
      await page.waitForTimeout(250);
      await settleUi(page);
    }
  }
}
