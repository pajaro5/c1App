/**
 * Casos de uso de identidad (CU-01, RN-56 a RN-60; H-004 y H-005).
 *
 * Orquesta reglas de `domain`, puertos (`ports/identity.ts`) y autorización.
 * No conoce Drizzle, Auth.js, cookies ni HTTP: eso vive en infrastructure/auth
 * y en las rutas.
 */
import {
	ADMIN_CAPABILITIES,
	INVITATION_TTL_DAYS,
	LINK_REQUEST_WINDOW_MS,
	MAX_CODE_ATTEMPTS,
	MAX_LINK_REQUESTS_PER_HOUR,
	SESSION_TTL_DAYS,
	canRoleHaveCapabilities,
	capabilitiesForRole,
	displayNameFromEmail,
	isAdminCapability,
	isCodeFormat,
	isInvitationUsable,
	isRole,
	isValidEmail,
	normalizeEmail
} from '../domain/identity';
import type { AdminCapability, Role } from '../domain/identity';
import {
	isConsentKind,
	normalizeConsentSubjectId,
	normalizeDocumentVersion,
	type ConsentKind
} from '../domain/consents';
import { authorize, type Action, type Actor, type Resource } from './authorization';
import { AuthorizationError, IdentityRuleError } from './errors';
import type {
	AuditEntry,
	Clock,
	ConsentRecord,
	IdentityRepository,
	InvitationRecord,
	TokenHasher,
	UserRecord
} from '../../../ports/identity';

export type SignInLinkOutcome = 'send' | 'no_invite' | 'rate_limited';

export type VerifyCodeResult =
	| { status: 'ok' }
	| { status: 'invalid_code'; attemptsLeft: number }
	| { status: 'expired' };

export interface InvitationView {
	id: string;
	email: string;
	role: Role;
	capabilities: AdminCapability[];
	invitedBy: string | null;
	status: InvitationRecord['status'];
	expiresAt: Date;
	acceptedUserId: string | null;
	createdAt: Date;
}

export interface AccountView {
	id: string;
	email: string;
	displayName: string;
	role: Role | null;
	status: UserRecord['status'];
	capabilities: AdminCapability[];
	createdAt: Date;
	disabledAt: Date | null;
}

export interface CreateInvitationCommand {
	email: string;
	role: string;
	capabilities?: readonly string[];
}

export interface CreateInvitationResult {
	invitation: InvitationView;
}

export interface DisableAccountResult {
	user: AccountView;
	revokedSessions: number;
}

export interface ChangeRoleResult {
	user: AccountView;
	previousRole: Role | null;
	revokedSessions: number;
}

export interface SeedInvitationItem {
	email: string;
	role: string;
	capabilities?: readonly string[];
}

export interface SeedInvitationsResult {
	created: string[];
	skipped: string[];
}

export type BootstrapResult =
	| { status: 'created'; invitation: InvitationView }
	| { status: 'admin_exists' }
	| { status: 'already_invited' }
	| { status: 'account_exists' };

export interface AccessDeniedRecord {
	actorId: string | null;
	action: string;
	status: number;
	code: string;
	ownerId?: string;
}

/** #190: cuenta candidata al reset de progreso (solo id interno y rol). */
export interface ResetAccountLookup {
	userId: string;
	role: Role | null;
}

/** #190: datos de auditoría del reset de progreso (sin PII). */
export interface LearnerProgressResetAudit {
	learnerId: string;
	actorId?: string | null;
	source: 'account' | 'cli';
	counts: Record<string, number>;
	total: number;
}

/**
 * H-207: auditoría de `Report a problem` de una ficha de primer encuentro.
 * Solo ids internos (aprendiz que reporta, ficha/acepción); nunca contenido,
 * email, nombre ni IP.
 */
export interface EncounterReportedAudit {
	learnerId: string;
	actorId?: string | null;
	senseId: string;
	cardId?: string | null;
}

/**
 * H-306: vista de un consentimiento (sin PII: ni correo ni nombre; solo la
 * evidencia de qué se aceptó y cuándo). Fechas en ISO 8601.
 */
