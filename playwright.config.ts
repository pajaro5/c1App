import { defineConfig, devices } from '@playwright/test';

/**
 * E2E de R0 (H-002/H-004): flujo SignIn contra Mailpit y humo de despliegue.
 *
 * - En local (`pnpm test:e2e`): Playwright arranca `pnpm dev` en
 *   http://localhost:5173 si no hay ya un servidor; reutiliza el que esté
 *   levantado. Requiere PostgreSQL migrado (`pnpm db:migrate`), Mailpit en
 *   localhost:1025/8025 y, para los tests de SignIn, `DATABASE_URL` en `.env`
 *   (los tests crean invitaciones únicas con `pg`).
 * - Contra otro entorno (`E2E_BASE_URL` o `PROD_URL`): no arranca servidor; los
 *   tests `@smoke` no necesitan Mailpit ni BD.
 * - Los specs se llaman `*.e2e.ts` para que Vitest (`*.test.ts`) no los recoja.
 */
const externalBaseUrl = (process.env.E2E_BASE_URL ?? process.env.PROD_URL ?? '').replace(/\/+$/, '');
const baseURL = externalBaseUrl || 'http://localhost:5173';
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  // SignIn comparte Mailpit y BD: en serie y en un solo worker.
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: isCI
    ? [['github'], ['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL,
    locale: 'en-GB',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // H-403: microfono/audio falsos de Chromium para grabar sin dispositivo
        // real (sin claves/LLM/voz real; permiso denegado se mockea en su test).
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
  ],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: 'pnpm dev --host localhost --port 5173',
        url: 'http://localhost:5173/sign-in',
        reuseExistingServer: !isCI,
        timeout: 180_000,
      },
});
