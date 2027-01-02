/**
 * Nota DEV 44 · unit del prompt/validador `speaking-practice-v1` (sin BD, sin
 * LLM): frontmatter, placeholders, salida en listas, guardas de no reescritura,
 * PII, voz/pronunciación y nota/banda; fake determinista.
 */
import { describe, expect, it } from 'vitest';
import {
	SPEAKING_PRACTICE_VERSION,
	buildSpeakingPracticeRequest,
	fakeSpeakingPracticeOutput,
	validateSpeakingPracticeOutput,
	type SpeakingPracticePromptContent
} from '../../../src/lib/server/modules/content/domain/speaking-practice';
import { loadSpeakingPracticePrompt } from '../../../src/lib/server/modules/content/infrastructure/speaking-practice-content';

const TRANSCRIPT =
	'I really enjoy cycling at the weekend because it helps me relax. For example, last Sunday I rode to the river with my brother.';

describe('Nota 44 · prompt speaking-practice-v1', () => {
	it('el prompt real valida con versión, placeholders y reglas', () => {
		const loaded = loadSpeakingPracticePrompt('content');
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(1);
		expect(loaded.prompt?.version).toBe(SPEAKING_PRACTICE_VERSION);
		expect(loaded.prompt?.promptVersion).toMatch(/^speaking-practice@v1\+[0-9a-f]{8}$/);
		expect(loaded.prompt?.template).toContain('{{question}}');
		expect(loaded.prompt?.template).toContain('{{transcript}}');
	});

	it('construye la petición con pregunta/transcripción y redacta PII', () => {
		const prompt: SpeakingPracticePromptContent = {
			version: 'speaking-practice-v1',
			promptVersion: 'speaking-practice@v1+test',
			outputSchema: 'speaking-practice-v1',
			temperature: 0.3,
			template: '<question>{{question}}</question>\n<transcript>{{transcript}}</transcript>'
		};
		const result = buildSpeakingPracticeRequest(
			{
				question: 'What do you enjoy doing in your free time, and why?',
				transcript: `${TRANSCRIPT} Mail me at learner@example.test or call +34 600 123 456.`
			},
			prompt
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.systemPrompt).toContain('speaking tutor');
		expect(result.userPrompt).toContain('What do you enjoy doing');
		expect(result.userPrompt).not.toContain('learner@example.test');
		expect(result.userPrompt).not.toContain('600 123 456');
		expect(result.userPrompt).toContain('[email]');
		expect(result.userPrompt).toContain('[phone]');
		expect(result.piiRedacted).toBe(true);
	});

	it('rechaza pregunta o transcripción vacías', () => {
		const prompt: SpeakingPracticePromptContent = {
			version: 'speaking-practice-v1',
			promptVersion: 'p',
			outputSchema: 'speaking-practice-v1',
			temperature: 0.3,
			template: '{{question}} {{transcript}}'
		};
		expect(buildSpeakingPracticeRequest({ question: '', transcript: 'hola' }, prompt)).toEqual({
			ok: false,
			reason: 'question_required'
		});
		expect(buildSpeakingPracticeRequest({ question: 'q', transcript: '  ' }, prompt)).toEqual({
			ok: false,
			reason: 'transcript_required'
		});
	});
});

describe('Nota 44 · validador de salida del feedback de Speaking P1', () => {
	const valid = {
		strengths: ['You gave a clear reason for your answer.'],
		nextSteps: ['Add one specific example to support your reason.']
	};

	it('acepta 1–2 strengths y 1–3 nextSteps breves en inglés', () => {
		expect(validateSpeakingPracticeOutput({ output: valid, transcript: TRANSCRIPT })).toEqual({
			ok: true,
			output: valid
		});
	});

	it('rechaza schema, número de listas y longitudes', () => {
		expect(validateSpeakingPracticeOutput({ output: 'nope', transcript: TRANSCRIPT })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(
			validateSpeakingPracticeOutput({
				output: { strengths: [], nextSteps: valid.nextSteps },
				transcript: TRANSCRIPT
			})
		).toEqual({ ok: false, reasons: ['strengths_count'] });
		expect(
			validateSpeakingPracticeOutput({
				output: { strengths: valid.strengths, nextSteps: [] },
				transcript: TRANSCRIPT
			})
		).toEqual({ ok: false, reasons: ['next_steps_count'] });
		expect(
			validateSpeakingPracticeOutput({
				output: {
					strengths: ['x'.repeat(161)],
					nextSteps: ['y'.repeat(201)]
				},
				transcript: TRANSCRIPT
			})
		).toEqual({
			ok: false,
			reasons: ['strength_too_long', 'next_step_too_long']
		});
	});

	it('rechaza reescritura de 5+ palabras y permite citas cortas', () => {
		const copied = validateSpeakingPracticeOutput({
			output: {
				strengths: ['You said no.'],
				nextSteps: ['I really enjoy cycling at the weekend because it helps me relax.']
			},
			transcript: TRANSCRIPT
		});
		expect(copied.ok).toBe(false);
		if (!copied.ok) expect(copied.reasons).toContain('no_rewrite_5_words');
		const shortQuote = validateSpeakingPracticeOutput({
			output: {
				strengths: ['Your phrase "helps me relax" is natural.'],
				nextSteps: ['Add an example about the river.']
			},
			transcript: TRANSCRIPT
		});
		expect(shortQuote.ok).toBe(true);
	});

	it('rechaza nota/banda/CEFR y afirmaciones sobre voz/pronunciación', () => {
		const score = validateSpeakingPracticeOutput({
			output: {
				strengths: ['You gave a clear reason.'],
				nextSteps: ['Your band is B2 for this answer.']
			},
			transcript: TRANSCRIPT
		});
		expect(score.ok).toBe(false);
		if (!score.ok) expect(score.reasons).toContain('score_or_band');

		const voice = validateSpeakingPracticeOutput({
			output: {
				strengths: ['You sounded confident and your pronunciation was clear.'],
				nextSteps: ['Add an example.']
			},
			transcript: TRANSCRIPT
		});
		expect(voice.ok).toBe(false);
		if (!voice.ok) expect(voice.reasons).toContain('voice_or_pronunciation_claim');

		const pii = validateSpeakingPracticeOutput({
			output: {
				strengths: ['You wrote to learner@example.test.'],
				nextSteps: ['Add an example.']
			},
			transcript: TRANSCRIPT
		});
		expect(pii.ok).toBe(false);
		if (!pii.ok) expect(pii.reasons).toContain('pii_in_output');
	});

	it('fake determinista: ok valida; invalid falla schema; no copia el transcript', () => {
		const ok = validateSpeakingPracticeOutput({
			output: fakeSpeakingPracticeOutput({ profile: 'ok' }),
			transcript: TRANSCRIPT
		});
		expect(ok.ok).toBe(true);
		const invalid = validateSpeakingPracticeOutput({
			output: fakeSpeakingPracticeOutput({ profile: 'invalid' }),
			transcript: TRANSCRIPT
		});
		expect(invalid).toEqual({ ok: false, reasons: ['schema'] });
	});
});
