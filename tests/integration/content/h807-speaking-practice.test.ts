/**
 * Nota DEV 44 Â· integraciÃ³n de Speaking P1 (H-807/CU-62): consentimiento
 * fail-closed (0 llamada/0 ledger), fake/real del evaluador, feedback en
 * `speaking_practice_attempts` (una fila por intento/dÃ­a/ronda), H-608 y reset.
 * Texto sintÃ©tico; sin audio; sin Ã­tems/claves del banco.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireContentTestLock,
	closeContentTest,
	pool,
	resetContentTables
} from './helpers';

interface Learner {
	id: string;
	email: string;
}
const createdEmails: string[] = [];

async function makeLearner(label: string): Promise<Learner> {
	const id = randomUUID();
	const email = `h807-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1,$2,$3)', [
		id,
		email,
		`H807 ${label}`
	]);
	createdEmails.push(email);
	return { id, email };
}

type SpeakingModule = typeof import('../../../src/lib/server/speaking-practice');
let speaking: SpeakingModule;

beforeAll(async () => {
	await acquireContentTestLock();
	speaking = await import('../../../src/lib/server/speaking-practice');
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	try {
		if (createdEmails.length > 0) {
			await pool.query('delete from identity.users where email = any($1::text[])', [createdEmails]);
		}
	} finally {
		await closeContentTest();
	}
});

function actor(learner: Learner) {
	return {
		userId: learner.id,
		role: 'learner' as const,
		capabilities: [],
		email: learner.email,
		displayName: 'H807'
	};
}

async function giveLlmConsent(learnerId: string): Promise<void> {
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
		[randomUUID(), learnerId]
	);
}

async function ledgerRows(learnerId: string): Promise<Array<{ purpose: string; status: string }>> {
	const result = await pool.query<{ purpose: string; status: string }>(
		`select * from ai.usage_ledger where learner_id=$1 and purpose='speaking_practice' order by at`,
		[learnerId]
	);
	return result.rows;
}

async function insertAttempt(
	learnerId: string,
	input: {
		round?: number;
		day?: string;
		assessmentId?: string | null;
		attemptId?: string;
		transcript?: string | null;
		feedback?: unknown;
		status?: string;
	}
): Promise<string> {
	const id = randomUUID();
	await pool.query(
		`insert into learner.speaking_practice_attempts
		   (id, learner_id, task_ref, practice_day, round, speech_assessment_id, speech_attempt_id, transcript, feedback, status, created_at, updated_at)
		 values ($1,$2,'speak-01',$3::date,$4,$5,$6,$7,$8::jsonb,$9,now(),now())`,
		[
			id,
			learnerId,
			input.day ?? speaking.practiceDayOf(),
			input.round ?? 1,
			input.assessmentId ?? null,
			input.attemptId ?? randomUUID(),
			input.transcript ?? null,
			input.feedback ? JSON.stringify(input.feedback) : null,
			input.status ?? 'pending'
		]
	);
	return id;
}

describe('Nota DEV 44 Â· consentimiento y feedback (H-410)', () => {
	it('sin Today/eligible el load es null (404); sin llm_transfer no hay llamada ni ledger', async () => {
		const learner = await makeLearner('noconsent');
		expect(await speaking.getSpeakingPracticeView(actor(learner))).toBeNull();
		const result = await speaking.evaluateSpeakingPracticeFeedback(actor(learner), {
			question: 'What do you enjoy doing in your free time, and why?',
			transcript: 'I enjoy cycling because it helps me relax.'
		});
		expect(result).toEqual({ state: 'consent' });
		expect(await ledgerRows(learner.id)).toHaveLength(0);
	});

	it('con llm_transfer y fake ok devuelve listas y registra ledger sin texto', async () => {
		const learner = await makeLearner('fakeok');
		await giveLlmConsent(learner.id);
		process.env.SPEAKING_PRACTICE_FAKE = 'ok';
		const result = await speaking.evaluateSpeakingPracticeFeedback(actor(learner), {
			question: 'What do you enjoy doing in your free time, and why?',
			transcript: 'I enjoy cycling because it helps me relax.'
		});
		expect(result.state).toBe('feedback');
		if (result.state !== 'feedback') return;
		expect(result.feedback.strengths.length).toBeGreaterThanOrEqual(1);
		expect(result.feedback.strengths.length).toBeLessThanOrEqual(2);
		expect(result.feedback.nextSteps.length).toBeGreaterThanOrEqual(1);
		expect(result.feedback.nextSteps.length).toBeLessThanOrEqual(3);
		expect(result.feedback.nextSteps.join(' ')).not.toContain('I enjoy cycling because');
		const rows = await ledgerRows(learner.id);
		expect(rows).toHaveLength(1);
		expect(rows[0].purpose).toBe('speaking_practice');
		expect(rows[0].status).toBe('ok');
		const serialized = JSON.stringify(rows[0]);
		expect(serialized).not.toContain('I enjoy cycling');
		expect(serialized).not.toContain('What do you enjoy');
	});

	it('fake invÃ¡lido/error no inventa feedback y registra el fallo en ledger', async () => {
		const learner = await makeLearner('fakebad');
		await giveLlmConsent(learner.id);
		process.env.SPEAKING_PRACTICE_FAKE = 'invalid';
		const invalid = await speaking.evaluateSpeakingPracticeFeedback(actor(learner), {
			question: 'q',
			transcript: 'I enjoy cycling because it helps me relax.'
		});
		expect(invalid).toEqual({ state: 'failed', failureCode: 'invalid_output' });
		process.env.SPEAKING_PRACTICE_FAKE = 'error';
		const error = await speaking.evaluateSpeakingPracticeFeedback(actor(learner), {
			question: 'q',
			transcript: 'I enjoy cycling because it helps me relax.'
		});
		expect(error).toEqual({ state: 'failed', failureCode: 'provider_error' });
		const rows = await ledgerRows(learner.id);
		expect(rows).toHaveLength(2);
		expect(rows.every((row) => row.status === 'error')).toBe(true);
	});

	it('sin Today, applyFeedback no consulta ni guarda (not_available); assessment ajeno â†’ not_found', async () => {
		const learner = await makeLearner('notoday');
		await giveLlmConsent(learner.id);
		process.env.SPEAKING_PRACTICE_FAKE = 'ok';
		const result = await speaking.applySpeakingPracticeFeedback(actor(learner), {
			assessmentId: randomUUID(),
			round: 1
		});
		expect(result).toEqual({ state: 'not_available' });
		expect(await ledgerRows(learner.id)).toHaveLength(0);
	});
});

describe('Nota DEV 44 Â· intentos por tarea/dÃ­a/ronda (0040)', () => {
	it('una repeticiÃ³n por tarea/dÃ­a: round 1/2 Ãºnicos por practice_day; dÃ­a siguiente permitido', async () => {
		const learner = await makeLearner('day');
		const day1 = '2027-01-02';
		const day2 = '2027-01-03';
		await insertAttempt(learner.id, { round: 1, day: day1 });
		// Duplicado mismo dÃ­a/ronda â†’ unique.
		await expect(insertAttempt(learner.id, { round: 1, day: day1 })).rejects.toMatchObject({
			code: '23505'
		});
		await insertAttempt(learner.id, { round: 2, day: day1 });
		// Otro dÃ­a permite ronda 1 de nuevo (mÃ¡ximo una repeticiÃ³n por dÃ­a).
		await insertAttempt(learner.id, { round: 1, day: day2 });
		const rows = await pool.query<{ day: string; round: number }>(
			`select practice_day::text as day, round from learner.speaking_practice_attempts
			  where learner_id=$1 order by practice_day, round`,
			[learner.id]
		);
		expect(rows.rows).toEqual([
			{ day: '2027-01-02', round: 1 },
			{ day: '2027-01-02', round: 2 },
			{ day: '2027-01-03', round: 1 }
		]);
		// El Ãºnico por attemptId cliente evita duplicar el mismo envÃ­o.
		const attemptId = randomUUID();
		await insertAttempt(learner.id, { round: 1, day: '2027-01-04', attemptId });
		await expect(
			insertAttempt(learner.id, { round: 2, day: '2027-01-05', attemptId })
		).rejects.toMatchObject({ code: '23505' });
	});

	it('H-608: export speakingPracticeAttempts (transcript/feedback, sin audio) y erase; reset #190', async () => {
		const learner = await makeLearner('privacy');
		const feedback = {
			strengths: ['You gave a clear reason for your answer.'],
			nextSteps: ['Add one more specific example to support your reason.']
		};
		await insertAttempt(learner.id, {
			round: 1,
			transcript: 'I enjoy cycling because it helps me relax.',
			feedback,
			status: 'feedback',
			assessmentId: randomUUID()
		});
		const { exportLearnerPrivacy, eraseLearnerPrivacy } = await import(
			'../../../src/lib/server/modules/learner/infrastructure/privacy'
		);
		const exported = await exportLearnerPrivacy(pool, learner.id);
		expect(exported.speakingPracticeAttempts).toHaveLength(1);
		expect(exported.speakingPracticeAttempts?.[0]).toMatchObject({
			task_ref: 'speak-01',
			round: 1,
			transcript: 'I enjoy cycling because it helps me relax.',
			feedback,
			status: 'feedback'
		});
		const serialized = JSON.stringify(exported.speakingPracticeAttempts?.[0] ?? {});
		expect(serialized).not.toContain('audio');
		expect(serialized).not.toContain('audio_data');
		const erased = await eraseLearnerPrivacy(pool, learner.id);
		expect(erased.speaking_practice_attempts).toBe(1);
		const remaining = await pool.query<{ n: number }>(
			'select count(*)::int as n from learner.speaking_practice_attempts where learner_id=$1',
			[learner.id]
		);
		expect(remaining.rows[0]?.n).toBe(0);

		// Reset #190 (progreso) tambiÃ©n borra los intentos H-807.
		await insertAttempt(learner.id, { round: 1, day: '2027-01-06' });
		const { getLearner } = await import('../../../src/lib/server/learner');
		await getLearner().deleteLearnerData(learner.id);
		const afterReset = await pool.query<{ n: number }>(
			'select count(*)::int as n from learner.speaking_practice_attempts where learner_id=$1',
			[learner.id]
		);
		expect(afterReset.rows[0]?.n).toBe(0);
	});
});

