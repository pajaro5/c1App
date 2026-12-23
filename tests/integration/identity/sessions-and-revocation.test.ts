/**
 * H-004/H-005 · Sesión en servidor, revocación y auditoría (RN-58, CU-01 *b,
 * pwa-seguridad §3: 401 session_expired vs session_revoked).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
	acquireTestLock,
	auditRows,
	auditText,
	closeAll,
	db,
	identity,
	insertSession,
	insertUser,
	resetIdentityTables
} from './helpers';
import * as schema from '../../../src/lib/server/modules/identity/infrastructure/schema';
import { createAuthAdapter } from '../../../src/lib/server/auth/adapter';
import {
	AuthorizationError,
	IdentityRuleError
} from '../../../src/lib/server/modules/identity/application/errors';

const adapter = createAuthAdapter();
const ADMIN_EMAIL = 'admin@example.test';

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});

async function makeAdmin() {
	return await insertUser({
		email: ADMIN_EMAIL,
		role: 'admin',
		capabilities: ['platform', 'curator']
	});
}

async function sessionsOf(userId: string) {
	return await db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId));
}

describe('H-004 · sesión en base de datos (RN-58)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('crear, leer con rol/capacidades, renovar y borrar una sesión', async () => {
		const user = await insertUser({
			email: 'sesion@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
		const created = await adapter.createSession?.({
			sessionToken: 'token-sesion-1',
			userId: user.userId,
			expires
		});
		expect(created).toMatchObject({ sessionToken: 'token-sesion-1', userId: user.userId });

		const loaded = await adapter.getSessionAndUser?.('token-sesion-1');
		expect(loaded?.session).toMatchObject({ sessionToken: 'token-sesion-1', userId: user.userId });
		expect(loaded?.user).toMatchObject({
			id: user.userId,
			email: 'sesion@example.test',
			role: 'admin',
			capabilities: ['platform'],
			displayName: 'Test User'
		});

		const newExpires = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
		const updated = await adapter.updateSession?.({
			sessionToken: 'token-sesion-1',
			expires: newExpires
		});
		expect(updated?.expires.getTime()).toBe(newExpires.getTime());
		expect((await sessionsOf(user.userId))[0]!.expires.getTime()).toBe(newExpires.getTime());

		const deleted = await adapter.deleteSession?.('token-sesion-1');
		expect(deleted).toMatchObject({ sessionToken: 'token-sesion-1', userId: user.userId });
		expect(await adapter.getSessionAndUser?.('token-sesion-1')).toBeNull();
		expect(await sessionsOf(user.userId)).toHaveLength(0);
	});

	it('una cuenta desactivada no tiene sesión válida (defensa en profundidad)', async () => {
		const user = await insertUser({
			email: 'apagada@example.test',
			role: 'learner',
			status: 'disabled'
		});
		await insertSession(user.userId);
		const token = (await sessionsOf(user.userId))[0]!.sessionToken;
		expect(await adapter.getSessionAndUser?.(token)).toBeNull();
	});

	it('una sesión de un correo no sirve para otro', async () => {
		const a = await insertUser({ email: 'a@example.test', role: 'learner' });
		const b = await insertUser({ email: 'b@example.test', role: 'learner' });
		await insertSession(a.userId);
		const tokenA = (await sessionsOf(a.userId))[0]!.sessionToken;
		const loaded = await adapter.getSessionAndUser?.(tokenA);
		expect(loaded?.user.id).toBe(a.userId);
		expect(loaded?.user.id).not.toBe(b.userId);
	});
});

describe('H-004 · revocación de sesión y 401 session_revoked (RN-58, pwa-seguridad §3)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('cerrar la sesión actual la borra y la audita; la cookie vieja es session_revoked', async () => {
		const user = await insertUser({ email: 'cierre@example.test', role: 'learner' });
		const { sessionToken } = await insertSession(user.userId);
		expect(await identity.signOutCurrentSession(sessionToken)).toBe(true);
		expect(await sessionsOf(user.userId)).toHaveLength(0);
		expect(await identity.signOutCurrentSession(sessionToken)).toBe(false);
		expect(await identity.describeMissingSession(sessionToken)).toBe('session_revoked');
		const revoked = await auditRows('identity.session_revoked');
		expect(revoked).toHaveLength(1);
		expect(revoked[0]!.actorId).toBe(user.userId);
		expect(revoked[0]!.details).toMatchObject({ reason: 'sign_out' });
		expect(JSON.stringify(revoked[0]!.details)).not.toContain(sessionToken);
		expect(await auditRows('identity.sign_out')).toHaveLength(1);
	});

	it('sesión vencida/borrada sin auditoría de revocación → session_expired; sin cookie → session_expired', async () => {
		const user = await insertUser({ email: 'expira@example.test', role: 'learner' });
		const { sessionToken } = await insertSession(user.userId);
		await adapter.deleteSession?.(sessionToken);
		expect(await identity.describeMissingSession(sessionToken)).toBe('session_expired');
		expect(await identity.describeMissingSession(randomUUID())).toBe('session_expired');
		expect(await identity.describeMissingSession(null)).toBe('session_expired');
		expect(await auditRows('identity.session_revoked')).toHaveLength(0);
	});

	it('desactivar la cuenta: status disabled, revoca TODAS las sesiones y audita (CU-01 *b)', async () => {
		const admin = await makeAdmin();
		const target = await insertUser({ email: 'objetivo@example.test', role: 'learner' });
		const first = await insertSession(target.userId);
		const second = await insertSession(target.userId);
		const result = await identity.disableAccount(admin, target.userId);
		expect(result.revokedSessions).toBe(2);
		expect(result.user).toMatchObject({ status: 'disabled', role: 'learner' });
		expect(result.user.disabledAt).toBeInstanceOf(Date);
		expect(await sessionsOf(target.userId)).toHaveLength(0);
		expect(await adapter.getSessionAndUser?.(first.sessionToken)).toBeNull();
		expect(await adapter.getSessionAndUser?.(second.sessionToken)).toBeNull();
		expect(await identity.describeMissingSession(first.sessionToken)).toBe('session_revoked');
		expect(await identity.describeMissingSession(second.sessionToken)).toBe('session_revoked');

		expect(await auditRows('identity.account_disabled')).toHaveLength(1);
		expect((await auditRows('identity.account_disabled'))[0]).toMatchObject({
			actorId: admin.userId,
			subjectType: 'user',
			subjectId: target.userId
		});
		const revoked = await auditRows('identity.session_revoked');
		expect(revoked).toHaveLength(2);
		expect(
			revoked.every(
				(row) => (row.details as { reason?: string } | null)?.reason === 'account_disabled'
			)
		).toBe(true);
		expect(await auditText()).not.toContain('objetivo@example.test');
		expect(await auditText()).not.toContain(first.sessionToken);
		expect(await auditText()).not.toContain(second.sessionToken);
	});

	it('desactivar: solo admin platform; no a sí mismo; cuenta inexistente', async () => {
		const admin = await makeAdmin();
		const learner = await insertUser({ email: 'l@example.test', role: 'learner' });
		const otherAdmin = await insertUser({
			email: 'otro-admin@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		// Un admin con platform puede desactivar a otro admin (no a sí mismo).
		const result = await identity.disableAccount(admin, otherAdmin.userId);
		expect(result.user.status).toBe('disabled');
		await expect(identity.disableAccount(admin, admin.userId)).rejects.toBeInstanceOf(
			IdentityRuleError
		);
		await expect(identity.disableAccount(admin, admin.userId)).rejects.toMatchObject({
			code: 'cannot_disable_self'
		});
		await expect(identity.disableAccount(admin, randomUUID())).rejects.toMatchObject({
			code: 'user_not_found'
		});
		await expect(identity.disableAccount(learner, admin.userId)).rejects.toBeInstanceOf(
			AuthorizationError
		);
		const curator = await insertUser({
			email: 'curator@example.test',
			role: 'admin',
			capabilities: ['curator']
		});
		await expect(identity.disableAccount(curator, learner.userId)).rejects.toMatchObject({
			decision: { code: 'missing_capability', requiredCapability: 'platform' }
		});
		expect(await auditText()).not.toContain('l@example.test');
	});

	it('cambiar el rol revoca todas las sesiones y deja un solo rol; degradar quita capacidades', async () => {
		const admin = await makeAdmin();
		const target = await insertUser({ email: 'promovida@example.test', role: 'learner' });
		const { sessionToken } = await insertSession(target.userId);

		const promoted = await identity.changeRole(admin, target.userId, 'admin', ['platform']);
		expect(promoted.previousRole).toBe('learner');
		expect(promoted.revokedSessions).toBe(1);
		expect(promoted.user).toMatchObject({ role: 'admin', capabilities: ['platform'] });
		expect(await sessionsOf(target.userId)).toHaveLength(0);
		expect(await identity.describeMissingSession(sessionToken)).toBe('session_revoked');
		const roleRows = await db
			.select()
			.from(schema.userRoles)
			.where(eq(schema.userRoles.userId, target.userId));
		expect(roleRows).toHaveLength(1);
		expect(roleRows[0]!.role).toBe('admin');
		const caps = await db
			.select()
			.from(schema.adminCapabilities)
			.where(eq(schema.adminCapabilities.userId, target.userId));
		expect(caps.map((c) => c.capability)).toEqual(['platform']);

		const changed = await identity.changeRole(admin, target.userId, 'tutor');
		expect(changed.previousRole).toBe('admin');
		expect(changed.user).toMatchObject({ role: 'tutor', capabilities: [] });
		expect(
			await db
				.select()
				.from(schema.adminCapabilities)
				.where(eq(schema.adminCapabilities.userId, target.userId))
		).toHaveLength(0);
		const audit = await auditRows('identity.role_changed');
		expect(audit).toHaveLength(2);
		expect(audit[0]!.details).toMatchObject({ previous_role: 'learner', role: 'admin' });
		expect(audit[1]!.details).toMatchObject({ previous_role: 'admin', role: 'tutor' });
		expect(await auditText()).not.toContain('promovida@example.test');
	});

	it('cambiar rol: no a sí mismo, no a un rol desconocido, no a cuenta inexistente, solo platform', async () => {
		const admin = await makeAdmin();
		const target = await insertUser({ email: 'destino@example.test', role: 'learner' });
		await expect(identity.changeRole(admin, admin.userId, 'learner')).rejects.toMatchObject({
			code: 'cannot_change_own_role'
		});
		await expect(identity.changeRole(admin, target.userId, 'superadmin')).rejects.toMatchObject({
			code: 'invalid_role'
		});
		await expect(identity.changeRole(admin, randomUUID(), 'learner')).rejects.toMatchObject({
			code: 'user_not_found'
		});
		await expect(identity.changeRole(target, admin.userId, 'learner')).rejects.toBeInstanceOf(
			AuthorizationError
		);
	});

	it('cerrar sesión en todos los dispositivos: borra todas y audita cada revocación', async () => {
		const user = await insertUser({ email: 'multi@example.test', role: 'learner' });
		const a = await insertSession(user.userId);
		const b = await insertSession(user.userId);
		const count = await identity.revokeAllSessions(user);
		expect(count).toBe(2);
		expect(await sessionsOf(user.userId)).toHaveLength(0);
		expect(await identity.describeMissingSession(a.sessionToken)).toBe('session_revoked');
		expect(await identity.describeMissingSession(b.sessionToken)).toBe('session_revoked');
		expect(await auditRows('identity.session_revoked')).toHaveLength(2);
		const summary = await auditRows('identity.sessions_revoked');
		expect(summary).toHaveLength(1);
		expect(summary[0]!.details).toMatchObject({ count: 2, reason: 'sign_out_all' });
		// Otra persona no se ve afectada.
		const other = await insertUser({ email: 'otra@example.test', role: 'learner' });
		const otherSession = await insertSession(other.userId);
		expect(await identity.revokeAllSessions(identityActor(other))).toBe(1);
		expect(await identity.describeMissingSession(otherSession.sessionToken)).toBe(
			'session_revoked'
		);
	});
});

function identityActor(user: {
	userId: string;
	email: string;
	displayName: string;
	role: 'learner' | 'tutor' | 'admin';
	capabilities: ('platform' | 'curator')[];
}) {
	return user;
}
