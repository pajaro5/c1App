import { expect, test } from '@playwright/test';
import {
  cleanupE2eAccounts,
  createInvitedAccount,
  expireVerificationTokens,
  uniqueEmail,
} from './helpers/accounts';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import {
  extractCode,
  extractMagicLink,
  getMessage,
  knownMessageIds,
  listMessagesTo,
  waitForNewMessageTo,
} from './helpers/mailpit';
import {
  EXPIRED_LINK_MESSAGE,
  expectNeutralCheckEmail,
  expectNoGoogleButton,
  gotoSignIn,
  openMagicLink,
  settleUi,
  submitEmailForLink,
} from './helpers/signin';

/**
 * H-004 (CU-01) · Iniciar sesión con enlace mágico y código contra Mailpit.
 *
 * El login siempre se hace con el correo real que llega a Mailpit (RN-60):
 * no hay atajos de sesión. Cada test crea su propia invitación única para no
 * agotar el límite de 5 enlaces por correo y hora (RN-57).
 */
test.describe('H-004 · SignIn con Mailpit', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('correo con invitación: sin Google, mensaje neutral y el enlace mágico crea la sesión', { tag: '@critical' }, async ({
    page,
    browser,
  }) => {
    const email = await createInvitedAccount('learner', 'enlace');
    const known = await knownMessageIds(email);

    await gotoSignIn(page);
    await expectNoGoogleButton(page);
    await submitEmailForLink(page, email);
    await expectNeutralCheckEmail(page, email);

    const summary = await waitForNewMessageTo(email, known);
    const message = await getMessage(summary.ID);
    const origin = new URL(page.url()).origin;
    const link = extractMagicLink(message, origin);

    // Abrir el enlace del correo: sesión activa y entrada del rol. En R1 el
    // learner entra por `/app` (evaluación inicial); antes, H-306 pide aceptar
    // el aviso de privacidad obligatorio (`/consent/privacy`). `/account` sigue
    // siendo accesible para metas y cierre de sesión tras aceptarlo.
    await openMagicLink(page, link);
    await acceptPrivacyNoticeIfRequired(page);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Con sesión, `/` lleva a la entrada del rol (learner → /app).
    await page.goto('/');
    await expect(page).toHaveURL(/\/app$/);

    // Un learner no entra en la consola de administración: la autorización se
    // aplica en el servidor (H-005), no solo ocultando el enlace.
    const forbidden = await page.goto('/admin');
    expect(forbidden?.status()).toBe(403);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Admin', exact: true }),
    ).toHaveCount(0);

    // `/account` sigue disponible para el learner: muestra su correo y permite
    // cerrar sesión (CU-01 *a) → vuelve a SignIn y `/account` ya no es accesible.
    await page.goto('/account');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(email, { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/account');
    await expect(page).toHaveURL(/\/sign-in$/);

    // El enlace es de un solo uso: reabrirlo en otro navegador muestra el aviso
    // de enlace vencido y deja pedir otro (CU-01, 4a).
    const secondContext = await browser.newContext({ baseURL: origin });
    const secondPage = await secondContext.newPage();
    await secondPage.goto(link);
    await expect(secondPage).toHaveURL(/\/sign-in(?:\?|$)/);
    await expect(secondPage.getByRole('alert')).toContainText(EXPIRED_LINK_MESSAGE);
    await expect(secondPage.getByLabel('Email', { exact: true })).toBeVisible();
    await secondContext.close();
  });

  test('correo con invitación: un código erróneo muestra los intentos restantes y el correcto inicia sesión', { tag: '@critical' }, async ({
    page,
  }) => {
    const email = await createInvitedAccount('tutor', 'codigo');
    const known = await knownMessageIds(email);

    await gotoSignIn(page);
    await submitEmailForLink(page, email);
    await expectNeutralCheckEmail(page, email);

    const summary = await waitForNewMessageTo(email, known);
    const code = extractCode(await getMessage(summary.ID));
    const wrongCode = code === '000000' ? '111111' : '000000';
    const codeInput = page.getByLabel('6-digit code', { exact: true });
    await settleUi(page);

    // Primer intento fallido: error anunciado, sigue en check-email y conserva
    // la sesión sin abrir (RN-57: 5 intentos por código).
    await codeInput.fill(wrongCode);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in\/check-email/);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText("That code isn't right");
    await expect(alert).toContainText(/attempts? left/);
    await settleUi(page);

    // El código real del mismo correo sigue siendo válido.
    await codeInput.fill(code);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // Tutor: si el gate de aviso le aplicara, se acepta aquí (no-op si no).
    await acceptPrivacyNoticeIfRequired(page);
    await expect(page).toHaveURL(/\/account$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(email, { exact: true }).first()).toBeVisible();
  });

  test('correo con invitación de admin: el enlace mágico entra en /admin', async ({ page }) => {
    const email = await createInvitedAccount('admin', 'admin');
    const known = await knownMessageIds(email);

    await gotoSignIn(page);
    await submitEmailForLink(page, email);
    await expectNeutralCheckEmail(page, email);

    const summary = await waitForNewMessageTo(email, known);
    const link = extractMagicLink(await getMessage(summary.ID), new URL(page.url()).origin);
    await page.goto(link);
    // H-306: el aviso obligatorio aplica también a admin (`/consent/privacy`).
    await acceptPrivacyNoticeIfRequired(page);

    await expect(page).toHaveURL(/\/admin$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Admin', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(email, { exact: false }).first()).toBeVisible();
  });

  test('enlace vencido: muestra "This link has expired" y deja pedir otro (CU-01, 4a)', async ({
    page,
  }) => {
    const email = await createInvitedAccount('learner', 'vencido');
    const known = await knownMessageIds(email);

    await gotoSignIn(page);
    await submitEmailForLink(page, email);
    await expectNeutralCheckEmail(page, email);
    const summary = await waitForNewMessageTo(email, known);
    const link = extractMagicLink(await getMessage(summary.ID), new URL(page.url()).origin);

    // Simula que pasaron más de 15 minutos desde que se pidió el enlace.
    await expireVerificationTokens(email);

    await page.goto(link);
    await expect(page).toHaveURL(/\/sign-in\?error=expired$/);
    await expect(page.getByRole('alert')).toContainText(EXPIRED_LINK_MESSAGE);

    // Puede pedir otro: el formulario sigue disponible y llega un correo nuevo.
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    const knownBeforeResend = await knownMessageIds(email);
    await submitEmailForLink(page, email);
    await expectNeutralCheckEmail(page, email);
    const resent = await waitForNewMessageTo(email, knownBeforeResend);
    expect(resent.ID).toBeTruthy();
  });

  test('correo sin invitación: mismo mensaje neutral y Mailpit no recibe correo (RN-59)', async ({
    page,
  }) => {
    const email = uniqueEmail('sin-invitacion');

    await gotoSignIn(page);
    await submitEmailForLink(page, email);
    await expectNeutralCheckEmail(page, email);

    // Dar tiempo al envío SMTP: no debe llegar nada a un correo no invitado.
    await page.waitForTimeout(3_000);
    expect(await listMessagesTo(email)).toEqual([]);
  });
});
