/**
 * H-810/CU-65 · ejercicios nuevos (dominio puro): kinds/partes, normalización,
 * validación de formato, validador ciego, 12-gramas y fake determinista.
 * UoE Parts 1–4, Listening 1/3 + Part 2 (8 huecos), Speaking P1.
 */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-unsafe-assignment */
export const GENERATED_KINDS = ['uoe', 'listening', 'speaking_question'] as const;
export type GeneratedKind = (typeof GENERATED_KINDS)[number];
export const GENERATED_PARTS: Record<GeneratedKind, readonly number[]> = {
	uoe: [1, 2, 3, 4],
	listening: [1, 2, 3],
	speaking_question: [1]
};
export const GENERATION_VERSION = 'v1' as const;
export const GENERATION_PROMPT_VERSION = 'exercise-generation-v1' as const;
export const VALIDATION_PROMPT_VERSION = 'exercise-validation-v1' as const;
export const ORIGINALITY_NGRAM = 12;

export interface GeneratedExerciseError {
	code: string;
	message: string;
}
export type GeneratedValidation =
	| { ok: true; payload: Record<string, unknown>; answers: string[] }
	| { ok: false; errors: GeneratedExerciseError[] };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isGeneratedKind(value: unknown): value is GeneratedKind {
	return typeof value === 'string' && (GENERATED_KINDS as readonly string[]).includes(value);
}
export function isGeneratedPart(kind: GeneratedKind, part: unknown): part is number {
	return typeof part === 'number' && GENERATED_PARTS[kind].includes(part);
}
export function normalizeAnswer(value: string): string {
	return value
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/[^a-z0-9' ]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}
export function wordsOf(text: string): string[] {
	return normalizeAnswer(text).split(' ').filter(Boolean);
}
/** 12-gramas normalizados de un texto (para originalidad). */
export function ngrams(text: string, n = ORIGINALITY_NGRAM): Set<string> {
	const words = wordsOf(text);
	const out = new Set<string>();
	for (let i = 0; i + n <= words.length; i += 1) out.add(words.slice(i, i + n).join(' '));
	return out;
}
export function hasCopiedNgram(candidate: string, sources: readonly string[]): boolean {
	const grams = ngrams(candidate);
	if (grams.size === 0) return false;
	for (const source of sources) {
		for (const gram of ngrams(source)) {
			if (grams.has(gram)) return true;
		}
	}
	return false;
}
function allText(payload: Record<string, unknown>): string {
	const bits: string[] = [];
	const walk = (value: unknown): void => {
		if (typeof value === 'string') bits.push(value);
		else if (Array.isArray(value)) value.forEach(walk);
		else if (isRecord(value)) Object.values(value).forEach(walk);
	};
	walk(payload);
	return bits.join(' ');
}
export function payloadText(payload: Record<string, unknown>): string {
	return allText(payload);
}

function fail(code: string, message = code): GeneratedValidation {
	return { ok: false, errors: [{ code, message }] };
}
function acceptedList(raw: unknown, maxWords = 5): string[] | null {
	if (!Array.isArray(raw) || raw.length < 1 || raw.length > 4) return null;
	const out: string[] = [];
	for (const item of raw) {
		if (typeof item !== 'string') return null;
		const trimmed = item.trim();
		const words = trimmed.split(/\s+/).filter(Boolean);
		if (trimmed.length === 0 || words.length > maxWords) return null;
		out.push(trimmed);
	}
	return out;
}

/** Valida formato por kind/part. Devuelve respuestas canónicas (para el ciego). */
export function validateGeneratedFormat(
	kind: GeneratedKind,
	part: number,
	raw: unknown
): GeneratedValidation {
	if (!isGeneratedPart(kind, part)) return fail('invalid_part');
	if (!isRecord(raw)) return fail('bad_format');
	if (raw.kind !== kind || raw.part !== part) return fail('bad_format');
	if (kind === 'speaking_question') {
		const question = typeof raw.question === 'string' ? raw.question.trim() : '';
		if (question.length < 20 || question.length > 500) return fail('bad_format');
		if (typeof raw.guidance !== 'string' || raw.guidance.trim().length === 0) return fail('bad_format');
		return { ok: true, payload: raw, answers: [question] };
	}
	if (kind === 'listening') {
		const script = Array.isArray(raw.script)
			? raw.script.filter(
					(line): line is { speaker: string; text: string } =>
						isRecord(line) && typeof line.speaker === 'string' && typeof line.text === 'string' && line.text.trim().length > 0
				)
			: [];
		const scriptText = script.map((line) => line.text).join(' ');
		if (script.length === 0 || scriptText.length < 80) return fail('bad_format');
		if (part === 2) {
			const items = Array.isArray(raw.items) ? raw.items : null;
			if (!items || items.length !== 8) return fail('bad_format');
			const answers: string[] = [];
			for (const [i, item] of items.entries()) {
				if (!isRecord(item)) return fail('bad_format');
				if (item.number !== i + 1) return fail('bad_format');
				if (typeof item.prompt !== 'string' || (item.prompt.match(/_{3,}/g) ?? []).length !== 1) {
					return fail('bad_format');
				}
				const accepted = acceptedList(item.accepted, 5);
				if (!accepted) return fail('bad_format');
				answers.push(accepted[0] as string);
			}
			return { ok: true, payload: raw, answers };
		}
		const questions = Array.isArray(raw.questions) ? raw.questions : null;
		if (!questions || questions.length !== 2) return fail('bad_format');
		const answers: string[] = [];
		for (const [i, q] of questions.entries()) {
			if (!isRecord(q) || q.number !== i + 1) return fail('bad_format');
			if (typeof q.prompt !== 'string' || q.prompt.trim().length < 10) return fail('bad_format');
			const options = Array.isArray(q.options) ? q.options : null;
			if (!options || options.length !== 4 || new Set(options).size !== 4 || options.some((o) => typeof o !== 'string' || !o.trim())) {
				return fail('bad_format');
			}
			if (typeof q.answerIndex !== 'number' || !Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex > 3) {
				return fail('bad_format');
			}
			answers.push(String.fromCharCode(65 + q.answerIndex));
		}
		return { ok: true, payload: raw, answers };
	}
	// UoE Parts 1–4
	const answers: string[] = [];
	if (part === 1) {
		if (typeof raw.passage !== 'string' || !/\(1\)/.test(raw.passage)) return fail('bad_format');
		const items = Array.isArray(raw.items) ? raw.items : null;
		if (!items || items.length < 1 || items.length > 4) return fail('bad_format');
		for (const [i, item] of items.entries()) {
			if (!isRecord(item) || item.number !== i + 1) return fail('bad_format');
			const options = Array.isArray(item.options) ? item.options : null;
			if (!options || options.length !== 4 || new Set(options).size !== 4 || options.some((o) => typeof o !== 'string' || !o.trim())) {
				return fail('bad_format');
			}
			if (typeof item.answerIndex !== 'number' || !Number.isInteger(item.answerIndex) || item.answerIndex < 0 || item.answerIndex > 3) {
				return fail('bad_format');
			}
			answers.push(String.fromCharCode(65 + item.answerIndex));
		}
		return { ok: true, payload: raw, answers };
	}
	if (part === 2 || part === 3) {
		if (typeof raw.passage !== 'string' || !/\(1\)/.test(raw.passage)) return fail('bad_format');
		const items = Array.isArray(raw.items) ? raw.items : null;
		if (!items || items.length < 1) return fail('bad_format');
		for (const [i, item] of items.entries()) {
			if (!isRecord(item) || item.number !== i + 1) return fail('bad_format');
			if (part === 3 && (typeof item.stem !== 'string' || !/^[A-Z][A-Z -]{2,}$/.test(item.stem))) return fail('bad_format');
			const accepted = acceptedList(item.accepted, 1);
			if (!accepted) return fail('bad_format');
			answers.push(accepted[0] as string);
		}
		return { ok: true, payload: raw, answers };
	}
	const items = Array.isArray(raw.items) ? raw.items : null;
	if (!items || items.length < 1) return fail('bad_format');
	for (const [i, item] of items.entries()) {
		if (!isRecord(item) || item.number !== i + 1) return fail('bad_format');
		if (typeof item.lead !== 'string' || !item.lead.trim()) return fail('bad_format');
		if (typeof item.key !== 'string' || !/^[A-Z][A-Z -]{2,}$/.test(item.key)) return fail('bad_format');
		const accepted = acceptedList(item.accepted, 8);
		if (!accepted) return fail('bad_format');
		answers.push(accepted[0] as string);
	}
	return { ok: true, payload: raw, answers };
}

/**
 * Validador ciego: `blind` es la solución del validador (sin ver la clave).
 * Coincide con la clave/aceptadas del generador, sin alternativa ni evidencia
 * inventada. `sources` son textos fijos del banco para 12-gramas.
 */
export function validateBlindSolution(input: {
	kind: GeneratedKind;
	part: number;
	payload: Record<string, unknown>;
	generatedAnswers: readonly string[];
	blind: unknown;
	sources: readonly string[];
}): { ok: true } | { ok: false; reason: string } {
	if (!isRecord(input.blind)) return { ok: false, reason: 'bad_format' };
	if (input.blind.valid !== true) {
		const reasons = Array.isArray(input.blind.reasons) ? input.blind.reasons : [];
		return { ok: false, reason: typeof reasons[0] === 'string' ? reasons[0] : 'validator_rejected' };
	}
	const solution = isRecord(input.blind.solution) ? input.blind.solution : null;
	if (!solution || !Array.isArray(solution.answers) || solution.answers.length !== input.generatedAnswers.length) {
		return { ok: false, reason: 'ambiguous_answer' };
	}
	for (const [i, expected] of input.generatedAnswers.entries()) {
		const got = solution.answers[i];
		if (typeof got !== 'string') return { ok: false, reason: 'ambiguous_answer' };
		const blindNorm = normalizeAnswer(got);
		// Para UoE/Listening las respuestas normalizadas deben coincidir; para
		// Speaking el validador devuelve la pregunta (comparación normalizada).
		const expectedNorm = normalizeAnswer(expected);
		const matches =
			input.kind === 'uoe' && input.part === 4
				? blindNorm.includes(expectedNorm) || expectedNorm.includes(blindNorm)
				: blindNorm === expectedNorm;
		if (!matches) return { ok: false, reason: 'ambiguous_answer' };
	}
	if (!Array.isArray(solution.evidence) || solution.evidence.length === 0) {
		return { ok: false, reason: 'no_evidence' };
	}
	const text = normalizeAnswer(payloadText(input.payload));
	for (const quote of solution.evidence) {
		if (typeof quote !== 'string' || normalizeAnswer(quote).length < 3) return { ok: false, reason: 'no_evidence' };
		if (input.kind !== 'speaking_question' && !text.includes(normalizeAnswer(quote))) {
			return { ok: false, reason: 'no_evidence' };
		}
	}
	if (hasCopiedNgram(payloadText(input.payload), input.sources)) {
		return { ok: false, reason: 'copyright_suspected' };
	}
	return { ok: true };
}

/** Fake determinista por kind/parte (para dev/browser/tests); no usa banco. */
export function fakeGeneratedExercise(kind: GeneratedKind, part: number): Record<string, unknown> {
	if (kind === 'speaking_question') {
		return {
			kind,
			part: 1,
			question: 'Describe a skill you learned outside school and explain why it mattered to you.',
			guidance: 'Give reasons and examples from your own experience.'
		};
	}
	if (kind === 'listening') {
		const script = [
			{ speaker: 'A', text: 'Welcome to this short talk about how a small library changed the way its neighbours borrowed books and shared ideas.' },
			{ speaker: 'A', text: 'At first only ten people joined, but the project grew quickly and now volunteers run a weekly reading club for families.' }
		];
		if (part === 2) {
			return {
				kind,
				part: 2,
				context: 'A short talk about a community library.',
				script,
				items: Array.from({ length: 8 }, (_, i) => ({
					number: i + 1,
					prompt: `The library started with ___ members. (${i + 1})`,
					accepted: ['ten', '10'],
					explanation: 'The speaker says ten people joined at first.'
				}))
			};
		}
		return {
			kind,
			part,
			context: 'A short talk about a community library.',
			script,
			questions: [
				{
					number: 1,
					prompt: 'How many people joined the library at first?',
					options: ['Five', 'Ten', 'Twenty', 'Fifty'],
					answerIndex: 1,
					explanation: 'The speaker mentions ten people.'
				},
				{
					number: 2,
					prompt: 'Who runs the weekly reading club now?',
					options: ['Teachers', 'Volunteers', 'Parents', 'Librarians'],
					answerIndex: 1,
					explanation: 'Volunteers run the reading club.'
				}
			]
		};
	}
	if (part === 1) {
		return {
			kind,
			part: 1,
			passage: 'The museum (1) ___ its doors to visitors last spring.',
			items: [
				{ number: 1, options: ['opened', 'opening', 'opens', 'open'], answerIndex: 0, explanation: 'Past simple.' },
				{ number: 2, options: ['but', 'so', 'although', 'or'], answerIndex: 1, explanation: 'Result.' }
			]
		};
	}
	if (part === 2) {
		return {
			kind,
			part: 2,
			passage: 'The museum (1) ___ its doors last spring.',
			items: [{ number: 1, accepted: ['opened'], explanation: 'Past simple.' }]
		};
	}
	if (part === 3) {
		return {
			kind,
			part: 3,
			passage: 'The museum became very (1) ___ after the new exhibition.',
			items: [{ number: 1, stem: 'POPULAR', accepted: ['popular'], explanation: 'Adjective.' }]
		};
	}
	return {
		kind,
		part: 4,
		items: [
			{
				number: 1,
				lead: 'The museum opened its doors last spring.',
				key: 'OPEN',
				accepted: ['opened'],
				explanation: 'Keep the meaning.'
			}
		]
	};
}
