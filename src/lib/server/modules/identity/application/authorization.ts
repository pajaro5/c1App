/**
 * Capa de autorización (H-005; autorizacion.md §3, §4 y §8 tras ADR-041).
 *
 * `authorize(actor, action, resource)` es la única decisión de acceso: las
 * rutas no deciden. El actor sale siempre de la sesión del servidor (RN-58);
 * el cliente nunca envía su rol.
 *
 * ADR-041 (sin tutor humano): las acciones `tutor.*` quedan retiradas y se
 * deniegan siempre (403). La equivalencia HTTP del escenario H-005 ("un
 * learner llama a una acción del tutor") es una acción admin, p. ej.
 * `admin.invitation.create`, que responde 403 a un learner.
 */
import {
	ADMIN_CAPABILITIES,
	ROLES,
	canRoleHaveCapabilities,
	isAdminCapability,
	isRole,
	landingForRole,
	normalizeEmail,
	isValidEmail
} from '../domain/identity';
import type { AdminCapability, Role } from '../domain/identity';

export {
	ADMIN_CAPABILITIES,
	ROLES,
	canRoleHaveCapabilities,
	isAdminCapability,
	isRole,
	landingForRole,
	normalizeEmail,
	isValidEmail
};
export type { AdminCapability, Role };

/** Actor de la sesión del servidor. `capabilities` solo tiene sentido con rol admin. */
export interface Actor {
	userId: string;
	role: Role;
	capabilities: AdminCapability[];
	email: string;
	displayName: string;
}

/** Recurso sobre el que se actúa. `ownerId` es el dueño de los datos del aprendiz. */
export interface Resource {
	ownerId?: string;
}

/**
 * Catálogo de acciones. Añadir una acción obliga a añadir su fila en
 * `policies.matrix.ts`: el test de la matriz falla si falta.
 */
export const ACTIONS = [
	'account.read',
	'account.sign_out',
	'account.sign_out_all',
	'api.authenticated',
	'learner.app.access',
	'learner.api.access',
	'learner.data.read',
	'learner.data.write',
	'learner.data.delete',
	'admin.console.access',
	'admin.invitations.read',
	'admin.invitation.create',
	'admin.invitation.revoke',
	'admin.account.read',
	'admin.account.disable',
	'admin.role.assign',
	'admin.audit.read',
	'admin.spend.read',
	'admin.content.manage',
	'tutor.console.access',
	'tutor.students.read',
	'tutor.student.plan.adjust'
] as const;

export type Action = (typeof ACTIONS)[number];

export type DenialCode = 'session_expired' | 'forbidden_role' | 'missing_capability' | 'not_found';

export interface DenialDecision {
	allowed: false;
	status: 401 | 403 | 404;
	code: DenialCode;
	/** Presente solo en `missing_capability`. */
	requiredCapability?: AdminCapability;
}

export type AuthorizationDecision = { allowed: true } | DenialDecision;

type PolicySpec =
	| { kind: 'authenticated' }
	| { kind: 'role'; role: Role }
	| { kind: 'owner' }
	| { kind: 'admin_capability'; capability: AdminCapability }
	| { kind: 'deny'; note: string };

/**
 * Política por acción. `owner`: solo el aprendiz dueño de los datos; un
 * aprendiz pidiendo datos de otro recibe 404 (no se revela si existen) y un
 * admin recibe 403 (no lee datos de aprendizaje, §11.1).
 */
export const POLICIES: Record<Action, PolicySpec> = {
	'account.read': { kind: 'authenticated' },
	'account.sign_out': { kind: 'authenticated' },
	'account.sign_out_all': { kind: 'authenticated' },
	'api.authenticated': { kind: 'authenticated' },
	'learner.app.access': { kind: 'role', role: 'learner' },
	'learner.api.access': { kind: 'role', role: 'learner' },
	'learner.data.read': { kind: 'owner' },
	'learner.data.write': { kind: 'owner' },
	'learner.data.delete': { kind: 'owner' },
	'admin.console.access': { kind: 'admin_capability', capability: 'platform' },
	'admin.invitations.read': { kind: 'admin_capability', capability: 'platform' },
	'admin.invitation.create': { kind: 'admin_capability', capability: 'platform' },
	'admin.invitation.revoke': { kind: 'admin_capability', capability: 'platform' },
	'admin.account.read': { kind: 'admin_capability', capability: 'platform' },
	'admin.account.disable': { kind: 'admin_capability', capability: 'platform' },
	'admin.role.assign': { kind: 'admin_capability', capability: 'platform' },
	'admin.audit.read': { kind: 'admin_capability', capability: 'platform' },
	'admin.spend.read': { kind: 'admin_capability', capability: 'platform' },
	'admin.content.manage': { kind: 'admin_capability', capability: 'curator' },
	// ADR-041: el tutor humano sale del MVP; estas acciones no tienen superficie.
	'tutor.console.access': { kind: 'deny', note: 'retirada por ADR-041' },
	'tutor.students.read': { kind: 'deny', note: 'retirada por ADR-041' },
	'tutor.student.plan.adjust': { kind: 'deny', note: 'retirada por ADR-041' }
};

function allow(): AuthorizationDecision {
	return { allowed: true };
}

function deny(
	status: DenialDecision['status'],
	code: DenialCode,
	requiredCapability?: AdminCapability
): DenialDecision {
	return requiredCapability
		? { allowed: false, status, code, requiredCapability }
		: { allowed: false, status, code };
}

export function isAction(value: unknown): value is Action {
	return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value);
}

/**
 * Decide si `actor` puede ejecutar `action` sobre `resource`.
 * - Sin actor: 401 `session_expired`.
 * - Rol equivocado: 403 `forbidden_role`.
 * - Admin sin la capacidad: 403 `missing_capability`.
 * - Aprendiz pidiendo datos de otro: 404 `not_found` (no confirma que existan).
 * - Acción desconocida: 403 `forbidden_role` (denegar por defecto).
 */
export function authorize(
	actor: Actor | null,
	action: Action,
	resource?: Resource
): AuthorizationDecision {
	const policy = (POLICIES as Record<string, PolicySpec | undefined>)[action];
	if (!policy) return deny(403, 'forbidden_role');
	if (!actor) return deny(401, 'session_expired');

	switch (policy.kind) {
		case 'authenticated':
			return allow();
		case 'role':
			return actor.role === policy.role ? allow() : deny(403, 'forbidden_role');
		case 'admin_capability': {
			if (actor.role !== 'admin') return deny(403, 'forbidden_role');
			const capabilities = actor.capabilities ?? [];
			return capabilities.includes(policy.capability)
				? allow()
				: deny(403, 'missing_capability', policy.capability);
		}
		case 'owner': {
			if (actor.role !== 'learner') return deny(403, 'forbidden_role');
			if (!resource?.ownerId || resource.ownerId !== actor.userId) {
				return deny(404, 'not_found');
			}
			return allow();
		}
		case 'deny':
			return deny(403, 'forbidden_role');
	}
}
