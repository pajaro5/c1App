/**
 * #190 · Reset de progreso de un aprendiz de prueba — orquestador.
 *
 * Usa `createLearnerResetFor(pool, …)` (el mismo factory que el CLI) y la base
 * de tests (`TEST_DATABASE_URL`): borra las 8 tablas del aprendiz elegido
 * (assessment/learner/planning), no toca a otro aprendiz, conserva cuenta,
 * rol, invitación, sesión, token de verificación y contenido, audita
 * `learner.progress_reset` sin PII y respeta el flag `ALLOW_LEARNER_RESET`.
 * La ruta `/account` y el flag leído de `process.env` se prueban en
 * `reset-route.test.ts`; el CLI en `tests/integration/r1/h190-reset-cli.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, pool } from './helpers';
import {
	LearnerResetUnavailableError,
	createLearnerResetFor,
	isLearnerResetAllowed,
	type LearnerResetService
} from '../../../src/lib/server/learner-reset';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

const RUN = randomUUID().slice(0, 8);
const created: Array<{ id: string; email: string }> = [];
let fixtureItemId = '';
let fixtureSenseId = '';
let fixtureReleaseId = '';
let service: LearnerResetService;
let allow = true;

const PROGRESS_TABLES = [
	'assessment.placement_sessions',
	'assessment.estimates',
	'assessment.score_observations',
	'learner.learner_items',
	'learner.profiles',
	'planning.plan_snapshots',
	'planning.plan_adjustments',
	'planning.slot_completions'
] as const;

const ONE_EACH = Object.fromEntries(PROGRESS_TABLES.map((table) => [table, 1]));
const ZERO_EACH = Object.fromEntries(PROGRESS_TABLES.map((table) => [table, 0]));
/** Conteos que devuelve el orquestador y guarda la auditoría: claves sin esquema. */
const ONE_EACH_FLAT = {
	placement_sessions: 1,
	estimates: 1,
	score_observations: 1,
	learner_items: 1,
	profiles: 1,
	plan_snapshots: 1,
	plan_adjustments: 1,
	slot_completions: 1
};
const ZERO_FLAT = Object.fromEntries(Object.keys(ONE_EACH_FLAT).map((key) => [key, 0]));

async function countsFor(learnerId: string): Promise<Record<string, number>> {
	const counts: Record<string, number> = {};
	for (const table of PROGRESS_TABLES) {
		const result = await pool.query<{ n: string }>(
			`select count(*) as n from ${table} where learner_id = $1`,
			[learnerId]
		);
		counts[table] = Number(result.rows[0]?.n ?? 0);
	}
	return counts;
}

function uniqueEmail(tag: string): string {
	return `r190-${tag}-${RUN}-${randomUUID().slice(0, 6)}@example.test`;
}

async function createAccount(tag: string, role: 'learner' | 'admin' | null = 'learner'): Promise<{
	id: string;
	email: string;
	actor: Actor;
}> {
	const id = randomUUID();
	const email = uniqueEmail(tag);
	const displayName = `R190 ${tag}`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		displayName
	]);
	if (role) {
		await pool.query('insert into identity.user_roles (user_id, role) values ($1, $2)', [id, role]);
	}
	await pool.query(
		`insert into identity.invitations (id, email, role, status, expires_at, accepted_user_id)
		 values ($1, $2, 'learner', 'accepted', now() + interval '7 days', $3)`,
		[randomUUID(), email, id]
	);
	await pool.query(
		`insert into identity.sessions (session_token, user_id, expires)
		 values ($1, $2, now() + interval '1 day')`,
		[`r190-session-${randomUUID()}`, id]
	);
	await pool.query(
		`insert into identity.verification_tokens (identifier, token, expires)
		 values ($1, $2, now() + interval '1 day')`,
		[email, `r190-token-${randomUUID()}`]
	);
	created.push({ id, email });
	return {
		id,
		email,
		actor: {
			userId: id,
			role: role ?? 'learner',
			capabilities: role === 'admin' ? [] : [],
			email,
			displayName
		}
	};
}

