/**
 * H-005 · Matriz de autorización y respuestas (autorizacion.md §3, §4, §6 y §8).
 * Test dirigido por tabla: si alguien añade una acción sin fila en
 * `policies.matrix.ts`, o una fila sin acción, falla.
 */
import { describe, expect, it } from 'vitest';
import {
	ACTIONS,
	POLICIES,
	authorize,
	isAction,
	type Action,
	type Actor,
	type AuthorizationDecision,
	type Resource
} from '../../../src/lib/server/modules/identity/application/authorization';
import {
	POLICY_MATRIX,
	type MatrixOutcome
} from '../../../src/lib/server/modules/identity/application/policies.matrix';
import { problemForDecision } from '../../../src/lib/server/auth/problem';
import {
	isDirectAuthSignInPath,
	policyForRequest
} from '../../../src/lib/server/auth/route-access';
import { actorFromSession, landingForRole } from '../../../src/lib/server/auth/actor';

const learnerOwner: Actor = {
	userId: 'user-owner',
	role: 'learner',
	capabilities: [],
	email: 'owner@example.test',
	displayName: 'Owner'
};
const learnerOther: Actor = { ...learnerOwner };
const tutor: Actor = {
	userId: 'user-tutor',
	role: 'tutor',
	capabilities: [],
	email: 'tutor@example.test',
	displayName: 'Tutor'
};
const adminPlatform: Actor = {
	userId: 'user-admin-platform',
	role: 'admin',
	capabilities: ['platform'],
	email: 'admin-platform@example.test',
	displayName: 'Admin Platform'
};
const adminCurator: Actor = {
	userId: 'user-admin-curator',
	role: 'admin',
	capabilities: ['curator'],
	email: 'admin-curator@example.test',
	displayName: 'Admin Curator'
};

const OWNER_ACTIONS: ReadonlySet<Action> = new Set([
	'learner.data.read',
	'learner.data.write',
	'learner.data.delete'
]);

function resourceFor(action: Action, ownerId: string): Resource | undefined {
	return OWNER_ACTIONS.has(action) ? { ownerId } : undefined;
}

function expectOutcome(decision: AuthorizationDecision, outcome: MatrixOutcome): void {
	if (outcome === 'allow') {
		expect(decision).toEqual({ allowed: true });
		return;
	}
	if (outcome === '404') {
		expect(decision).toMatchObject({ allowed: false, status: 404, code: 'not_found' });
		return;
	}
	if (outcome === '403:forbidden_role') {
		expect(decision).toMatchObject({ allowed: false, status: 403, code: 'forbidden_role' });
		return;
	}
	expect(decision).toMatchObject({ allowed: false, status: 403, code: 'missing_capability' });
}

