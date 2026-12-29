/**
 * Implementación Drizzle del puerto `IdentityRepository`.
 * Acceso a las tablas de `identity` y a `public.audit_log` (dueño: identity).
 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm';
import type {
	ActiveDeletionRecord,
	ConsentRecord,
	GrantConsentInput,
	GrantConsentResult,
	IdentityRepository,
	InvitationRecord,
	RevokeConsentInput,
	RevokeConsentResult,
	UserRecord,
	VerificationTokenRecord
} from '../../../ports/identity';
import { isConsentKind, type ConsentKind } from '../domain/consents';
import type { AdminCapability, Role } from '../domain/identity';
import {
	isAdminCapability,
	isInvitationStatus,
	isRole,
	isUserStatus,
	normalizeEmail
} from '../domain/identity';
import { buildAuditRow } from './audit';
import type { IdentityDb } from './db';
import { sha256Hex } from './hashing';
import { uuidv7 } from './ids';
import {
	adminCapabilities,
	auditLog,
	consents,
	dataRequests,
	invitations,
	sessions,
	userRoles,
	users,
	verificationTokens
} from './schema';
import type {
	AuditLogRow,
	ConsentRow,
	InvitationRow,
	UserRow,
	VerificationTokenRow
} from './schema';

type Tx = Parameters<Parameters<IdentityDb['transaction']>[0]>[0];
type Queryable = IdentityDb | Tx;

function narrowInvitation(row: InvitationRow): InvitationRecord {
	if (!isRole(row.role)) throw new Error('identity.invitations.role inválido');
	if (!isInvitationStatus(row.status)) throw new Error('identity.invitations.status inválido');
	return {
		id: row.id,
		email: row.email,
		role: row.role,
		capabilities: row.capabilities.filter(isAdminCapability),
		invitedBy: row.invitedBy,
		status: row.status,
		expiresAt: row.expiresAt,
		acceptedUserId: row.acceptedUserId,
		createdAt: row.createdAt
	};
}

function narrowUser(
	row: UserRow,
	role: Role | null,
	capabilities: readonly AdminCapability[]
): UserRecord {
	if (!isUserStatus(row.status)) throw new Error('identity.users.status inválido');
	return {
		id: row.id,
		email: row.email,
		emailVerified: row.emailVerified,
		displayName: row.displayName,
		status: row.status,
		disabledAt: row.disabledAt,
		createdAt: row.createdAt,
		role,
		capabilities: [...capabilities]
	};
}

function narrowVerificationToken(row: VerificationTokenRow): VerificationTokenRecord {
	return {
		identifier: row.identifier,
		token: row.token,
		expires: row.expires,
		failedAttempts: row.failedAttempts
	};
}

async function loadUser(q: Queryable, id: string): Promise<UserRecord | null> {
	const rows = await q.select().from(users).where(eq(users.id, id)).limit(1);
	const row = rows[0];
	if (!row) return null;
	const roleRows = await q
		.select({ role: userRoles.role })
		.from(userRoles)
		.where(eq(userRoles.userId, id))
		.limit(1);
	const capRows = await q
		.select({ capability: adminCapabilities.capability })
		.from(adminCapabilities)
		.where(eq(adminCapabilities.userId, id));
	const role = roleRows[0] && isRole(roleRows[0].role) ? roleRows[0].role : null;
	const capabilities = capRows.map((r) => r.capability).filter(isAdminCapability);
	return narrowUser(row, role, role === 'admin' ? capabilities : []);
}

async function insertSessionRevokedAudits(
	q: Queryable,
	input: { sessionTokens: readonly string[]; actorId: string | null; userId: string; at: Date; reason: string }
): Promise<void> {
	for (const sessionToken of input.sessionTokens) {
		await q.insert(auditLog).values(
			buildAuditRow({
				actorId: input.actorId,
				action: 'identity.session_revoked',
				subjectType: 'user',
				subjectId: input.userId,
				details: { token_hash: sha256Hex(sessionToken), reason: input.reason },
				at: input.at
			})
		);
	}
}

async function findUserByEmail(db: IdentityDb, rawEmail: string): Promise<UserRecord | null> {
	const email = normalizeEmail(rawEmail);
	const rows = await db
		.select({ id: users.id })
		.from(users)
		.where(sql`lower(${users.email}) = ${email}`)
		.limit(1);
	const found = rows[0];
	return found ? loadUser(db, found.id) : null;
}

async function findUserById(db: IdentityDb, id: string): Promise<UserRecord | null> {
	return loadUser(db, id);
}

async function findPendingInvitation(
	db: IdentityDb,
	rawEmail: string,
	now: Date
): Promise<InvitationRecord | null> {
	const email = normalizeEmail(rawEmail);
	const rows = await db
		.select()
		.from(invitations)
		.where(
			and(
				sql`lower(${invitations.email}) = ${email}`,
				eq(invitations.status, 'pending'),
				gt(invitations.expiresAt, now)
			)
		)
		.limit(1);
	const row = rows[0];
	return row ? narrowInvitation(row) : null;
}

async function findVerificationToken(
	db: IdentityDb,
	rawIdentifier: string
): Promise<VerificationTokenRecord | null> {
	const identifier = normalizeEmail(rawIdentifier);
	const rows = await db
		.select()
		.from(verificationTokens)
		.where(eq(verificationTokens.identifier, identifier))
		.orderBy(desc(verificationTokens.expires))
		.limit(1);
	const row = rows[0];
	return row ? narrowVerificationToken(row) : null;
}

async function countLinkRequests(
	db: IdentityDb,
	emailHash: string,
	since: Date
): Promise<number> {
	const rows = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(auditLog)
		.where(
			and(
				eq(auditLog.action, 'identity.link_requested'),
				gte(auditLog.at, since),
				sql`${auditLog.details} ->> 'email_hash' = ${emailHash}`
			)
		);
	return rows[0]?.count ?? 0;
}

async function listInvitations(db: IdentityDb): Promise<InvitationRecord[]> {
	const rows = await db.select().from(invitations).orderBy(desc(invitations.createdAt));
	return rows.map(narrowInvitation);
}

async function listUsers(db: IdentityDb): Promise<UserRecord[]> {
	const userRows = await db.select().from(users).orderBy(asc(users.createdAt));
	const roleRows = await db.select().from(userRoles);
	const capRows = await db.select().from(adminCapabilities);
	const roles = new Map<string, Role>();
	for (const row of roleRows) {
		if (isRole(row.role)) roles.set(row.userId, row.role);
	}
	const caps = new Map<string, AdminCapability[]>();
	for (const row of capRows) {
		if (!isAdminCapability(row.capability)) continue;
		const list = caps.get(row.userId) ?? [];
		list.push(row.capability);
		caps.set(row.userId, list);
	}
	return userRows.map((row) => {
		const role = roles.get(row.id) ?? null;
		return narrowUser(row, role, role === 'admin' ? (caps.get(row.id) ?? []) : []);
	});
}

async function isSessionRevoked(
	db: IdentityDb,
	tokenHash: string,
	since: Date
): Promise<boolean> {
	const rows = await db
		.select({ id: auditLog.id })
		.from(auditLog)
		.where(
			and(
				eq(auditLog.action, 'identity.session_revoked'),
				gte(auditLog.at, since),
				sql`${auditLog.details} ->> 'token_hash' = ${tokenHash}`
			)
		)
		.limit(1);
	return rows.length > 0;
}

async function insertAudit(
	db: IdentityDb,
	entry: Parameters<IdentityRepository['insertAudit']>[0]
): Promise<void> {
	await db.insert(auditLog).values(buildAuditRow(entry));
}

async function createInvitation(
	db: IdentityDb,
	input: Parameters<IdentityRepository['createInvitation']>[0]
): Promise<InvitationRecord> {
	const email = normalizeEmail(input.email);
	return await db.transaction(async (tx) => {
		// Una invitación pendiente por correo. Si la pendiente ya venció, se
		// marca `revoked` antes de crear la nueva (el índice único parcial lo exige).
		const pending = await tx
			.select()
			.from(invitations)
			.where(and(sql`lower(${invitations.email}) = ${email}`, eq(invitations.status, 'pending')))
			.limit(1);
		const existing = pending[0];
		if (existing) {
			if (existing.expiresAt.getTime() > Date.now()) {
				throw new Error('invitation_exists');
			}
			await tx
				.update(invitations)
				.set({ status: 'revoked' })
				.where(eq(invitations.id, existing.id));
		}
		const [row] = await tx
			.insert(invitations)
			.values({
				id: uuidv7(),
				email,
				role: input.role,
				capabilities: input.capabilities,
				invitedBy: input.invitedBy,
				status: 'pending',
				expiresAt: input.expiresAt,
				createdAt: new Date()
			})
			.returning();
		if (!row) throw new Error('No se pudo crear la invitación');
		return narrowInvitation(row);
	});
}

async function revokeInvitation(
	db: IdentityDb,
	id: string
): Promise<InvitationRecord | null> {
	const rows = await db
		.update(invitations)
		.set({ status: 'revoked' })
		.where(and(eq(invitations.id, id), eq(invitations.status, 'pending')))
		.returning();
	const row = rows[0];
	return row ? narrowInvitation(row) : null;
}

async function disableUserAndRevokeSessions(
	db: IdentityDb,
	input: Parameters<IdentityRepository['disableUserAndRevokeSessions']>[0]
): Promise<ReturnType<IdentityRepository['disableUserAndRevokeSessions']> extends Promise<infer R>
	? R
	: never> {
	return await db.transaction(async (tx) => {
		const existing = await tx
			.select({ id: users.id })
			.from(users)
			.where(eq(users.id, input.userId))
			.limit(1);
		if (!existing[0]) return null;
		await tx
			.update(users)
			.set({ status: 'disabled', disabledAt: input.at })
			.where(eq(users.id, input.userId));
		const deleted = await tx
			.delete(sessions)
			.where(eq(sessions.userId, input.userId))
			.returning({ sessionToken: sessions.sessionToken });
		await insertSessionRevokedAudits(tx, {
			sessionTokens: deleted.map((s) => s.sessionToken),
			actorId: input.actorId,
			userId: input.userId,
			at: input.at,
			reason: 'account_disabled'
		});
		const user = await loadUser(tx, input.userId);
		if (!user) return null;
		return { user, revokedSessions: deleted.length };
	});
}

async function changeUserRole(
	db: IdentityDb,
	input: Parameters<IdentityRepository['changeUserRole']>[0]
): Promise<ReturnType<IdentityRepository['changeUserRole']> extends Promise<infer R> ? R : never> {
	return await db.transaction(async (tx) => {
		const existing = await tx
			.select({ id: users.id })
			.from(users)
			.where(eq(users.id, input.userId))
			.limit(1);
		if (!existing[0]) return null;

		const currentRoles = await tx
			.select({ role: userRoles.role })
			.from(userRoles)
			.where(eq(userRoles.userId, input.userId));
		const previousRole =
			currentRoles[0] && isRole(currentRoles[0].role) ? currentRoles[0].role : null;

		// Una cuenta, un rol (MVP): se reemplaza, nunca se añade un segundo rol.
		await tx.delete(userRoles).where(eq(userRoles.userId, input.userId));
		await tx.insert(userRoles).values({
			userId: input.userId,
			role: input.role,
			grantedBy: input.grantedBy,
			grantedAt: input.at
		});

		if (input.role === 'admin') {
			if (input.capabilities !== null) {
				await tx
					.delete(adminCapabilities)
					.where(eq(adminCapabilities.userId, input.userId));
				for (const capability of input.capabilities) {
					await tx
						.insert(adminCapabilities)
						.values({ userId: input.userId, capability });
				}
			}
		} else {
			await tx.delete(adminCapabilities).where(eq(adminCapabilities.userId, input.userId));
		}

		const deleted = await tx
			.delete(sessions)
			.where(eq(sessions.userId, input.userId))
			.returning({ sessionToken: sessions.sessionToken });
		await insertSessionRevokedAudits(tx, {
			sessionTokens: deleted.map((s) => s.sessionToken),
			actorId: input.actorId,
			userId: input.userId,
			at: input.at,
			reason: 'role_changed'
		});
		const user = await loadUser(tx, input.userId);
		if (!user) return null;
		return { user, previousRole, revokedSessions: deleted.length };
	});
}

async function revokeSessionsForUser(
	db: IdentityDb,
	input: Parameters<IdentityRepository['revokeSessionsForUser']>[0]
): Promise<number> {
	return await db.transaction(async (tx) => {
		const deleted = await tx
			.delete(sessions)
			.where(eq(sessions.userId, input.userId))
			.returning({ sessionToken: sessions.sessionToken });
		await insertSessionRevokedAudits(tx, {
			sessionTokens: deleted.map((s) => s.sessionToken),
			actorId: input.actorId,
			userId: input.userId,
			at: input.at,
			reason: input.reason
		});
		return deleted.length;
	});
}

async function revokeSessionByToken(
	db: IdentityDb,
	input: { sessionToken: string; at: Date }
): Promise<{ userId: string } | null> {
	return await db.transaction(async (tx) => {
		const deleted = await tx
			.delete(sessions)
			.where(eq(sessions.sessionToken, input.sessionToken))
			.returning({ userId: sessions.userId, sessionToken: sessions.sessionToken });
		const row = deleted[0];
		if (!row) return null;
		await tx.insert(auditLog).values(
			buildAuditRow({
				actorId: row.userId,
				action: 'identity.session_revoked',
				subjectType: 'user',
				subjectId: row.userId,
				details: { token_hash: sha256Hex(row.sessionToken), reason: 'sign_out' },
				at: input.at
			})
		);
		await tx.insert(auditLog).values(
			buildAuditRow({
				actorId: row.userId,
				action: 'identity.sign_out',
				subjectType: 'user',
				subjectId: row.userId,
				details: {},
				at: input.at
			})
		);
		return { userId: row.userId };
	});
}

async function incrementVerificationAttempts(
	db: IdentityDb,
	rawIdentifier: string,
	token: string
): Promise<number | null> {
	const identifier = normalizeEmail(rawIdentifier);
	const rows = await db
		.update(verificationTokens)
		.set({ failedAttempts: sql`${verificationTokens.failedAttempts} + 1` })
		.where(
			and(
				eq(verificationTokens.identifier, identifier),
				eq(verificationTokens.token, token)
			)
		)
		.returning({ failedAttempts: verificationTokens.failedAttempts });
	return rows[0]?.failedAttempts ?? null;
}

async function deleteVerificationToken(
	db: IdentityDb,
	rawIdentifier: string,
	token: string
): Promise<void> {
	const identifier = normalizeEmail(rawIdentifier);
	await db
		.delete(verificationTokens)
		.where(
			and(
				eq(verificationTokens.identifier, identifier),
				eq(verificationTokens.token, token)
			)
		);
}

// ---------------------------------------------------------------------------
// H-306 · consentimientos (`identity.consents`)
// ---------------------------------------------------------------------------

function narrowConsent(row: ConsentRow): ConsentRecord {
	if (!isConsentKind(row.kind)) throw new Error('identity.consents.kind inválido');
	return {
		id: row.id,
		userId: row.userId,
		kind: row.kind,
		subjectId: row.subjectId,
		documentVersion: row.documentVersion,
		grantedAt: row.grantedAt,
		revokedAt: row.revokedAt
	};
}

/** Condición de sujeto: `null` se compara con IS NULL (coherente con el índice `coalesce`). */
function consentSubject(subjectId: string | null) {
	return subjectId === null ? isNull(consents.subjectId) : eq(consents.subjectId, subjectId);
}