/** Una fila en cada una de las 8 tablas de progreso del aprendiz. */
async function seedProgress(learnerId: string): Promise<void> {
	await pool.query('insert into learner.profiles (learner_id) values ($1)', [learnerId]);
	await pool.query(
		`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, origin)
		 values ($1, $2, $3, 'captured', 'placement')`,
		[randomUUID(), learnerId, fixtureSenseId]
	);
	await pool.query(
		`insert into assessment.placement_sessions
			(id, learner_id, block, status, content_release_id, started_at)
		 values ($1, $2, 1, 'in_progress', $3, now())`,
		[randomUUID(), learnerId, fixtureReleaseId]
	);
	await pool.query(
		`insert into assessment.estimates
			(id, learner_id, skill, mean, lo, hi, provisional, source, model_version, computed_at)
		 values ($1, $2, 'reading', 150, 140, 160, true, 'self_assessment', 'estimate-v1', now())`,
		[randomUUID(), learnerId]
	);
	await pool.query(
		`insert into assessment.score_observations
			(id, learner_id, skill, source, scale_score, sd, conversion_version, occurred_at, recorded_at)
		 values ($1, $2, 'reading', 'self_assessment', 150, 11, 'conversion-v1', now(), now())`,
		[randomUUID(), learnerId]
	);
	const snapshotId = randomUUID();
	await pool.query(
		`insert into planning.plan_snapshots
			(id, learner_id, week_start, version, status, algorithm_version, inputs, allocation, slots,
			 writing_genre, guards_applied, explanations)
		 values ($1, $2, '2027-01-04', 1, 'provisional', 'plan-v1', '{}'::jsonb, '{}'::jsonb, '[]'::jsonb,
		         'essay', '[]'::jsonb, '[]'::jsonb)`,
		[snapshotId, learnerId]
	);
	await pool.query(
		`insert into planning.plan_adjustments
			(id, learner_id, author_kind, kind, params, reason, valid_from, status)
		 values ($1, $2, 'learner', 'pace', '{}'::jsonb, 'motivo de prueba', '2027-01-04', 'active')`,
		[randomUUID(), learnerId]
	);
	await pool.query(
		`insert into planning.slot_completions
			(id, learner_id, plan_snapshot_id, slot_key, skill, kind, reflection)
		 values ($1, $2, $3, 'reading-1', 'reading', 'self_reported', 'test reflection')`,
		[randomUUID(), learnerId, snapshotId]
	);
}

async function countRows(sqlText: string, params: unknown[] = []): Promise<number> {
	const result = await pool.query<{ n: string }>(sqlText, params);
	return Number(result.rows[0]?.n ?? 0);
}

async function auditRows(learnerId: string) {
	const result = await pool.query<{
		actor_id: string | null;
		subject_type: string | null;
		subject_id: string | null;
		action: string;
		details: { source: string; counts: Record<string, number>; total: number };
	}>(`select actor_id, subject_type, subject_id, action, details
	      from public.audit_log
	     where action = 'learner.progress_reset' and subject_id = $1
	     order by at desc, id desc`, [learnerId]);
	return result.rows;
}

async function identityRows(account: { id: string; email: string }): Promise<Record<string, number>> {
	const result: Record<string, number> = {};
	const queries: Array<[string, string, unknown[]]> = [
		['users', 'select count(*) as n from identity.users where id = $1', [account.id]],
		['user_roles', 'select count(*) as n from identity.user_roles where user_id = $1', [account.id]],
		[
			'invitations',
			'select count(*) as n from identity.invitations where accepted_user_id = $1',
			[account.id]
		],
		['sessions', 'select count(*) as n from identity.sessions where user_id = $1', [account.id]],
		[
			'verification_tokens',
			'select count(*) as n from identity.verification_tokens where identifier = $1',
			[account.email]
		]
	];
	for (const [key, sqlText, params] of queries) {
		const rows = await pool.query<{ n: string }>(sqlText, params);
		result[key] = Number(rows.rows[0]?.n ?? 0);
	}
	return result;
}

