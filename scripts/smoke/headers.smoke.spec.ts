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
});
