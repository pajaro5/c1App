/**
 * H-808/CU-63 · Reading Parte 8 con artículo pegado · dominio puro.
 *
 * - Artículo privado: título, 4 secciones A–D no vacías, URL opcional (solo
 *   texto informativo; nunca se descarga ni se envía a IA), 400–1200 palabras.
 * - 10 preguntas de emparejamiento: `answerSection` A–D, evidencia literal en
 *   la sección indicada (comparación normalizada de espacios/mayúsculas),
 *   todas las secciones usadas, sin preguntas duplicadas ni campos extra.
 * - Sin inventar: si no hay 10 válidas, el validador devuelve error y el
 *   llamador falla de forma honesta.
 */
export const READING_P8_TASK_ID = 'read-03' as const;
export const READING_P8_VERSION = 'reading-p8-v1' as const;
export const READING_P8_SECTION_KEYS = ['A', 'B', 'C', 'D'] as const;
export type ReadingP8SectionKey = (typeof READING_P8_SECTION_KEYS)[number];
export const READING_P8_LIMITS = {
	titleMax: 200,
	urlMax: 500,
	wordsMin: 400,
	wordsMax: 1200,
	questions: 10,
	promptMax: 500,
	quoteMax: 500,
	reflectionMax: 280
} as const;

export interface ReadingP8Section {
	key: ReadingP8SectionKey;
	text: string;
}

export interface ReadingP8ArticleInput {
	title: unknown;
	sourceUrl?: unknown;
	sections: Partial<Record<ReadingP8SectionKey, unknown>> | null | undefined;
}

export type ReadingP8ArticleError =
	| 'invalid_title'
	| 'invalid_url'
	| 'missing_section'
	| 'too_short'
	| 'too_long';

export interface ReadingP8ArticleValid {
	ok: true;
	title: string;
	sourceUrl: string | null;
	sections: ReadingP8Section[];
	wordCount: number;
	/** Texto canónico para fingerprint (sin URL); el root aplica sha256. */
	fingerprintSource: string;
}
export type ReadingP8ArticleValidation =
	| ReadingP8ArticleValid
	| { ok: false; error: ReadingP8ArticleError };

export interface ReadingP8Question {
	index: number;
	prompt: string;
	answerSection: ReadingP8SectionKey;
	evidence: { section: ReadingP8SectionKey; quote: string };
}

export interface ReadingP8PromptContent {
	version: typeof READING_P8_VERSION;
	promptVersion: string;
	outputSchema: typeof READING_P8_VERSION;
	temperature: number;
	template: string;
}

export interface ReadingP8OutputError {
	index: number | null;
	reason: string;
}

export type ReadingP8OutputValidation =
	| { ok: true; questions: ReadingP8Question[] }
	| { ok: false; errors: ReadingP8OutputError[] };

function collapse(value: string): string {
	return value.replace(/\s+/g, ' ').trim();
}

/** Normaliza solo espacios y mayúsculas para comparar evidencia literal. */
export function normalizeEvidenceText(value: string): string {
	return collapse(value).toLowerCase();
}

