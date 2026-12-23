/**
 * Reglas puras de identidad (ADR-035, ADR-037, ADR-041; CU-01 RN-56 a RN-60).
 *
 * `domain` no importa nada externo: ni npm, ni otras capas, ni otros módulos.
 */

export const ROLES = ['learner', 'tutor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ADMIN_CAPABILITIES = ['platform', 'curator'] as const;
export type AdminCapability = (typeof ADMIN_CAPABILITIES)[number];

/** ADR-041: el rol `tutor` se conserva en el enum y en el seed, pero no tiene superficies en el MVP. */
export const MVP_ROLES: readonly Role[] = ['learner', 'admin'];

export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** RN-56: la invitación vale 7 días. */
export const INVITATION_TTL_DAYS = 7;
/** RN-57: enlace y código valen 15 minutos y son de un solo uso. */
export const SIGN_IN_TOKEN_TTL_MINUTES = 15;
/** RN-57: el código es de 6 dígitos. */
export const SIGN_IN_CODE_LENGTH = 6;
/** RN-57: máximo 5 intentos de código; al 5.º fallo el código se invalida. */
export const MAX_CODE_ATTEMPTS = 5;
/** RN-57: máximo 5 solicitudes de enlace por correo y hora. */
export const MAX_LINK_REQUESTS_PER_HOUR = 5;
export const LINK_REQUEST_WINDOW_MS = 60 * 60 * 1000;
/** RN-58: la sesión vence a los 30 días sin uso y se renueva con el uso. */
export const SESSION_TTL_DAYS = 30;

const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;
// Validación conservadora; la validación de formulario usa además Zod.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_PATTERN = /^\d{6}$/;

export function isRole(value: unknown): value is Role {
	return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function isAdminCapability(value: unknown): value is AdminCapability {
	return typeof value === 'string' && (ADMIN_CAPABILITIES as readonly string[]).includes(value);
}

export function isUserStatus(value: unknown): value is UserStatus {
	return typeof value === 'string' && (USER_STATUSES as readonly string[]).includes(value);
}

export function isInvitationStatus(value: unknown): value is InvitationStatus {
	return typeof value === 'string' && (INVITATION_STATUSES as readonly string[]).includes(value);
}

/** Normaliza como Auth.js (`defaultNormalizer`): NFKC, sin espacios en extremos y en minúsculas. */
export function normalizeEmail(raw: string): string {
	return raw.normalize('NFKC').trim().toLowerCase();
}

/** Comprobación básica de formato. No revela nada de cuentas: solo rechaza entradas mal formadas. */
export function isValidEmail(raw: string): boolean {
	if (typeof raw !== 'string') return false;
	const email = normalizeEmail(raw);
	if (email.length === 0 || email.length > EMAIL_MAX_LENGTH) return false;
	if (email.includes('"') || /\s/.test(email)) return false;
	if (!EMAIL_PATTERN.test(email)) return false;
	const parts = email.split('@');
	if (parts.length !== 2) return false;
	const [local, domain] = parts;
	if (!local || !domain || local.length > EMAIL_LOCAL_MAX_LENGTH) return false;
	if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
	return true;
}

/** "Vencida" se calcula: pending y expires_at < now (no hay estado 'expired'). */
export function isInvitationUsable(
	invitation: { status: string; expiresAt: Date },
	now: Date
): boolean {
	return invitation.status === 'pending' && invitation.expiresAt.getTime() > now.getTime();
}

export function isVerificationTokenExpired(token: { expires: Date }, now: Date): boolean {
	return token.expires.getTime() <= now.getTime();
}

export function isCodeFormat(code: string): boolean {
	return CODE_PATTERN.test(code);
}

/**
 * Nombre visible para una cuenta recién aceptada: se deriva del correo cuando
 * el proveedor no trae nombre (enlace mágico). Nada de PII extra.
 */
export function displayNameFromEmail(rawEmail: string): string {
	const email = normalizeEmail(rawEmail);
	const local = email.split('@')[0] ?? '';
	const words = local
		.split(/[._+-]+/)
		.map((word) => word.trim())
		.filter((word) => word.length > 0);
	if (words.length === 0) return 'User';
	const name = words
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(' ')
		.slice(0, 120);
	return name || 'User';
}

/** Solo un admin tiene capacidades (regla de aplicación con test; la base no la impone). */
export function canRoleHaveCapabilities(
	role: Role,
	capabilities: readonly AdminCapability[]
): boolean {
	return role === 'admin' || capabilities.length === 0;
}

/** Deduplica y ordena según el catálogo; para roles sin capacidades devuelve []. */
export function capabilitiesForRole(
	role: Role,
	capabilities: readonly AdminCapability[]
): AdminCapability[] {
	if (role !== 'admin') return [];
	return ADMIN_CAPABILITIES.filter((capability) => capabilities.includes(capability));
}

/**
 * Entrada del rol tras iniciar sesión (CU-01 paso 5; R1 + ADR-041):
 * admin → `/admin`; learner → `/app` (evaluación inicial / Today); tutor →
 * `/account` (rol conservado sin superficies en el MVP). `/` y `/auth/complete`
 * usan este mismo destino; `/account` sigue accesible al learner.
 */
export function landingForRole(role: Role): '/admin' | '/app' | '/account' {
	if (role === 'admin') return '/admin';
	if (role === 'learner') return '/app';
	return '/account';
}
