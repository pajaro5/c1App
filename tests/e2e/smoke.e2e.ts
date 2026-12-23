import { expect, test, type Page } from '@playwright/test';

/**
 * Humo de despliegue (H-003). Reutilizable contra producción:
 *
 *   E2E_BASE_URL=https://<dominio> pnpm exec playwright test --grep @smoke
 *
 * No necesita Mailpit ni BD de test. El humo autenticado es opcional: si se
 * define `E2E_STORAGE_STATE` (storageState generado con un login real por
 * Mailpit; nunca un atajo, RN-60), comprueba que la sesión entra en la app.
 */
function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 500) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  return errors;
}

test.describe('H-003 · humo de despliegue', () => {
  test('@smoke SignIn y check-email responden sin errores y la base de datos está viva', async ({
    page,
    request,
  }) => {
    const errors = collectPageErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    const signInResponse = await page.goto('/sign-in');
    expect(signInResponse?.status() ?? 0).toBeLessThan(400);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Sign in', exact: true }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeAttached();

    const checkEmailResponse = await page.goto('/sign-in/check-email');
    expect(checkEmailResponse?.status() ?? 0).toBeLessThan(400);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Check your email', exact: true }),
    ).toBeVisible();

    const health = await request.get('/api/health');
    expect(health.status(), `GET /api/health → ${health.status()}`).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok', db: 'ok' });

    await page.waitForTimeout(300);
    expect(errors, `errores en SignIn/check-email:\n${errors.join('\n')}`).toEqual([]);
  });

  test('@smoke con sesión: `/` entra en la app sin redirigir a SignIn', async ({ browser }) => {
    const storageState = process.env.E2E_STORAGE_STATE;
    test.skip(
      !storageState,
      'Define E2E_STORAGE_STATE (storageState de un login real por Mailpit) para el humo autenticado.',
    );
    const baseURL = test.info().project.use.baseURL;
    const context = await browser.newContext({ storageState, baseURL });
    const page = await context.newPage();
    const errors = collectPageErrors(page);

    const response = await page.goto('/');
    expect(response?.status() ?? 0).toBeLessThan(400);
    await expect(page).not.toHaveURL(/\/sign-in/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    expect(errors, `errores con sesión:\n${errors.join('\n')}`).toEqual([]);
    await context.close();
  });
});