describe('H-005 · matriz de autorización', () => {
	it('toda acción tiene fila y toda fila tiene acción (sin duplicados)', () => {
		const actions = [...ACTIONS].sort();
		const rows = POLICY_MATRIX.map((row) => row.action).sort();
		expect(rows).toEqual(actions);
		expect(new Set(rows).size).toBe(rows.length);
		expect(actions.every(isAction)).toBe(true);
		expect(Object.keys(POLICIES).sort()).toEqual(actions);
	});

	for (const row of POLICY_MATRIX) {
		describe(row.action, () => {
			it('aprendiz dueño', () => {
				expectOutcome(
					authorize(learnerOwner, row.action, resourceFor(row.action, learnerOwner.userId)),
					row.learnerOwner
				);
			});
			it('aprendiz pidiendo datos de otro', () => {
				expectOutcome(
					authorize(learnerOther, row.action, resourceFor(row.action, 'someone-else')),
					row.learnerOther
				);
			});
			it('tutor (rol retirado del MVP por ADR-041)', () => {
				expectOutcome(
					authorize(tutor, row.action, resourceFor(row.action, 'someone-else')),
					row.tutor
				);
			});
			it('admin platform', () => {
				expectOutcome(
					authorize(adminPlatform, row.action, resourceFor(row.action, 'someone-else')),
					row.adminPlatform
				);
			});
			it('admin curator', () => {
				expectOutcome(
					authorize(adminCurator, row.action, resourceFor(row.action, 'someone-else')),
					row.adminCurator
				);
			});
		});
	}

	it('sin actor: 401 session_expired', () => {
		expect(authorize(null, 'account.read')).toEqual({
			allowed: false,
			status: 401,
			code: 'session_expired'
		});
	});

	it('acción desconocida: denegar por defecto (403)', () => {
		expect(authorize(adminPlatform, 'admin.no.existe' as Action)).toMatchObject({
			allowed: false,
			status: 403,
			code: 'forbidden_role'
		});
	});

	it('un admin sin la capacidad recibe 403 missing_capability con la capacidad requerida', () => {
		expect(authorize(adminCurator, 'admin.invitation.create')).toEqual({
			allowed: false,
			status: 403,
			code: 'missing_capability',
			requiredCapability: 'platform'
		});
		expect(authorize(adminPlatform, 'admin.content.manage')).toEqual({
			allowed: false,
			status: 403,
			code: 'missing_capability',
			requiredCapability: 'curator'
		});
	});

	it('un aprendiz nunca lee datos de otro: 404 igual que si no existieran', () => {
		expect(authorize(learnerOwner, 'learner.data.read', { ownerId: 'otro' })).toEqual({
			allowed: false,
			status: 404,
			code: 'not_found'
		});
		expect(authorize(learnerOwner, 'learner.data.read', { ownerId: learnerOwner.userId })).toEqual({
			allowed: true
		});
		// Sin recurso tampoco se permite (denegar por defecto).
		expect(authorize(learnerOwner, 'learner.data.read')).toMatchObject({ allowed: false, status: 404 });
	});

	it('el admin no lee datos de aprendizaje (§11.1): 403 forbidden_role', () => {
		expect(
			authorize(adminPlatform, 'learner.data.read', { ownerId: learnerOwner.userId })
		).toMatchObject({ allowed: false, status: 403, code: 'forbidden_role' });
	});

	it('las acciones tutor.* están retiradas (ADR-041): 403 para cualquiera, incluido tutor', () => {
		for (const action of [
			'tutor.console.access',
			'tutor.students.read',
			'tutor.student.plan.adjust'
		] as const) {
			for (const actor of [learnerOwner, tutor, adminPlatform, adminCurator]) {
				expect(authorize(actor, action)).toMatchObject({
					allowed: false,
					status: 403,
					code: 'forbidden_role'
				});
			}
		}
	});

	it('H-005 (equivalencia ADR-041): un learner llamando a una acción admin recibe 403', () => {
		expect(authorize(learnerOwner, 'admin.invitation.create')).toEqual({
			allowed: false,
			status: 403,
			code: 'forbidden_role'
		});
		expect(authorize(learnerOwner, 'admin.account.disable')).toMatchObject({
			allowed: false,
			status: 403,
			code: 'forbidden_role'
		});
	});

	it('solo un admin con capacidad tiene capacidades efectivas', () => {
		const learnerWithCaps: Actor = { ...learnerOwner, capabilities: ['platform'] };
		expect(authorize(learnerWithCaps, 'admin.console.access')).toMatchObject({
			allowed: false,
			status: 403,
			code: 'forbidden_role'
		});
	});

	it('respuesta problem+json para la denegación (403 con capacidad requerida)', async () => {
		const response = problemForDecision({
			allowed: false,
			status: 403,
			code: 'missing_capability',
			requiredCapability: 'platform'
		});
		expect(response.status).toBe(403);
		expect(response.headers.get('content-type')).toContain('application/problem+json');
		expect(response.headers.get('cache-control')).toBe('no-store');
		const body = (await response.json()) as Record<string, unknown>;
		expect(body).toMatchObject({
			status: 403,
			code: 'missing_capability',
			required: 'platform',
			title: 'Forbidden'
		});
	});
});

