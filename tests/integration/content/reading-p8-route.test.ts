/** H-808 · ruta real: auth (303/403) y tareas no-P8 (404) sin tocar BD. */
import { beforeAll, describe, expect, it } from 'vitest';
import { isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';

interface Actor { id: string; email: string; role: 'learner' | 'admin' }
let load: (event: RequestEvent) => Promise<unknown>;
let action: (event: RequestEvent) => Promise<unknown>;

beforeAll(async () => {
	const route = await import('../../../src/routes/app/read/practice/[taskId]/+page.server');
	load = route.load as unknown as (event: RequestEvent) => Promise<unknown>;
	action = route.actions.generate as unknown as (event: RequestEvent) => Promise<unknown>;
}, 60_000);

function makeEvent(actor: Actor | null, taskId: string): RequestEvent {
	const url = new URL(`/app/read/practice/${taskId}`, 'http://localhost:5173');
	const session = actor
		? { user: { id: actor.id, email: actor.email, name: actor.email, displayName: actor.email, role: actor.role, capabilities: [] }, expires: new Date(Date.now() + 86_400_000).toISOString() }
		: null;
	return {
		url,
		request: new Request(url, { method: 'POST', body: new FormData() }),
		locals: { auth: async () => session },
		params: { taskId }
	} as unknown as RequestEvent;
}
const learner: Actor = { id: '11111111-1111-4111-8111-111111111111', email: 'p8-route@example.test', role: 'learner' };
const admin: Actor = { ...learner, id: '22222222-2222-4222-8222-222222222222', role: 'admin' };

async function run(fn: (event: RequestEvent) => Promise<unknown>, event: RequestEvent) {
	try {
		return { result: await fn(event), redirect: null, http: null };
	} catch (caught) {
		if (isRedirect(caught)) return { result: null, redirect: { status: caught.status, location: caught.location }, http: null };
		if (isHttpError(caught)) return { result: null, redirect: null, http: { status: caught.status } };
		throw caught;
	}
}

describe('H-808 · ruta real: auth y solo read-03', () => {
	it('sin sesión → 303 /sign-in; admin → 403', async () => {
		const noAuth = await run(load, makeEvent(null, 'read-03'));
		expect(noAuth.redirect).toEqual({ status: 303, location: '/sign-in' });
		const forbidden = await run(load, makeEvent(admin, 'read-03'));
		expect(forbidden.http).toEqual({ status: 403 });
	});
	it('read-01/read-02/otro → 404 en load y en ?/generate', async () => {
		for (const taskId of ['read-01', 'read-02', 'otro']) {
			expect((await run(load, makeEvent(learner, taskId))).http).toEqual({ status: 404 });
			expect((await run(action, makeEvent(learner, taskId))).http).toEqual({ status: 404 });
		}
	});
});
