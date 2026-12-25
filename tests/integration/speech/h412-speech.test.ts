/**
 * H-412 · auth/integración (c1_test): reference_text, outbox SpeechAssessed
 * snake_case en done/unavailable, retención audio_expired, DLQ pending/5/
 * reproceso, Google assess→unavailable, tope (shadowing 409 vs speaking_eval),
 * consent voice_recording, retry, GET/202 y TTS fake/caché.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import {
	SpeechApiError,
	closeSpeech,
	createSpeechAssessment,
	getSpeechAssessment,
	getSpeechCapabilities,
	getVoiceBudgetState,
	processSpeechAssessment,
	resetSpeechGateway,
	retrySpeechAssessment,
	runSpeechRetentionOnce,
	synthesizeTts
} from '../../../src/lib/server/speech';

const ENV_KEYS = [
	'AI_MODE',
	'SPEECH_PRIMARY',
	'SPEECH_FALLBACK',
	'AZURE_SPEECH_KEY',
	'AZURE_SPEECH_REGION',
	'AZURE_SPEECH_STT_ENDPOINT',
	'AZURE_SPEECH_TTS_ENDPOINT',
	'SPEECH_RETRY_BASE_MS',
	'SPEECH_TIMEOUT_MS',
	'SPEECH_ASSESS_TIMEOUT_MS'
] as const;
const savedEnv: Record<string, string | undefined> = {};

function setSpeechEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>): void {
	for (const key of ENV_KEYS) {
		if (values[key] === undefined) delete process.env[key];
		else process.env[key] = values[key];
	}
}

async function grantVoiceConsent(userId: string): Promise<void> {
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'voice_recording','voice-recording-v1',now())`,
		[randomUUID(), userId]
	);
}

async function cleanup(): Promise<void> {
	await pool.query(
		`delete from assessment.speech_outbox; delete from assessment.speech_assessments;
		 delete from ai.tts_cache; delete from ai.usage_ledger where capability in ('tts','stt','assess');
		 delete from identity.consents where kind = 'voice_recording'`
	);
}

async function addAudio(): Promise<Buffer> {
	return Buffer.from('RIFF-fake-audio-bytes');
}

async function createFakeAssessment(
	learnerId: string,
	options: { context?: 'speaking_eval' | 'shadowing'; referenceText?: string | null; locale?: 'en-US' | 'en-GB' } = {}
): Promise<string> {
	const context = options.context ?? 'speaking_eval';
	const view = await createSpeechAssessment({
		learnerId,
		audio: await addAudio(),
		mimeType: 'audio/wav',
		context,
		referenceText: context === 'shadowing' ? (options.referenceText ?? 'This is the reference text.') : null,
		...(options.locale ? { locale: options.locale } : {})
	});
	return view.id;
}

beforeAll(async () => {
	await acquireTestLock();
	for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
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
beforeEach(async () => {
	await cleanup();
	await resetLearnerTables();
	setSpeechEnv({ AI_MODE: 'fake', SPEECH_PRIMARY: 'fake' });
	resetSpeechGateway();
});
afterEach(() => {
	resetSpeechGateway();
});

describe('H-412 · assess asíncrono, evidencia y contrato', () => {
	it('speaking_eval fake: pending→done, GET con scores/prosody, outbox snake_case sin audio/transcript; referenceText null', async () => {
		const { learnerId } = await createLearnerUser();
		await grantVoiceConsent(learnerId);
		const id = await createFakeAssessment(learnerId);
		const before = await getSpeechAssessment(learnerId, id);
		expect(before).toMatchObject({
			status: 'pending',
			context: 'speaking_eval',
			scripted: false,
			referenceText: null,
			locale: 'en-US',
			audioRetained: true
		});
		expect(await processSpeechAssessment(id)).toBe('done');
		const view = await getSpeechAssessment(learnerId, id);
		expect(view).toMatchObject({
			status: 'done',
			prosodyScored: true,
			prosodyNotice: null,
			accuracy: 78,
			fluency: 76,
			completeness: 90,
			prosody: 72,
			provider: 'fake',
			retryCount: 0
		});
		expect(view?.transcript).toBeTruthy();
		expect(view?.words?.length).toBeGreaterThan(0);
		const outbox = await pool.query<{ payload: Record<string, unknown> }>(
			`select payload from assessment.speech_outbox where assessment_id = $1`,
			[id]
		);
		expect(outbox.rows).toHaveLength(1);
		expect(Object.keys(outbox.rows[0]!.payload).sort()).toEqual(
			['assessment_id', 'attempt_id', 'learner_id', 'locale', 'scores', 'status'].sort()
		);
		expect(outbox.rows[0]!.payload).toMatchObject({
			assessment_id: id,
			learner_id: learnerId,
			status: 'done',
			locale: 'en-US'
		});
		expect(outbox.rows[0]!.payload).not.toHaveProperty('audio');
		expect(outbox.rows[0]!.payload).not.toHaveProperty('transcript');
	});

	it('en-GB: prosody null + prosodyNotice; shadowing guarda referenceText y lo devuelve; outbox prosody null', async () => {
		const { learnerId } = await createLearnerUser();
		await grantVoiceConsent(learnerId);
		const id = await createFakeAssessment(learnerId, {
			context: 'shadowing',
			referenceText: 'Read this sentence aloud.',
			locale: 'en-GB'
		});
		expect((await getSpeechAssessment(learnerId, id))?.referenceText).toBe('Read this sentence aloud.');
		expect(await processSpeechAssessment(id)).toBe('done');
		const view = await getSpeechAssessment(learnerId, id);
		expect(view).toMatchObject({
			status: 'done',
			context: 'shadowing',
			scripted: true,
			locale: 'en-GB',
			prosody: null,
			prosodyScored: false,
			prosodyNotice: "Prosody isn't scored for British English."
		});
		const outbox = await pool.query<{ payload: { locale: string; scores: { prosody: number | null } } }>(
			`select payload from assessment.speech_outbox where assessment_id = $1`,
			[id]
		);
		expect(outbox.rows[0]!.payload.locale).toBe('en-GB');
		expect(outbox.rows[0]!.payload.scores.prosody).toBeNull();
	});

	it('consent voice_recording: sin consentimiento → 403 voice_consent_required y 0 filas; retirarlo → retención borra audio y pending→unavailable audio_expired + outbox', async () => {
		const { learnerId } = await createLearnerUser();
		await expect(createFakeAssessment(learnerId)).rejects.toMatchObject({
			status: 403,
			code: 'voice_consent_required'
		});
		const count = await pool.query<{ n: number }>(
			'select count(*)::int n from assessment.speech_assessments'
		);
		expect(count.rows[0]?.n).toBe(0);

		await grantVoiceConsent(learnerId);
		const id = await createFakeAssessment(learnerId);
		// Retirada de consentimiento: el job horario borra el audio (<24 h) y
		// marca unavailable/audio_expired, con evento SpeechAssessed.
		await pool.query(
			`update identity.consents set revoked_at = now() where user_id = $1 and kind='voice_recording'`,
			[learnerId]
		);
		const summary = await runSpeechRetentionOnce();
		expect(summary.cleared).toBeGreaterThanOrEqual(1);
		expect(summary.revoked).toBeGreaterThanOrEqual(1);
		const view = await getSpeechAssessment(learnerId, id);
		expect(view).toMatchObject({
			status: 'unavailable',
			failureCode: 'audio_expired',
			audioRetained: false,
			retryable: false
		});
		await expect(retrySpeechAssessment(id, learnerId)).rejects.toMatchObject({
			status: 409,
			code: 'not_retryable'
		});
		expect((await getSpeechAssessment(learnerId, id))?.status).toBe('unavailable');
		const outbox = await pool.query<{ payload: Record<string, unknown> }>(
			`select payload from assessment.speech_outbox where assessment_id = $1`,
			[id]
		);
		expect(outbox.rows[0]!.payload).toMatchObject({ assessment_id: id, status: 'unavailable', scores: null });
	});

	it('DLQ: fallo persistente deja pending con audio, retryCount=5, failureCode; retry del dueño reencola y con fake completa', async () => {
		const { learnerId } = await createLearnerUser();
		await grantVoiceConsent(learnerId);
		setSpeechEnv({
			AI_MODE: 'real',
			SPEECH_PRIMARY: 'azure',
			AZURE_SPEECH_KEY: 'test-key',
			AZURE_SPEECH_REGION: 'eastus',
			AZURE_SPEECH_STT_ENDPOINT: 'http://127.0.0.1:9/unreachable',
			SPEECH_RETRY_BASE_MS: '0',
			SPEECH_TIMEOUT_MS: '150',
			SPEECH_ASSESS_TIMEOUT_MS: '150'
		});
		resetSpeechGateway();
		const id = await createFakeAssessment(learnerId);
		for (let attempt = 0; attempt < 5; attempt += 1) {
			expect(await processSpeechAssessment(id)).toBe('pending');
		}
		const dlq = await getSpeechAssessment(learnerId, id);
		expect(dlq).toMatchObject({ status: 'pending', retryCount: 5, audioRetained: true });
		expect(dlq?.failureCode).toBeTruthy();
		// "unavailable" no es DLQ: con 5 fallos sigue pending y sin evento done.
		const outboxCount = await pool.query<{ n: number }>(
			'select count(*)::int n from assessment.speech_outbox where assessment_id = $1',
			[id]
		);
		expect(outboxCount.rows[0]?.n).toBe(0);
		// Reproceso del dueño: resetea retryCount y reencola; con fake completa.
		const retried = await retrySpeechAssessment(id, learnerId);
		expect(retried).toMatchObject({ status: 'pending', retryCount: 0, failureCode: null });
		setSpeechEnv({ AI_MODE: 'fake', SPEECH_PRIMARY: 'fake' });
		expect(await processSpeechAssessment(id)).toBe('done');
		const outbox = await pool.query<{ payload: { status: string } }>(
			`select payload from assessment.speech_outbox where assessment_id = $1`,
			[id]
		);
		expect(outbox.rows[0]!.payload.status).toBe('done');
	});

	it('Google assess → unavailable (AssessmentUnavailable, sin inventar bandas) + outbox unavailable scores null', async () => {
		const { learnerId } = await createLearnerUser();
		await grantVoiceConsent(learnerId);
		const id = await createFakeAssessment(learnerId);
		setSpeechEnv({ AI_MODE: 'fake', SPEECH_PRIMARY: 'google' });
		expect(await processSpeechAssessment(id)).toBe('unavailable');
		const view = await getSpeechAssessment(learnerId, id);
		expect(view).toMatchObject({
			status: 'unavailable',
			failureCode: 'assessment_unavailable',
			accuracy: null,
			fluency: null,
			completeness: null,
			prosody: null
		});
		const outbox = await pool.query<{ payload: Record<string, unknown> }>(
			`select payload from assessment.speech_outbox where assessment_id = $1`,
			[id]
		);
		expect(outbox.rows[0]!.payload).toMatchObject({ status: 'unavailable', scores: null });
	});

	it('tope: 100 % → shadowing 409 voice_budget, speaking_eval 202; TTS dinámico available:false; status shadowing practice_only y speaking evaluated', async () => {
		const { learnerId } = await createLearnerUser();
		await grantVoiceConsent(learnerId);
		await pool.query(
			`insert into ai.usage_ledger (id, learner_id, purpose, provider, model, capability, units, unit,
			  cost_usd, price_version, cached, outcome, status, at)
			 values ($1,$2,'voice_tts','fake','en-US-JennyNeural','tts',1,'chars',3,'speech-pricing-2026-12-22',false,'ok','ok',now())`,
			[randomUUID(), learnerId]
		);
		const budget = await getVoiceBudgetState(learnerId);
		expect(budget).toMatchObject({ exceeded: true, state: 'exhausted', limitUsd: 3 });
		const caps = await getSpeechCapabilities(learnerId);
		expect(caps.capabilities.shadowing).toMatchObject({ evaluated: false, mode: 'practice_only' });
		expect(caps.capabilities.speaking).toEqual({ available: true, evaluated: true });
		await expect(
			createSpeechAssessment({
				learnerId,
				audio: await addAudio(),
				mimeType: 'audio/wav',
				context: 'shadowing',
				referenceText: 'Reference.'
			})
		).rejects.toMatchObject({ status: 409, code: 'voice_budget' });
		await expect(createFakeAssessment(learnerId)).resolves.toBeTruthy();
		const tts = await synthesizeTts({ learnerId, text: 'Hello there.' });
		expect(tts).toMatchObject({ available: false, reason: 'voice_budget' });
	});

	it('TTS fake: disponible, segunda vez desde caché (cached true, ledger cached/cost 0); retry de done → 409 not_retryable', async () => {
		const first = await synthesizeTts({ learnerId: null, text: 'A cached phrase for the voice gateway.' });
		expect(first).toMatchObject({ available: true, cached: false, provider: 'fake', locale: 'en-US' });
		const second = await synthesizeTts({ learnerId: null, text: 'A cached phrase for the voice gateway.' });
		expect(second).toMatchObject({ available: true, cached: true });
		const rows = await pool.query<{ cached: boolean; cost_usd: string }>(
			`select cached, cost_usd from ai.usage_ledger where capability='tts' order by at`
		);
		expect(rows.rows.map((row) => row.cached)).toEqual([false, true]);
		expect(Number(rows.rows[1]!.cost_usd)).toBe(0);

		const { learnerId } = await createLearnerUser();
		await grantVoiceConsent(learnerId);
		const id = await createFakeAssessment(learnerId);
		await processSpeechAssessment(id);
		await expect(retrySpeechAssessment(id, learnerId)).rejects.toMatchObject({
			status: 409,
			code: 'not_retryable'
		});
		await expect(retrySpeechAssessment(id, randomUUID())).rejects.toBeInstanceOf(SpeechApiError);
	});
});