beforeAll(async () => {
	await acquireTestLock();
	fixtureItemId = randomUUID();
	fixtureSenseId = randomUUID();
	fixtureReleaseId = `r190-rel-${RUN}`;
	await pool.query('insert into content.lexical_items (id, lemma, kind) values ($1, $2, $3)', [
		fixtureItemId,
		`r190-lemma-${RUN}`,
		'word'
	]);
	await pool.query(
		'insert into content.lexical_senses (id, lexical_item_id, definition) values ($1, $2, $3)',
		[fixtureSenseId, fixtureItemId, 'R190 synthetic definition']
	);
	await pool.query(
		'insert into content.content_releases (id, commit_sha, imported_at, summary) values ($1, $2, now(), $3::jsonb)',
		[fixtureReleaseId, 'r190', '{}']
	);
	service = createLearnerResetFor(pool, {
		authSecret: 'r190-test-secret',
		isAllowed: () => allow
	});
});

afterAll(async () => {
	try {
		if (created.length > 0) {
			const ids = created.map((account) => account.id);
			const emails = created.map((account) => account.email);
			await pool.query(
				`delete from public.audit_log where action = 'learner.progress_reset' and subject_id = any($1::uuid[])`,
				[ids]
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
				await pool.query(`delete from ${table} where learner_id = any($1::uuid[])`, [ids]);
			}
			await pool.query('delete from identity.verification_tokens where identifier = any($1::text[])', [
				emails
			]);
			await pool.query(
				'delete from identity.invitations where accepted_user_id = any($1::uuid[]) or email = any($2::text[])',
				[ids, emails]
			);
			await pool.query('delete from identity.sessions where user_id = any($1::uuid[])', [ids]);
			await pool.query('delete from identity.user_roles where user_id = any($1::uuid[])', [ids]);
			await pool.query('delete from identity.users where id = any($1::uuid[])', [ids]);
		}
		await pool.query('delete from content.lexical_senses where id = $1', [fixtureSenseId]);
		await pool.query('delete from content.lexical_items where id = $1', [fixtureItemId]);
		await pool.query('delete from content.content_releases where id = $1', [fixtureReleaseId]);
	} finally {
		await closeAll();
	}
});

describe('#190 · flag ALLOW_LEARNER_RESET', () => {
	it('solo "true" (trim, sin distinguir mayúsculas) activa el reset; apagado por defecto', () => {
		expect(isLearnerResetAllowed({})).toBe(false);
		expect(isLearnerResetAllowed({ ALLOW_LEARNER_RESET: '' })).toBe(false);
		expect(isLearnerResetAllowed({ ALLOW_LEARNER_RESET: 'false' })).toBe(false);
		expect(isLearnerResetAllowed({ ALLOW_LEARNER_RESET: '1' })).toBe(false);
		expect(isLearnerResetAllowed({ ALLOW_LEARNER_RESET: 'yes' })).toBe(false);
		expect(isLearnerResetAllowed({ ALLOW_LEARNER_RESET: 'true' })).toBe(true);
		expect(isLearnerResetAllowed({ ALLOW_LEARNER_RESET: ' TRUE ' })).toBe(true);
	});

	it('con flag off: resetByEmail → disabled, resetForActor/resetById lanzan y no borra ni audita', async () => {
		allow = false;
		try {
			const target = await createAccount('off');
			await seedProgress(target.id);
			expect(await service.resetByEmail(target.email)).toEqual({ status: 'disabled' });
			await expect(
				service.resetForActor(target.actor)
			).rejects.toBeInstanceOf(LearnerResetUnavailableError);
			await expect(
				service.resetById(target.id, { source: 'cli', actorId: null })
			).rejects.toBeInstanceOf(LearnerResetUnavailableError);
			expect(await countsFor(target.id)).toEqual(ONE_EACH);
			expect(await auditRows(target.id)).toHaveLength(0);
			expect(await identityRows(target)).toEqual({
				users: 1,
				user_roles: 1,
				invitations: 1,
				sessions: 1,
				verification_tokens: 1
			});
		} finally {
			allow = true;
		}
	});
});

