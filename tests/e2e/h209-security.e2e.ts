import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import {
  securityAuditForEmail,
  sessionCountForEmail,
  setStudentDisplayName,
} from './helpers/security-db';
import { settleUi } from './helpers/signin';

/**
 * H-209 · Seguridad: "Sign out everywhere" en `/account` y CSP/inyección.
 *
 * - **Sign out everywhere** (learner, dos dispositivos/contextos): la sección
 *   `#security[data-security="true"]` tiene trigger + confirmación inline
 *   (`#signout-all-confirm[role="group"]`), foco al confirmar, Escape/Cancel
 *   vuelven al trigger sin revocar; el trigger no envía nada. Confirmar
 *   (`?/signout-all`) cierra la sesión actual y revoca las 2 sesiones del
 *   usuario: `identity.sessions` = 0, auditoría `identity.sessions_revoked`
 *   (1 fila `{count:2, reason:'sign_out_all'}`) y `identity.session_revoked` (2),
 *   sin email/PII en `details`. El otro dispositivo acaba en `/sign-in` y su
 *   cookie vieja recibe 401 `session_revoked`. El "Sign out" normal sigue.
 * - **Roles**: tutor y admin también tienen Security y pueden confirmar
 *   (count 1); anónimo → `/sign-in` sin sección; el sign out normal no revoca
 *   todas las sesiones.
 * - **CSP/inyección**: `display_name` del learner con
 *   `<script>window.__xss=1</script><img src=x onerror="window.__xss=2">`
 *   se pinta literal en `/app` ("Welcome, …"), no crea `<script>`/`<img>`/
 *   `[onerror]`, `window.__xss` sigue `undefined`; CSP de `/app` y `/account`
 *   con nonce + `frame-ancestors 'none'`. axe/320–1920 en Account con la
 *   confirmación abierta y reflow de `/app` con el nombre largo.
 *
 * Sin ítems ni claves: el texto inyectado es un payload sintético de QA; las
 * cuentas e2e se limpian en `afterAll`.
 */

function origin(): string {
  return (
    test.info().project.use.baseURL ??
    process.env.E2E_BASE_URL ??
    'http://localhost:5173'
  ).replace(/\/+$/, '');
}

async function sessionCookie(context: BrowserContext): Promise<{ name: string; value: string }> {
  const cookies = await context.cookies();
  const cookie = cookies.find((candidate) => candidate.name.endsWith('authjs.session-token'));
  if (!cookie) throw new Error('Sin cookie de sesión de Auth.js');
  return { name: cookie.name, value: cookie.value };
}

function cookieHeader(cookie: { name: string; value: string }): Record<string, string> {
  return { cookie: `${cookie.name}=${cookie.value}` };
}

async function openAccount(page: Page): Promise<void> {
  await page.goto('/account');
  // En frío el dev server compila `/account`; se espera a que la página esté
  // asentada (networkidle) para no pulsar antes de que Svelte hidrate.
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await settleUi(page);
  await expect(page.locator('section#security')).toBeVisible();
}

/**
 * Pulsa `#signout-all-trigger` y espera la confirmación inline. Si el primer
 * click cae antes de que el botón esté hidratado (type="button" no hace nada),
 * se reintenta con la página ya asentada; nunca confirma.
 */
async function clickTrigger(page: Page): Promise<void> {
  const trigger = page.locator('#signout-all-trigger');
  const confirm = page.locator('#signout-all-confirm');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await settleUi(page);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await trigger.click();
    try {
      await expect(confirm).toBeVisible({ timeout: 2_500 });
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.waitForTimeout(150);
      await settleUi(page);
    }
  }
}

test.afterAll(async () => {
  await cleanupE2eAccounts();
});

