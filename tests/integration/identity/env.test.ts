/**
 * H-004 · ADR-037: Google es opcional (solo si existen AUTH_GOOGLE_ID y
 * AUTH_GOOGLE_SECRET) y el resto de variables de auth/correo tienen valores
 * locales por defecto (Mailpit, sin credenciales reales).
 */
import { describe, expect, it } from 'vitest';
import { isGoogleConfigured, readAuthEnv } from '../../../src/lib/server/auth/env';

const baseEnv = {
	AUTH_SECRET: 'secreto-de-prueba-0123456789',
	DATABASE_URL: 'postgres://c1:c1@localhost:5433/c1'
} as NodeJS.ProcessEnv;

describe('H-004 · entorno de auth (ADR-037)', () => {
	it('sin variables de Google: Google NO está configurado (no hay proveedor ni botón)', () => {
		expect(isGoogleConfigured(readAuthEnv(baseEnv))).toBe(false);
		expect(
			isGoogleConfigured(readAuthEnv({ ...baseEnv, AUTH_GOOGLE_ID: 'id' } as NodeJS.ProcessEnv))
		).toBe(false);
		expect(
			isGoogleConfigured(readAuthEnv({ ...baseEnv, AUTH_GOOGLE_SECRET: 'secret' } as NodeJS.ProcessEnv))
		).toBe(false);
	});

	it('con AUTH_GOOGLE_ID y AUTH_GOOGLE_SECRET: Google se registra', () => {
		const env = readAuthEnv({
			...baseEnv,
			AUTH_GOOGLE_ID: 'id',
			AUTH_GOOGLE_SECRET: 'secret'
		} as NodeJS.ProcessEnv);
		expect(isGoogleConfigured(env)).toBe(true);
		expect(env.googleId).toBe('id');
		expect(env.googleSecret).toBe('secret');
	});

	it('valores locales por defecto: Mailpit en localhost:1025, remitente .test, sin usuario SMTP', () => {
		const env = readAuthEnv(baseEnv);
		expect(env.emailServerHost).toBe('localhost');
		expect(env.emailServerPort).toBe(1025);
		expect(env.emailServerUser).toBeNull();
		expect(env.emailFrom).toBe('C1 Advanced <no-reply@c1app.test>');
	});

	it('AUTH_SECRET y DATABASE_URL son obligatorios (falla ruidosamente, sin exponer valores)', () => {
		expect(() => readAuthEnv({ DATABASE_URL: baseEnv.DATABASE_URL } as NodeJS.ProcessEnv)).toThrow(
			/AUTH_SECRET/
		);
		expect(() =>
			readAuthEnv({ AUTH_SECRET: baseEnv.AUTH_SECRET } as NodeJS.ProcessEnv)
		).toThrow(/DATABASE_URL/);
	});
});
