/**
 * H-412 · integración server Account/Admin (task-112):
 * - `/account` load `speechLocale` (default en-US) + `?/goals` parcial (solo
 *   locale → guarda solo locale; goals+locale → ambos; inválido → 400
 *   voiceError; no rompe goals; voz sin perfil/rol → forbidden).
 * - `/admin` load `voiceUsage`/`voicePending` (DLQ lógica retryCount>=5) y
 *   `?/reprocess-speech` (admin; pending/DLQ; 404/409/400; 303 + `?voice=1`;
 *   sin audio/texto/PII en el load).
 *
 * c1_test; sin ítems/claves; sin audio real.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	makeActor,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import * as accountRoute from '../../../src/routes/account/+page.server';
import * as adminRoute from '../../../src/routes/admin/+page.server';
import {
	closeSpeech,
	createSpeechAssessment,
	processSpeechAssessment,
	resetSpeechGateway
} from '../../../src/lib/server/speech';

const ENV_KEYS = [
	'AI_MODE',
	'SPEECH_PRIMARY',
	'SPEECH_FALLBACK',
	'AI_VOICE_BUDGET_USD_PER_LEARNER'
] as const;
const savedEnv: Record<string, string | undefined> = {};

interface AccountData {
	saved: boolean;
	voiceSaved: boolean;
	speechLocale: string | null;
	goals: {
		examDate: string | null;
		minutes: number;
		interests: string[];
		speechLocale: string;
	} | null;
}
interface VoiceUsageData {
	month: string;
	budgetUsd: number;
	limitUsd: number;
	spentUsd: number;
	percent: number;
	state: 'ok' | 'warning' | 'exhausted';
	learnersWithUsage: number;
	learnersAt80: number;
	learnersExceeded: number;
}
interface VoicePendingItem {
	assessmentId: string;
	status: string;
	retryCount: number;
	context: string;
	failureCode: string | null;
	createdAt: string;
	dlq: boolean;
}
interface AdminData {
	voiceUsage: VoiceUsageData | null;
	voicePending: VoicePendingItem[];
	voiceSaved: boolean;
}

function requireUsage(value: VoiceUsageData | null): VoiceUsageData {
	if (!value) throw new Error('voiceUsage missing');
	return value;
}

const accountLoad = accountRoute.load as unknown as (event: RequestEvent) => Promise<AccountData>;
const accountGoals = accountRoute.actions.goals as unknown as (
	event: RequestEvent
) => Promise<unknown>;
const adminLoad = adminRoute.load as unknown as (event: RequestEvent) => Promise<AdminData>;
const reprocessSpeech = adminRoute.actions['reprocess-speech'] as unknown as (
	event: RequestEvent
) => Promise<unknown>;

type ActionResult =
	| { kind: 'redirect'; status: number; location: string }
	| { kind: 'failure'; status: number; data: Record<string, unknown> }
	| { kind: 'value'; value: unknown }
	| { kind: 'error'; status: number | null; error: unknown };

function makeEvent(input: {
	actor?: ReturnType<typeof makeActor> | null;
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

async function runAction(action: (event: RequestEvent) => unknown, event: RequestEvent): Promise<ActionResult> {
	try {
		const result = await action(event);
		if (result && typeof result === 'object' && 'status' in (result as object) && 'data' in (result as object)) {
			const failure = result as { status: number; data: Record<string, unknown> };
			return { kind: 'failure', status: failure.status, data: failure.data };
		}
		return { kind: 'value', value: result };
	} catch (caught) {
		if (isRedirect(caught)) {
			return { kind: 'redirect', status: caught.status, location: caught.location };
		}
		if (isHttpError(caught)) {
			return { kind: 'error', status: caught.status, error: caught };
		}
		return { kind: 'error', status: null, error: caught };
	}
}

async function createLearnerWithProfile(): Promise<{ learnerId: string; actor: ReturnType<typeof makeActor> }> {
	const { learnerId, actor } = await createLearnerUser();
	const created = await runAction(
		accountGoals,
		makeEvent({
			actor,
			path: '/account?/goals',
			form: { examMode: 'none', examDate: '', minutes: '30', interests: ['science'] }
		})
	);
	if (created.kind !== 'redirect') throw new Error('profile seed failed');
	return { learnerId, actor };
}

async function speechLocaleOf(learnerId: string): Promise<string> {
	const result = await pool.query<{ speech_locale: string }>(
		'select speech_locale from learner.profiles where learner_id = $1',
		[learnerId]
	);
	return result.rows[0]?.speech_locale ?? '';
}

async function cleanup(): Promise<void> {
	await pool.query(
		`delete from assessment.speech_outbox; delete from assessment.speech_assessments;
		 delete from ai.tts_cache; delete from ai.usage_ledger where capability in ('tts','stt','assess');
		 delete from identity.consents where kind = 'voice_recording'`
	);
	// En CI limpia (sin worker/pg-boss inicializado) el esquema pgboss puede no existir;
	// la limpieza de jobs es best-effort y no debe tumbar los tests.
	try {
		await pool.query(`delete from pgboss.job where name in ('speech.assess','speech.assess.dlq')`);
	} catch (error) {
		if ((error as { code?: string }).code !== '42P01') throw error;
	}
}

async function grantVoiceConsent(userId: string): Promise<void> {
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 select $1,$2,'voice_recording','voice-recording-v1',now()
		 where not exists (select 1 from identity.consents
		   where user_id=$2 and kind='voice_recording' and revoked_at is null)`,
		[randomUUID(), userId]
	);
}

async function makePendingAssessment(learnerId: string): Promise<string> {
	await grantVoiceConsent(learnerId);
	const view = await createSpeechAssessment({
		learnerId,
		audio: Buffer.from('RIFF-fake-audio-bytes'),
		mimeType: 'audio/wav',
		context: 'speaking_eval',
		referenceText: null
	});
	return view.id;
}

beforeAll(async () => {
	await acquireTestLock();
	for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
});

beforeEach(async () => {
	await cleanup();
	await resetLearnerTables();
	process.env.AI_MODE = 'fake';
	process.env.SPEECH_PRIMARY = 'fake';
	delete process.env.SPEECH_FALLBACK;
	delete process.env.AI_VOICE_BUDGET_USD_PER_LEARNER;
	resetSpeechGateway();
});

afterAll(async () => {
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) delete process.env[key];
		else process.env[key] = savedEnv[key];
	}
	await cleanup().catch(() => undefined);
	await resetLearnerTables();
	await closeSpeech().catch(() => undefined);
	await closeAll();
});

describe('H-412 · Account speechLocale y ?/goals parcial', () => {
	it('load: speechLocale raíz + goals.speechLocale (default en-US); voiceSaved solo con ?voice=1', async () => {
		const { actor } = await createLearnerWithProfile();
		const data = await accountLoad(makeEvent({ actor, path: '/account' }));
		expect(data.speechLocale).toBe('en-US');
		expect(data.goals).toMatchObject({
			examDate: null,
			minutes: 30,
			interests: ['science'],
			speechLocale: 'en-US'
		});
		expect(data.voiceSaved).toBe(false);
		expect(data.saved).toBe(false);

		const saved = await accountLoad(makeEvent({ actor, path: '/account?saved=1&voice=1' }));
		expect(saved.saved).toBe(true);
		expect(saved.voiceSaved).toBe(true);
	});

	it('solo speechLocale: guarda SOLO locale, sin redirect ({voiceSaved,speechLocale}); no toca goals; idempotente', async () => {
		const { learnerId, actor } = await createLearnerWithProfile();
		const result = await runAction(
			accountGoals,
			makeEvent({ actor, path: '/account?/goals', form: { speechLocale: 'en-GB' } })
		);
		expect(result).toEqual({
			kind: 'value',
			value: { voiceSaved: true, speechLocale: 'en-GB' }
		});
		expect(await speechLocaleOf(learnerId)).toBe('en-GB');
		const data = await accountLoad(makeEvent({ actor, path: '/account' }));
		expect(data.speechLocale).toBe('en-GB');
		expect(data.goals).toMatchObject({
			speechLocale: 'en-GB',
			minutes: 30,
			interests: ['science'],
			examDate: null
		});
		// Idempotente.
		const again = await runAction(
			accountGoals,
			makeEvent({ actor, path: '/account?/goals', form: { speechLocale: 'en-GB' } })
		);
		expect(again).toEqual({ kind: 'value', value: { voiceSaved: true, speechLocale: 'en-GB' } });
	});

	it('solo speechLocale inválido → 400 voiceError; no cambia nada; rol no learner → 403 voiceError', async () => {
		const { learnerId, actor } = await createLearnerWithProfile();
		const invalid = await runAction(
			accountGoals,
			makeEvent({ actor, path: '/account?/goals', form: { speechLocale: 'fr-FR' } })
		);
		expect(invalid).toEqual({
			kind: 'failure',
			status: 400,
			data: { voiceError: 'invalid_speech_locale' }
		});
		expect(await speechLocaleOf(learnerId)).toBe('en-US');

		for (const other of [makeActor('admin', ['platform']), makeActor('tutor')]) {
			const forbidden = await runAction(
				accountGoals,
				makeEvent({ actor: other, path: '/account?/goals', form: { speechLocale: 'en-GB' } })
			);
			expect(forbidden).toMatchObject({ kind: 'failure', status: 403, data: { voiceError: 'forbidden' } });
		}
	});

	it('voz sin perfil → 400 voiceError forbidden', async () => {
		const { actor } = await createLearnerUser();
		const result = await runAction(
			accountGoals,
			makeEvent({ actor, path: '/account?/goals', form: { speechLocale: 'en-GB' } })
		);
		expect(result).toEqual({
			kind: 'failure',
			status: 400,
			data: { voiceError: 'forbidden' }
		});
	});

	it('goals + locale: guarda ambos y redirige con voice=1; goals solo conserva redirect y no toca locale', async () => {
		const { learnerId, actor } = await createLearnerWithProfile();
		const both = await runAction(
			accountGoals,
			makeEvent({
				actor,
				path: '/account?/goals',
				form: {
					examMode: 'none',
					examDate: '',
					minutes: '40',
					interests: ['work'],
					speechLocale: 'en-GB'
				}
			})
		);
		expect(both).toEqual({
			kind: 'redirect',
			status: 303,
			location: '/account?saved=1&voice=1#account-voice'
		});
		const row = await pool.query<{ session_target_minutes: number; speech_locale: string }>(
			'select session_target_minutes, speech_locale from learner.profiles where learner_id = $1',
			[learnerId]
		);
		expect(row.rows[0]).toMatchObject({ session_target_minutes: 40, speech_locale: 'en-GB' });
		const loaded = await accountLoad(makeEvent({ actor, path: '/account?saved=1&voice=1' }));
		expect(loaded).toMatchObject({
			saved: true,
			voiceSaved: true,
			speechLocale: 'en-GB',
			goals: { minutes: 40, interests: ['work'], speechLocale: 'en-GB' }
		});

		// Goals solo: redirect histórico exacto y locale intacto.
		const goalsOnly = await runAction(
			accountGoals,
			makeEvent({
				actor,
				path: '/account?/goals',
				form: { examMode: 'none', examDate: '', minutes: '35', interests: ['travel'] }
			})
		);
		expect(goalsOnly).toEqual({ kind: 'redirect', status: 303, location: '/account?saved=1' });
		expect(await speechLocaleOf(learnerId)).toBe('en-GB');
		const after = await accountLoad(makeEvent({ actor, path: '/account?saved=1' }));
		expect(after.voiceSaved).toBe(false);
		expect(after.goals).toMatchObject({ minutes: 35, interests: ['travel'], speechLocale: 'en-GB' });
	});
});

describe('H-412 · Admin voiceUsage/voicePending y ?/reprocess-speech', () => {
	it('load: voiceUsage agregado sin PII + voicePending con dlq (pending retryCount>=5); voiceSaved con ?voice=1', async () => {
		const { learnerId } = await createLearnerWithProfile();
		const pendingId = await makePendingAssessment(learnerId);
		const dlqId = await makePendingAssessment(learnerId);
		await pool.query(
			"update assessment.speech_assessments set retry_count = 5, failure_code = 'assess_error' where id = $1",
			[dlqId]
		);
		const admin = makeActor('admin', ['platform']);
		const data = await adminLoad(makeEvent({ actor: admin, path: '/admin?voice=1' }));
		const initialUsage = requireUsage(data.voiceUsage);
		expect(initialUsage).toMatchObject({
			budgetUsd: 3,
			limitUsd: 3,
			learnersWithUsage: 0,
			learnersAt80: 0,
			learnersExceeded: 0
		});
		expect(initialUsage.month).toMatch(/^\d{4}-\d{2}$/);
		// Sin gasto todavía: 0 / ok.
		expect(initialUsage).toMatchObject({ spentUsd: 0, percent: 0, state: 'ok' });
		expect(data.voiceSaved).toBe(true);

		// QA B: 80 % → warning; 100 % → exhausted (gasto global del ledger).
		const seedSpend = async (usd: number) => {
			await pool.query(
				`insert into ai.usage_ledger
				 (id, learner_id, purpose, provider, model, capability, units, unit, cost_usd, price_version,
				  cached, outcome, latency_ms, attempts, status, error_code, at)
				 values ($1,$2,'voice_assess','azure','azure-assess','assess',60,'seconds',$3,
				  'speech-pricing-2026-12-22',false,'ok',100,1,'ok',null,now())`,
				[randomUUID(), learnerId, usd.toFixed(6)]
			);
		};
		await seedSpend(2.4);
		const warning = await adminLoad(makeEvent({ actor: admin, path: '/admin' }));
		const warningUsage = requireUsage(warning.voiceUsage);
		expect(warningUsage).toMatchObject({ spentUsd: 2.4, percent: 80, state: 'warning' });
		expect(warningUsage.learnersWithUsage).toBe(1);
		expect(warningUsage.learnersAt80).toBe(1);
		await seedSpend(0.6);
		const exhausted = await adminLoad(makeEvent({ actor: admin, path: '/admin' }));
		const exhaustedUsage = requireUsage(exhausted.voiceUsage);
		expect(exhaustedUsage).toMatchObject({ spentUsd: 3, percent: 100, state: 'exhausted' });
		expect(exhaustedUsage.learnersExceeded).toBe(1);
		// Volver al estado inicial para las aserciones de pending/PII de abajo.
		await pool.query("delete from ai.usage_ledger where capability = 'assess'");
		const fresh = await adminLoad(makeEvent({ actor: admin, path: '/admin?voice=1' }));
		expect(fresh.voiceSaved).toBe(true);
		expect(fresh.voicePending).toHaveLength(2);
		const byId = new Map<string, VoicePendingItem>(
			fresh.voicePending.map((item) => [item.assessmentId, item])
		);
		expect(byId.get(pendingId)).toMatchObject({
			assessmentId: pendingId,
			status: 'pending',
			retryCount: 0,
			context: 'speaking_eval',
			dlq: false
		});
		expect(byId.get(dlqId)).toMatchObject({
			assessmentId: dlqId,
			status: 'pending',
			retryCount: 5,
			dlq: true
		});
		const serialized = JSON.stringify({ voiceUsage: fresh.voiceUsage, voicePending: fresh.voicePending });
		for (const forbidden of [learnerId, 'RIFF-fake-audio', 'transcript', 'data:audio', 'Fake transcript']) {
			expect(serialized, `sin ${forbidden}`).not.toContain(forbidden);
		}
	});

	it('?/reprocess-speech: admin; DLQ/pending → 303 + pending limpio; inválido → 400; inexistente → 404; done → 409; learner → 403', async () => {
		const { learnerId } = await createLearnerWithProfile();
		const dlqId = await makePendingAssessment(learnerId);
		await pool.query(
			"update assessment.speech_assessments set retry_count = 5, failure_code = 'assess_error' where id = $1",
			[dlqId]
		);
		const admin = makeActor('admin', ['platform']);

		const bad = await runAction(
			reprocessSpeech,
			makeEvent({ actor: admin, path: '/admin?/reprocess-speech', form: { assessmentId: 'nope' } })
		);
		expect(bad).toEqual({
			kind: 'failure',
			status: 400,
			data: { voiceError: 'invalid_assessment' }
		});

		const missing = await runAction(
			reprocessSpeech,
			makeEvent({
				actor: admin,
				path: '/admin?/reprocess-speech',
				form: { assessmentId: randomUUID() }
			})
		);
		expect(missing).toEqual({ kind: 'failure', status: 404, data: { voiceError: 'not_found' } });

		const ok = await runAction(
			reprocessSpeech,
			makeEvent({
				actor: admin,
				path: '/admin?/reprocess-speech',
				form: { assessmentId: dlqId }
			})
		);
		expect(ok).toEqual({
			kind: 'redirect',
			status: 303,
			location: '/admin?voice=1#admin-voice-usage'
		});
		const row = await pool.query<{ status: string; retry_count: number; failure_code: string | null }>(
			'select status, retry_count, failure_code from assessment.speech_assessments where id = $1',
			[dlqId]
		);
		expect(row.rows[0]).toEqual({ status: 'pending', retry_count: 0, failure_code: null });

		// done → not_retryable.
		const doneId = await makePendingAssessment(learnerId);
		expect(await processSpeechAssessment(doneId)).toBe('done');
		const notRetryable = await runAction(
			reprocessSpeech,
			makeEvent({ actor: admin, path: '/admin?/reprocess-speech', form: { assessmentId: doneId } })
		);
		expect(notRetryable).toEqual({
			kind: 'failure',
			status: 409,
			data: { voiceError: 'not_retryable' }
		});

		// learner no puede usar la acción admin.
		const learner = makeActor('learner');
		const forbidden = await runAction(
			reprocessSpeech,
			makeEvent({ actor: learner, path: '/admin?/reprocess-speech', form: { assessmentId: dlqId } })
		);
		expect(forbidden.kind).toBe('error');
		if (forbidden.kind === 'error') expect(forbidden.status).toBe(403);
	});
});
