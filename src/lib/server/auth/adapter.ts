/**
 * Adaptador de Auth.js sobre el schema `identity` (H-004).
 *
 * Se implementa a mano (no se usa `@auth/drizzle-adapter`) para poder:
 * - aceptar la invitación en la MISMA transacción que crea la cuenta y el rol
 *   (RN-56; `users` no tiene estado 'invited');
 * - guardar solo el hash del token de verificación que ya calcula Auth.js
 *   (`sha256(<código><AUTH_SECRET>)`) y hacerlo de un solo uso;
 * - devolver rol y capacidades en la sesión, leídos de la base en cada petición;
 * - no guardar access_token ni refresh_token de Google (ADR-029).
 */
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { SvelteKitAuthConfig } from '@auth/sveltekit';
import {
	capabilitiesForRole,
	displayNameFromEmail,
	isAdminCapability,
	isRole,
	isUserStatus,
	isValidEmail,
	normalizeEmail
} from '../modules/identity/domain/identity';
import type { AdminCapability, Role } from '../modules/identity/domain/identity';
import { buildAuditRow } from '../modules/identity/infrastructure/audit';
import { uuidv7 } from '../modules/identity/infrastructure/ids';
import {
	accounts,
	adminCapabilities,
	auditLog,
	invitations,
	sessions,
	userRoles,
	users,
	verificationTokens
} from '../modules/identity/infrastructure/schema';
import { getIdentityDb } from './identity';

type AuthAdapter = NonNullable<SvelteKitAuthConfig['adapter']>;

interface AdapterUserWithIdentity {
	id: string;
	email: string;
	emailVerified: Date | null;
	name: string | null;
	image: string | null;
	displayName: string;
	status: 'active' | 'disabled';
	role: Role | null;
	capabilities: AdminCapability[];
}

const MAX_DISPLAY_NAME_LENGTH = 120;

function toAdapterUser(
	id: string,
	email: string,
	emailVerified: Date | null,
	displayName: string,
	status: 'active' | 'disabled',
	role: Role | null,
	capabilities: AdminCapability[]
): AdapterUserWithIdentity {
	return {
		id,
		email,
		emailVerified,
		name: displayName,
		image: null,
		displayName,
		status,
		role,
		capabilities: role === 'admin' ? capabilities : []
	};
}

async function loadAdapterUser(id: string): Promise<AdapterUserWithIdentity | null> {
	const db = getIdentityDb();
	const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
	const row = rows[0];
	if (!row) return null;
	const roleRows = await db
		.select({ role: userRoles.role })
		.from(userRoles)
		.where(eq(userRoles.userId, id))
		.limit(1);
	const capRows = await db
		.select({ capability: adminCapabilities.capability })
		.from(adminCapabilities)
		.where(eq(adminCapabilities.userId, id));
	const role = roleRows[0] && isRole(roleRows[0].role) ? roleRows[0].role : null;
	const capabilities = capRows.map((r) => r.capability).filter(isAdminCapability);
	return toAdapterUser(
		row.id,
		row.email,
		row.emailVerified,
		row.displayName,
		isUserStatus(row.status) ? row.status : 'disabled',
		role,
		capabilities
	);
}

async function loadAdapterUserByEmail(rawEmail: string): Promise<AdapterUserWithIdentity | null> {
	const db = getIdentityDb();
	const email = normalizeEmail(rawEmail);
	const rows = await db
		.select({ id: users.id })
		.from(users)
		.where(sql`lower(${users.email}) = ${email}`)
		.limit(1);
	const found = rows[0];
	return found ? loadAdapterUser(found.id) : null;
}

