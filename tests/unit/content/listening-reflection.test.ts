/**
 * Nota DEV 42 · unit del dominio `listening-reflection-v1` (sin BD, sin LLM):
 * validador, fake determinista, request con redacción de PII y reglas de
 * no-reescritura / no-voz-oída (docs/specs/listening-guiado.md §2).
 */
import { describe, expect, it } from 'vitest';
import {
	LISTENING_REFLECTION_MAX_REFLECTION_CHARS,
	LISTENING_REFLECTION_MAX_TEXT_CHARS,
	LISTENING_REFLECTION_OUTPUT_SCHEMA,
	claimsHeardToneOrVoice,
	containsListeningReflectionPii,
	buildListeningReflectionRequest,
	fakeListeningReflectionOutput,
	listeningReflectionHasRepeatedRun,
	redactListeningReflectionPii,
	validateListeningReflectionOutput,
	type ListeningReflectionOutput
} from '../../../src/lib/server/modules/content/domain/listening-reflection';

const REFLECTION = 'The speaker was unsure because she said "I suppose so" and paused before answering.';
const PREVIOUS = 'I think she was happy because she said yes quickly.';
const VALID: ListeningReflectionOutput = {
	verdict: 'partly',
	strengths: 'You connect her answer to the words she uses.',
	gaps: 'Add the line where she says she is not sure; the word choice is another clue.',
	where: 'Look at the lines where she answers the question about the plan.'
};

const TEMPLATE = `Question: {{reflection_question}}
Transcript: <transcript>{{transcript}}</transcript>
Reflection: <learner_reflection>{{learner_reflection}}</learner_reflection>
Previous: <previous_reflection>{{previous_reflection}}</previous_reflection>
Round: {{round}}`;