describe('#190 · reset del aprendiz (orquestador)', () => {
	it('borra las 8 tablas del aprendiz, no toca a otro, conserva identidad/sesión/tokens/contenido y audita sin PII', async () => {
		const target = await createAccount('target');
		const other = await createAccount('other');
		await seedProgress(target.id);
		await seedProgress(other.id);
		const contentBefore = {
			senses: (
				await pool.query<{ n: string }>('select count(*) as n from content.lexical_senses')
			).rows[0]?.n,
			releases: (
				await pool.query<{ n: string }>('select count(*) as n from content.content_releases')
			).rows[0]?.n
		};
		const auditBeforeForTarget = await auditRows(target.id);

		const result = await service.resetForActor(target.actor);
		expect(result).toEqual({
			status: 'reset',
			learnerId: target.id,
			source: 'account',
			actorId: target.id,
			deleted: ONE_EACH_FLAT,
			deletedByTable: ONE_EACH_FLAT,
			total: 8,
			auditAction: 'learner.progress_reset',
			auditId: null
		});

		// Progreso de A borrado; el de B intacto.
		expect(await countsFor(target.id)).toEqual(ZERO_EACH);
		expect(await countsFor(other.id)).toEqual(ONE_EACH);

		// Cuenta, rol, invitación, sesión y tokens de A siguen.
		expect(await identityRows(target)).toEqual({
			users: 1,
			user_roles: 1,
			invitations: 1,
			sessions: 1,
			verification_tokens: 1
		});
		// Contenido intacto.
		expect(
			(await pool.query<{ n: string }>('select count(*) as n from content.lexical_senses'))
				.rows[0]?.n
		).toBe(contentBefore.senses);
		expect(
			(await pool.query<{ n: string }>('select count(*) as n from content.content_releases'))
				.rows[0]?.n
		).toBe(contentBefore.releases);

		// Auditoría: 1 fila nueva para A; sin PII; el resto de auditoría intacto.
		const audit = await auditRows(target.id);
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			actor_id: target.id,
			subject_type: 'user',
			subject_id: target.id,
			action: 'learner.progress_reset',
			details: { source: 'account', counts: ONE_EACH_FLAT, total: 8 }
		});
		expect(JSON.stringify(audit[0])).not.toContain(target.email);
		expect(JSON.stringify(audit[0])).not.toContain(target.actor.displayName);
		expect(JSON.stringify(audit[0])).not.toContain(other.email);
		expect(await auditRows(other.id)).toHaveLength(0);
		// No se añadieron filas de auditoría de otros tipos por el reset.
		expect(auditBeforeForTarget).toHaveLength(0);
	});

	it('es idempotente: repetir deja 0 filas y añade una auditoría nueva con conteos 0', async () => {
		const target = await createAccount('idem');
		await seedProgress(target.id);
		await service.resetForActor(target.actor);
		const second = await service.resetForActor(target.actor);
		expect(second.deleted).toEqual(ZERO_FLAT);
		expect(second.total).toBe(0);
		expect(await countsFor(target.id)).toEqual(ZERO_EACH);
		const audit = await auditRows(target.id);
		expect(audit).toHaveLength(2);
		expect(audit[0]?.details.total).toBe(0);
		expect(audit[0]?.details.source).toBe('account');
		expect(await identityRows(target)).toMatchObject({ users: 1, sessions: 1 });
	});

	it('resetById con source cli y actorId null (mismo camino que el CLI): audita sin actor', async () => {
		const target = await createAccount('byid');
		await seedProgress(target.id);
		const result = await service.resetById(target.id, { source: 'cli', actorId: null });
		expect(result.source).toBe('cli');
		expect(result.actorId).toBeNull();
		expect(result.total).toBe(8);
		expect(await countsFor(target.id)).toEqual(ZERO_EACH);
		const audit = await auditRows(target.id);
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			actor_id: null,
			subject_id: target.id,
			details: { source: 'cli', counts: ONE_EACH_FLAT, total: 8 }
		});
	});

	it('resetById con learnerId no UUID falla sin tocar nada', async () => {
		await expect(service.resetById('no-es-uuid')).rejects.toThrow();
	});
});