function consentActiveWhere(userId: string, kind: ConsentKind, subjectId: string | null) {
	return and(
		eq(consents.userId, userId),
		eq(consents.kind, kind),
		consentSubject(subjectId),
		isNull(consents.revokedAt)
	);
}

async function listConsents(db: IdentityDb, userId: string): Promise<ConsentRecord[]> {
	const rows = await db
		.select()
		.from(consents)
		.where(eq(consents.userId, userId))
		.orderBy(desc(consents.grantedAt), desc(consents.id));
	return rows.map(narrowConsent);
}

async function findActiveConsent(
	db: IdentityDb,
	userId: string,
	kind: ConsentKind,
	subjectId: string | null
): Promise<ConsentRecord | null> {
	const rows = await db
		.select()
		.from(consents)
		.where(consentActiveWhere(userId, kind, subjectId))
		.limit(1);
	return rows[0] ? narrowConsent(rows[0]) : null;
}

/** Código SQLSTATE de una violación de unicidad (pg o DrizzleQueryError). */
function uniqueViolationCode(caught: unknown): string | null {
	if (!caught || typeof caught !== 'object') return null;
	const record = caught as { code?: unknown; cause?: { code?: unknown } };
	if (typeof record.code === 'string') return record.code;
	if (record.cause && typeof record.cause.code === 'string') return record.cause.code;
	return null;
}

