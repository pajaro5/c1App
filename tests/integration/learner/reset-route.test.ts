/**
 * #190 · `/account` — reset de progreso desde la ruta real (load + `?/reset`).
 *
 * Complementa a `reset.test.ts` (orquestador/CLI) y a los e2e/CLI de qa:
 * - `resetAvailable` / `resetDone` en el load; `goals:null` sin perfil (tras
 *   el reset o aprendiz nuevo).
 * - `?/reset`: flag off → 403 `disabled`; admin/tutor con flag on → 403
 *   `forbidden` + auditoría de denegación; learner → 303 `/account?reset=1`,
 *   borra sus datos y conserva cuenta/rol/invitación/sesión/token.
 * - Flag leído de `process.env.ALLOW_LEARNER_RESET` en cada request.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { isRedirect, type RequestEvent } from '@sveltejs/kit';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	makeActor,
	pool as testPool
} from './helpers';
import { pool as appPool } from '../../../src/lib/server/db/client';
import { closeIdentity } from '../../../src/lib/server/auth/identity';
import { resetLearnerReset } from '../../../src/lib/server/auth/learner-reset';
import * as accountRoute from '../../../src/routes/account/+page.server';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

interface AccountLoadData {
	user: { email: string; role: string; displayName: string };
	saved: boolean;
	resetAvailable: boolean;
	resetDone: boolean;
	goals: {
		examDate: string | null;
		horizonMonths: number;
		minutes: number;
		interests: string[];
	} | null;
	interestsOptions: Array<{ value: string; label: string }> | null;
}

const loadAccount = accountRoute.load as unknown as (event: RequestEvent) => Promise<AccountLoadData>;
const resetAction = accountRoute.actions.reset as unknown as (event: RequestEvent) => Promise<unknown>;

function makeEvent(input: {
	actor?: Actor | null;
	path: string;
	form?: Record<string, string>;
}): RequestEvent {
	const url = new URL(input.path, 'http://localhost:5173');
	let request: Request;
	if (input.form) {
		const body = new FormData();
		for (const [key, value] of Object.entries(input.form)) body.set(key, value);
		request = new Request(url, { method: 'POST', body });
	} else {
		request = new Request(url);
	}
	const actor = input.actor ?? null;
	const session = actor
		? {
				user: {
					id: actor.userId,
					email: actor.email,
					name: actor.displayName,
					displayName: actor.displayName,
					role: actor.role,
					capabilities: actor.capabilities
				},
				expires: new Date(Date.now() + 86_400_000).toISOString()
			}
		: null;
	return {
		url,
		request,
		locals: { auth: async () => session },
		cookies: {
			get: () => undefined,
			set: () => undefined,
			delete: () => undefined,
			getAll: () => []
		},
		params: {},
		route: { id: '' }
	} as unknown as RequestEvent;
}

interface ActionOutcome {
	redirect: { status: number; location: string } | null;
	failure: { status: number; data: Record<string, unknown> } | null;
	error: unknown;
}

async function runAction(event: RequestEvent): Promise<ActionOutcome> {
	try {
		const result = await resetAction(event);
		return {
			redirect: null,
			failure: result as { status: number; data: Record<string, unknown> },
			error: null
		};
	} catch (caught) {
		if (isRedirect(caught)) {
			return {
				redirect: { status: caught.status, location: caught.location },
				failure: null,
				error: null
			};
		}
		return { redirect: null, failure: null, error: caught };
	}
}

const trackedIds: string[] = [];
const trackedEmails: string[] = [];

async function seedLearner(tag: string): Promise<{
	learnerId: string;
	email: string;
	actor: Actor;
}> {
	const { learnerId, actor } = await createLearnerUser();
	const email = `ltest-r190-${tag}-${learnerId.slice(0, 6)}@example.test`;
	await testPool.query('update identity.users set email = $1 where id = $2', [email, learnerId]);
	actor.email = email;
	trackedIds.push(learnerId);
	trackedEmails.push(email);
	// Rol, invitación, sesión y token de verificación (deben sobrevivir al reset).
	await testPool.query("insert into identity.user_roles (user_id, role) values ($1, 'learner')", [
		learnerId
	]);
	await testPool.query(
		`insert into identity.invitations (id, email, role, status, expires_at, accepted_user_id)
		 values ($1, $2, 'learner', 'accepted', now() + interval '7 days', $3)`,
		[randomUUID(), email, learnerId]
	);
	await testPool.query(
		`insert into identity.sessions (session_token, user_id, expires)
		 values ($1, $2, now() + interval '1 day')`,
		[`r190-route-session-${randomUUID()}`, learnerId]
	);
	await testPool.query(
		`insert into identity.verification_tokens (identifier, token, expires)
		 values ($1, $2, now() + interval '1 day')`,
		[email, `r190-route-token-${randomUUID()}`]
	);
	// Progreso: perfil (metas), snapshot, completion, estimación y observación.
	await testPool.query('insert into learner.profiles (learner_id) values ($1)', [learnerId]);
	const snapshotId = randomUUID();
	await testPool.query(
		`insert into planning.plan_snapshots
			(id, learner_id, week_start, version, status, algorithm_version, inputs, allocation, slots,
			 writing_genre, guards_applied, explanations)
		 values ($1, $2, '2027-01-04', 1, 'provisional', 'plan-v1', '{}'::jsonb, '{}'::jsonb, '[]'::jsonb,
		         'essay', '[]'::jsonb, '[]'::jsonb)`,
		[snapshotId, learnerId]
	);
	await testPool.query(
		`insert into planning.slot_completions
			(id, learner_id, plan_snapshot_id, slot_key, skill, kind, reflection)
		 values ($1, $2, $3, 'reading-1', 'reading', 'self_reported', 'reflexión de prueba')`,
		[randomUUID(), learnerId, snapshotId]
	);
	await testPool.query(
		`insert into assessment.estimates
			(id, learner_id, skill, mean, lo, hi, provisional, source, model_version, computed_at)
		 values ($1, $2, 'reading', 150, 140, 160, true, 'self_assessment', 'estimate-v1', now())`,
		[randomUUID(), learnerId]
	);
	await testPool.query(
		`insert into assessment.score_observations
			(id, learner_id, skill, source, scale_score, sd, conversion_version, occurred_at, recorded_at)
		 values ($1, $2, 'reading', 'self_assessment', 150, 11, 'conversion-v1', now(), now())`,
		[randomUUID(), learnerId]
	);
	return { learnerId, email, actor };
}

async function countsFor(learnerId: string): Promise<Record<string, number>> {
	const tables = [
		'assessment.placement_sessions',
		'assessment.estimates',
		'assessment.score_observations',
		'learner.learner_items',
		'learner.profiles',
		'planning.plan_snapshots',
		'planning.plan_adjustments',
		'planning.slot_completions'
	];
	const counts: Record<string, number> = {};
	for (const table of tables) {
		const rows = await testPool.query<{ n: string }>(
			`select count(*) as n from ${table} where learner_id = $1`,
			[learnerId]
		);
		counts[table] = Number(rows.rows[0]?.n ?? 0);
	}
	return counts;
}

async function identityCounts(learnerId: string, email: string): Promise<Record<string, number>> {
	const queries: Array<[string, string, unknown[]]> = [
		['users', 'select count(*) as n from identity.users where id = $1', [learnerId]],
		['user_roles', 'select count(*) as n from identity.user_roles where user_id = $1', [learnerId]],
		[
			'invitations',
			'select count(*) as n from identity.invitations where accepted_user_id = $1',
			[learnerId]
		],
		['sessions', 'select count(*) as n from identity.sessions where user_id = $1', [learnerId]],
		[
			'verification_tokens',
			'select count(*) as n from identity.verification_tokens where identifier = $1',
			[email]
		]
	];
	const counts: Record<string, number> = {};
	for (const [key, sqlText, params] of queries) {
		const rows = await testPool.query<{ n: string }>(sqlText, params);
		counts[key] = Number(rows.rows[0]?.n ?? 0);
	}
	return counts;
}

async function auditRows(conditions: { subjectId?: string; actorId?: string }): Promise<
	Array<{
		actor_id: string | null;
		subject_type: string | null;
		subject_id: string | null;
		action: string;
		details: Record<string, unknown>;
	}>
> {
	const clauses: string[] = [];
	const params: unknown[] = [];
	if (conditions.subjectId) {
		params.push(conditions.subjectId);
		clauses.push(`subject_id = $${params.length}`);
	}
	if (conditions.actorId) {
		params.push(conditions.actorId);
		clauses.push(`actor_id = $${params.length}`);
	}
	const rows = await testPool.query<{
		actor_id: string | null;
		subject_type: string | null;
		subject_id: string | null;
		action: string;
		details: Record<string, unknown>;
	}>(`select actor_id, subject_type, subject_id, action, details from public.audit_log where ${clauses.join(' or ')}`, params);
	return rows.rows;
}

async function cleanup(): Promise<void> {
	await testPool.query(
		`delete from public.audit_log
		  where subject_id = any($1::uuid[]) or actor_id = any($1::uuid[])`,
		[trackedIds]
	);
	for (const table of [
		'planning.slot_completions',
		'planning.plan_adjustments',
		'planning.plan_snapshots',
		'assessment.score_observations',
		'assessment.estimates',
		'assessment.placement_sessions',
		'learner.learner_items',
		'learner.profiles'
	]) {
		await testPool.query(`delete from ${table} where learner_id = any($1::uuid[])`, [trackedIds]);
	}
	if (trackedEmails.length > 0) {
		await testPool.query('delete from identity.verification_tokens where identifier = any($1::text[])', [
			trackedEmails
		]);
		await testPool.query(
			'delete from identity.invitations where accepted_user_id = any($1::uuid[]) or email = any($2::text[])',
			[trackedIds, trackedEmails]
		);
	}
	await testPool.query('delete from identity.sessions where user_id = any($1::uuid[])', [trackedIds]);
	await testPool.query('delete from identity.user_roles where user_id = any($1::uuid[])', [trackedIds]);
	await testPool.query('delete from identity.users where id = any($1::uuid[])', [trackedIds]);
	trackedIds.length = 0;
	trackedEmails.length = 0;
}

beforeAll(async () => {
	await acquireTestLock();
});

afterEach(async () => {
	await cleanup();
	delete process.env.ALLOW_LEARNER_RESET;
});

afterAll(async () => {
	resetLearnerReset();
	await closeIdentity();
	await appPool.end();
	await closeAll();
});

describe('#190 · /account?/reset (ruta)', () => {
	it('flag off: load resetAvailable=false; ?/reset → 403 { resetError: "disabled" } sin borrar ni auditar', async () => {
		delete process.env.ALLOW_LEARNER_RESET;
		const target = await seedLearner('off');
		const before = await countsFor(target.learnerId);

		const data = await loadAccount(makeEvent({ actor: target.actor, path: '/account' }));
		expect(data.resetAvailable).toBe(false);
		expect(data.resetDone).toBe(false);
		expect(data.goals).not.toBeNull();
		expect(data.user).toMatchObject({ email: target.email, role: 'learner' });

		const outcome = await runAction(
			makeEvent({ actor: target.actor, path: '/account?/reset', form: {} })
		);
		expect(outcome.redirect).toBeNull();
		expect(outcome.failure).toMatchObject({ status: 403, data: { resetError: 'disabled' } });
		expect(await countsFor(target.learnerId)).toEqual(before);
		expect(await auditRows({ subjectId: target.learnerId })).toHaveLength(0);
		expect(await identityCounts(target.learnerId, target.email)).toMatchObject({
			users: 1,
			sessions: 1
		});
	});

	it('flag on: learner reset → 303 /account?reset=1; borra su progreso, conserva cuenta/sesión y audita sin PII', async () => {
		process.env.ALLOW_LEARNER_RESET = 'true';
		const target = await seedLearner('on');
		const before = await loadAccount(makeEvent({ actor: target.actor, path: '/account' }));
		expect(before.resetAvailable).toBe(true);
		expect(before.resetDone).toBe(false);
		expect(before.goals).not.toBeNull();
		expect(before.interestsOptions).not.toBeNull();

		const outcome = await runAction(
			makeEvent({ actor: target.actor, path: '/account?/reset', form: {} })
		);
		expect(outcome.error).toBeNull();
		expect(outcome.failure).toBeNull();
		expect(outcome.redirect).toEqual({ status: 303, location: '/account?reset=1' });

		expect(await countsFor(target.learnerId)).toEqual({
			'assessment.placement_sessions': 0,
			'assessment.estimates': 0,
			'assessment.score_observations': 0,
			'learner.learner_items': 0,
			'learner.profiles': 0,
			'planning.plan_snapshots': 0,
			'planning.plan_adjustments': 0,
			'planning.slot_completions': 0
		});
		// Cuenta, rol, invitación, sesión y token siguen.
		expect(await identityCounts(target.learnerId, target.email)).toEqual({
			users: 1,
			user_roles: 1,
			invitations: 1,
			sessions: 1,
			verification_tokens: 1
		});

		// Load tras el reset: resetDone, metas null (sin perfil), sesión/usuario intactos.
		const after = await loadAccount(
			makeEvent({ actor: target.actor, path: '/account?reset=1' })
		);
		expect(after).toMatchObject({
			saved: false,
			resetAvailable: true,
			resetDone: true,
			goals: null,
			interestsOptions: null,
			user: { email: target.email, role: 'learner' }
		});
		const afterNoQuery = await loadAccount(
			makeEvent({ actor: target.actor, path: '/account' })
		);
		expect(afterNoQuery.resetDone).toBe(false);
		expect(afterNoQuery.goals).toBeNull();

		// Auditoría: una fila, actor = aprendiz, detalle con conteos y sin PII.
		const audit = await auditRows({ subjectId: target.learnerId });
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			actor_id: target.learnerId,
			subject_type: 'user',
			subject_id: target.learnerId,
			action: 'learner.progress_reset',
			details: {
				source: 'account',
				total: 5,
				counts: {
					placement_sessions: 0,
					estimates: 1,
					score_observations: 1,
					learner_items: 0,
					profiles: 1,
					plan_snapshots: 1,
					plan_adjustments: 0,
					slot_completions: 1
				}
			}
		});
		const auditText = JSON.stringify(audit[0]);
		expect(auditText).not.toContain(target.email);
		expect(auditText).not.toContain('Test Learner');

		// Idempotente: repetir da 303 otra vez, 0 filas y una segunda auditoría.
		const again = await runAction(
			makeEvent({ actor: target.actor, path: '/account?/reset', form: {} })
		);
		expect(again.redirect).toEqual({ status: 303, location: '/account?reset=1' });
		const auditAgain = await auditRows({ subjectId: target.learnerId });
		expect(auditAgain).toHaveLength(2);
		const latest = auditAgain.find((row) => (row.details as { total?: number }).total === 0);
		expect(latest).toBeDefined();
	});

	it('admin y tutor con flag on: load resetAvailable=false; ?/reset → 403 { resetError: "forbidden" } + auditoría de denegación; no tocan al aprendiz', async () => {
		process.env.ALLOW_LEARNER_RESET = 'true';
		const target = await seedLearner('other');
		const before = await countsFor(target.learnerId);

		for (const role of ['admin', 'tutor'] as const) {
			const actor = makeActor(role, role === 'admin' ? ['platform'] : []);
			trackedIds.push(actor.userId);
			const data = await loadAccount(makeEvent({ actor, path: '/account' }));
			expect(data.resetAvailable).toBe(false);
			expect(data.goals).toBeNull();
			expect(data.interestsOptions).toBeNull();

			const outcome = await runAction(makeEvent({ actor, path: '/account?/reset', form: {} }));
			expect(outcome.redirect).toBeNull();
			expect(outcome.failure).toMatchObject({
				status: 403,
				data: { resetError: 'forbidden' }
			});
			const denied = await auditRows({ actorId: actor.userId });
			expect(denied.some((row) => row.action === 'identity.access_denied')).toBe(true);
			const deniedRow = denied.find((row) => row.action === 'identity.access_denied');
			expect(deniedRow?.details).toMatchObject({ action: 'learner.data.delete', status: 403 });
			expect(JSON.stringify(deniedRow)).not.toContain(actor.email);
		}
		// El aprendiz objetivo no se tocó.
		expect(await countsFor(target.learnerId)).toEqual(before);
		expect(await auditRows({ subjectId: target.learnerId })).toHaveLength(0);
	});

	it('admin con flag off: el flag manda → 403 disabled (sin auditoría de denegación)', async () => {
		delete process.env.ALLOW_LEARNER_RESET;
		const actor = makeActor('admin', ['platform']);
		trackedIds.push(actor.userId);
		const outcome = await runAction(makeEvent({ actor, path: '/account?/reset', form: {} }));
		expect(outcome.failure).toMatchObject({ status: 403, data: { resetError: 'disabled' } });
		expect(await auditRows({ actorId: actor.userId })).toHaveLength(0);
	});

	it('sin sesión: load y ?/reset redirigen a /sign-in', async () => {
		process.env.ALLOW_LEARNER_RESET = 'true';
		let loadRedirect: { status: number; location: string } | null = null;
		try {
			await loadAccount(makeEvent({ actor: null, path: '/account' }));
		} catch (caught) {
			if (isRedirect(caught)) {
				loadRedirect = { status: caught.status, location: caught.location };
			} else {
				throw caught;
			}
		}
		expect(loadRedirect).toEqual({ status: 303, location: '/sign-in' });
		const outcome = await runAction(makeEvent({ actor: null, path: '/account?/reset', form: {} }));
		expect(outcome.redirect).toEqual({ status: 303, location: '/sign-in' });
	});

	it('aprendiz nuevo sin perfil: resetAvailable=true con flag on, goals=null, resetDone=false', async () => {
		process.env.ALLOW_LEARNER_RESET = 'true';
		const { learnerId, actor } = await createLearnerUser();
		const email = `ltest-r190-new-${learnerId.slice(0, 6)}@example.test`;
		await testPool.query('update identity.users set email = $1 where id = $2', [email, learnerId]);
		actor.email = email;
		trackedIds.push(learnerId);
		trackedEmails.push(email);
		const data = await loadAccount(makeEvent({ actor, path: '/account' }));
		expect(data).toMatchObject({
			resetAvailable: true,
			resetDone: false,
			goals: null,
			interestsOptions: null
		});
	});
});
