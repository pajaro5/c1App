import { expect, test } from '@playwright/test';
import { expectNoAxeViolations, expectNoHorizontalScrollAt320 } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import { extractCode, getMessage, knownMessageIds, waitForNewMessageTo } from './helpers/mailpit';
import {
  expectNeutralCheckEmail,
  gotoSignIn,
  settleUi,
  tabUntilFocused,
} from './helpers/signin';

/**
 * H-004 · SignIn accesible (docs/ux/design-system.md §5): axe sin violaciones,
 * solo con teclado, sin scroll horizontal a 320 px, foco visible y objetivos
 * táctiles de 44 px.
 */
test.describe('H-004 · accesibilidad de SignIn y check-email', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('SignIn: axe WCAG 2.2 AA, reflow a 320 px, skip link y foco visible', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoSignIn(page);
    await page.evaluate(() => document.fonts.ready);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expectNoAxeViolations(page, '/sign-in');
    await expectNoHorizontalScrollAt320(page, '/sign-in');

    // Objetivos táctiles ≥ 44 px (design-system §5.2).
    const emailBox = await page.getByLabel('Email', { exact: true }).boundingBox();
    const submitBox = await page
      .getByRole('button', { name: 'Email me a sign-in link', exact: true })
      .boundingBox();
    expect(emailBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(submitBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Primer Tab: skip link; Enter mueve el foco al contenido principal.
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Skip to main content');
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();

    // Teclado hasta el campo Email: el foco es visible (outline ≥ 2 px).
    await page.keyboard.press('Tab');
    const emailInput = page.locator('#email');
    await expect(emailInput).toBeFocused();
    const focusRing = await emailInput.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusRing.outlineStyle).not.toBe('none');
    expect(Number.parseFloat(focusRing.outlineWidth)).toBeGreaterThanOrEqual(2);
  });

  test('check-email: axe, reflow a 320 px y flujo completo solo con teclado hasta /account', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // Tutor: su entrada tras el login es `/account` también en R1 (el learner
    // entra por `/app`); el flujo de teclado de SignIn/check-email es el mismo.
    const email = await createInvitedAccount('tutor', 'teclado');
    const known = await knownMessageIds(email);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoSignIn(page);
    await page.evaluate(() => document.fonts.ready);

    // SignIn solo con teclado: skip link → main → Email → botón → Enter.
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Skip to main content');
    await page.keyboard.press('Enter');
    await tabUntilFocused(page, '#email');
    await page.keyboard.type(email);
    await tabUntilFocused(page, 'text:Email me a sign-in link');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/sign-in\/check-email/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Check your email', exact: true }),
    ).toBeVisible();
    await expectNeutralCheckEmail(page, email);

    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/sign-in/check-email');
    await expectNoHorizontalScrollAt320(page, '/sign-in/check-email');

    const summary = await waitForNewMessageTo(email, known);
    const code = extractCode(await getMessage(summary.ID));
    await settleUi(page);

    // check-email solo con teclado: skip link → main → código → Sign in → Enter.
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Skip to main content');
    await page.keyboard.press('Enter');
    await tabUntilFocused(page, '#code');
    await page.keyboard.type(code);
    await tabUntilFocused(page, 'text:Sign in');
    await page.keyboard.press('Enter');
    // H-306: el tutor también pasa por el aviso obligatorio (`/consent/privacy`)
    // antes de `/account`; el teclado de SignIn/check-email ya está ejercitado.
    await acceptPrivacyNoticeIfRequired(page);
    await expect(page).toHaveURL(/\/account$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(email, { exact: true }).first()).toBeVisible();
  });
});