export interface ConsentView {
	id: string;
	kind: ConsentKind;
	subjectId: string | null;
	documentVersion: string;
	grantedAt: string;
	revokedAt: string | null;
}

export interface GetConsentOptions {
	/** Reservado (MVP: null). */
	subjectId?: string | null;
}

export interface HasConsentOptions extends GetConsentOptions {
	/** Si viene, exige además que la versión activa sea exactamente esta. */
	documentVersion?: string;
}

export type GrantConsentOutcome =
	| { status: 'already_active'; consent: ConsentView; supersededVersion: null }
	| { status: 'granted'; consent: ConsentView; supersededVersion: string | null };

export type RevokeConsentOutcome =
	| { status: 'revoked'; consent: ConsentView }
	| { status: 'not_active'; consent: null };

/**
 * H-306: consentimientos del propio usuario (privacidad.md §3, RN-69,
 * CU-01/CU-24). `grant` es idempotente para la misma versión activa; aceptar
 * una versión nueva revoca la activa anterior e inserta otra fila; `revoke`
 * solo pone `revoked_at`; nunca se edita una fila. Auditoría sin PII:
 * `identity.consent_granted` / `identity.consent_revoked` con solo
 * `{kind, document_version, replaces_version?}` y actor/sujeto = userId.
 */
export interface IdentityConsentsService {
	hasActive(userId: string, kind: ConsentKind, options?: HasConsentOptions): Promise<boolean>;
	getActive(
		userId: string,
		kind: ConsentKind,
		options?: GetConsentOptions
	): Promise<ConsentView | null>;
	list(userId: string): Promise<ConsentView[]>;
	grant(
		userId: string,
		kind: ConsentKind,
		documentVersion: string,
		options?: GetConsentOptions
	): Promise<GrantConsentOutcome>;
	revoke(userId: string, kind: ConsentKind, options?: GetConsentOptions): Promise<RevokeConsentOutcome>;
}

export interface IdentityServiceDeps {
	repository: IdentityRepository;
	hasher: TokenHasher;
	clock?: Clock;
}

const systemClock: Clock = { now: () => new Date() };

function toInvitationView(invitation: InvitationRecord): InvitationView {
	return {
		id: invitation.id,
		email: invitation.email,
		role: invitation.role,
		capabilities: invitation.capabilities,
		invitedBy: invitation.invitedBy,
		status: invitation.status,
		expiresAt: invitation.expiresAt,
		acceptedUserId: invitation.acceptedUserId,
		createdAt: invitation.createdAt
	};
}

function toAccountView(user: UserRecord): AccountView {
	return {
		id: user.id,
		email: user.email,
		displayName: user.displayName,
		role: user.role,
		status: user.status,
		capabilities: user.role === 'admin' ? user.capabilities : [],
		createdAt: user.createdAt,
		disabledAt: user.disabledAt
	};
}

export type IdentityService = ReturnType<typeof createIdentityService>;