describe('Nota 42 · validador listening-reflection-v1', () => {
	it('acepta la salida v1 válida y recorta espacios', () => {
		const result = validateListeningReflectionOutput({
			output: { ...VALID, strengths: `  ${VALID.strengths}  `, gaps: ` ${VALID.gaps}`, where: ` ${VALID.where} ` },
			reflection: REFLECTION
		});
		expect(result).toEqual({ ok: true, output: VALID });
	});

	it('rechaza schema roto, campos vacíos, extra y textos >240', () => {
		expect(validateListeningReflectionOutput({ output: null, reflection: REFLECTION })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validateListeningReflectionOutput({ output: { ...VALID, verdict: 'unknown' }, reflection: REFLECTION })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validateListeningReflectionOutput({ output: { ...VALID, extra: 'x' }, reflection: REFLECTION })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validateListeningReflectionOutput({ output: { ...VALID, strengths: '   ' }, reflection: REFLECTION })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(
			validateListeningReflectionOutput({
				output: {
					...VALID,
					strengths: 's'.repeat(LISTENING_REFLECTION_MAX_TEXT_CHARS + 1),
					gaps: 'g'.repeat(LISTENING_REFLECTION_MAX_TEXT_CHARS + 1),
					where: 'w'.repeat(LISTENING_REFLECTION_MAX_TEXT_CHARS + 1)
				},
				reflection: REFLECTION
			})
		).toEqual({
			ok: false,
			reasons: ['strengths_too_long', 'gaps_too_long', 'where_too_long']
		});
		expect(
			validateListeningReflectionOutput({
				output: { ...VALID, strengths: 's'.repeat(LISTENING_REFLECTION_MAX_TEXT_CHARS) },
				reflection: REFLECTION
			}).ok
		).toBe(true);
	});

	it('no reescribe: rechaza 5+ palabras seguidas de la respuesta (actual o previa) y permite citas de 1–4', () => {
		expect(
			validateListeningReflectionOutput({
				output: {
					...VALID,
					strengths: 'The speaker was unsure because she said that and paused.'
				},
				reflection: REFLECTION
			})
		).toEqual({ ok: false, reasons: ['no_rewrite_5_words'] });
		// Cita corta de 4 palabras: permitida.
		expect(
			validateListeningReflectionOutput({
				output: { ...VALID, strengths: 'The line "the speaker was unsure" is the key clue.' },
				reflection: REFLECTION
			}).ok
		).toBe(true);
		// Ronda 2: también protege la respuesta anterior.
		expect(
			validateListeningReflectionOutput({
				output: {
					...VALID,
					gaps: 'I think she was happy because she said yes quickly.'
				},
				reflection: 'She was unsure; the words "I suppose so" show it.',
				previousReflection: PREVIOUS
			})
		).toEqual({ ok: false, reasons: ['no_rewrite_5_words'] });
		expect(listeningReflectionHasRepeatedRun('one two three four', ['one two three four five'])).toBe(false);
		expect(listeningReflectionHasRepeatedRun('one two three four five', ['one two three four five'])).toBe(true);
	});

	it('no afirma que ha oído tono/voz; sí puede hablar de las palabras', () => {
		for (const bad of [
			'I heard the tone of voice in the recording.',
			'You sounded unsure when you spoke.',
			'Your tone of voice shows the attitude.',
			'The speaker sounded nervous.',
			'The clip audibly shows hesitation.'
		]) {
			expect(claimsHeardToneOrVoice(bad), bad).toBe(true);
			expect(
				validateListeningReflectionOutput({
					output: { ...VALID, gaps: bad },
					reflection: REFLECTION
				})
			).toEqual({ ok: false, reasons: ['heard_tone_claim'] });
		}
		for (const good of [
			'The words "I suppose so" suggest that she is unsure.',
			'Look at the phrase "I suppose so"; it hints at hesitation.',
			'Her word choice shows the attitude.'
		]) {
			expect(claimsHeardToneOrVoice(good), good).toBe(false);
		}
	});

	it('rechaza PII (email/teléfono) en el feedback', () => {
		for (const bad of [
			'Contact ana@example.test for the next step.',
			'Call +34 600 123 456 to check this.'
		]) {
			expect(containsListeningReflectionPii(bad), bad).toBe(true);
			expect(
				validateListeningReflectionOutput({
					output: { ...VALID, where: bad },
					reflection: REFLECTION
				})
			).toEqual({ ok: false, reasons: ['pii_in_output'] });
		}
		expect(containsListeningReflectionPii('Look at lines 4-5, where she says "I suppose so".')).toBe(false);
	});
});

describe('Nota 42 · fake determinista', () => {
	it('supported: primera respuesta bien apoyada, sin reescritura', () => {
		const raw = fakeListeningReflectionOutput({ reflection: REFLECTION, round: 1, profile: 'supported' });
		const validated = validateListeningReflectionOutput({ output: raw, reflection: REFLECTION });
		expect(validated.ok).toBe(true);
		if (validated.ok) {
			expect(validated.output.verdict).toBe('supported');
			expect(validated.output.strengths.length).toBeGreaterThan(0);
			expect(validated.output.gaps.length).toBeGreaterThan(0);
			expect(validated.output.where.length).toBeGreaterThan(0);
		}
	});

	it('partly / not_supported: ronda 1 pide reescritura; ronda 2 sale supported', () => {
		for (const profile of ['partly', 'not_supported'] as const) {
			const round1 = fakeListeningReflectionOutput({ reflection: REFLECTION, round: 1, profile });
			const validated1 = validateListeningReflectionOutput({ output: round1, reflection: REFLECTION });
			expect(validated1.ok).toBe(true);
			if (validated1.ok) expect(validated1.output.verdict).toBe(profile);
			const round2 = fakeListeningReflectionOutput({
				reflection: 'She says "I suppose so" and pauses; the words show uncertainty.',
				previousReflection: REFLECTION,
				round: 2,
				profile
			});
			const validated2 = validateListeningReflectionOutput({
				output: round2,
				reflection: 'She says "I suppose so" and pauses; the words show uncertainty.',
				previousReflection: REFLECTION
			});
			expect(validated2.ok).toBe(true);
			if (validated2.ok) expect(validated2.output.verdict).toBe('supported');
		}
	});

	it('rewrite e invalid los descarta el validador', () => {
		const rewrite = fakeListeningReflectionOutput({ reflection: REFLECTION, round: 1, profile: 'rewrite' });
		expect(validateListeningReflectionOutput({ output: rewrite, reflection: REFLECTION })).toEqual({
			ok: false,
			reasons: ['no_rewrite_5_words']
		});
		const invalid = fakeListeningReflectionOutput({ reflection: REFLECTION, round: 1, profile: 'invalid' });
		expect(validateListeningReflectionOutput({ output: invalid, reflection: REFLECTION })).toEqual({
			ok: false,
			reasons: ['schema']
		});
	});
});

describe('Nota 42 · request (solo texto, PII redactada, datos etiquetados)', () => {
	const prompt = { template: TEMPLATE, promptVersion: 'listening-reflection-v1@test' };

	it('construye userPrompt con pregunta/transcripción/respuesta y ronda; sin llamada', () => {
		const result = buildListeningReflectionRequest(
			{
				question: 'Which words showed you how the speaker felt?',
				transcript: 'I suppose so... but I am not sure yet.',
				reflection: REFLECTION,
				round: 1
			},
			prompt
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.userPrompt).toContain('Which words showed you how the speaker felt?');
		expect(result.userPrompt).toContain('I suppose so... but I am not sure yet.');
		expect(result.userPrompt).toContain(`<learner_reflection>${REFLECTION}</learner_reflection>`);
		expect(result.userPrompt).toContain('Round: 1');
		expect(result.outputSchema).toBe(LISTENING_REFLECTION_OUTPUT_SCHEMA);
		expect(result.promptVersion).toBe('listening-reflection-v1@test');
		expect(result.redacted.previousReflection).toBe('');
	});

	it('ronda 2 incluye previousReflection dentro de su etiqueta', () => {
		const reflection = 'She says "I suppose so" and pauses; the words show uncertainty.';
		const result = buildListeningReflectionRequest(
			{
				question: 'Which words showed you how the speaker felt?',
				transcript: 'I suppose so... but I am not sure yet.',
				reflection,
				previousReflection: PREVIOUS,
				round: 2
			},
			prompt
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.userPrompt).toContain(`<previous_reflection>${PREVIOUS}</previous_reflection>`);
		expect(result.userPrompt).toContain('Round: 2');
	});

	it('redacta PII de pregunta/transcripción/respuesta antes de enviar', () => {
		const result = buildListeningReflectionRequest(
			{
				question: 'Contact me at ana@example.test if needed?',
				transcript: 'Call +34 600 123 456 and say I suppose so.',
				reflection: 'Email ana@example.test; the words "I suppose so" show doubt.',
				round: 1
			},
			prompt
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.piiRedacted).toBe(true);
		expect(result.userPrompt).not.toContain('ana@example.test');
		expect(result.userPrompt).not.toContain('+34 600 123 456');
		expect(result.userPrompt).toContain('[email]');
		expect(result.userPrompt).toContain('[phone]');
		expect(result.redacted.question).toContain('[email]');
		expect(result.redacted.transcript).toContain('[phone]');
		expect(result.redacted.reflection).toContain('[email]');
	});

	it('valida pregunta/transcripción/respuesta y límites; ronda 2 exige respuesta previa', () => {
		const base = { question: 'Q?', transcript: 'Transcript text.', reflection: REFLECTION, round: 1 as const };
		expect(buildListeningReflectionRequest({ ...base, question: ' ' }, prompt)).toEqual({
			ok: false,
			reason: 'invalid_input'
		});
		expect(buildListeningReflectionRequest({ ...base, transcript: '' }, prompt)).toEqual({
			ok: false,
			reason: 'invalid_input'
		});
		expect(buildListeningReflectionRequest({ ...base, reflection: '   ' }, prompt)).toEqual({
			ok: false,
			reason: 'reflection_required'
		});
		expect(
			buildListeningReflectionRequest(
				{ ...base, reflection: 'r'.repeat(LISTENING_REFLECTION_MAX_REFLECTION_CHARS + 1) },
				prompt
			)
		).toEqual({ ok: false, reason: 'reflection_too_long' });
		expect(
			buildListeningReflectionRequest({ ...base, round: 2 }, prompt)
		).toEqual({ ok: false, reason: 'previous_required' });
		expect(
			buildListeningReflectionRequest(
				{
					...base,
					round: 2,
					previousReflection: 'p'.repeat(LISTENING_REFLECTION_MAX_REFLECTION_CHARS + 1)
				},
				prompt
			)
		).toEqual({ ok: false, reason: 'previous_too_long' });
	});

	it('redactListeningReflectionPii es idempotente y conserva texto normal', () => {
		const once = redactListeningReflectionPii('Mail a@b.co or call 600 123 456 about "I suppose so".');
		expect(once.redacted).toBe(true);
		expect(once.text).toBe('Mail [email] or call [phone] about "I suppose so".');
		expect(redactListeningReflectionPii(once.text)).toEqual({ text: once.text, redacted: false });
	});
});