async function grantConsent(db: IdentityDb, input: GrantConsentInput): Promise<GrantConsentResult> {
	try {
		return await db.transaction(async (tx) => {
			// `FOR UPDATE` serializa dos concesiones del mismo (user, kind, subject):
			// la segunda ve la fila recién insertada y no choca con el índice parcial.
			const activeRows = await tx
				.select()
				.from(consents)
				.where(consentActiveWhere(input.userId, input.kind, input.subjectId))
				.limit(1)
				.for('update');
			const active = activeRows[0];
			if (active && active.documentVersion === input.documentVersion) {
				return {
					status: 'already_active' as const,
					consent: narrowConsent(active),
					supersededVersion: null
				};
			}
			let supersededVersion: string | null = null;
			if (active) {
				// Versión nueva del documento: se revoca la fila activa anterior
				// (solo `revoked_at`; el resto de la fila queda intacto) y se inserta
				// la nueva. El historial es la prueba de qué versión se aceptó.
				await tx
					.update(consents)
					.set({ revokedAt: input.grantedAt })
					.where(and(eq(consents.id, active.id), isNull(consents.revokedAt)));
				supersededVersion = active.documentVersion;
			}
			const rows = await tx
				.insert(consents)
				.values({
					id: uuidv7(),
					userId: input.userId,
					kind: input.kind,
					subjectId: input.subjectId,
					documentVersion: input.documentVersion,
					grantedAt: input.grantedAt,
					revokedAt: null
				})
				.returning();
			const inserted = rows[0];
			if (!inserted) throw new Error('identity.consents: no se insertó la fila');
			return {
				status: 'granted' as const,
				consent: narrowConsent(inserted),
				supersededVersion
			};
		});
	} catch (caught) {
		// Carrera con otra concesión: si ya hay una activa con la misma versión,
		// la petición es idempotente (`already_active`); si no, se propaga.
		if (uniqueViolationCode(caught) === '23505') {
			const active = await findActiveConsent(db, input.userId, input.kind, input.subjectId);
			if (active && active.documentVersion === input.documentVersion) {
				return { status: 'already_active', consent: active, supersededVersion: null };
			}
		}
		throw caught;
	}
}

