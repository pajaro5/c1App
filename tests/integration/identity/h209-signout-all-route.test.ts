/**
 * H-209 · `/account` → Security: acción `?/signout-all` (CU-01 *b, RN-58,
 * pwa-seguridad §3.5/§7).
 *
 * Ejercita la ruta real (`src/routes/account/+page.server.ts`):
 * - Dos sesiones de la misma cuenta (dos dispositivos) dejan de valer; la
 *   cookie de la sesión actual se borra y la respuesta redirige a `/sign-in`.
 * - Se audita `identity.sessions_revoked` (resumen con `count`/`reason`) y una
 *   revocación por sesión; sin PII en `details` ni en el texto de auditoría.
 * - Otra cuenta no se ve afectada.
 * - Anónimo → 303 `/sign-in`; los tres roles autenticados pueden revocar sus
 *   propias sesiones (la política `account.sign_out_all` es de autenticado).
 * - La sesión normal (`?/signout`) sigue siendo independiente: aquí solo se
 *   comprueba que existe y no se toca; su cobertura está en H-004.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isRedirect, type RequestEvent } from '@sveltejs/kit';
import {
	acquireTestLock,
	auditRows,
	auditText,
	closeAll,
	identity,
	insertSession,
	insertUser,
	pool,
	resetIdentityTables,
	sessionFor
} from './helpers';
import * as accountRoute from '../../../src/routes/account/+page.server';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';
import type { Role } from '../../../src/lib/server/modules/identity/domain/identity';

const signOutAllAction = accountRoute.actions['signout-all'] as unknown as (
	event: RequestEvent
) => Promise<unknown>;

interface ActionOutcome {
	redirect: { status: number; location: string } | null;
	error: unknown;
}

async function runAction(event: RequestEvent): Promise<ActionOutcome> {
	try {
		await signOutAllAction(event);
		return { redirect: null, error: null };
	} catch (caught) {
		if (isRedirect(caught)) {
			return { redirect: { status: caught.status, location: caught.location }, error: null };
		}
		return { redirect: null, error: caught };
	}
}

function makeEvent(input: {
	actor: Actor | null;
	currentToken?: string | null;
}): { event: RequestEvent; deletedCookies: string[] } {
	const url = new URL('/account?/signout-all', 'http://localhost:5173');
	const headers: Record<string, string> = {};
	if (input.currentToken) {
		headers.cookie = `authjs.session-token=${input.currentToken}`;
	}
	const request = new Request(url, { method: 'POST', headers, body: new FormData() });
	const session = input.actor ? sessionFor(input.actor) : null;
	const deletedCookies: string[] = [];
	const event = {
		url,
		request,
		locals: { auth: async () => session },
		cookies: {
			get: () => undefined,
			set: () => undefined,
			delete: (name: string) => {
				deletedCookies.push(name);
			},
			getAll: () => []
		},
		params: {},
		route: { id: '' }
	} as unknown as RequestEvent;
	return { event, deletedCookies };
}

async function sessionCount(userId: string): Promise<number> {
	const { rows } = await pool.query<{ n: string }>(
		'select count(*)::text as n from identity.sessions where user_id = $1',
		[userId]
	);
	return Number(rows[0]?.n ?? 0);
}

beforeAll(async () => {
	await acquireTestLock();
});

beforeEach(async () => {
	await resetIdentityTables();
});

afterAll(async () => {
	await closeAll();
});

describe('H-209 · Account → Security: Sign out everywhere', () => {
	it('dos sesiones de la cuenta dejan de valer, la cookie actual se borra y se audita sin PII', async () => {
		const user = await insertUser({ email: 'h209-two@example.test', role: 'learner' });
		const first = await insertSession(user.userId);
		const second = await insertSession(user.userId);
		const other = await insertUser({ email: 'h209-other@example.test', role: 'learner' });
		const otherSession = await insertSession(other.userId);

		const { event, deletedCookies } = makeEvent({
			actor: user,
			currentToken: first.sessionToken
		});
		const outcome = await runAction(event);

		expect(outcome.error).toBeNull();
		expect(outcome.redirect).toEqual({ status: 303, location: '/sign-in' });
		expect(await sessionCount(user.userId)).toBe(0);
		expect(await sessionCount(other.userId)).toBe(1);
		expect(await identity.describeMissingSession(first.sessionToken)).toBe('session_revoked');
		expect(await identity.describeMissingSession(second.sessionToken)).toBe('session_revoked');
		expect(await identity.describeMissingSession(otherSession.sessionToken)).toBe('session_expired');
		expect(deletedCookies).toEqual(
			expect.arrayContaining(['__Secure-authjs.session-token', 'authjs.session-token'])
		);

		const summary = await auditRows('identity.sessions_revoked');
		expect(summary).toHaveLength(1);
		expect(summary[0]!.details).toEqual({ count: 2, reason: 'sign_out_all' });
		expect(Object.keys(summary[0]!.details as Record<string, unknown>).sort()).toEqual([
			'count',
			'reason'
		]);
		expect(summary[0]!.actorId).toBe(user.userId);
		expect(summary[0]!.subjectId).toBe(user.userId);
		expect(await auditRows('identity.session_revoked')).toHaveLength(2);

		const auditJson = await auditText();
		expect(auditJson).not.toContain('h209-two@example.test');
		expect(auditJson).not.toContain('h209-other@example.test');
		expect(auditJson).not.toContain('Test User');
		expect(auditJson).not.toMatch(/"email"|"displayName"|"password"|"token"/i);
	});

	it('anónimo → 303 /sign-in; no revoca sesiones ni audita', async () => {
		const user = await insertUser({ email: 'h209-anon@example.test', role: 'learner' });
		await insertSession(user.userId);
		const { event } = makeEvent({ actor: null });
		const outcome = await runAction(event);

		expect(outcome.error).toBeNull();
		expect(outcome.redirect).toEqual({ status: 303, location: '/sign-in' });
		expect(await sessionCount(user.userId)).toBe(1);
		expect(await auditRows('identity.sessions_revoked')).toHaveLength(0);
	});

	for (const role of ['learner', 'tutor', 'admin'] as Role[]) {
		it(`${role} autenticado puede cerrar todas sus sesiones (política account.sign_out_all)`, async () => {
			const user = await insertUser({
				email: `h209-${role}@example.test`,
				role,
				capabilities: role === 'admin' ? ['platform', 'curator'] : []
			});
			const a = await insertSession(user.userId);
			await insertSession(user.userId);
			const { event } = makeEvent({ actor: user, currentToken: a.sessionToken });
			const outcome = await runAction(event);

			expect(outcome.error).toBeNull();
			expect(outcome.redirect).toEqual({ status: 303, location: '/sign-in' });
			expect(await sessionCount(user.userId)).toBe(0);
			const summary = await auditRows('identity.sessions_revoked');
			expect(summary).toHaveLength(1);
			expect(summary[0]!.details).toEqual({ count: 2, reason: 'sign_out_all' });
			expect(await auditText()).not.toContain(`h209-${role}@example.test`);
		});
	}

	it('el sign out normal sigue existiendo como acción separada y solo afecta a la sesión actual', async () => {
		expect(typeof accountRoute.actions.signout).toBe('function');
		const user = await insertUser({ email: 'h209-normal@example.test', role: 'learner' });
		const first = await insertSession(user.userId);
		const second = await insertSession(user.userId);
		// La acción normal se prueba desde su flujo H-004; aquí basta comprobar
		// que no es la misma que `signout-all` y que su nombre de acción es estable.
		const normalSignOut = accountRoute.actions.signout as unknown as (
			event: RequestEvent
		) => Promise<unknown>;
		expect(normalSignOut).not.toBe(signOutAllAction);
		await normalSignOut(
			makeEvent({ actor: user, currentToken: first.sessionToken }).event
		).catch((caught) => {
			if (!isRedirect(caught)) throw caught;
		});
		expect(await sessionCount(user.userId)).toBe(1);
		expect(await identity.describeMissingSession(first.sessionToken)).toBe('session_revoked');
		expect(await identity.describeMissingSession(second.sessionToken)).toBe('session_expired');
	});
});
