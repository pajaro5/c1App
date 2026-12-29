/**
 * Puertos del módulo identity. Son interfaces: no implementan nada ni importan
 * infrastructure, adapters, db ni rutas.
 */
import type { ConsentKind } from '../modules/identity/domain/consents';
import type {
	AdminCapability,
	InvitationStatus,
	Role,
	UserStatus
} from '../modules/identity/domain/identity';

export interface UserRecord {
	id: string;
	email: string;
	emailVerified: Date | null;
	displayName: string;
	status: UserStatus;
	disabledAt: Date | null;
	createdAt: Date;
	role: Role | null;
	capabilities: AdminCapability[];
}

export interface InvitationRecord {
	id: string;
	email: string;
	role: Role;
	capabilities: AdminCapability[];
	invitedBy: string | null;
	status: InvitationStatus;
	expiresAt: Date;
	acceptedUserId: string | null;
	createdAt: Date;
}

export interface VerificationTokenRecord {
	identifier: string;
	token: string;
	expires: Date;
	failedAttempts: number;
}

export interface SessionRecord {
	sessionToken: string;
	userId: string;
	expires: Date;
}

export interface AuditEntry {
	actorId?: string | null;
	action: string;
	subjectType?: string | null;
	subjectId?: string | null;
	details?: Record<string, unknown>;
	at?: Date;
}

export interface CreateInvitationInput {
	email: string;
	role: Role;
	capabilities: AdminCapability[];
	invitedBy: string | null;
	expiresAt: Date;
}

export interface DisableUserResult {
	user: UserRecord;
	revokedSessions: number;
}

export interface ChangeUserRoleInput {
	userId: string;
	role: Role;
	/** `null` = conservar las capacidades actuales (solo aplica si el rol ya era admin). */
	capabilities: AdminCapability[] | null;
	grantedBy: string;
	/** Quién ejecuta el cambio, para la auditoría de sesiones revocadas. */
	actorId: string;
	at: Date;
}

export interface ChangeUserRoleResult {
	user: UserRecord;
	previousRole: Role | null;
	revokedSessions: number;
}

export interface RevokeSessionsInput {
	userId: string;
	actorId: string;
	at: Date;
	reason: 'sign_out_all' | 'account_disabled' | 'role_changed' | 'admin_action';
}

/** H-306: fila de `identity.consents` (una concesión; nunca se edita). */
export interface ConsentRecord {
	id: string;
	userId: string;
	kind: ConsentKind;
	subjectId: string | null;
	documentVersion: string;
	grantedAt: Date;
	revokedAt: Date | null;
}

export interface GrantConsentInput {
	userId: string;
	kind: ConsentKind;
	subjectId: string | null;
	documentVersion: string;
	grantedAt: Date;
}

export interface GrantConsentResult {
	/** `already_active` si ya había una fila activa con la misma versión (no se inserta). */
	status: 'granted' | 'already_active';
	consent: ConsentRecord;
	/** Versión de la fila activa anterior que se revocó al aceptar una versión nueva. */
	supersededVersion: string | null;
}

export interface RevokeConsentInput {
	userId: string;
	kind: ConsentKind;
	subjectId: string | null;
	revokedAt: Date;
}

export interface RevokeConsentResult {
	status: 'revoked' | 'not_active';
	consent: ConsentRecord | null;
}

/** H-608 · Borrado de cuenta en gracia o en proceso (cuenta desactivada). */
export interface ActiveDeletionRecord {
	id: string;
	status: 'grace' | 'processing';
	requestedAt: Date;
	dueAt: Date | null;
}

export interface IdentityRepository {
	/** Sonda operativa: comprueba que la conexión a la base responde. */
	ping(): Promise<void>;
	findUserByEmail(email: string): Promise<UserRecord | null>;
	findUserById(id: string): Promise<UserRecord | null>;
	/** Invitación pendiente y vigente (pending y expires_at > now). */
	findPendingInvitation(email: string, now: Date): Promise<InvitationRecord | null>;
	/** Token de verificación más reciente para el correo (pendiente o vencido). */
	findVerificationToken(identifier: string): Promise<VerificationTokenRecord | null>;
	/** Número de solicitudes de enlace (auditadas) para ese hash de correo desde `since`. */
	countLinkRequests(emailHash: string, since: Date): Promise<number>;
	listInvitations(): Promise<InvitationRecord[]>;
	listUsers(): Promise<UserRecord[]>;
	/** H-608 · ¿La cuenta tiene una solicitud de borrado en gracia vigente? (permite re-entrar solo a MyData). */
	hasGraceDeletion(userId: string, now: Date): Promise<boolean>;
	/** H-608 · Solicitud de borrado en gracia o procesándose (para bloquear el resto de la app). */
	getActiveDeletion(userId: string): Promise<ActiveDeletionRecord | null>;
	/** ¿Se revocó en servidor una sesión con ese hash desde `since`? (401 session_revoked). */
	isSessionRevoked(tokenHash: string, since: Date): Promise<boolean>;

	insertAudit(entry: AuditEntry): Promise<void>;
	createInvitation(input: CreateInvitationInput): Promise<InvitationRecord>;
	revokeInvitation(id: string): Promise<InvitationRecord | null>;
	disableUserAndRevokeSessions(input: {
		userId: string;
		actorId: string;
		at: Date;
	}): Promise<DisableUserResult | null>;
	changeUserRole(input: ChangeUserRoleInput): Promise<ChangeUserRoleResult | null>;
	revokeSessionsForUser(input: RevokeSessionsInput): Promise<number>;
	/** Borra una sesión concreta y la audita como revocada (cierre de sesión propio). */
	revokeSessionByToken(input: { sessionToken: string; at: Date }): Promise<{ userId: string } | null>;
	/** Incrementa `failed_attempts` y devuelve el nuevo valor (null si el token ya no existe). */
	incrementVerificationAttempts(identifier: string, token: string): Promise<number | null>;
	deleteVerificationToken(identifier: string, token: string): Promise<void>;

	// H-306 · consentimientos (identity.consents). Solo el propio userId.
	listConsents(userId: string): Promise<ConsentRecord[]>;
	findActiveConsent(
		userId: string,
		kind: ConsentKind,
		subjectId: string | null
	): Promise<ConsentRecord | null>;
	/**
	 * Concede en transacción: si hay fila activa con la misma versión devuelve
	 * `already_active`; si es de otra versión la revoca (`revoked_at=grantedAt`)
	 * y devuelve `supersededVersion`; inserta la fila nueva (id uuid v7).
	 */
	grantConsent(input: GrantConsentInput): Promise<GrantConsentResult>;
	/** Revoca la fila activa (solo pone `revoked_at`); `not_active` si no hay. */
	revokeConsent(input: RevokeConsentInput): Promise<RevokeConsentResult>;
}

export interface TokenHasher {
	/** Igual que Auth.js: sha256 hexadecimal de `<código><AUTH_SECRET>`. */
	hashCode(code: string): string;
	/** sha256 hexadecimal del token de sesión (para auditar revocaciones sin guardar el token). */
	hashSessionToken(sessionToken: string): string;
	/** HMAC-SHA256 de `AUTH_SECRET` sobre el correo normalizado (nunca el correo en claro). */
	hashEmail(email: string): string;
}

export interface Clock {
	now(): Date;
}
