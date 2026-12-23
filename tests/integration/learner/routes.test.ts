/**
 * H-105 · Cableado de las rutas de perfil y metas (form actions y load):
 * `/app/placement/profile` (?/save → 303 /app/placement/vocab; fallos 400 con
 * `error` + `values`) y `/account` (?/goals → 303 /account?saved=1; fallos con
 * `goalsError` + `values`; admin/tutor sin metas y 403 si POSTean).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	db,
	makeActor,
	resetLearnerTables,
	sampleAnswers
} from './helpers';
import { pool as appPool } from '../../../src/lib/server/db/client';
import * as profileRoute from '../../../src/routes/app/placement/profile/+page.server';
import * as accountRoute from '../../../src/routes/account/+page.server';
import * as rootRoute from '../../../src/routes/+page.server';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';
import { sql } from 'drizzle-orm';

interface ProfileLoadData {
	displayName: string;
	goals: { examDate: string | null; horizonMonths: number; minutes: number; interests: string[] };
	selfAssessment: {
		instructions: string;
		scale: Array<{ value: number; label: string }>;
		descriptors: Array<{ id: string; text: string }>;
		answers: Record<string, string>;
	};
	interestsOptions: Array<{ value: string; label: string }>;
}

interface AccountLoadData {
	user: { email: string; role: string; displayName: string };
	saved: boolean;
	goals: { examDate: string | null; horizonMonths: number; minutes: number; interests: string[] } | null;
	interestsOptions: Array<{ value: string; label: string }> | null;
}

interface ActionFailureLike {
	status: number;
	data: Record<string, unknown>;
}

// Las rutas tipan load/actions con los $types generados; aquí se prueban como
// funciones con un RequestEvent sintético, así que se afloja el tipo.
const profileLoad = profileRoute.load as unknown as (event: RequestEvent) => Promise<ProfileLoadData>;
const accountLoad = accountRoute.load as unknown as (event: RequestEvent) => Promise<AccountLoadData>;
const rootLoad = rootRoute.load as unknown as (event: RequestEvent) => Promise<never>;
const profileSave = profileRoute.actions.save as unknown as (
	event: RequestEvent
) => Promise<unknown>;
const accountGoals = accountRoute.actions.goals as unknown as (
	event: RequestEvent
) => Promise<unknown>;

function makeEvent(input: {
	actor?: Actor | null;
	path: string;
	form?: Record<string, string | string[]>;
}): RequestEvent {
	const url = new URL(input.path, 'http://localhost:5173');
	let request: Request;
	if (input.form) {
		const body = new FormData();
		for (const [key, value] of Object.entries(input.form)) {
			if (Array.isArray(value)) for (const item of value) body.append(key, item);
			else body.set(key, value);
		}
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

async function runAction(
	action: (event: RequestEvent) => unknown,
	event: RequestEvent
): Promise<{
	redirect: { status: number; location: string } | null;
	failure: ActionFailureLike | null;
	error: unknown;
}> {
	try {
		const result = await action(event);
		return { redirect: null, failure: result as ActionFailureLike, error: null };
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

function validForm(overrides: Record<string, string | string[]> = {}) {
	return {
		examMode: 'none',
		examDate: '',
		minutes: '18',
		interests: ['work', 'travel'],
		...Object.fromEntries(
			Object.entries(sampleAnswers()).map(([key, value]) => [key, String(value)])
		),
		...overrides
	} as Record<string, string | string[]>;
}

describe('H-105 · rutas de perfil y metas', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetLearnerTables();
	});
	afterAll(async () => {
		await closeAll();
		await appPool.end();
	});

	it('load de /app/placement/profile: defaults, instrumento C-01 e intereses', async () => {
		const { actor } = await createLearnerUser();
		const data = await profileLoad(makeEvent({ actor, path: '/app/placement/profile' }));
		expect(data).toMatchObject({
			displayName: 'Test Learner',
			goals: { examDate: null, horizonMonths: 12, minutes: 18, interests: [] },
			selfAssessment: { answers: {} }
		});
		expect(data.selfAssessment.scale).toHaveLength(4);
		expect(data.selfAssessment.descriptors).toHaveLength(10);
		expect(data.selfAssessment.instructions).toContain('no right or wrong answers');
		expect(data.selfAssessment.descriptors[0]!.id).toBe('SA-01');
		expect(data.selfAssessment.descriptors[0]!.text.length).toBeGreaterThan(20);
		expect(data.interestsOptions).toHaveLength(10);
	});

	it('?/save válido: 303 a /app/placement/vocab y persiste perfil + autoevaluación; el load siguiente lo precarga', async () => {
		const { actor, learnerId } = await createLearnerUser();
		const { redirect, failure, error } = await runAction(
			profileSave,
			makeEvent({ actor, path: '/app/placement/profile?/save', form: validForm() })
		);
		expect(error).toBeNull();
		expect(failure).toBeNull();
		expect(redirect).toEqual({ status: 303, location: '/app/placement/vocab' });

		const rows = await db.execute(
			sql`SELECT exam_date, session_target_minutes, interests, self_assessment FROM learner.profiles WHERE learner_id = ${learnerId}`
		);
		const row = rows.rows[0] as {
			exam_date: string | null;
			session_target_minutes: number;
			interests: string[];
			self_assessment: { priors: { reading: { score: number } }; answers: Record<string, number> };
		};
		expect(row.exam_date).toBeNull();
		expect(row.session_target_minutes).toBe(18);
		expect(row.interests).toEqual(['work', 'travel']);
		expect(row.self_assessment.priors.reading.score).toBe(182);
		expect(row.self_assessment.answers).toEqual(sampleAnswers());

		const data = await profileLoad(makeEvent({ actor, path: '/app/placement/profile' }));
		expect(data.goals).toEqual({
			examDate: null,
			horizonMonths: 12,
			minutes: 18,
			interests: ['work', 'travel']
		});
		expect(data.selfAssessment.answers).toEqual(
			Object.fromEntries(
				Object.entries(sampleAnswers()).map(([key, value]) => [key, String(value)])
			)
		);
	});

	it('?/save con fecha futura: la guarda y el load la devuelve', async () => {
		const { actor } = await createLearnerUser();
		const future = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
		const { redirect } = await runAction(
			profileSave,
			makeEvent({
				actor,
				path: '/app/placement/profile?/save',
				form: validForm({ examMode: 'date', examDate: future })
			})
		);
		expect(redirect).toEqual({ status: 303, location: '/app/placement/vocab' });
		const data = await profileLoad(makeEvent({ actor, path: '/app/placement/profile' }));
		expect(data.goals.examDate).toBe(future);
	});

	it('?/save minutos fuera de rango: 400 con error estable y values para repintar', async () => {
		const { actor, learnerId } = await createLearnerUser();
		const { redirect, failure } = await runAction(
			profileSave,
			makeEvent({
				actor,
				path: '/app/placement/profile?/save',
				form: validForm({ minutes: '90' })
			})
		);
		expect(redirect).toBeNull();
		expect(failure).toMatchObject({
			status: 400,
			data: {
				error: 'minutes_out_of_range',
				values: {
					examMode: 'none',
					minutes: '90',
					interests: ['work', 'travel']
				}
			}
		});
		const values = failure!.data.values as { answers: Record<string, string> };
		expect(values.answers).toEqual(
			Object.fromEntries(
				Object.entries(sampleAnswers()).map(([key, value]) => [key, String(value)])
			)
		);
		const rows = await db.execute(
			sql`SELECT count(*)::int AS n FROM learner.profiles WHERE learner_id = ${learnerId}`
		);
		expect((rows.rows[0] as { n: number }).n).toBe(0);
	});

	it('?/save autoevaluación incompleta: 400 missing_assessment; fecha pasada: 400 exam_date_in_past', async () => {
		const { actor } = await createLearnerUser();
		const incomplete = validForm();
		delete incomplete['SA-10'];
		const missing = await runAction(
			profileSave,
			makeEvent({ actor, path: '/app/placement/profile?/save', form: incomplete })
		);
		expect(missing.failure).toMatchObject({
			status: 400,
			data: { error: 'missing_assessment' }
		});
		const past = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
		const pastResult = await runAction(
			profileSave,
			makeEvent({
				actor,
				path: '/app/placement/profile?/save',
				form: validForm({ examMode: 'date', examDate: past })
			})
		);
		expect(pastResult.failure).toMatchObject({
			status: 400,
			data: { error: 'exam_date_in_past', values: { examMode: 'date', examDate: past } }
		});
	});

	it('un admin no puede cargar ni guardar el perfil de aprendizaje (403 y auditoría)', async () => {
		const admin = makeActor('admin', ['platform', 'curator']);
		const load = await runAction(profileLoad, makeEvent({ actor: admin, path: '/app/placement/profile' }));
		expect(isHttpError(load.error)).toBe(true);
		expect(load.error).toMatchObject({ status: 403 });
		const save = await runAction(
			profileSave,
			makeEvent({ actor: admin, path: '/app/placement/profile?/save', form: validForm() })
		);
		expect(save.redirect).toBeNull();
		expect(save.failure).toMatchObject({ status: 403, data: { error: 'forbidden' } });
		const audit = await db.execute(
			sql`SELECT action, actor_id, details FROM public.audit_log WHERE action = 'identity.access_denied'`
		);
		expect(audit.rows.length).toBeGreaterThanOrEqual(2);
		expect(JSON.stringify(audit.rows)).not.toContain(admin.email);
	});

	it('/account load: learner con metas y saved; admin/tutor sin metas', async () => {
		const { actor } = await createLearnerUser();
		const saved = await runAction(
			accountGoals,
			makeEvent({
				actor,
				path: '/account?/goals',
				form: {
					examMode: 'none',
					examDate: '',
					minutes: '30',
					interests: ['science']
				}
			})
		);
		expect(saved.redirect).toEqual({ status: 303, location: '/account?saved=1' });

		const data = await accountLoad(makeEvent({ actor, path: '/account?saved=1' }));
		expect(data).toMatchObject({
			user: { email: actor.email, role: 'learner' },
			saved: true,
			goals: { examDate: null, horizonMonths: 12, minutes: 30, interests: ['science'] }
		});
		expect(data.interestsOptions).toHaveLength(10);

		for (const other of [makeActor('admin', ['platform']), makeActor('tutor')]) {
			const otherData = await accountLoad(makeEvent({ actor: other, path: '/account' }));
			expect(otherData).toMatchObject({
				user: { role: other.role },
				saved: false,
				goals: null,
				interestsOptions: null
			});
		}
	});

	it('/account ?/goals: conserva la autoevaluación guardada y no la completa si falta', async () => {
		const { actor, learnerId } = await createLearnerUser();
		const savedProfile = await runAction(
			profileSave,
			makeEvent({ actor, path: '/app/placement/profile?/save', form: validForm() })
		);
		expect(savedProfile.redirect).toEqual({ status: 303, location: '/app/placement/vocab' });
		const before = await db.execute(
			sql`SELECT self_assessment FROM learner.profiles WHERE learner_id = ${learnerId}`
		);
		const prior = (before.rows[0] as { self_assessment: unknown }).self_assessment;

		const changed = await runAction(
			accountGoals,
			makeEvent({
				actor,
				path: '/account?/goals',
				form: { examMode: 'none', examDate: '', minutes: '40', interests: [] }
			})
		);
		expect(changed.redirect).toEqual({ status: 303, location: '/account?saved=1' });
		const after = await db.execute(
			sql`SELECT session_target_minutes, self_assessment FROM learner.profiles WHERE learner_id = ${learnerId}`
		);
		const row = after.rows[0] as { session_target_minutes: number; self_assessment: unknown };
		expect(row.session_target_minutes).toBe(40);
		expect(row.self_assessment).toEqual(prior);

		// Aprendiz nuevo que solo cambia metas: perfil guardado pero sin autoevaluación.
		const fresh = await createLearnerUser();
		const onlyGoals = await runAction(
			accountGoals,
			makeEvent({
				actor: fresh.actor,
				path: '/account?/goals',
				form: { examMode: 'none', examDate: '', minutes: '20', interests: ['health'] }
			})
		);
		expect(onlyGoals.redirect).toEqual({ status: 303, location: '/account?saved=1' });
		const rows = await db.execute(
			sql`SELECT self_assessment FROM learner.profiles WHERE learner_id = ${fresh.learnerId}`
		);
		expect((rows.rows[0] as { self_assessment: unknown }).self_assessment).toBeNull();
	});

	it('/account ?/goals: error de minutos con goalsError + values; admin/tutor → 403 forbidden', async () => {
		const { actor } = await createLearnerUser();
		const bad = await runAction(
			accountGoals,
			makeEvent({
				actor,
				path: '/account?/goals',
				form: { examMode: 'none', examDate: '', minutes: '3', interests: ['work'] }
			})
		);
		expect(bad.redirect).toBeNull();
		expect(bad.failure).toMatchObject({
			status: 400,
			data: {
				goalsError: 'minutes_out_of_range',
				values: { examMode: 'none', minutes: '3', interests: ['work'] }
			}
		});
		for (const other of [makeActor('admin', ['platform']), makeActor('tutor')]) {
			const forbidden = await runAction(
				accountGoals,
				makeEvent({
					actor: other,
					path: '/account?/goals',
					form: { examMode: 'none', examDate: '', minutes: '20', interests: [] }
				})
			);
			expect(forbidden.redirect).toBeNull();
			expect(forbidden.failure).toMatchObject({
				status: 403,
				data: { goalsError: 'forbidden' }
			});
		}
		const audit = await db.execute(
			sql`SELECT details FROM public.audit_log WHERE action = 'identity.access_denied' ORDER BY at DESC LIMIT 2`
		);
		expect(audit.rows.length).toBe(2);
		expect(JSON.stringify(audit.rows)).not.toContain('@example.test');
	});

	it('/ con sesión: learner → /app; admin → /admin; sin sesión → /sign-in', async () => {
		const learner = makeActor('learner');
		const admin = makeActor('admin', ['platform']);
		const learnerRoot = await runAction(rootLoad, makeEvent({ actor: learner, path: '/' }));
		expect(learnerRoot.redirect).toEqual({ status: 303, location: '/app' });
		const adminRoot = await runAction(rootLoad, makeEvent({ actor: admin, path: '/' }));
		expect(adminRoot.redirect).toEqual({ status: 303, location: '/admin' });
		const anonRoot = await runAction(rootLoad, makeEvent({ actor: null, path: '/' }));
		expect(anonRoot.redirect).toEqual({ status: 303, location: '/sign-in' });
	});
});