async function revokeConsent(db: IdentityDb, input: RevokeConsentInput): Promise<RevokeConsentResult> {
	return await db.transaction(async (tx) => {
		const activeRows = await tx
			.select()
			.from(consents)
			.where(consentActiveWhere(input.userId, input.kind, input.subjectId))
			.limit(1)
			.for('update');
		const active = activeRows[0];
		if (!active) return { status: 'not_active' as const, consent: null };
		const rows = await tx
			.update(consents)
			.set({ revokedAt: input.revokedAt })
			.where(and(eq(consents.id, active.id), isNull(consents.revokedAt)))
			.returning();
		const updated = rows[0];
		return updated
			? { status: 'revoked' as const, consent: narrowConsent(updated) }
			: { status: 'not_active' as const, consent: null };
	});
}

/**
 * H-608 · ¿La cuenta tiene una solicitud de borrado en gracia vigente?
 * Solo esas cuentas desactivadas pueden pedir enlace mágico (para entrar a
 * MyData y cancelar); una baja administrativa sigue sin poder iniciar sesión.
 */
async function hasGraceDeletion(db: IdentityDb, userId: string, now: Date): Promise<boolean> {
	const rows = await db
		.select({ id: dataRequests.id })
		.from(dataRequests)
		.where(
			and(
				eq(dataRequests.userId, userId),
				eq(dataRequests.kind, 'deletion'),
				eq(dataRequests.status, 'grace'),
				gt(dataRequests.dueAt, now)
			)
		)
		.limit(1);
	return rows.length > 0;
}