test.describe('H-209 · Security', () => {
  test('Sign out everywhere (learner, dos dispositivos): confirmación/foco/Escape/Cancel, revoca ambas sesiones, auditoría sin PII, cookie vieja 401 y axe 320–1920', async ({
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const base = origin();
    const email = await createInvitedAccount('learner', 'h209-learner');
    const contextA = await browser.newContext({ baseURL: base });
    const pageA = await contextA.newPage();
    const contextB = await browser.newContext({ baseURL: base });
    const pageB = await contextB.newPage();
    await signInWithMagicLink(pageA, email);
    await expect(pageA).toHaveURL(/\/app$/);
    await signInWithMagicLink(pageB, email);
    await expect(pageB).toHaveURL(/\/app$/);
    expect(await sessionCountForEmail(email), 'dos dispositivos → 2 sesiones').toBe(2);
    const cookieB = await sessionCookie(contextB);

    await openAccount(pageA);
    const security = pageA.locator('section#security');
    await expect(security).toHaveAttribute('data-security', 'true');
    await expect(security).toHaveAttribute('aria-labelledby', 'security-title');
    await expect(pageA.locator('#security-title')).toHaveText('Security');
    await expect(pageA.locator('#security-intro')).toHaveText(
      "Sign out on every device where you're signed in, including this one.",
    );
    const trigger = pageA.locator('#signout-all-trigger');
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveText('Sign out everywhere');
    await expect(trigger).toHaveAttribute('aria-describedby', 'security-intro');
    await expect(pageA.locator('#signout-all-confirm')).toHaveCount(0);
    // El sign out normal de arriba se conserva.
    await expect(
      pageA.locator('form.account__signout').getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();

    // Trigger: no envía nada; abre la confirmación inline con foco en confirmar.
    await clickTrigger(pageA);
    const confirm = pageA.locator('#signout-all-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm).toHaveAttribute('role', 'group');
    await expect(pageA.locator('#signout-all-confirm-title')).toHaveText('Sign out on every device?');
    await expect(pageA.locator('#signout-all-confirm-text')).toHaveText(
      "This signs you out on every device, including this one. You'll need a new sign-in link to come back in.",
    );
    await expect(pageA.locator('#signout-all-submit')).toHaveText('Yes, sign out everywhere');
    await expect(pageA.locator('#signout-all-submit')).toBeFocused();
    await expect(pageA.locator('#signout-all-cancel')).toHaveText('Cancel');
    await expect(trigger).toHaveCount(0);
    expect(await sessionCountForEmail(email), 'el trigger no revoca').toBe(2);
    expect(await securityAuditForEmail(email), 'el trigger no audita revocación').toEqual([]);

    // Escape: cierra y devuelve el foco al trigger, sin revocar.
    await pageA.keyboard.press('Escape');
    await expect(trigger).toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(confirm).toHaveCount(0);
    expect(await sessionCountForEmail(email), 'Escape no revoca').toBe(2);
    expect(await securityAuditForEmail(email)).toEqual([]);

    // Cancel: cierra y devuelve el foco al trigger, sin revocar.
    await clickTrigger(pageA);
    await expect(confirm).toBeVisible();
    await pageA.locator('#signout-all-cancel').click();
    await expect(trigger).toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(confirm).toHaveCount(0);
    expect(await sessionCountForEmail(email), 'Cancel no revoca').toBe(2);
    expect(await securityAuditForEmail(email)).toEqual([]);

    // Responsive/axe de Account con la confirmación abierta.
    await clickTrigger(pageA);
    await expect(confirm).toBeVisible();
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(pageA, width);
      await expectNoHorizontalOverflow(pageA, width, 'Account con confirmación de sign out');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(pageA, `Account confirmación sign out @${width}`);
      }
    }
    await setViewport(pageA, 1280);

    // Confirmar: cierra la sesión actual y revoca todas (2).
    await pageA.locator('#signout-all-submit').click();
    await expect(pageA).toHaveURL(/\/sign-in/, { timeout: 20_000 });
    await settleUi(pageA);
    await expect(pageA.locator('#security')).toHaveCount(0);
    expect(await sessionCountForEmail(email), 'ambas sesiones revocadas').toBe(0);

    const audit = await securityAuditForEmail(email);
    const revokedAll = audit.filter((row) => row.action === 'identity.sessions_revoked');
    expect(revokedAll, '1 fila identity.sessions_revoked').toHaveLength(1);
    expect(revokedAll[0]?.details, 'details count/reason').toMatchObject({
      count: 2,
      reason: 'sign_out_all',
    });
    const revokedOne = audit.filter((row) => row.action === 'identity.session_revoked');
    expect(revokedOne, 'una fila identity.session_revoked por sesión').toHaveLength(2);
    const auditJson = JSON.stringify(audit);
    expect(auditJson, 'auditoría sin email').not.toContain(email);
    expect(auditJson, 'auditoría sin PII').not.toMatch(/@example\.test|h209-learner/i);
    expect(revokedAll[0]?.actorId, 'actor = el propio usuario').toBe(revokedAll[0]?.subjectId);

    // El otro dispositivo ya no tiene sesión; su cookie vieja → 401 revoked.
    await pageB.goto('/account');
    await expect(pageB).toHaveURL(/\/sign-in/);
    await pageB.goto('/app');
    await expect(pageB).toHaveURL(/\/sign-in/);
    const oldCookie = await request.get('/api/v1/notifications', {
      headers: cookieHeader(cookieB),
    });
    expect(oldCookie.status(), 'cookie vieja → 401').toBe(401);
    expect(oldCookie.headers()['content-type'] ?? '', 'problem+json').toContain(
      'application/problem+json',
    );
    expect(await oldCookie.json(), 'código session_revoked').toMatchObject({
      status: 401,
      code: 'session_revoked',
    });
    expect(await sessionCountForEmail(email), 'sigue sin sesiones').toBe(0);

    await contextA.close();
    await contextB.close();
  });

  test('roles: tutor y admin tienen Security y pueden confirmar; anónimo → sign-in; el sign out normal no revoca todas', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const base = origin();

    for (const role of ['tutor', 'admin'] as const) {
      const email = await createInvitedAccount(role, `h209-${role}`);
      const context = await browser.newContext({ baseURL: base });
      const page = await context.newPage();
      await signInWithMagicLink(page, email);
      await openAccount(page);
      await expect(page.locator('#security-title'), `${role}: Security`).toHaveText('Security');
      await expect(page.locator('#signout-all-trigger')).toBeVisible();
      await expect(page.locator('#signout-all-confirm')).toHaveCount(0);
      await clickTrigger(page);
      await expect(page.locator('#signout-all-confirm')).toBeVisible();
      await expect(page.locator('#signout-all-submit')).toBeFocused();
      await page.locator('#signout-all-submit').click();
      await expect(page).toHaveURL(/\/sign-in/, { timeout: 20_000 });
      expect(await sessionCountForEmail(email), `${role}: sin sesiones`).toBe(0);
      const audit = await securityAuditForEmail(email);
      const revokedAll = audit.filter((row) => row.action === 'identity.sessions_revoked');
      expect(revokedAll, `${role}: 1 fila sessions_revoked`).toHaveLength(1);
      expect(revokedAll[0]?.details, `${role}: count 1`).toMatchObject({
        count: 1,
        reason: 'sign_out_all',
      });
      expect(
        audit.filter((row) => row.action === 'identity.session_revoked'),
        `${role}: 1 session_revoked`,
      ).toHaveLength(1);
      await context.close();
    }

    // Anónimo: /account → /sign-in, sin sección Security.
    const anonContext = await browser.newContext({ baseURL: base });
    const anon = await anonContext.newPage();
    await anon.goto('/account');
    await expect(anon).toHaveURL(/\/sign-in/);
    await expect(anon.locator('#security')).toHaveCount(0);
    await expect(anon.locator('#signout-all-trigger')).toHaveCount(0);
    await anonContext.close();

    // Sign out normal (form.account__signout): cierra la sesión actual, no "todas".
    const email = await createInvitedAccount('learner', 'h209-signout');
    const context = await browser.newContext({ baseURL: base });
    const page = await context.newPage();
    await signInWithMagicLink(page, email);
    await openAccount(page);
    await page
      .locator('form.account__signout')
      .getByRole('button', { name: 'Sign out', exact: true })
      .click();
    await expect(page).toHaveURL(/\/sign-in/, { timeout: 20_000 });
    expect(await sessionCountForEmail(email), 'sesión normal cerrada').toBe(0);
    const audit = await securityAuditForEmail(email);
    expect(
      audit.filter((row) => row.action === 'identity.sessions_revoked'),
      'sign out normal no usa sessions_revoked',
    ).toHaveLength(0);
    expect(
      audit.filter((row) => row.action === 'identity.session_revoked'),
      'sign out normal revoca solo su sesión',
    ).toHaveLength(1);
    await context.close();
  });

  test('inyección en texto del estudiante (display_name): literal, no ejecuta ni crea script/img; CSP nonce + frame-ancestors en /app y /account; reflow 320–1920', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const payload = '<script>window.__xss=1</script><img src=x onerror="window.__xss=2">';
    const email = await createInvitedAccount('learner', 'h209-xss');
    // La fila `identity.users` nace en el primer login (RN-56): primero se
    // entra y después se cambia el display_name; se recarga `/app` para que el
    // load lea el nombre nuevo.
    await signInWithMagicLink(page, email);
    await expect(page).toHaveURL(/\/app$/);
    await setStudentDisplayName(email, payload);
    await page.goto('/app');
    await settleUi(page);

    // El nombre se pinta como texto literal; nada se ejecuta ni se convierte en nodos.
    const welcome = page.locator('.start__welcome');
    await expect(welcome).toBeVisible();
    const welcomeText = await welcome.innerText();
    expect(welcomeText, 'el nombre aparece literal en el saludo').toContain(payload);
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss),
      'window.__xss sigue undefined',
    ).toBeUndefined();
    await expect(page.locator('img[src="x"]'), 'sin <img src=x> inyectado').toHaveCount(0);
    await expect(page.locator('[onerror]'), 'sin atributo onerror inyectado').toHaveCount(0);
    const welcomeHtml = await welcome.innerHTML();
    expect(welcomeHtml, 'payload escapado en el HTML del saludo').not.toContain('<script>');
    expect(welcomeHtml, 'payload escapado en el HTML del saludo (img)').not.toContain('<img');

    // CSP de /app: nonce en script-src + frame-ancestors 'none'; scripts con nonce.
    const appRes = await page.request.get('/app');
    expect(appRes.status(), '/app 200').toBe(200);
    const appCsp = appRes.headers()['content-security-policy'] ?? '';
    expect(appCsp, 'CSP de /app con nonce').toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
    expect(appCsp, 'CSP de /app frame-ancestors').toContain("frame-ancestors 'none'");
    expect(appCsp, 'CSP de /app default-src').toContain("default-src 'self'");
    const nonceCount = await page.locator('script[nonce]').count();
    expect(nonceCount, 'scripts con nonce en /app').toBeGreaterThan(0);

    // /account con el mismo nombre no ejecuta ni inyecta; también con CSP nonce.
    const accountRes = await page.request.get('/account');
    expect(accountRes.status(), '/account 200').toBe(200);
    const accountCsp = accountRes.headers()['content-security-policy'] ?? '';
    expect(accountCsp, 'CSP de /account con nonce').toMatch(
      /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/,
    );
    expect(accountCsp, 'CSP de /account frame-ancestors').toContain("frame-ancestors 'none'");
    await page.goto('/account');
    await settleUi(page);
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss),
      'window.__xss undefined en /account',
    ).toBeUndefined();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('[onerror]')).toHaveCount(0);
    await expect(page.locator('#security'), 'H-209 Security sigue en /account').toBeVisible();

    // Reflow de /app con el nombre largo (payload) a 320–1920.
    await page.goto('/app');
    await settleUi(page);
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/app con display_name largo');
    }
    await setViewport(page, 1280);
  });
});
