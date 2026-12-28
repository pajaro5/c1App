import { defineConfig, devices } from '@playwright/test';

/**
 * E2E de R0 (H-002/H-004): flujo SignIn contra Mailpit y humo de despliegue.
 *
 * - En local (`pnpm test:e2e`): Playwright arranca `pnpm dev:web` (solo la
 *   web; los specs que necesitan worker lo lanzan ellos mismos, `--once`) en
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

// H-307: segundo dev server (5174) con LLM real apuntando al HTTP falso local
// (5117) para el e2e síncrono de `sentence_feedback`; el 5173 sigue en fake
// (H-303/chunk proposer y resto de specs no cambian). El HTTP falso lo arranca
// `tests/e2e/h307-sentence-feedback.e2e.ts` en `beforeAll`; contra un entorno
// externo (`E2E_BASE_URL`/`PROD_URL`) no se arranca ningún server y h307 se
// salta (smoke).
const h307SecondServerEnv: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (typeof value === 'string') h307SecondServerEnv[key] = value;
}
Object.assign(h307SecondServerEnv, {
  AI_MODE: 'real',
  LLM_PROVIDER: 'deepseek',
  LLM_MODEL: 'deepseek-flash',
  DEEPSEEK_BASE_URL: 'http://127.0.0.1:5117',
  DEEPSEEK_API_KEY: 'test',
  SENTENCE_FEEDBACK_TIMEOUT_MS: '1200',
  AUTH_URL: 'http://localhost:5174',
});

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
    : [
        {
          command: 'pnpm dev:web --host localhost --port 5173',
          url: 'http://localhost:5173/sign-in',
          reuseExistingServer: !isCI,
          timeout: 180_000,
        },
        {
          // H-307: 5174 = LLM real contra el HTTP falso 5117 + timeout 1200 ms;
          // `h307` usa `test.use({ baseURL: 'http://localhost:5174' })`.
          command: 'pnpm dev:web --host localhost --port 5174',
          url: 'http://localhost:5174/sign-in',
          reuseExistingServer: false,
          timeout: 180_000,
          env: h307SecondServerEnv,
        },
      ],
});