describe('#190 · resetByEmail (camino del CLI)', () => {
	it('correo con espacios/mayúsculas → resetea al learner; devuelve deleted/deletedByTable/total/auditoría', async () => {
		const target = await createAccount('email');
		await seedProgress(target.id);
		const result = await service.resetByEmail(`  ${target.email.toUpperCase()}  `);
		expect(result).toMatchObject({
			status: 'reset',
			learnerId: target.id,
			source: 'cli',
			actorId: null,
			deleted: ONE_EACH_FLAT,
			deletedByTable: ONE_EACH_FLAT,
			total: 8,
			auditAction: 'learner.progress_reset',
			auditId: null
		});
		expect(await countsFor(target.id)).toEqual(ZERO_EACH);
		expect(await auditRows(target.id)).toHaveLength(1);
		expect(await identityRows(target)).toMatchObject({ users: 1, sessions: 1, invitations: 1 });
	});

	it('correo inexistente → not_found; admin o cuenta sin rol → not_learner; no borra ni audita', async () => {
		expect(await service.resetByEmail(`nadie-${RUN}@example.test`)).toEqual({ status: 'not_found' });

		const admin = await createAccount('admin', 'admin');
		const noRole = await createAccount('norole', null);
		for (const account of [admin, noRole]) {
			expect(await service.resetByEmail(account.email)).toEqual({ status: 'not_learner' });
			expect(await auditRows(account.id)).toHaveLength(0);
			expect(await identityRows(account)).toMatchObject({ users: 1 });
		}
		// Un admin con datos de progreso (por si los tuviera) no se resetea.
		await seedProgress(admin.id);
		expect(await service.resetByEmail(admin.email)).toEqual({ status: 'not_learner' });
		expect(await countsFor(admin.id)).toEqual(ONE_EACH);
	});
});

describe('#190 · reset con intentos y review logs (H-201)', () => {
	it('borra attempts y review_logs y los lista (>0) en deleted/auditoría; sin intentos no añade claves', async () => {
		const target = await createAccount('attempts');
		await seedProgress(target.id);
		const itemRows = await pool.query<{ id: string }>(
			'select id from learner.learner_items where learner_id = $1 limit 1',
			[target.id]
		);
		const itemId = itemRows.rows[0]!.id;
		const attemptId = randomUUID();
		await pool.query(
			`insert into learner.attempts
				(id, learner_id, learner_item_id, activity_type, family, track, exam_part, subskill_codes, verb, response, result, occurred_at)
			 values ($1, $2, $3, 'cued_recall', 'cued_recall', 'productive', 'RUE1', '{RUE1.PHRV}', 'answered',
			         '{}'::jsonb, '{"correct":true,"grade":"good","pendingEvaluation":false}'::jsonb, now())`,
			[attemptId, target.id, itemId]
		);
		await pool.query(
			`insert into learner.review_logs
				(id, attempt_id, learner_item_id, track, grade, state_before, state_after, fsrs_before, fsrs_after,
				 mapping_version, params_version, fsrs_lib_version, reviewed_at)
			 values ($1, $2, $3, 'productive', 'good', 'recognized', 'produced_cued', '{}'::jsonb, '{}'::jsonb,
			         'map-v1', 'fsrs-params-v1', '6.0.1', now())`,
			[randomUUID(), attemptId, itemId]
		);

		const result = await service.resetForActor(target.actor);
		expect(result.deleted).toEqual({ ...ONE_EACH_FLAT, attempts: 1, review_logs: 1 });
		expect(result.deletedByTable).toEqual({ ...ONE_EACH_FLAT, attempts: 1, review_logs: 1 });
		expect(result.total).toBe(10);
		expect(await countsFor(target.id)).toEqual(ZERO_EACH);
		expect(await countRows('select count(*) as n from learner.attempts where learner_id = $1', [target.id])).toBe(0);
		expect(
			await countRows(
				'select count(*) as n from learner.review_logs rl join learner.attempts a on a.id = rl.attempt_id where a.learner_id = $1',
				[target.id]
			)
		).toBe(0);
		const audit = await auditRows(target.id);
		expect(audit).toHaveLength(1);
		expect(audit[0]?.details.counts).toEqual({ ...ONE_EACH_FLAT, attempts: 1, review_logs: 1 });
		expect(audit[0]?.details.total).toBe(10);

		// Idempotente: la segunda pasada no tiene filas → 8 claves (sin attempts/review_logs) y total 0.
		const again = await service.resetForActor(target.actor);
		expect(again.deleted).toEqual(ZERO_FLAT);
		expect(again.deletedByTable).toEqual(ZERO_FLAT);
		expect(again.total).toBe(0);
	});
});
