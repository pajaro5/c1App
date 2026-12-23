/**
 * H-004/H-005 · Invitaciones, registro cerrado, seed y bootstrap del primer admin.
 * RN-56 (invitación vigente 7 días, rol fijado por la invitación), ADR-035,
 * ADR-041 (el rol tutor se conserva en el enum/seed sin superficies).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
	acquireTestLock,
	auditRows,
	auditText,
	closeAll,
	db,
	identity,
	insertInvitation,
	insertUser,
	resetIdentityTables
} from './helpers';
import * as schema from '../../../src/lib/server/modules/identity/infrastructure/schema';
import { createAuthAdapter } from '../../../src/lib/server/auth/adapter';
import { AuthorizationError, IdentityRuleError } from '../../../src/lib/server/modules/identity/application/errors';

const adapter = createAuthAdapter();
const ADMIN_EMAIL = 'admin@example.test';
const INVITED_EMAIL = 'nueva@example.test';

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});

async function makeAdmin(capabilities: ('platform' | 'curator')[] = ['platform', 'curator']) {
	return await insertUser({ email: ADMIN_EMAIL, role: 'admin', capabilities });
}

describe('H-004/H-005 · invitaciones (admin platform)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('crea la invitación con el rol fijado, vale 7 días, queda pendiente y se audita sin PII', async () => {
		const admin = await makeAdmin();
		const { invitation } = await identity.createInvitation(admin, {
			email: INVITED_EMAIL,
			role: 'learner'
		});
		expect(invitation).toMatchObject({
			email: INVITED_EMAIL,
			role: 'learner',
			capabilities: [],
			status: 'pending',
			invitedBy: admin.userId,
			acceptedUserId: null
		});
		const days = (invitation.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
		expect(days).toBeGreaterThan(6.9);
		expect(days).toBeLessThanOrEqual(7.01);
		const audit = await auditRows('identity.invitation_created');
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			actorId: admin.userId,
			subjectType: 'invitation',
			subjectId: invitation.id
		});
		expect(JSON.stringify(audit[0]!.details)).not.toContain(INVITED_EMAIL);
		expect(audit[0]!.details).toHaveProperty('email_hash');
		expect(await auditText()).not.toContain(INVITED_EMAIL);
	});

	it('un aprendiz no puede invitar: 403 forbidden_role y no se crea nada', async () => {
		const learner = await insertUser({ email: 'l@example.test', role: 'learner' });
		await expect(
			identity.createInvitation(learner, { email: INVITED_EMAIL, role: 'learner' })
		).rejects.toMatchObject({ name: 'AuthorizationError' });
		try {
			await identity.createInvitation(learner, { email: INVITED_EMAIL, role: 'learner' });
		} catch (caught) {
			expect(caught).toBeInstanceOf(AuthorizationError);
			expect((caught as AuthorizationError).decision).toEqual({
				allowed: false,
				status: 403,
				code: 'forbidden_role'
			});
		}
		expect(await db.select().from(schema.invitations)).toHaveLength(0);
	});

	it('un admin sin capacidad platform (solo curator) no puede invitar: 403 missing_capability', async () => {
		const curator = await insertUser({
			email: 'curator@example.test',
			role: 'admin',
			capabilities: ['curator']
		});
		await expect(
			identity.createInvitation(curator, { email: INVITED_EMAIL, role: 'learner' })
		).rejects.toMatchObject({
			decision: { allowed: false, status: 403, code: 'missing_capability', requiredCapability: 'platform' }
		});
	});

	it('el rol lo fija la invitación: solo admin puede llevar capacidades y solo válidas', async () => {
		const admin = await makeAdmin();
		await expect(
			identity.createInvitation(admin, {
				email: INVITED_EMAIL,
				role: 'learner',
				capabilities: ['platform']
			})
		).rejects.toMatchObject({ code: 'invalid_capabilities' });
		await expect(
			identity.createInvitation(admin, {
				email: INVITED_EMAIL,
				role: 'admin',
				capabilities: ['root']
			})
		).rejects.toMatchObject({ code: 'invalid_capabilities' });
		await expect(
			identity.createInvitation(admin, { email: INVITED_EMAIL, role: 'superadmin' })
		).rejects.toMatchObject({ code: 'invalid_role' });
		await expect(
			identity.createInvitation(admin, { email: 'no-es-correo', role: 'learner' })
		).rejects.toMatchObject({ code: 'invalid_email' });
		// Válida: admin + platform deduplicado.
		const { invitation } = await identity.createInvitation(admin, {
			email: INVITED_EMAIL,
			role: 'admin',
			capabilities: ['platform', 'platform']
		});
		expect(invitation.capabilities).toEqual(['platform']);
	});

	it('invitación para un correo que ya tiene cuenta → account_exists; duplicada pendiente → invitation_exists', async () => {
		const admin = await makeAdmin();
		await insertUser({ email: INVITED_EMAIL, role: 'learner' });
		await expect(
			identity.createInvitation(admin, { email: INVITED_EMAIL, role: 'learner' })
		).rejects.toMatchObject({ code: 'account_exists' });
		await insertInvitation({ email: 'otra@example.test', role: 'learner' });
		await expect(
			identity.createInvitation(admin, { email: 'otra@example.test', role: 'learner' })
		).rejects.toMatchObject({ code: 'invitation_exists' });
	});

	it('una invitación pendiente vencida se revoca y se reemplaza por una nueva', async () => {
		const admin = await makeAdmin();
		const old = await insertInvitation({
			email: INVITED_EMAIL,
			role: 'learner',
			expiresAt: new Date(Date.now() - 60_000)
		});
		const { invitation } = await identity.createInvitation(admin, {
			email: INVITED_EMAIL,
			role: 'learner'
		});
		expect(invitation.id).not.toBe(old.id);
		const rows = await db.select().from(schema.invitations);
		expect(rows).toHaveLength(2);
		expect(rows.find((r) => r.id === old.id)!.status).toBe('revoked');
		expect(rows.find((r) => r.id === invitation.id)!.status).toBe('pending');
	});

	it('revocar una invitación pendiente la deja revoked y se audita; revocar dos veces → invitation_not_found', async () => {
		const admin = await makeAdmin();
		const { invitation } = await identity.createInvitation(admin, {
			email: INVITED_EMAIL,
			role: 'learner'
		});
		const revoked = await identity.revokeInvitation(admin, invitation.id);
		expect(revoked.status).toBe('revoked');
		expect(await auditRows('identity.invitation_revoked')).toHaveLength(1);
		await expect(identity.revokeInvitation(admin, invitation.id)).rejects.toMatchObject({
			code: 'invitation_not_found'
		});
	});

	it('listar invitaciones/cuentas es solo admin platform; los correos no van a la auditoría', async () => {
		const admin = await makeAdmin();
		const learner = await insertUser({ email: 'l@example.test', role: 'learner' });
		await identity.createInvitation(admin, { email: INVITED_EMAIL, role: 'learner' });
		const invitations = await identity.listInvitations(admin);
		expect(invitations.map((i) => i.email)).toEqual([INVITED_EMAIL]);
		const accounts = await identity.listAccounts(admin);
		expect(accounts.map((a) => a.email).sort()).toEqual(['admin@example.test', 'l@example.test']);
		// El admin no ve más de lo necesario: la vista de cuenta no trae datos de aprendizaje.
		expect(Object.keys(accounts[0]!)).not.toContain('progress');
		await expect(identity.listInvitations(learner)).rejects.toBeInstanceOf(AuthorizationError);
		await expect(identity.listAccounts(learner)).rejects.toBeInstanceOf(AuthorizationError);
		const curator = await insertUser({
			email: 'curator@example.test',
			role: 'admin',
			capabilities: ['curator']
		});
		await expect(identity.listInvitations(curator)).rejects.toMatchObject({
			decision: { code: 'missing_capability' }
		});
		expect(await auditText()).not.toContain('l@example.test');
	});
});

describe('H-004 · seed de desarrollo y bootstrap del primer admin', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('seed: crea invitaciones pendientes para learner, tutor y admin; idempotente y sin cuentas', async () => {
		const items = [
			{ email: 'learner@example.test', role: 'learner' },
			{ email: 'tutor@example.test', role: 'tutor' },
			{ email: 'admin@example.test', role: 'admin', capabilities: ['platform', 'curator'] }
		] as const;
		const first = await identity.seedDevInvitations(items);
		expect(first.created).toHaveLength(3);
		expect(first.skipped).toHaveLength(0);
		const rows = await db.select().from(schema.invitations);
		expect(rows).toHaveLength(3);
		expect(rows.every((r) => r.status === 'pending' && r.invitedBy === null)).toBe(true);
		const adminInvite = rows.find((r) => r.role === 'admin')!;
		expect(adminInvite.capabilities).toEqual(['platform', 'curator']);
		expect(rows.find((r) => r.role === 'learner')!.capabilities).toEqual([]);
		expect(rows.find((r) => r.role === 'tutor')!.capabilities).toEqual([]);
		expect(await db.select().from(schema.users)).toHaveLength(0);
		const second = await identity.seedDevInvitations(items);
		expect(second.created).toHaveLength(0);
		expect(second.skipped).toHaveLength(3);
		expect(await db.select().from(schema.invitations)).toHaveLength(3);
		expect(await auditText()).not.toContain('learner@example.test');
	});

	it('seed: omite correos que ya tienen cuenta y no crea invitaciones para ellos', async () => {
		await insertUser({ email: 'learner@example.test', role: 'learner' });
		const result = await identity.seedDevInvitations([
			{ email: 'learner@example.test', role: 'learner' },
			{ email: 'tutor@example.test', role: 'tutor' }
		]);
		expect(result.created).toEqual(['tutor@example.test']);
		expect(result.skipped).toEqual(['learner@example.test']);
	});

	it('admin:bootstrap crea invitación admin (invited_by nulo, ambas capacidades) y audita; es idempotente', async () => {
		const result = await identity.bootstrapFirstAdmin(ADMIN_EMAIL);
		expect(result.status).toBe('created');
		if (result.status !== 'created') throw new Error('esperaba created');
		expect(result.invitation).toMatchObject({
			email: ADMIN_EMAIL,
			role: 'admin',
			capabilities: ['platform', 'curator'],
			status: 'pending',
			invitedBy: null
		});
		expect(await auditRows('identity.admin_bootstrapped')).toHaveLength(1);
		expect(await auditRows('identity.admin_bootstrapped')).toHaveLength(1);
		expect(await auditText()).not.toContain(ADMIN_EMAIL);
		expect((await identity.bootstrapFirstAdmin(ADMIN_EMAIL)).status).toBe('already_invited');
	});

	it('admin:bootstrap no hace nada si ya existe un admin (aunque sea otro correo)', async () => {
		await insertUser({ email: 'otro-admin@example.test', role: 'admin', capabilities: ['platform'] });
		expect((await identity.bootstrapFirstAdmin(ADMIN_EMAIL)).status).toBe('admin_exists');
		expect(await db.select().from(schema.invitations)).toHaveLength(0);
	});

	it('admin:bootstrap no convierte en admin a una cuenta existente', async () => {
		await insertUser({ email: ADMIN_EMAIL, role: 'learner' });
		expect((await identity.bootstrapFirstAdmin(ADMIN_EMAIL)).status).toBe('account_exists');
		expect(await db.select().from(schema.invitations)).toHaveLength(0);
	});

	it('admin:bootstrap con correo inválido o vacío → invalid_email', async () => {
		await expect(identity.bootstrapFirstAdmin('')).rejects.toBeInstanceOf(IdentityRuleError);
		await expect(identity.bootstrapFirstAdmin('no-es-correo')).rejects.toMatchObject({
			code: 'invalid_email'
		});
	});
});

describe('H-004 · aceptar invitación al iniciar sesión (registro cerrado, transacción)', () => {
	beforeEach(async () => {
		await resetIdentityTables();
	});

	it('primer ingreso con invitación learner: crea cuenta activa, rol learner, acepta invitación y audita', async () => {
		const admin = await makeAdmin();
		const { invitation } = await identity.createInvitation(admin, {
			email: 'ana.garcia@example.test',
			role: 'learner'
		});
		const user = await adapter.createUser?.({
			id: 'id-que-ignora-authjs',
			email: 'ana.garcia@example.test',
			emailVerified: null
		});
		expect(user).toMatchObject({
			email: 'ana.garcia@example.test',
			role: 'learner',
			capabilities: [],
			status: 'active',
			displayName: 'Ana Garcia'
		});
		expect(typeof user!.id).toBe('string');
		expect(user!.id).not.toBe('id-que-ignora-authjs');
		expect(user!.emailVerified).toBeInstanceOf(Date);

		const userRows = await db.select().from(schema.users);
		expect(userRows).toHaveLength(2); // el admin actor + la cuenta nueva
		expect(userRows.find((row) => row.id === user!.id)!.status).toBe('active');
		const roleRows = await db
			.select()
			.from(schema.userRoles)
			.where(eq(schema.userRoles.userId, user!.id));
		expect(roleRows).toHaveLength(1);
		expect(roleRows[0]).toMatchObject({ role: 'learner', grantedBy: admin.userId });
		expect(
			await db
				.select()
				.from(schema.adminCapabilities)
				.where(eq(schema.adminCapabilities.userId, user!.id))
		).toHaveLength(0);

		const invRows = await db.select().from(schema.invitations);
		expect(invRows[0]).toMatchObject({
			id: invitation.id,
			status: 'accepted',
			acceptedUserId: user!.id
		});
		expect(await auditRows('identity.invitation_accepted')).toHaveLength(1);
	});

	it('invitación admin: crea rol admin con exactamente sus capacidades y un solo rol', async () => {
		const admin = await makeAdmin();
		await identity.createInvitation(admin, {
			email: 'nuevo-admin@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		const user = await adapter.createUser?.({
			id: 'x',
			email: 'nuevo-admin@example.test',
			emailVerified: null,
			name: 'Nuevo Admin'
		});
		expect(user).toMatchObject({
			role: 'admin',
			capabilities: ['platform'],
			displayName: 'Nuevo Admin'
		});
		const roleRows = await db
			.select()
			.from(schema.userRoles)
			.where(eq(schema.userRoles.userId, user!.id));
		expect(roleRows).toHaveLength(1);
		const caps = await db
			.select()
			.from(schema.adminCapabilities)
			.where(eq(schema.adminCapabilities.userId, user!.id));
		expect(caps.map((c) => c.capability)).toEqual(['platform']);
	});

	it('sin invitación no se crea cuenta (aunque el callback dejara pasar: defensa en profundidad)', async () => {
		await expect(
			adapter.createUser?.({
				id: 'x',
				email: 'sin-invitacion@example.test',
				emailVerified: null
			})
		).rejects.toThrow('invitation_required');
		expect(await db.select().from(schema.users)).toHaveLength(0);
	});

	it('invitación vencida: no se crea cuenta y no se acepta', async () => {
		await insertInvitation({
			email: 'tarde@example.test',
			role: 'learner',
			expiresAt: new Date(Date.now() - 1000)
		});
		await expect(
			adapter.createUser?.({ id: 'x', email: 'tarde@example.test', emailVerified: null })
		).rejects.toThrow('invitation_required');
		expect(await db.select().from(schema.users)).toHaveLength(0);
		expect((await db.select().from(schema.invitations))[0]!.status).toBe('pending');
	});

	it('la invitación se acepta una sola vez (segundo createUser falla y no duplica la cuenta)', async () => {
		await insertInvitation({ email: 'una@example.test', role: 'learner' });
		const first = await adapter.createUser?.({
			id: 'x',
			email: 'una@example.test',
			emailVerified: null
		});
		expect(first).toBeTruthy();
		await expect(
			adapter.createUser?.({ id: 'y', email: 'una@example.test', emailVerified: null })
		).rejects.toThrow();
		expect(await db.select().from(schema.users)).toHaveLength(1);
	});

	it('una cuenta no puede tener dos roles en el MVP (índice único + política de reemplazo)', async () => {
		await insertInvitation({ email: 'un-rol@example.test', role: 'learner' });
		const user = await adapter.createUser?.({
			id: 'x',
			email: 'un-rol@example.test',
			emailVerified: null
		});
		await expect(
			db.insert(schema.userRoles).values({ userId: user!.id, role: 'tutor' })
		).rejects.toThrow();
		expect(await db.select().from(schema.userRoles)).toHaveLength(1);
	});

	it('una cuenta con rol no admin no puede tener capacidades (regla de aplicación, con test)', async () => {
		const admin = await makeAdmin();
		const learner = await insertUser({ email: 'l@example.test', role: 'learner' });
		// El servicio nunca deja capacidades a un rol no admin...
		await expect(
			identity.changeRole(admin, learner.userId, 'learner', ['platform'])
		).rejects.toMatchObject({ code: 'invalid_capabilities' });
		// ...y al degradar a un admin se borran las suyas.
		const admin2 = await insertUser({
			email: 'admin2@example.test',
			role: 'admin',
			capabilities: ['platform', 'curator']
		});
		const result = await identity.changeRole(admin, admin2.userId, 'learner');
		expect(result.user.role).toBe('learner');
		expect(result.user.capabilities).toEqual([]);
		expect(await db.select().from(schema.adminCapabilities)).toHaveLength(2); // solo las del admin actor
		expect(
			(await db.select().from(schema.users).where(eq(schema.users.id, admin2.userId)))[0]!.status
		).toBe('active');
	});
});