describe('H-005 · grupos de rutas (hooks)', () => {
	it('mapea cada grupo a su acción', () => {
		expect(policyForRequest('GET', '/account')).toEqual({ action: 'account.read', kind: 'page' });
		expect(policyForRequest('POST', '/account')).toEqual({ action: 'account.read', kind: 'page' });
		expect(policyForRequest('GET', '/admin')).toEqual({
			action: 'admin.console.access',
			kind: 'page'
		});
		expect(policyForRequest('POST', '/admin')).toEqual({
			action: 'admin.console.access',
			kind: 'page'
		});
		expect(policyForRequest('GET', '/admin/content')).toEqual({
			action: 'admin.content.manage',
			kind: 'page'
		});
		expect(policyForRequest('GET', '/app')).toEqual({
			action: 'learner.app.access',
			kind: 'page'
		});
		expect(policyForRequest('GET', '/api/v1/me')).toEqual({
			action: 'account.read',
			kind: 'api'
		});
		expect(policyForRequest('GET', '/api/v1/learner/progress')).toEqual({
			action: 'learner.api.access',
			kind: 'api'
		});
		expect(policyForRequest('GET', '/api/v1/admin/accounts')).toEqual({
			action: 'admin.console.access',
			kind: 'api'
		});
		expect(policyForRequest('GET', '/api/v1/admin/content/items')).toEqual({
			action: 'admin.content.manage',
			kind: 'api'
		});
		expect(policyForRequest('GET', '/api/v1/tutor/students')).toEqual({
			action: 'tutor.console.access',
			kind: 'api'
		});
		expect(policyForRequest('GET', '/api/v1/sync/push')).toEqual({
			action: 'api.authenticated',
			kind: 'api'
		});
	});

	it('rutas públicas y no vigiladas devuelven null', () => {
		expect(policyForRequest('GET', '/sign-in')).toBeNull();
		expect(policyForRequest('GET', '/sign-in/check-email')).toBeNull();
		expect(policyForRequest('GET', '/api/v1/auth/code')).toBeNull();
		expect(policyForRequest('GET', '/auth/complete')).toBeNull();
		expect(policyForRequest('GET', '/api/auth/session')).toBeNull();
		// No hay /tutor en el MVP; no se construye ni se mapea.
		expect(policyForRequest('GET', '/tutor')).toBeNull();
		expect(policyForRequest('GET', '/tutor/students')).toBeNull();
	});

	it('RN-57/RN-60: los atajos directos a /auth/signin/* se bloquean (no se saltan límite ni auditoría)', () => {
		expect(isDirectAuthSignInPath('/auth/signin')).toBe(true);
		expect(isDirectAuthSignInPath('/auth/signin/email')).toBe(true);
		expect(isDirectAuthSignInPath('/auth/signin/google')).toBe(true);
		expect(isDirectAuthSignInPath('/auth/callback/email')).toBe(false);
		expect(isDirectAuthSignInPath('/auth/callback/google')).toBe(false);
		expect(isDirectAuthSignInPath('/auth/complete')).toBe(false);
		expect(isDirectAuthSignInPath('/sign-in')).toBe(false);
	});

	it('un admin no accede a una acción de tutor retirada aunque la ruta existiera', () => {
		// El mapeo de /api/v1/tutor/* es a una acción retirada: 403 para todos.
		const access = policyForRequest('GET', '/api/v1/tutor/students');
		expect(access).not.toBeNull();
		for (const actor of [learnerOwner, tutor, adminPlatform]) {
			expect(authorize(actor, access!.action)).toMatchObject({
				allowed: false,
				status: 403
			});
		}
	});
});

describe('H-005 · actor desde la sesión del servidor', () => {
	it('acepta una sesión válida y normaliza capacidades', () => {
		const actor = actorFromSession({
			user: {
				id: 'u1',
				email: 'a@example.test',
				displayName: 'Ana',
				role: 'admin',
				capabilities: ['platform', 'curator', 'inventada']
			}
		});
		expect(actor).toEqual({
			userId: 'u1',
			role: 'admin',
			capabilities: ['platform', 'curator'],
			email: 'a@example.test',
			displayName: 'Ana'
		});
	});

	it('un aprendiz nunca arrastra capacidades aunque la sesión las traiga', () => {
		const actor = actorFromSession({
			user: {
				id: 'u2',
				email: 'l@example.test',
				role: 'learner',
				capabilities: ['platform']
			}
		});
		expect(actor?.capabilities).toEqual([]);
	});

	it('rechaza sesiones sin rol válido, sin id o sin correo', () => {
		expect(actorFromSession(null)).toBeNull();
		expect(actorFromSession({})).toBeNull();
		expect(actorFromSession({ user: { id: 'u', email: 'a@b.test', role: 'superadmin' } })).toBeNull();
		expect(actorFromSession({ user: { email: 'a@b.test', role: 'learner' } })).toBeNull();
		expect(actorFromSession({ user: { id: 'u', role: 'learner' } })).toBeNull();
	});

	it('entrada del rol (R1, ADR-041): admin /admin; learner /app; tutor /account', () => {
		expect(landingForRole('admin')).toBe('/admin');
		expect(landingForRole('learner')).toBe('/app');
		expect(landingForRole('tutor')).toBe('/account');
	});
});
