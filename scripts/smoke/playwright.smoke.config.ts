import { defineConfig } from '@playwright/test';

/**
 * Smoke de cabeceras de producción (H-003). No usa webServer: apunta a la URL
 * pública real. El humo funcional (@smoke: SignIn, check-email, /api/health y
 * sesión opcional) vive en tests/e2e/smoke.e2e.ts (qa-dev) y se ejecuta con
 * `E2E_BASE_URL=<url> playwright test --grep @smoke`.
 *
 * Aquí solo se comprueban las cabeceras que garantiza Caddy (pwa-seguridad §5)
 * y que no dependen de la app. La CSP la emite SvelteKit con nonce y su test
 * pertenece a la suite de seguridad de la PWA (pwa-seguridad §7).
 *
 * Variable: PROD_URL (obligatoria), p. ej. https://app.example.com
 */
const baseURL = process.env.PROD_URL;
if (!baseURL) {
	throw new Error('PROD_URL no está definido: el smoke debe apuntar a la URL pública de producción.');
}

export default defineConfig({
	testDir: '.',
	testMatch: '**/*.smoke.spec.ts',
	fullyParallel: false,
	workers: 1,
	retries: 1,
	timeout: 30_000,
	expect: { timeout: 10_000 },
	reporter: [['list']],
	use: {
		baseURL,
		trace: 'retain-on-failure'
	}
});