/** H-608 · Solicitud de borrado en gracia o procesándose (bloquea el resto de la app). */
async function getActiveDeletion(
	db: IdentityDb,
	userId: string
): Promise<ActiveDeletionRecord | null> {
	const rows = await db
		.select({
			id: dataRequests.id,
			status: dataRequests.status,
			requestedAt: dataRequests.requestedAt,
			dueAt: dataRequests.dueAt
		})
		.from(dataRequests)
		.where(
			and(
				eq(dataRequests.userId, userId),
				eq(dataRequests.kind, 'deletion'),
				inArray(dataRequests.status, ['grace', 'processing'])
			)
		)
		.orderBy(desc(dataRequests.requestedAt))
		.limit(1);
	const row = rows[0];
	if (!row) return null;
	return {
		id: row.id,
		status: row.status === 'processing' ? 'processing' : 'grace',
		requestedAt: row.requestedAt,
		dueAt: row.dueAt
	};
}

async function ping(db: IdentityDb): Promise<void> {
	await db.execute(sql`select 1`);
}

export function createDrizzleIdentityRepository(db: IdentityDb): IdentityRepository {
	return {
		ping: () => ping(db),
		findUserByEmail: (email) => findUserByEmail(db, email),
		findUserById: (id) => findUserById(db, id),
		findPendingInvitation: (email, now) => findPendingInvitation(db, email, now),
		findVerificationToken: (identifier) => findVerificationToken(db, identifier),
		countLinkRequests: (emailHash, since) => countLinkRequests(db, emailHash, since),
		listInvitations: () => listInvitations(db),
		listUsers: () => listUsers(db),
		hasGraceDeletion: (userId, now) => hasGraceDeletion(db, userId, now),
		getActiveDeletion: (userId) => getActiveDeletion(db, userId),
		isSessionRevoked: (tokenHash, since) => isSessionRevoked(db, tokenHash, since),
		insertAudit: (entry) => insertAudit(db, entry),
		createInvitation: (input) => createInvitation(db, input),
		revokeInvitation: (id) => revokeInvitation(db, id),
		disableUserAndRevokeSessions: (input) => disableUserAndRevokeSessions(db, input),
		changeUserRole: (input) => changeUserRole(db, input),
		revokeSessionsForUser: (input) => revokeSessionsForUser(db, input),
		revokeSessionByToken: (input) => revokeSessionByToken(db, input),
		incrementVerificationAttempts: (identifier, token) =>
			incrementVerificationAttempts(db, identifier, token),
		deleteVerificationToken: (identifier, token) =>
			deleteVerificationToken(db, identifier, token),
		listConsents: (userId) => listConsents(db, userId),
		findActiveConsent: (userId, kind, subjectId) => findActiveConsent(db, userId, kind, subjectId),
		grantConsent: (input) => grantConsent(db, input),
		revokeConsent: (input) => revokeConsent(db, input)
	};
}

export type { AuditLogRow };