export function createIdentityService(deps: IdentityServiceDeps) {
	const { repository, hasher } = deps;
	const clock = deps.clock ?? systemClock;
	const now = () => clock.now();

	function assertAllowed(actor: Actor, action: Action, resource?: Resource): void {
		const decision = authorize(actor, action, resource);
		if (!decision.allowed) throw new AuthorizationError(decision);
	}

	function parseRole(value: unknown): Role {
		if (!isRole(value)) throw new IdentityRuleError('invalid_role');
		return value;
	}

	function parseCapabilities(
		role: Role,
		values: readonly unknown[] | undefined
	): AdminCapability[] {
		const raw = values ?? [];
		const capabilities: AdminCapability[] = [];
		for (const value of raw) {
			if (!isAdminCapability(value)) throw new IdentityRuleError('invalid_capabilities');
			if (!capabilities.includes(value)) capabilities.push(value);
		}
		if (!canRoleHaveCapabilities(role, capabilities)) {
			throw new IdentityRuleError('invalid_capabilities');
		}
		return capabilitiesForRole(role, capabilities);
	}

	/**
	 * Decide si el correo puede recibir un enlace: cuenta activa, o (si no hay
	 * cuenta) invitación pendiente y vigente. Un correo sin invitación ni cuenta
	 * recibe exactamente la misma respuesta (RN-59). Nunca lanza por "no existe".
	 */
	async function canReceiveSignInLink(email: string, at: Date): Promise<boolean> {
		const user = await repository.findUserByEmail(email);
		if (user) {
			if (user.status === 'active') return true;
			// H-608 · cuenta desactivada por una solicitud de borrado en gracia:
			// solo puede volver a entrar (enlace mágico) para cancelar en MyData.
			// Una baja administrativa (sin solicitud) sigue sin poder entrar.
			return repository.hasGraceDeletion(user.id, at);
		}
		const invitation = await repository.findPendingInvitation(email, at);
		return invitation !== null && isInvitationUsable(invitation, at);
	}

	/** H-608 · Solicitud de borrado en gracia/proceso; null si la cuenta está activa. */
	async function getActiveDeletion(userId: string) {
		return repository.getActiveDeletion(userId);
	}

	/**
	 * Prepara una solicitud de enlace/código (RN-57, RN-59, RN-60).
	 * - Limita a 5 solicitudes por correo y hora, contando TODAS las solicitudes
	 *   (con o sin invitación) por hash HMAC del correo, para no filtrar nada.
	 * - Audita siempre el intento con el correo en hash, nunca en claro.
	 * - No envía el correo: si devuelve `send`, la capa de auth llama a Auth.js.
	 */
	async function prepareSignInLink(rawEmail: string): Promise<SignInLinkOutcome> {
		const email = normalizeEmail(rawEmail);
		if (!isValidEmail(email)) throw new IdentityRuleError('invalid_email');
		const at = now();
		const emailHash = hasher.hashEmail(email);
		const since = new Date(at.getTime() - LINK_REQUEST_WINDOW_MS);

		const recent = await repository.countLinkRequests(emailHash, since);
		if (recent >= MAX_LINK_REQUESTS_PER_HOUR) {
			await repository.insertAudit({
				action: 'identity.link_rate_limited',
				details: { email_hash: emailHash },
				at
			});
			return 'rate_limited';
		}

		const allowed = await canReceiveSignInLink(email, at);
		await repository.insertAudit({
			action: 'identity.link_requested',
			details: { email_hash: emailHash, outcome: allowed ? 'sent' : 'no_invite' },
			at
		});
		return allowed ? 'send' : 'no_invite';
	}

	/** Puerta del registro cerrado (RN-56): la llama el callback `signIn` de Auth.js. */
	async function isSignInAllowed(rawEmail: string): Promise<boolean> {
		const email = normalizeEmail(rawEmail);
		if (!isValidEmail(email)) return false;
		return canReceiveSignInLink(email, now());
	}

	/**
	 * Verifica el código de 6 dígitos (RN-57) sin consumirlo: si es correcto,
	 * la ruta redirige al callback de Auth.js, que lo consume (un solo uso).
	 * Cada fallo incrementa `failed_attempts`; al 5.º se invalida el código.
	 */
	async function verifyCode(rawEmail: string, rawCode: string): Promise<VerifyCodeResult> {
		const email = normalizeEmail(rawEmail);
		if (!isValidEmail(email)) return { status: 'expired' };
		const at = now();
		const token = await repository.findVerificationToken(email);
		if (!token) return { status: 'expired' };
		if (token.expires.getTime() <= at.getTime()) {
			await repository.deleteVerificationToken(email, token.token);
			return { status: 'expired' };
		}
		if (token.failedAttempts >= MAX_CODE_ATTEMPTS) {
			await repository.deleteVerificationToken(email, token.token);
			return { status: 'expired' };
		}
		const code = rawCode.trim();
		if (isCodeFormat(code) && hasher.hashCode(code) === token.token) {
			return { status: 'ok' };
		}
		const attempts = (await repository.incrementVerificationAttempts(email, token.token)) ?? MAX_CODE_ATTEMPTS;
		if (attempts >= MAX_CODE_ATTEMPTS) {
			await repository.deleteVerificationToken(email, token.token);
			await repository.insertAudit({
				action: 'identity.code_invalidated',
				details: { email_hash: hasher.hashEmail(email) },
				at
			});
			return { status: 'expired' };
		}
		return { status: 'invalid_code', attemptsLeft: MAX_CODE_ATTEMPTS - attempts };
	}

	/** Crear invitación (admin `platform`). Rol fijado por la invitación; vale 7 días (RN-56). */
	async function createInvitation(
		actor: Actor,
		command: CreateInvitationCommand
	): Promise<CreateInvitationResult> {
		assertAllowed(actor, 'admin.invitation.create');
		const email = normalizeEmail(command.email ?? '');
		if (!isValidEmail(email)) throw new IdentityRuleError('invalid_email');
		const role = parseRole(command.role);
		const capabilities = parseCapabilities(role, command.capabilities);
		const at = now();

		const existingUser = await repository.findUserByEmail(email);
		if (existingUser) throw new IdentityRuleError('account_exists');
		const pending = await repository.findPendingInvitation(email, at);
		if (pending) throw new IdentityRuleError('invitation_exists');

		const invitation = await repository.createInvitation({
			email,
			role,
			capabilities,
			invitedBy: actor.userId,
			expiresAt: new Date(at.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000)
		});
		await repository.insertAudit({
			actorId: actor.userId,
			action: 'identity.invitation_created',
			subjectType: 'invitation',
			subjectId: invitation.id,
			details: { role, capabilities, email_hash: hasher.hashEmail(email) },
			at
		});
		return { invitation: toInvitationView(invitation) };
	}

	async function revokeInvitation(actor: Actor, invitationId: string): Promise<InvitationView> {
		assertAllowed(actor, 'admin.invitation.revoke');
		const invitation = await repository.revokeInvitation(invitationId);
		if (!invitation) throw new IdentityRuleError('invitation_not_found');
		await repository.insertAudit({
			actorId: actor.userId,
			action: 'identity.invitation_revoked',
			subjectType: 'invitation',
			subjectId: invitation.id,
			details: { role: invitation.role },
			at: now()
		});
		return toInvitationView(invitation);
	}

	async function listInvitations(actor: Actor): Promise<InvitationView[]> {
		assertAllowed(actor, 'admin.invitations.read');
		const invitations = await repository.listInvitations();
		return invitations.map(toInvitationView);
	}

	async function listAccounts(actor: Actor): Promise<AccountView[]> {
		assertAllowed(actor, 'admin.account.read');
		const users = await repository.listUsers();
		return users.map(toAccountView);
	}

	/**
	 * Desactivar cuenta (admin `platform`): borra TODAS sus sesiones en la misma
	 * transacción (RN-58, CU-01 *b); las revocaciones quedan auditadas por token
	 * en hash para que el cliente reciba 401 `session_revoked` (pwa-seguridad §3).
	 */
	async function disableAccount(actor: Actor, userId: string): Promise<DisableAccountResult> {
		assertAllowed(actor, 'admin.account.disable');
		if (actor.userId === userId) throw new IdentityRuleError('cannot_disable_self');
		const at = now();
		const result = await repository.disableUserAndRevokeSessions({
			userId,
			actorId: actor.userId,
			at
		});
		if (!result) throw new IdentityRuleError('user_not_found');
		await repository.insertAudit({
			actorId: actor.userId,
			action: 'identity.account_disabled',
			subjectType: 'user',
			subjectId: userId,
			details: { revoked_sessions: result.revokedSessions },
			at
		});
		return { user: toAccountView(result.user), revokedSessions: result.revokedSessions };
	}

	/**
	 * Cambiar el rol de una cuenta (admin `platform`). En el MVP una cuenta =
	 * un rol: se reemplaza, nunca se añade un segundo rol. Cambiar el rol revoca
	 * todas las sesiones de la cuenta (RN-58). Si el rol deja de ser admin, se
	 * borran sus capacidades.
	 */
	async function changeRole(
		actor: Actor,
		userId: string,
		rawRole: string,
		rawCapabilities?: readonly string[]
	): Promise<ChangeRoleResult> {
		assertAllowed(actor, 'admin.role.assign');
		if (actor.userId === userId) throw new IdentityRuleError('cannot_change_own_role');
		const role = parseRole(rawRole);
		const capabilities =
			rawCapabilities === undefined ? null : parseCapabilities(role, rawCapabilities);
		const at = now();
		const result = await repository.changeUserRole({
			userId,
			role,
			capabilities,
			grantedBy: actor.userId,
			actorId: actor.userId,
			at
		});
		if (!result) throw new IdentityRuleError('user_not_found');
		await repository.insertAudit({
			actorId: actor.userId,
			action: 'identity.role_changed',
			subjectType: 'user',
			subjectId: userId,
			details: {
				previous_role: result.previousRole,
				role,
				...(capabilities ? { capabilities } : {}),
				revoked_sessions: result.revokedSessions
			},
			at
		});
		return {
			user: toAccountView(result.user),
			previousRole: result.previousRole,
			revokedSessions: result.revokedSessions
		};
	}

	/** Cerrar sesión en todos los dispositivos (CU-01 *b, RN-58). */
	async function revokeAllSessions(actor: Actor): Promise<number> {
		assertAllowed(actor, 'account.sign_out_all');
		const at = now();
		const count = await repository.revokeSessionsForUser({
			userId: actor.userId,
			actorId: actor.userId,
			at,
			reason: 'sign_out_all'
		});
		await repository.insertAudit({
			actorId: actor.userId,
			action: 'identity.sessions_revoked',
			subjectType: 'user',
			subjectId: actor.userId,
			details: { count, reason: 'sign_out_all' },
			at
		});
		return count;
	}

	/**
	 * Cerrar la sesión actual (CU-01 *a): borra la fila de `sessions` y la audita
	 * como revocada con el hash del token, para que un cliente que reutilice la
	 * cookie reciba 401 `session_revoked`. La cookie la borra la capa HTTP.
	 */
	async function signOutCurrentSession(rawSessionToken: string | null): Promise<boolean> {
		if (!rawSessionToken) return false;
		const revoked = await repository.revokeSessionByToken({
			sessionToken: rawSessionToken,
			at: now()
		});
		return revoked !== null;
	}

	/** Auditoría del inicio de sesión (sin datos personales en `details`). */
	async function recordSignIn(input: { userId: string; provider?: string }): Promise<void> {
		await repository.insertAudit({
			actorId: input.userId,
			action: 'identity.sign_in',
			subjectType: 'user',
			subjectId: input.userId,
			details: { provider: input.provider ?? 'unknown' },
			at: now()
		});
	}

	/** Auditoría del cierre de sesión; deja el hash del token para distinguir `session_revoked`. */
	async function recordSignOut(input: { userId: string; sessionToken: string }): Promise<void> {
		const at = now();
		await repository.insertAudit({
			actorId: input.userId,
			action: 'identity.session_revoked',
			subjectType: 'user',
			subjectId: input.userId,
			details: {
				token_hash: hasher.hashSessionToken(input.sessionToken),
				reason: 'sign_out'
			},
			at
		});
		await repository.insertAudit({
			actorId: input.userId,
			action: 'identity.sign_out',
			subjectType: 'user',
			subjectId: input.userId,
			details: {},
			at
		});
	}

	/**
	 * Denegaciones de un usuario autenticado (autorizacion.md §7). Sin correo ni
	 * nombre en `details`: solo la acción, el estado y el código. Las peticiones
	 * sin sesión (401) no se auditan para no permitir ruido no autenticado.
	 */
	async function recordAccessDenied(record: AccessDeniedRecord): Promise<void> {
		if (!record.actorId) return;
		await repository.insertAudit({
			actorId: record.actorId,
			action: 'identity.access_denied',
			subjectType: record.ownerId ? 'user' : null,
			subjectId: record.ownerId ?? null,
			details: { action: record.action, status: record.status, code: record.code },
			at: now()
		});
	}

	/**
	 * Distingue por qué una cookie de sesión ya no vale (pwa-seguridad §3):
	 * - `session_revoked`: el servidor borró esa sesión (logout, todos los
	 *   dispositivos, cuenta desactivada o cambio de rol) y lo auditó.
	 * - `session_expired`: venció por tiempo o la cookie es inválida.
	 */
	async function describeMissingSession(
		rawSessionToken: string | null
	): Promise<'session_revoked' | 'session_expired'> {
		if (!rawSessionToken) return 'session_expired';
		const since = new Date(now().getTime() - SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
		const revoked = await repository.isSessionRevoked(
			hasher.hashSessionToken(rawSessionToken),
			since
		);
		return revoked ? 'session_revoked' : 'session_expired';
	}

	/**
	 * Invitaciones de desarrollo (`pnpm seed`): sistema, no un admin. Solo
	 * scripts; no se expone por HTTP. Idempotente: omite correos con cuenta o
	 * invitación pendiente vigente.
	 */
	async function seedDevInvitations(items: readonly SeedInvitationItem[]): Promise<SeedInvitationsResult> {
		const created: string[] = [];
		const skipped: string[] = [];
		const at = now();
		for (const item of items) {
			const email = normalizeEmail(item.email);
			if (!isValidEmail(email)) throw new IdentityRuleError('invalid_email');
			const role = parseRole(item.role);
			const capabilities = parseCapabilities(role, item.capabilities);
			const user = await repository.findUserByEmail(email);
			const pending = await repository.findPendingInvitation(email, at);
			if (user || pending) {
				skipped.push(email);
				continue;
			}
			const invitation = await repository.createInvitation({
				email,
				role,
				capabilities,
				invitedBy: null,
				expiresAt: new Date(at.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000)
			});
			await repository.insertAudit({
				actorId: null,
				action: 'identity.invitation_created',
				subjectType: 'invitation',
				subjectId: invitation.id,
				details: { role, capabilities, source: 'seed', email_hash: hasher.hashEmail(email) },
				at
			});
			created.push(email);
		}
		return { created, skipped };
	}

	/**
	 * Arranque del primer admin (`pnpm admin:bootstrap`, §11.1): solo funciona
	 * si no existe ningún admin; crea una invitación admin (invited_by nulo,
	 * único caso permitido) con ambas capacidades y lo audita. La cuenta nace al
	 * aceptar la invitación iniciando sesión.
	 */
	async function bootstrapFirstAdmin(rawEmail: string): Promise<BootstrapResult> {
		const email = normalizeEmail(rawEmail);
		if (!isValidEmail(email)) throw new IdentityRuleError('invalid_email');
		const at = now();
		const users = await repository.listUsers();
		if (users.some((user) => user.role === 'admin')) return { status: 'admin_exists' };
		if (users.some((user) => normalizeEmail(user.email) === email)) {
			return { status: 'account_exists' };
		}
		const pending = await repository.findPendingInvitation(email, at);
		if (pending) return { status: 'already_invited' };
		const capabilities: AdminCapability[] = [...ADMIN_CAPABILITIES];
		const invitation = await repository.createInvitation({
			email,
			role: 'admin',
			capabilities,
			invitedBy: null,
			expiresAt: new Date(at.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000)
		});
		await repository.insertAudit({
			actorId: null,
			action: 'identity.admin_bootstrapped',
			subjectType: 'invitation',
			subjectId: invitation.id,
			details: { role: 'admin', capabilities, email_hash: hasher.hashEmail(email) },
			at
		});
		return { status: 'created', invitation: toInvitationView(invitation) };
	}

	/** Utilidad de `scripts/seed.ts`: nombre visible derivado del correo. */
	function defaultDisplayName(email: string): string {
		return displayNameFromEmail(email);
	}

	/** Sonda operativa para `/api/health` (no es un caso de uso de dominio). */
	async function ping(): Promise<void> {
		await repository.ping();
	}

	/**
	 * #190: localiza una cuenta por correo para el reset de progreso. Normaliza
	 * y valida el correo; solo devuelve el id interno y el rol (nunca se audita
	 * ni se registra el correo en claro). Lo usa el orquestador learner-reset.
	 */
	async function findAccountByEmail(rawEmail: string): Promise<ResetAccountLookup | null> {
		const email = normalizeEmail(rawEmail ?? '');
		if (!isValidEmail(email)) return null;
		const user = await repository.findUserByEmail(email);
		if (!user) return null;
		return { userId: user.id, role: user.role };
	}

	/**
	 * #190: audita el reset de progreso de un aprendiz SIN PII: solo ids
	 * internos (actor y aprendiz), origen y conteos por tabla; nunca email,
	 * nombre ni IP. La fila va a `public.audit_log` (dueña identity).
	 */
	async function recordLearnerProgressReset(input: LearnerProgressResetAudit): Promise<void> {
		await repository.insertAudit({
			actorId: input.actorId ?? null,
			action: 'learner.progress_reset',
			subjectType: 'user',
			subjectId: input.learnerId,
			details: {
				source: input.source,
				counts: { ...input.counts },
				total: input.total
			},
			at: now()
		});
	}

	/**
	 * H-207: audita el reporte de una ficha C-08 (`content.encounter_reported`)
	 * sin PII: actor = aprendiz (id interno), `subject_id` = `sense_id` (uuid
	 * interno; `card_id` PHV-… va en `details` porque `subject_id` es uuid) y
	 * detalles solo con ids internos (sin definiciones, ejemplos ni frases).
	 */
	async function recordEncounterReported(input: EncounterReportedAudit): Promise<void> {
		await repository.insertAudit({
			actorId: input.actorId ?? null,
			action: 'content.encounter_reported',
			subjectType: 'content_card',
			subjectId: input.senseId,
			details: {
				learner_id: input.learnerId,
				sense_id: input.senseId,
				card_id: input.cardId ?? null
			},
			at: now()
		});
	}

	/**
	 * H-410: audita la decisión de la puerta de calibración (aprueba/rechaza
	 * Pablo/admin) sin PII: solo run_id, decisión, versiones/modelo y si hubo
	 * motivo (el texto del motivo vive en `assessment.calibration_runs`, no en
	 * la auditoría). El texto de las anclas nunca entra.
	 */
	async function recordCalibrationDecision(input: {
		actorId: string;
		runId: string;
		decision: 'approved' | 'rejected';
		promptVersion: string;
		rubricVersion: string;
		anchorSetVersion: string;
		model: string;
		reasonPresent: boolean;
	}): Promise<void> {
		await repository.insertAudit({
			actorId: input.actorId,
			action: 'assessment.calibration_decided',
			subjectType: 'calibration_run',
			subjectId: input.runId,
			details: {
				decision: input.decision,
				prompt_version: input.promptVersion,
				rubric_version: input.rubricVersion,
				anchor_set_version: input.anchorSetVersion,
				model: input.model,
				reason_present: input.reasonPresent
			},
			at: now()
		});
	}

	// -----------------------------------------------------------------------
	// H-306 · consentimientos (identity.consents)
	// -----------------------------------------------------------------------

	function toConsentView(record: ConsentRecord): ConsentView {
		return {
			id: record.id,
			kind: record.kind,
			subjectId: record.subjectId,
			documentVersion: record.documentVersion,
			grantedAt: record.grantedAt.toISOString(),
			revokedAt: record.revokedAt ? record.revokedAt.toISOString() : null
		};
	}

	function parseConsentKind(kind: unknown): ConsentKind {
		if (!isConsentKind(kind)) throw new IdentityRuleError('invalid_consent_kind');
		return kind;
	}

	function parseConsentSubjectId(raw: unknown): string | null {
		const normalized = normalizeConsentSubjectId(raw);
		if (normalized === undefined) throw new IdentityRuleError('invalid_consent_subject');
		return normalized;
	}

	function parseConsentVersion(raw: unknown): string {
		const normalized = normalizeDocumentVersion(raw);
		if (!normalized) throw new IdentityRuleError('invalid_document_version');
		return normalized;
	}

	async function hasActiveConsent(
		userId: string,
		kind: ConsentKind,
		options?: HasConsentOptions
	): Promise<boolean> {
		const consentKind = parseConsentKind(kind);
		const subjectId = parseConsentSubjectId(options?.subjectId);
		const active = await repository.findActiveConsent(String(userId ?? ''), consentKind, subjectId);
		if (!active) return false;
		if (options?.documentVersion !== undefined) {
			return active.documentVersion === options.documentVersion;
		}
		return true;
	}

	async function getActiveConsent(
		userId: string,
		kind: ConsentKind,
		options?: GetConsentOptions
	): Promise<ConsentView | null> {
		const consentKind = parseConsentKind(kind);
		const subjectId = parseConsentSubjectId(options?.subjectId);
		const active = await repository.findActiveConsent(String(userId ?? ''), consentKind, subjectId);
		return active ? toConsentView(active) : null;
	}

	async function listConsents(userId: string): Promise<ConsentView[]> {
		const rows = await repository.listConsents(String(userId ?? ''));
		return rows.map(toConsentView);
	}

	async function grantConsent(
		userId: string,
		kind: ConsentKind,
		documentVersion: string,
		options?: GetConsentOptions
	): Promise<GrantConsentOutcome> {
		const consentKind = parseConsentKind(kind);
		const version = parseConsentVersion(documentVersion);
		const subjectId = parseConsentSubjectId(options?.subjectId);
		const userIdSafe = typeof userId === 'string' ? userId : '';
		const user = await repository.findUserById(userIdSafe);
		if (!user) throw new IdentityRuleError('user_not_found');
		const at = now();
		const result = await repository.grantConsent({
			userId: user.id,
			kind: consentKind,
			subjectId,
			documentVersion: version,
			grantedAt: at
		});
		if (result.status === 'granted') {
			await repository.insertAudit({
				actorId: user.id,
				action: 'identity.consent_granted',
				subjectType: 'user',
				subjectId: user.id,
				details: {
					kind: consentKind,
					document_version: version,
					...(result.supersededVersion ? { replaces_version: result.supersededVersion } : {})
				},
				at
			});
		}
		return result.status === 'already_active'
			? {
					status: 'already_active',
					consent: toConsentView(result.consent),
					supersededVersion: null
				}
			: {
					status: 'granted',
					consent: toConsentView(result.consent),
					supersededVersion: result.supersededVersion
				};
	}

	async function revokeConsent(
		userId: string,
		kind: ConsentKind,
		options?: GetConsentOptions
	): Promise<RevokeConsentOutcome> {
		const consentKind = parseConsentKind(kind);
		const subjectId = parseConsentSubjectId(options?.subjectId);
		const at = now();
		const result = await repository.revokeConsent({
			userId: String(userId ?? ''),
			kind: consentKind,
			subjectId,
			revokedAt: at
		});
		if (result.status === 'revoked' && result.consent) {
			await repository.insertAudit({
				actorId: result.consent.userId,
				action: 'identity.consent_revoked',
				subjectType: 'user',
				subjectId: result.consent.userId,
				details: {
					kind: consentKind,
					document_version: result.consent.documentVersion
				},
				at
			});
			return { status: 'revoked', consent: toConsentView(result.consent) };
		}
		return { status: 'not_active', consent: null };
	}

	const consents: IdentityConsentsService = {
		hasActive: hasActiveConsent,
		getActive: getActiveConsent,
		list: listConsents,
		grant: grantConsent,
		revoke: revokeConsent
	};

	return {
		ping,
		prepareSignInLink,
		isSignInAllowed,
		verifyCode,
		createInvitation,
		revokeInvitation,
		listInvitations,
		listAccounts,
		disableAccount,
		changeRole,
		revokeAllSessions,
		signOutCurrentSession,
		recordSignIn,
		recordSignOut,
		recordAccessDenied,
		describeMissingSession,
		seedDevInvitations,
		bootstrapFirstAdmin,
		defaultDisplayName,
		findAccountByEmail,
		recordLearnerProgressReset,
		recordEncounterReported,
		recordCalibrationDecision,
		getActiveDeletion,
		consents
	};
}

export type { AuditEntry };