export function countWords(value: string): number {
	const trimmed = value.trim();
	return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

export function validateReadingP8ArticleInput(
	input: ReadingP8ArticleInput
): ReadingP8ArticleValidation {
	const title = typeof input.title === 'string' ? collapse(input.title) : '';
	if (title.length === 0 || title.length > READING_P8_LIMITS.titleMax) {
		return { ok: false, error: 'invalid_title' };
	}
	let sourceUrl: string | null = null;
	if (input.sourceUrl !== undefined && input.sourceUrl !== null) {
		if (typeof input.sourceUrl !== 'string') return { ok: false, error: 'invalid_url' };
		const trimmed = input.sourceUrl.trim();
		if (trimmed.length > READING_P8_LIMITS.urlMax) return { ok: false, error: 'invalid_url' };
		sourceUrl = trimmed.length > 0 ? trimmed : null;
	}
	const rawSections = input.sections;
	if (!rawSections || typeof rawSections !== 'object' || Array.isArray(rawSections)) {
		return { ok: false, error: 'missing_section' };
	}
	const sections: ReadingP8Section[] = [];
	for (const key of READING_P8_SECTION_KEYS) {
		const raw = rawSections[key];
		const text = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
		if (text.length === 0) return { ok: false, error: 'missing_section' };
		sections.push({ key, text });
	}
	const wordCount = sections.reduce((sum, section) => sum + countWords(section.text), 0);
	if (wordCount < READING_P8_LIMITS.wordsMin) return { ok: false, error: 'too_short' };
	if (wordCount > READING_P8_LIMITS.wordsMax) return { ok: false, error: 'too_long' };
	const fingerprintSource = [
		title,
		...sections.map((section) => `${section.key}:${collapse(section.text)}`)
	].join('\n');
	return { ok: true, title, sourceUrl, sections, wordCount, fingerprintSource };
}

function sectionByKey(sections: readonly ReadingP8Section[]): Map<ReadingP8SectionKey, string> {
	return new Map(sections.map((section) => [section.key, section.text]));
}

export function isSectionKey(value: unknown): value is ReadingP8SectionKey {
	return typeof value === 'string' && (READING_P8_SECTION_KEYS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Valida la salida del LLM. Exige exactamente 10 preguntas, cada una con
 * prompt/answerSection/evidence sin campos extra; evidencia literal en su
 * sección; todas las secciones; prompts únicos. No acepta parciales.
 */
export function validateReadingP8Output(
	raw: unknown,
	sections: readonly ReadingP8Section[]
): ReadingP8OutputValidation {
	const errors: ReadingP8OutputError[] = [];
	if (!isRecord(raw)) return { ok: false, errors: [{ index: null, reason: 'not_object' }] };
	const keys = Object.keys(raw);
	if (keys.length !== 1 || keys[0] !== 'questions') {
		errors.push({ index: null, reason: 'unexpected_fields' });
	}
	const list = raw.questions;
	if (!Array.isArray(list)) {
		return { ok: false, errors: [...errors, { index: null, reason: 'questions_not_array' }] };
	}
	if (list.length !== READING_P8_LIMITS.questions) {
		errors.push({ index: null, reason: `expected_10_questions:${list.length}` });
	}
	const byKey = sectionByKey(sections);
	const used = new Set<ReadingP8SectionKey>();
	const prompts = new Set<string>();
	const questions: ReadingP8Question[] = [];
	for (let i = 0; i < list.length; i += 1) {
		const index = i + 1;
		const item: unknown = list[i];
		if (!isRecord(item)) {
			errors.push({ index, reason: 'not_object' });
			continue;
		}
		const allowed = new Set(['prompt', 'answerSection', 'evidence']);
		for (const key of Object.keys(item)) {
			if (!allowed.has(key)) errors.push({ index, reason: `unexpected_field:${key}` });
		}
		const prompt = typeof item.prompt === 'string' ? collapse(item.prompt) : '';
		if (prompt.length === 0 || prompt.length > READING_P8_LIMITS.promptMax) {
			errors.push({ index, reason: 'invalid_prompt' });
		}
		if (!isSectionKey(item.answerSection)) {
			errors.push({ index, reason: 'invalid_answer_section' });
		}
		const evidence = item.evidence;
		if (!isRecord(evidence)) {
			errors.push({ index, reason: 'invalid_evidence' });
		} else {
			const allowedEvidence = new Set(['section', 'quote']);
			for (const key of Object.keys(evidence)) {
				if (!allowedEvidence.has(key)) {
					errors.push({ index, reason: `unexpected_evidence_field:${key}` });
				}
			}
			if (!isSectionKey(evidence.section)) {
				errors.push({ index, reason: 'invalid_evidence_section' });
			}
			const quote = typeof evidence.quote === 'string' ? collapse(evidence.quote) : '';
			if (quote.length === 0 || quote.length > READING_P8_LIMITS.quoteMax) {
				errors.push({ index, reason: 'invalid_evidence_quote' });
			}
			if (isSectionKey(evidence.section) && isSectionKey(item.answerSection)) {
				if (evidence.section !== item.answerSection) {
					errors.push({ index, reason: 'evidence_section_mismatch' });
				}
				const sectionText = byKey.get(evidence.section) ?? '';
				if (
					quote.length > 0 &&
					!normalizeEvidenceText(sectionText).includes(normalizeEvidenceText(quote))
				) {
					errors.push({ index, reason: 'evidence_not_literal' });
				}
			}
		}
		if (isSectionKey(item.answerSection)) used.add(item.answerSection);
		const normalizedPrompt = normalizeEvidenceText(prompt);
		if (normalizedPrompt) {
			if (prompts.has(normalizedPrompt)) errors.push({ index, reason: 'duplicate_prompt' });
			prompts.add(normalizedPrompt);
		}
		if (
			prompt &&
			isSectionKey(item.answerSection) &&
			isRecord(evidence) &&
			isSectionKey(evidence.section) &&
			typeof evidence.quote === 'string' &&
			collapse(evidence.quote).length > 0
		) {
			questions.push({
				index,
				prompt,
				answerSection: item.answerSection,
				evidence: { section: evidence.section, quote: collapse(evidence.quote) }
			});
		}
	}
	if (list.length === READING_P8_LIMITS.questions) {
		for (const key of READING_P8_SECTION_KEYS) {
			if (!used.has(key)) errors.push({ index: null, reason: `section_unused:${key}` });
		}
	}
	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, questions };
}

export function buildReadingP8Prompt(
	template: string,
	input: { title: string; sections: readonly ReadingP8Section[] }
): string {
	const sections = input.sections
		.map((section) => `[${section.key}]\n${section.text}`)
		.join('\n\n');
	return template
		.replace(/\{\{title\}\}/g, () => input.title)
		.replace(/\{\{sections\}\}/g, () => sections);
}

/**
 * Fake determinista (`AI_MODE=fake`): 10 preguntas válidas construidas con
 * citas literales de las secciones (round-robin A,B,C,D) para dev/browser/tests.
 */
export function fakeReadingP8Output(input: {
	title: string;
	sections: readonly ReadingP8Section[];
}): { questions: Array<{ prompt: string; answerSection: ReadingP8SectionKey; evidence: { section: ReadingP8SectionKey; quote: string } }> } {
	const byKey = sectionByKey(input.sections);
	const quotes = new Map<ReadingP8SectionKey, string>();
	for (const key of READING_P8_SECTION_KEYS) {
		const text = byKey.get(key) ?? '';
		const sentence = text.split(/(?<=[.!?])\s+/)[0] ?? text;
		const quote = collapse(sentence).slice(0, READING_P8_LIMITS.quoteMax);
		quotes.set(key, quote || collapse(text).slice(0, READING_P8_LIMITS.quoteMax));
	}
	const questions = Array.from({ length: READING_P8_LIMITS.questions }, (_, i) => {
		const section: ReadingP8SectionKey =
			READING_P8_SECTION_KEYS[i % READING_P8_SECTION_KEYS.length] ?? 'A';
		const quote = quotes.get(section) ?? '';
		return {
			prompt: `Detail ${i + 1}: Which section contains this information?`,
			answerSection: section,
			evidence: { section, quote }
		};
	});
	return { questions };
}
