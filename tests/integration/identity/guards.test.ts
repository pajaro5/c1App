/**
 * H-005 · Guardas de servidor (hooks): 401/403/404, respuestas problem+json y
 * auditoría de denegaciones sin datos personales.
 *
 * Escenario Gherkin H-005 ("un learner llama a una acción del tutor → 403 y
 * queda en auditoría") se prueba con una acción admin (equivalencia acordada
 * tras ADR-041: no hay /tutor). Se prueba también la acción tutor retirada en
 * el catálogo de políticas.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import {
	acquireTestLock,
	auditRows,
	auditText,
	closeAll,
	fakeEvent,
	identity,
	insertSession,
	insertUser,
	resetIdentityTables
} from './helpers';
import { authorizationHandle } from '../../../src/lib/server/auth/guards';
import { PRIVACY_NOTICE_DOCUMENT_VERSION } from '../../../src/lib/shared/legal';

/**
 * H-306: el gate de aviso de privacidad redirige a `/consent/privacy` a toda
 * cuenta autenticada que aún no tiene `privacy_notice` vigente. Estos tests
 * son de H-005 (autorización por rol/capacidad), así que los actores que deben
 * **pasar** la guarda reciben antes el aviso vigente; el gate en sí se prueba
 * en `consents.test.ts`.
 */
async function acceptPrivacyNotice(actor: { userId: string }): Promise<void> {
	await identity.consents.grant(actor.userId, 'privacy_notice', PRIVACY_NOTICE_DOCUMENT_VERSION);
}

async function runGuard(
	input: Parameters<typeof fakeEvent>[0]
): Promise<{ response: Response | null; resolved: boolean; thrown: unknown }> {
	let resolved = false;
	try {
		const response = await authorizationHandle({
			event: fakeEvent(input),
			resolve: async () => {
				resolved = true;
				return new Response('ok', { status: 200 });
			}
		} as Parameters<typeof authorizationHandle>[0]);
		return { response, resolved, thrown: null };
	} catch (caught) {
		return { response: null, resolved, thrown: caught };
	}
}

async function problemBody(response: Response): Promise<Record<string, unknown>> {
	return (await response.json()) as Record<string, unknown>;
}