export function createAuthAdapter(): AuthAdapter {
	const adapter: AuthAdapter = {
		/**
		 * Se llama cuando el correo verificado (enlace/código o Google) no tiene
		 * cuenta. Acepta la invitación pendiente y vigente en una transacción:
		 * crea la cuenta, le da el rol (y capacidades si es admin), marca la
		 * invitación como aceptada y lo audita. Sin invitación no crea nada.
		 */
		async createUser(params) {
			const db = getIdentityDb();
			const now = new Date();
			const email = normalizeEmail(params.email);
			if (!isValidEmail(email)) throw new Error('invalid_email');
			const name =
				(typeof params.name === 'string' && params.name.trim().length > 0
					? params.name.trim()
					: displayNameFromEmail(email)
				).slice(0, MAX_DISPLAY_NAME_LENGTH);
			const emailVerified = params.emailVerified ?? now;

			return await db.transaction(async (tx) => {
				const invitationRows = await tx
					.select()
					.from(invitations)
					.where(
						and(
							sql`lower(${invitations.email}) = ${email}`,
							eq(invitations.status, 'pending'),
							gt(invitations.expiresAt, now)
						)
					)
					.limit(1)
					.for('update');
				const invitation = invitationRows[0];
				if (!invitation) throw new Error('invitation_required');
				if (!isRole(invitation.role)) throw new Error('invalid_invitation_role');
				const role = invitation.role;
				const invitationCapabilities = invitation.capabilities.filter(isAdminCapability);
				const capabilities = capabilitiesForRole(role, invitationCapabilities);
				if (role !== 'admin' && invitationCapabilities.length > 0) {
					throw new Error('invalid_invitation_capabilities');
				}

				const userId = uuidv7();
				await tx.insert(users).values({
					id: userId,
					email,
					emailVerified,
					displayName: name,
					status: 'active',
					createdAt: now
				});
				await tx.insert(userRoles).values({
					userId,
					role,
					grantedBy: invitation.invitedBy ?? null,
					grantedAt: now
				});
				for (const capability of capabilities) {
					await tx.insert(adminCapabilities).values({ userId, capability });
				}
				const accepted = await tx
					.update(invitations)
					.set({ status: 'accepted', acceptedUserId: userId })
					.where(and(eq(invitations.id, invitation.id), eq(invitations.status, 'pending')))
					.returning({ id: invitations.id });
				if (accepted.length === 0) throw new Error('invitation_already_accepted');
				await tx.insert(auditLog).values(
					buildAuditRow({
						actorId: userId,
						action: 'identity.invitation_accepted',
						subjectType: 'invitation',
						subjectId: invitation.id,
						details: { role, capabilities },
						at: now
					})
				);
				return toAdapterUser(
					userId,
					email,
					emailVerified,
					name,
					'active',
					role,
					capabilities
				);
			});
		},

		async getUser(id) {
			return await loadAdapterUser(id);
		},

		async getUserByEmail(email) {
			return await loadAdapterUserByEmail(email);
		},

		async getUserByAccount({ provider, providerAccountId }) {
			const db = getIdentityDb();
			const rows = await db
				.select({ userId: accounts.userId })
				.from(accounts)
				.where(
					and(
						eq(accounts.provider, provider),
						eq(accounts.providerAccountId, providerAccountId)
					)
				)
				.limit(1);
			const found = rows[0];
			return found ? loadAdapterUser(found.userId) : null;
		},

		async updateUser(params) {
			const db = getIdentityDb();
			const patch: { emailVerified?: Date | null; displayName?: string } = {};
			if (params.emailVerified !== undefined) patch.emailVerified = params.emailVerified;
			if (typeof params.name === 'string' && params.name.trim().length > 0) {
				patch.displayName = params.name.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
			}
			if (Object.keys(patch).length > 0) {
				await db.update(users).set(patch).where(eq(users.id, params.id));
			}
			const updated = await loadAdapterUser(params.id);
			if (!updated) throw new Error('user_not_found');
			return updated;
		},

		async deleteUser(userId) {
			const db = getIdentityDb();
			await db.delete(users).where(eq(users.id, userId));
			return undefined;
		},

		async linkAccount(account) {
			const db = getIdentityDb();
			await db
				.insert(accounts)
				.values({
					userId: account.userId,
					type: account.type,
					provider: account.provider,
					providerAccountId: account.providerAccountId
				})
				.onConflictDoNothing();
			return undefined;
		},

		async unlinkAccount({ provider, providerAccountId }) {
			const db = getIdentityDb();
			await db
				.delete(accounts)
				.where(
					and(
						eq(accounts.provider, provider),
						eq(accounts.providerAccountId, providerAccountId)
					)
				);
			return undefined;
		},

		async createSession(session) {
			const db = getIdentityDb();
			await db.insert(sessions).values({
				sessionToken: session.sessionToken,
				userId: session.userId,
				expires: session.expires
			});
			return {
				sessionToken: session.sessionToken,
				userId: session.userId,
				expires: session.expires
			};
		},

		async getSessionAndUser(sessionToken) {
			const db = getIdentityDb();
			const rows = await db
				.select()
				.from(sessions)
				.where(eq(sessions.sessionToken, sessionToken))
				.limit(1);
			const row = rows[0];
			if (!row) return null;
			const user = await loadAdapterUser(row.userId);
			// Defensa en profundidad: una cuenta desactivada no tiene sesión válida
			// aunque una revocación no hubiera borrado la fila (RN-58).
			if (!user || user.status !== 'active') return null;
			return {
				session: {
					sessionToken: row.sessionToken,
					userId: row.userId,
					expires: row.expires
				},
				user
			};
		},

		async updateSession(session) {
			const db = getIdentityDb();
			if (!session.expires) return null;
			const rows = await db
				.update(sessions)
				.set({ expires: session.expires })
				.where(eq(sessions.sessionToken, session.sessionToken))
				.returning({
					sessionToken: sessions.sessionToken,
					userId: sessions.userId,
					expires: sessions.expires
				});
			return rows[0] ?? null;
		},

		async deleteSession(sessionToken) {
			const db = getIdentityDb();
			const rows = await db
				.delete(sessions)
				.where(eq(sessions.sessionToken, sessionToken))
				.returning({
					sessionToken: sessions.sessionToken,
					userId: sessions.userId,
					expires: sessions.expires
				});
			return rows[0] ?? null;
		},

		/**
		 * Auth.js ya pasa el token con hash (`sha256(<código><AUTH_SECRET>)`).
		 * Se borran los tokens anteriores del correo: "Send a new link" invalida
		 * el enlace/código anterior. `expires` lo fija el proveedor (15 min).
		 */
		async createVerificationToken(token) {
			const db = getIdentityDb();
			return await db.transaction(async (tx) => {
				await tx
					.delete(verificationTokens)
					.where(eq(verificationTokens.identifier, token.identifier));
				await tx.insert(verificationTokens).values({
					identifier: token.identifier,
					token: token.token,
					expires: token.expires,
					failedAttempts: 0
				});
				return {
					identifier: token.identifier,
					token: token.token,
					expires: token.expires
				};
			});
		},

		/**
		 * Un solo uso: borra la fila al consumirla (el callback de Auth.js la
		 * recibe una vez). Si el hash no corresponde a ningún token del correo
		 * (código incorrecto abierto directamente contra el callback), cuenta el
		 * intento fallido sobre el token vigente y, al 5.º, lo invalida (RN-57):
		 * así no se puede saltar el límite de intentos llamando al callback.
		 */
		async useVerificationToken({ identifier, token }) {
			const db = getIdentityDb();
			return await db.transaction(async (tx) => {
				const rows = await tx
					.delete(verificationTokens)
					.where(
						and(
							eq(verificationTokens.identifier, identifier),
							eq(verificationTokens.token, token)
						)
					)
					.returning({
						identifier: verificationTokens.identifier,
						token: verificationTokens.token,
						expires: verificationTokens.expires
					});
				if (rows[0]) return rows[0];

				const current = await tx
					.select()
					.from(verificationTokens)
					.where(eq(verificationTokens.identifier, identifier))
					.orderBy(desc(verificationTokens.expires))
					.limit(1);
				const active = current[0];
				if (!active) return null;
				// Un token vencido no consume intentos (se rechaza por vencimiento).
				if (active.expires.getTime() <= Date.now()) return null;
				const attempts = active.failedAttempts + 1;
				if (attempts >= 5) {
					await tx
						.delete(verificationTokens)
						.where(
							and(
								eq(verificationTokens.identifier, identifier),
								eq(verificationTokens.token, active.token)
							)
						);
				} else {
					await tx
						.update(verificationTokens)
						.set({ failedAttempts: attempts })
						.where(
							and(
								eq(verificationTokens.identifier, identifier),
								eq(verificationTokens.token, active.token)
							)
						);
				}
				return null;
			});
		}
	};

	return adapter;
}
