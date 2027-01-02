/**
 * Nota DEV 42 · integración del servicio de feedback de la reflexión del
 * Listening guiado (H-321/CU-61): consentimiento fail-closed, fake determinista
 * por ronda, fallos, purpose `listening_reflection` y ledger sin textos.
 *
 * Sin LLM real (AI_MODE=fake); BD de tests c1_nota_tests. El feedback es
 * efímero: no persiste la reflexión (eso lo hace `?/done`, H-108).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from './helpers';
import {
	evaluateListeningReflection,
	hasListeningReflectionConsent,
	type ListeningReflectionInput
} from '../../../src/lib/server/listening-reflection';

const ENV_KEYS = ['AI_MODE', 'LLM_PROVIDER', 'LISTENING_REFLECTION_FAKE', 'LLM_REFLECTION_FAKE_PROFILE'] as const;
const saved: Record<string, string | undefined> = {};
const created: string[] = [];

const QUESTION = 'Which words or tone of voice showed you how a speaker felt?';
const TRANSCRIPT =
	'I suppose so... but I am not sure yet. Let me think about the plan before I answer.';
const REFLECTION = 'The speaker was unsure because she said "I suppose so" and paused.';
const REWRITE = 'She says "I suppose so" and pauses; the words show uncertainty about the plan.';

beforeAll(async () => {
	await acquireTestLock();
	for (const key of ENV_KEYS) saved[key] = process.env[key];
	process.env.AI_MODE = 'fake';
	process.env.LLM_PROVIDER = 'fake';
});

afterAll(async () => {
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	await closeAll();
});

beforeEach(async () => {
	await resetLearnerTables();
	created.length = 0;
	process.env.LISTENING_REFLECTION_FAKE = 'supported';
	delete process.env.LLM_REFLECTION_FAKE_PROFILE;
});

afterEach(async () => {
	for (const learnerId of created) await cleanup(learnerId);
	created.length = 0;
	process.env.LISTENING_REFLECTION_FAKE = 'supported';
});

async function cleanup(learnerId: string): Promise<void> {
	await pool.query('delete from ai.usage_ledger where learner_id=$1', [learnerId]);
	await pool.query('delete from identity.consents where user_id=$1', [learnerId]);
}

async function grantConsent(learnerId: string): Promise<void> {
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
		[randomUUID(), learnerId]
	);
}

async function ledgerFor(learnerId: string): Promise<
	Array<{
		purpose: string;
		status: string;
		provider: string;
		model: string;
		prompt_version: string | null;
		error_code: string | null;
	}>
> {
	const rows = await pool.query<{
		purpose: string;
		status: string;
		provider: string;
		model: string;
		prompt_version: string | null;
		error_code: string | null;
	}>(
		`select purpose, status, provider, model, prompt_version, error_code
		   from ai.usage_ledger where learner_id=$1 order by at, id`,
		[learnerId]
	);
	return rows.rows;
}

function input(overrides: Partial<ListeningReflectionInput> = {}): ListeningReflectionInput {
	return {
		question: QUESTION,
		transcript: TRANSCRIPT,
		reflection: REFLECTION,
		round: 1,
		...overrides
	};
}

describe('Nota 42 · feedback de la reflexión del Listening guiado', () => {
	it('sin llm_transfer (o revocado): consent, 0 llamada/0 ledger, feedback no persistido', async () => {
		const { learnerId, actor } = await createLearnerUser();
		created.push(learnerId);
		expect(await hasListeningReflectionConsent(learnerId)).toBe(false);
		expect(await evaluateListeningReflection(actor, input())).toEqual({ state: 'consent' });
		expect(await ledgerFor(learnerId)).toEqual([]);

		// Consentimiento revocado: también fail-closed (sin fila activa).
		await pool.query(
			`insert into identity.consents (id, user_id, kind, document_version, granted_at, revoked_at)
			 values ($1,$2,'llm_transfer','llm-transfer-v1',now(),now())`,
			[randomUUID(), learnerId]
		);
		expect(await hasListeningReflectionConsent(learnerId)).toBe(false);
		expect(await evaluateListeningReflection(actor, input())).toEqual({ state: 'consent' });
		expect(await ledgerFor(learnerId)).toEqual([]);
		// El servicio no crea Attempts ni filas de feedback.
		expect((await pool.query('select 1 from learner.attempts where learner_id=$1', [learnerId])).rows).toHaveLength(0);
	});

	it('supported: feedback en ronda 1 sin exigir reescritura; ledger purpose listening_reflection sin textos', async () => {
		process.env.LISTENING_REFLECTION_FAKE = 'supported';
		const { learnerId, actor } = await createLearnerUser();
		created.push(learnerId);
		await grantConsent(learnerId);
		const result = await evaluateListeningReflection(actor, input());
		expect(result).toMatchObject({
			state: 'feedback',
			round: 1,
			verdict: 'supported'
		});
		if (result.state !== 'feedback') return;
		expect(result.promptVersion).toMatch(/^listening-reflection@v1\+/);
		expect(result.strengths.length).toBeGreaterThan(0);
		expect(result.gaps.length).toBeGreaterThan(0);
		expect(result.where.length).toBeGreaterThan(0);
		const ledger = await ledgerFor(learnerId);
		expect(ledger).toHaveLength(1);
		expect(ledger[0]).toMatchObject({
			purpose: 'listening_reflection',
			status: 'ok',
			provider: 'fake'
		});
		expect(ledger[0]!.model.length).toBeGreaterThan(0);
		// El ledger no guarda la reflexión, la pregunta ni la transcripción.
		const raw = await pool.query('select * from ai.usage_ledger where learner_id=$1', [learnerId]);
		const serialized = JSON.stringify(raw.rows);
		expect(serialized).not.toContain('I suppose so');
		expect(serialized).not.toContain(QUESTION);
		expect(serialized).not.toContain(TRANSCRIPT);
		// El feedback es efímero: no hay Attempts ni feedback de H-307 para esta llamada.
		expect((await pool.query('select 1 from learner.attempts where learner_id=$1', [learnerId])).rows).toHaveLength(0);
	});

	it('partly → reescritura ronda 2 → supported; 2 filas de ledger con purpose listening_reflection', async () => {
		process.env.LISTENING_REFLECTION_FAKE = 'partly';
		const { learnerId, actor } = await createLearnerUser();
		created.push(learnerId);
		await grantConsent(learnerId);
		const first = await evaluateListeningReflection(actor, input());
		expect(first).toMatchObject({ state: 'feedback', round: 1, verdict: 'partly' });
		const second = await evaluateListeningReflection(
			actor,
			input({ reflection: REWRITE, previousReflection: REFLECTION, round: 2 })
		);
		expect(second).toMatchObject({ state: 'feedback', round: 2, verdict: 'supported' });
		if (second.state === 'feedback') {
			expect(second.strengths.toLowerCase()).toContain('rewrite');
			expect(second.gaps.length).toBeGreaterThan(0);
		}
		const ledger = await ledgerFor(learnerId);
		expect(ledger).toHaveLength(2);
		expect(ledger.every((row) => row.purpose === 'listening_reflection' && row.status === 'ok')).toBe(true);
		const serialized = JSON.stringify(
			(await pool.query('select * from ai.usage_ledger where learner_id=$1', [learnerId])).rows
		);
		expect(serialized).not.toContain('I suppose so');
		expect(serialized).not.toContain(REWRITE);
	});

	it('not_supported ronda 1 → feedback que pide reescribir; ronda 2 supported', async () => {
		process.env.LISTENING_REFLECTION_FAKE = 'not_supported';
		const { learnerId, actor } = await createLearnerUser();
		created.push(learnerId);
		await grantConsent(learnerId);
		expect(await evaluateListeningReflection(actor, input())).toMatchObject({
			state: 'feedback',
			round: 1,
			verdict: 'not_supported'
		});
		expect(
			await evaluateListeningReflection(
				actor,
				input({ reflection: REWRITE, previousReflection: REFLECTION, round: 2 })
			)
		).toMatchObject({ state: 'feedback', round: 2, verdict: 'supported' });
	});

	it('fallos: error/timeout/invalid/rewrite → failed con código, ledger error y sin persistir la respuesta', async () => {
		for (const [profile, expected] of [
			['error', 'provider_error'],
			['timeout', 'timeout'],
			['invalid', 'invalid_output'],
			['rewrite', 'invalid_output']
		] as const) {
			process.env.LISTENING_REFLECTION_FAKE = profile;
			const { learnerId, actor } = await createLearnerUser();
			created.push(learnerId);
			await grantConsent(learnerId);
			const result = await evaluateListeningReflection(actor, input());
			expect(result, profile).toEqual({
				state: 'failed',
				round: 1,
				failureCode: expected
			});
			const ledger = await ledgerFor(learnerId);
			expect(ledger, profile).toHaveLength(1);
			expect(ledger[0], profile).toMatchObject({
				purpose: 'listening_reflection',
				status: 'error'
			});
			expect(ledger[0]!.error_code, profile).toBeTruthy();
			// Fallo no crea Attempts ni guarda feedback; la reflexión la conserva la
			// UI para reintentar/Done (el servicio no la borra ni la persiste aquí).
			expect(
				(await pool.query('select 1 from learner.attempts where learner_id=$1', [learnerId])).rows,
				profile
			).toHaveLength(0);
			await cleanup(learnerId);
		}
	});
});
