/**
 * H-004 · Enlace mágico y código de 6 dígitos (CU-01, RN-56 a RN-60).
 * Escenarios: invitación vigente, correo sin invitación (respuesta neutral),
 * cuenta activa/desactivada, invitación vencida, límite de 5 solicitudes/hora,
 * código de un solo uso, 15 minutos, 5 intentos, hash y auditoría sin PII.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	auditRows,
	auditText,
	closeAll,
	db,
	identity,
	insertInvitation,
	insertUser,
	resetIdentityTables,
	testAuthSecret
} from './helpers';
import { and, eq } from 'drizzle-orm';
import * as schema from '../../../src/lib/server/modules/identity/infrastructure/schema';
import { createAuthAdapter } from '../../../src/lib/server/auth/adapter';
import { createTokenHasher } from '../../../src/lib/server/modules/identity/infrastructure/hashing';

const EMAIL = 'ana@example.test';
const adapter = createAuthAdapter();
const hasher = createTokenHasher(testAuthSecret);

async function issueToken(email: string, code: string, expires: Date): Promise<string> {
	const tokenHash = hasher.hashCode(code);
	await adapter.createVerificationToken?.({
		identifier: email,
		token: tokenHash,
		expires
	});
	return tokenHash;
}

async function verificationTokens(email: string) {
	return await db
		.select()
		.from(schema.verificationTokens)
		.where(eq(schema.verificationTokens.identifier, email));
}

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});

describe('H-004 · solicitud de enlace (RN-56, RN-57, RN-59)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('invitación vigente: envía enlace y audita con el correo en hash (nunca en claro)', async () => {
		await insertInvitation({ email: EMAIL, role: 'learner' });
		const outcome = await identity.prepareSignInLink(EMAIL);
		expect(outcome).toBe('send');
		const audit = await auditRows('identity.link_requested');
		expect(audit).toHaveLength(1);
		expect(audit[0].details).toMatchObject({
			email_hash: hasher.hashEmail(EMAIL),
			outcome: 'sent'
		});
		expect(JSON.stringify(audit)).not.toContain(EMAIL);
		expect(await auditText()).not.toContain(EMAIL);
	});

	it('correo sin invitación ni cuenta: misma respuesta neutral, sin auditoría en claro', async () => {
		const before = await auditRows('identity.link_requested');
		const outcome = await identity.prepareSignInLink('nadie@example.test');
		expect(outcome).toBe('no_invite');
		const audit = await auditRows('identity.link_requested');
		expect(audit).toHaveLength(before.length + 1);
		expect(audit.at(-1)!.details).toMatchObject({ outcome: 'no_invite' });
		expect(await auditText()).not.toContain('nadie@example.test');
		expect(await db.select().from(schema.users)).toHaveLength(0);
	});

	it('una cuenta activa recibe enlace', async () => {
		await insertUser({ email: EMAIL, role: 'learner' });
		expect(await identity.prepareSignInLink(EMAIL)).toBe('send');
	});

	it('una cuenta desactivada no recibe enlace (RN-56: cuenta activa)', async () => {
		await insertUser({ email: EMAIL, role: 'learner', status: 'disabled' });
		expect(await identity.prepareSignInLink(EMAIL)).toBe('no_invite');
		expect((await auditRows('identity.link_requested'))[0].details).toMatchObject({
			outcome: 'no_invite'
		});
	});

	it('una invitación vencida no sirve; "vencida" se calcula (pending y expires_at < now)', async () => {
		await insertInvitation({
			email: EMAIL,
			role: 'learner',
			expiresAt: new Date(Date.now() - 60_000)
		});
		expect(await identity.prepareSignInLink(EMAIL)).toBe('no_invite');
	});

	it('una invitación revocada no sirve', async () => {
		const inv = await insertInvitation({ email: EMAIL, role: 'learner' });
		await db
			.update(schema.invitations)
			.set({ status: 'revoked' })
			.where(eq(schema.invitations.id, inv.id));
		expect(await identity.prepareSignInLink(EMAIL)).toBe('no_invite');
	});

	it('la puerta de Auth.js (isSignInAllowed) aplica las mismas reglas', async () => {
		expect(await identity.isSignInAllowed('nadie@example.test')).toBe(false);
		await insertInvitation({ email: 'invitada@example.test', role: 'learner' });
		expect(await identity.isSignInAllowed('invitada@example.test')).toBe(true);
		await insertUser({ email: 'activa@example.test', role: 'learner' });
		expect(await identity.isSignInAllowed('activa@example.test')).toBe(true);
		await insertUser({ email: 'apagada@example.test', role: 'learner', status: 'disabled' });
		expect(await identity.isSignInAllowed('apagada@example.test')).toBe(false);
		await insertInvitation({
			email: 'vieja@example.test',
			role: 'learner',
			expiresAt: new Date(Date.now() - 1000)
		});
		expect(await identity.isSignInAllowed('vieja@example.test')).toBe(false);
		expect(await identity.isSignInAllowed('no-es-correo')).toBe(false);
	});

	it('email mal formado: error de validación, sin auditar ni crear nada', async () => {
		await expect(identity.prepareSignInLink('no-es-correo')).rejects.toMatchObject({
			code: 'invalid_email'
		});
		expect(await auditRows()).toHaveLength(0);
	});

	it('máximo 5 solicitudes por correo y hora (invitada y no invitada, misma respuesta neutral)', async () => {
		await insertInvitation({ email: 'invitada@example.test', role: 'learner' });
		for (let i = 0; i < 5; i += 1) {
			expect(await identity.prepareSignInLink('invitada@example.test')).toBe('send');
		}
		expect(await identity.prepareSignInLink('invitada@example.test')).toBe('rate_limited');
		expect(await auditRows('identity.link_rate_limited')).toHaveLength(1);
		expect(await auditRows('identity.link_requested')).toHaveLength(5);
		// El mismo límite aplica a un correo sin invitación: no revela existencia.
		for (let i = 0; i < 5; i += 1) {
			expect(await identity.prepareSignInLink('nadie@example.test')).toBe('no_invite');
		}
		expect(await identity.prepareSignInLink('nadie@example.test')).toBe('rate_limited');
		expect(await auditRows('identity.link_rate_limited')).toHaveLength(2);
		// Otro correo no está afectado (límite por correo).
		expect(await identity.prepareSignInLink(EMAIL)).toBe('no_invite');
	});

	it('el límite es por correo: 5 de un correo no bloquean a otro', async () => {
		await insertInvitation({ email: 'otra@example.test', role: 'learner' });
		for (let i = 0; i < 5; i += 1) {
			expect(await identity.prepareSignInLink('nadie@example.test')).toBe('no_invite');
		}
		expect(await identity.prepareSignInLink('otra@example.test')).toBe('send');
	});
});

describe('H-004 · código de 6 dígitos (RN-57)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
		await insertInvitation({ email: EMAIL, role: 'learner' });
	});

	it('el token se guarda con hash (sha256(código+AUTH_SECRET)), nunca en claro, y con failed_attempts=0', async () => {
		const code = '482913';
		const expires = new Date(Date.now() + 15 * 60 * 1000);
		const hash = await issueToken(EMAIL, code, expires);
		const rows = await verificationTokens(EMAIL);
		expect(rows).toHaveLength(1);
		expect(rows[0].token).toBe(hash);
		expect(rows[0].token).not.toBe(code);
		expect(rows[0].token).not.toContain(code);
		expect(rows[0].failedAttempts).toBe(0);
		expect(rows[0].expires.getTime()).toBe(expires.getTime());
	});

	it('código correcto dentro de los 15 minutos → ok', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'ok' });
	});

	it('un código incorrecto descuenta intentos y no invalida el código real', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		expect(await identity.verifyCode(EMAIL, '000000')).toEqual({
			status: 'invalid_code',
			attemptsLeft: 4
		});
		expect((await verificationTokens(EMAIL))[0].failedAttempts).toBe(1);
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'ok' });
	});

	it('al 5.º fallo el código se invalida (se borra) y ya no sirve', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		const results = [];
		for (let i = 0; i < 4; i += 1) {
			results.push(await identity.verifyCode(EMAIL, '000000'));
		}
		expect(results).toEqual([
			{ status: 'invalid_code', attemptsLeft: 4 },
			{ status: 'invalid_code', attemptsLeft: 3 },
			{ status: 'invalid_code', attemptsLeft: 2 },
			{ status: 'invalid_code', attemptsLeft: 1 }
		]);
		expect(await identity.verifyCode(EMAIL, '000000')).toEqual({ status: 'expired' });
		expect(await verificationTokens(EMAIL)).toHaveLength(0);
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'expired' });
		expect(await auditRows('identity.code_invalidated')).toHaveLength(1);
		expect(await auditText()).not.toContain(EMAIL);
	});

	it('código mal formado cuenta como intento fallido', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		expect(await identity.verifyCode(EMAIL, 'abc')).toEqual({
			status: 'invalid_code',
			attemptsLeft: 4
		});
	});

	it('código vencido (más de 15 minutos) → expired y se borra', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() - 1000));
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'expired' });
		expect(await verificationTokens(EMAIL)).toHaveLength(0);
	});

	it('un solo uso: el callback de Auth.js consume el token; el segundo intento no lo encuentra', async () => {
		const hash = await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'ok' });
		// Así lo consume Auth.js: useVerificationToken recibe el hash y borra la fila.
		const consumed = await adapter.useVerificationToken?.({ identifier: EMAIL, token: hash });
		expect(consumed).toMatchObject({ identifier: EMAIL, token: hash });
		expect(await adapter.useVerificationToken?.({ identifier: EMAIL, token: hash })).toBeNull();
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'expired' });
	});

	it('pedir un enlace nuevo invalida el código anterior', async () => {
		await issueToken(EMAIL, '111111', new Date(Date.now() + 15 * 60 * 1000));
		await issueToken(EMAIL, '222222', new Date(Date.now() + 15 * 60 * 1000));
		expect(await verificationTokens(EMAIL)).toHaveLength(1);
		expect(await identity.verifyCode(EMAIL, '111111')).toEqual({
			status: 'invalid_code',
			attemptsLeft: 4
		});
		expect(await identity.verifyCode(EMAIL, '222222')).toEqual({ status: 'ok' });
	});

	it('sin token o con correo sin invitación → expired', async () => {
		expect(await identity.verifyCode('otra@example.test', '123456')).toEqual({
			status: 'expired'
		});
	});
});

describe('H-004 · grafo de verificación (tokens de un solo uso)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('useVerificationToken borra la fila al consumirla (un solo uso)', async () => {
		const hash = await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		expect(await adapter.useVerificationToken?.({ identifier: EMAIL, token: hash })).toMatchObject({
			identifier: EMAIL
		});
		expect(await verificationTokens(EMAIL)).toHaveLength(0);
		expect(await adapter.useVerificationToken?.({ identifier: EMAIL, token: hash })).toBeNull();
	});

	it('useVerificationToken no acepta el código en claro (solo el hash que calcula Auth.js)', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		expect(await adapter.useVerificationToken?.({ identifier: EMAIL, token: '123456' })).toBeNull();
		expect(await verificationTokens(EMAIL)).toHaveLength(1);
	});

	it('un código incorrecto abierto contra el callback de Auth.js también consume intentos y al 5.º invalida el token', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() + 15 * 60 * 1000));
		// El callback llama a useVerificationToken con hash(código+AUTH_SECRET).
		expect(
			await adapter.useVerificationToken?.({
				identifier: EMAIL,
				token: hasher.hashCode('000000')
			})
		).toBeNull();
		expect((await verificationTokens(EMAIL))[0].failedAttempts).toBe(1);
		for (let i = 0; i < 4; i += 1) {
			expect(
				await adapter.useVerificationToken?.({
					identifier: EMAIL,
					token: hasher.hashCode('000000')
				})
			).toBeNull();
		}
		expect(await verificationTokens(EMAIL)).toHaveLength(0);
		// El código real ya no sirve, ni por la app ni por el callback.
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'expired' });
		expect(
			await adapter.useVerificationToken?.({
				identifier: EMAIL,
				token: hasher.hashCode('123456')
			})
		).toBeNull();
	});

	it('un intento fallido contra el callback con el token ya vencido no resucita ni consume intentos', async () => {
		await issueToken(EMAIL, '123456', new Date(Date.now() - 1000));
		expect(
			await adapter.useVerificationToken?.({
				identifier: EMAIL,
				token: hasher.hashCode('000000')
			})
		).toBeNull();
		// Vencido: verifyCode lo rechaza y lo borra.
		expect(await identity.verifyCode(EMAIL, '123456')).toEqual({ status: 'expired' });
	});

	it('createVerificationToken reemplaza el token anterior del mismo correo', async () => {
		await issueToken(EMAIL, '111111', new Date(Date.now() + 15 * 60 * 1000));
		await issueToken(EMAIL, '222222', new Date(Date.now() + 15 * 60 * 1000));
		const rows = await verificationTokens(EMAIL);
		expect(rows).toHaveLength(1);
		expect(rows[0].token).toBe(hasher.hashCode('222222'));
	});

	it('los tokens de dos correos no se pisan', async () => {
		await issueToken('a@example.test', '111111', new Date(Date.now() + 15 * 60 * 1000));
		await issueToken('b@example.test', '222222', new Date(Date.now() + 15 * 60 * 1000));
		const rows = await db
			.select()
			.from(schema.verificationTokens)
			.where(
				and(
					eq(schema.verificationTokens.identifier, 'a@example.test'),
					eq(schema.verificationTokens.token, hasher.hashCode('111111'))
				)
			);
		expect(rows).toHaveLength(1);
	});
});
