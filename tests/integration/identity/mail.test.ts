/**
 * H-004 · Código de 6 dígitos y correo de inicio de sesión (sin PII en el cuerpo,
 * enlace + código, 15 minutos). El envío real por SMTP se prueba en e2e con Mailpit.
 */
import { describe, expect, it } from 'vitest';
import {
	buildSignInEmail,
	generateSignInCode
} from '../../../src/lib/server/auth/mail';

describe('H-004 · correo de inicio de sesión', () => {
	it('genera códigos de 6 dígitos (con ceros a la izquierda si toca) y con variedad', () => {
		const seen = new Set<string>();
		for (let i = 0; i < 300; i += 1) {
			const code = generateSignInCode();
			expect(code).toMatch(/^\d{6}$/);
			seen.add(code);
		}
		expect(seen.size).toBeGreaterThan(250);
	});

	it('el correo incluye el código, el enlace, el host y la vigencia de 15 minutos; sin el correo del destinatario', () => {
		const token = '042917';
		const url =
			'http://localhost:5173/auth/callback/email?callbackUrl=%2Fauth%2Fcomplete&token=042917&email=ana%40example.test';
		const mail = buildSignInEmail({ url, token, host: 'localhost:5173' });
		expect(mail.subject).toContain('C1 Advanced');
		expect(mail.text).toContain(`Your 6-digit code: ${token}`);
		expect(mail.text).toContain(`Or open this link: ${url}`);
		expect(mail.text).toContain('15 minutes');
		expect(mail.text).toContain('work once');
		expect(mail.text).toContain("If you didn't ask for this email");
		expect(mail.text).not.toContain('ana@example.test');
		expect(mail.html).toContain(token);
		expect(mail.html).toContain('localhost:5173');
		// El `&` del enlace va escapado en HTML.
		expect(mail.html).toContain('&amp;');
		expect(mail.html).not.toContain('ana@example.test');
	});

	it('escapa HTML en host/url/token (defensa ante contenido inesperado)', () => {
		const mail = buildSignInEmail({
			url: 'https://app.test/auth/callback/email?x=<script>',
			token: '123456',
			host: 'app.test'
		});
		expect(mail.html).not.toContain('<script>');
		expect(mail.html).toContain('&lt;script&gt;');
	});
});