describe('H-005 · guardas de servidor', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetIdentityTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('sin sesión: página → redirect 303 a /sign-in; API → 401 session_expired (problem+json)', async () => {
		const page = await runGuard({ path: '/account' });
		expect(page.resolved).toBe(false);
		expect(isRedirect(page.thrown)).toBe(true);
		expect(page.thrown).toMatchObject({ status: 303, location: '/sign-in' });

		const api = await runGuard({ path: '/api/v1/me' });
		expect(api.thrown).toBeNull();
		expect(api.response!.status).toBe(401);
		expect(api.response!.headers.get('content-type')).toContain('application/problem+json');
		expect(await problemBody(api.response!)).toMatchObject({
			status: 401,
			code: 'session_expired'
		});
		// Las peticiones sin sesión no se auditan como denegación (evita ruido anónimo).
		expect(await auditRows('identity.access_denied')).toHaveLength(0);
	});

	it('H-005: un learner pide /admin (GET y POST a una acción admin) → 403 y queda auditado', async () => {
		const learner = await insertUser({ email: 'learner@example.test', role: 'learner' });
		const get = await runGuard({ path: '/admin', actor: learner });
		expect(get.resolved).toBe(false);
		expect(isHttpError(get.thrown)).toBe(true);
		expect(get.thrown).toMatchObject({ status: 403 });

		const post = await runGuard({
			path: '/admin?/invite',
			method: 'POST',
			actor: learner
		});
		expect(post.resolved).toBe(false);
		expect(isHttpError(post.thrown)).toBe(true);
		expect(post.thrown).toMatchObject({ status: 403 });

		const audit = await auditRows('identity.access_denied');
		expect(audit).toHaveLength(2);
		for (const row of audit) {
			expect(row.actorId).toBe(learner.userId);
			expect(row.action).toBe('identity.access_denied');
			expect(row.details).toEqual({
				action: 'admin.console.access',
				status: 403,
				code: 'forbidden_role'
			});
		}
		// Sin datos personales en details ni en ninguna entrada de auditoría.
		expect(await auditText()).not.toContain('learner@example.test');
		expect(await auditText()).not.toContain('Test User');
	});

	it('un admin platform accede a /admin (200, no-store) y no se audita como denegación', async () => {
		const admin = await insertUser({
			email: 'admin@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		await acceptPrivacyNotice(admin);
		const result = await runGuard({ path: '/admin', actor: admin });
		expect(result.thrown).toBeNull();
		expect(result.resolved).toBe(true);
		expect(result.response!.status).toBe(200);
		expect(result.response!.headers.get('cache-control')).toBe('no-store');
		expect(await auditRows('identity.access_denied')).toHaveLength(0);
	});

	it('admin sin la capacidad: 403 missing_capability (curator en /admin; platform en /admin/content)', async () => {
		const curator = await insertUser({
			email: 'curator@example.test',
			role: 'admin',
			capabilities: ['curator']
		});
		const platform = await insertUser({
			email: 'platform@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		await acceptPrivacyNotice(curator);
		const a = await runGuard({ path: '/admin', actor: curator });
		expect(isHttpError(a.thrown)).toBe(true);
		expect(a.thrown).toMatchObject({ status: 403 });
		const b = await runGuard({ path: '/admin/content', actor: platform });
		expect(isHttpError(b.thrown)).toBe(true);
		expect(b.thrown).toMatchObject({ status: 403 });
		const audit = await auditRows('identity.access_denied');
		expect(audit).toHaveLength(2);
		expect(audit[0]!.details).toMatchObject({
			action: 'admin.console.access',
			code: 'missing_capability',
			status: 403
		});
		expect(audit[1]!.details).toMatchObject({
			action: 'admin.content.manage',
			code: 'missing_capability',
			status: 403
		});
		// El curador sí entra en /admin/content.
		const curatorContent = await runGuard({ path: '/admin/content', actor: curator });
		expect(curatorContent.resolved).toBe(true);
	});

	it('API admin: learner 403 forbidden_role; admin con capacidad pasa', async () => {
		const learner = await insertUser({ email: 'l@example.test', role: 'learner' });
		const admin = await insertUser({
			email: 'admin@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		const denied = await runGuard({ path: '/api/v1/admin/accounts', actor: learner });
		expect(denied.response!.status).toBe(403);
		expect(denied.response!.headers.get('content-type')).toContain('application/problem+json');
		expect(await problemBody(denied.response!)).toMatchObject({
			status: 403,
			code: 'forbidden_role'
		});
		expect(denied.response!.headers.get('cache-control')).toBe('no-store');
		const allowed = await runGuard({ path: '/api/v1/admin/accounts', actor: admin });
		expect(allowed.resolved).toBe(true);
		expect(await auditRows('identity.access_denied')).toHaveLength(1);
	});

	it('/app: learner entra; admin y tutor reciben 403', async () => {
		const learner = await insertUser({ email: 'l@example.test', role: 'learner' });
		const admin = await insertUser({
			email: 'a@example.test',
			role: 'admin',
			capabilities: ['platform']
		});
		const tutor = await insertUser({ email: 't@example.test', role: 'tutor' });
		await acceptPrivacyNotice(learner);
		expect((await runGuard({ path: '/app', actor: learner })).resolved).toBe(true);
		const adminDenied = await runGuard({ path: '/app', actor: admin });
		expect(isHttpError(adminDenied.thrown)).toBe(true);
		expect(adminDenied.thrown).toMatchObject({ status: 403 });
		const tutorDenied = await runGuard({ path: '/app/anything', actor: tutor });
		expect(isHttpError(tutorDenied.thrown)).toBe(true);
		expect(tutorDenied.thrown).toMatchObject({ status: 403 });
	});

	it('acciones tutor retiradas (ADR-041): /api/v1/tutor/* → 403 y auditoría, también para un tutor', async () => {
		const tutor = await insertUser({ email: 'tutor@example.test', role: 'tutor' });
		const result = await runGuard({ path: '/api/v1/tutor/students', actor: tutor });
		expect(result.response!.status).toBe(403);
		expect(await problemBody(result.response!)).toMatchObject({
			status: 403,
			code: 'forbidden_role'
		});
		const audit = await auditRows('identity.access_denied');
		expect(audit).toHaveLength(1);
		expect(audit[0]!.details).toMatchObject({ action: 'tutor.console.access' });
	});

	it('sesión revocada en servidor → 401 session_revoked; sesión inexistente/vencida → session_expired', async () => {
		const user = await insertUser({ email: 'revocada@example.test', role: 'learner' });
		const { sessionToken } = await insertSession(user.userId);
		await identity.signOutCurrentSession(sessionToken);

		const revoked = await runGuard({
			path: '/api/v1/me',
			actor: null,
			cookieHeader: `authjs.session-token=${sessionToken}`
		});
		expect(revoked.response!.status).toBe(401);
		expect(await problemBody(revoked.response!)).toMatchObject({
			status: 401,
			code: 'session_revoked'
		});

		const expired = await runGuard({
			path: '/api/v1/me',
			actor: null,
			cookieHeader: `authjs.session-token=${randomUUID()}`
		});
		expect(expired.response!.status).toBe(401);
		expect(await problemBody(expired.response!)).toMatchObject({
			status: 401,
			code: 'session_expired'
		});

		const secureName = await runGuard({
			path: '/api/v1/me',
			actor: null,
			cookieHeader: `__Secure-authjs.session-token=${sessionToken}`
		});
		expect(await problemBody(secureName.response!)).toMatchObject({ code: 'session_revoked' });
	});

	it('rutas públicas no pasan por la guarda; /account exige sesión de cualquier rol', async () => {
		expect((await runGuard({ path: '/sign-in' })).resolved).toBe(true);
		expect((await runGuard({ path: '/sign-in/check-email' })).resolved).toBe(true);
		expect((await runGuard({ path: '/auth/complete' })).resolved).toBe(true);
		const tutor = await insertUser({ email: 't@example.test', role: 'tutor' });
		await acceptPrivacyNotice(tutor);
		const account = await runGuard({ path: '/account', actor: tutor });
		expect(account.resolved).toBe(true);
		expect((await runGuard({ path: '/account', actor: null })).thrown).toMatchObject({
			status: 303,
			location: '/sign-in'
		});
	});
});
