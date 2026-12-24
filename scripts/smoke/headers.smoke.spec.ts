import { expect, test } from '@playwright/test';

/**
 * Cabeceras de endurecimiento de Caddy en producción (H-003, pwa-seguridad §5).
 * Si alguna falta, el despliegue no está sirviendo con la configuración
 * esperada: Caddyfile y docker-compose.prod.yml se copian en cada deploy.
 */
test.describe('Producción · cabeceras de Caddy', () => {
	test('/sign-in responde con HSTS, nosniff, referrer y permissions policy', async ({
		request
	}) => {
		const response = await request.get('/sign-in');
		expect(response.status(), 'HTTP de /sign-in').toBeLessThan(400);
		const headers = response.headers();

		expect(headers['strict-transport-security'], 'HSTS').toContain('max-age=31536000');
		expect(headers['strict-transport-security'], 'HSTS includeSubDomains').toContain(
			'includeSubDomains'
		);
		expect(headers['x-content-type-options'], 'X-Content-Type-Options').toBe('nosniff');
		expect(headers['referrer-policy'], 'Referrer-Policy').toBe(
			'strict-origin-when-cross-origin'
		);
		expect(headers['permissions-policy'], 'Permissions-Policy').toContain('geolocation=()');
		expect(headers['permissions-policy'], 'Permissions-Policy micrófono').toContain(
			'microphone=(self)'
		);
	});

	test('CSP, no-store y service worker (H-205, pwa-seguridad §2/§5)', async ({ request }) => {
		const signIn = await request.get('/sign-in');
		expect(signIn.status(), 'HTTP de /sign-in').toBeLessThan(400);
		const csp = signIn.headers()['content-security-policy'] ?? '';
		const cspLabel = 'CSP de /sign-in';
		expect(csp, cspLabel).toContain("default-src 'self'");
		expect(csp, cspLabel).toContain("script-src 'self' 'nonce-");
		expect(csp, cspLabel).toContain("style-src 'self'");
		// La app usa atributos style= puntuales (app.html, ProgressBar, resultado);
		// se permiten solo a nivel de atributo, con style-src y script-src estrictos.
		expect(csp, `${cspLabel} style-src-attr`).toContain("style-src-attr 'unsafe-inline'");
		expect(csp, cspLabel).toContain("worker-src 'self'");
		expect(csp, cspLabel).toContain("connect-src 'self'");
		expect(csp, cspLabel).toContain("img-src 'self' data: blob:");
		expect(csp, cspLabel).toContain("frame-ancestors 'none'");
		expect(csp, cspLabel).toContain("base-uri 'self'");
		expect(csp, cspLabel).toContain("form-action 'self'");
		expect(signIn.headers()['cache-control'] ?? '', 'no-store en HTML').toContain('no-store');

		const api = await request.get('/api/health');
		expect(api.status(), 'HTTP de /api/health').toBe(200);
		expect(api.headers()['cache-control'] ?? '', 'no-store en API').toContain('no-store');

		// Redirección de ruta autenticada: Caddy añade no-store también aquí.
		const app = await request.get('/app/today', { maxRedirects: 0 });
		expect(app.status(), 'HTTP de /app/today sin sesión').toBe(303);
		expect(app.headers()['cache-control'] ?? '', 'no-store en redirección').toContain('no-store');

		const sw = await request.get('/sw.js');
		expect(sw.status(), 'HTTP de /sw.js').toBe(200);
		expect(sw.headers()['cache-control'] ?? '', 'sw.js revalida siempre').toMatch(/no-cache/);
		expect(await sw.text(), 'SW con push de H-208 y precache').toContain('C1 Advanced');

		const manifest = await request.get('/manifest.webmanifest');
		expect(manifest.status(), 'HTTP de manifest').toBe(200);
		expect(manifest.headers()['content-type'] ?? '').toContain('manifest+json');
	});
});
