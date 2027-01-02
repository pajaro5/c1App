/**
 * Puntos 51/55 · dominio puro de `meaning-check-v1`, prompt, POS y defaults.
 * Sin BD/IA: la salida del LLM se simula con objetos; el fake es determinista.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	MEANING_CHECK_VERSION,
	buildMeaningCheckRequest,
	defaultMeaningReview,
	fakeMeaningCheckOutput,
	legacyMeaningReview,
	parseMeaningCheckFakeProfile,
	redactMeaningPii,
	validateMeaningCheckOutput,
	type MeaningCandidate,
	type MeaningCheckPromptContent
} from '../../../src/lib/server/modules/content/domain/meaning-check';
import { inferWordClass } from '../../../src/lib/server/modules/content/domain/captures';
import {
	validateMeaningCheckContent,
	validateMeaningCheckPrompt
} from '../../../src/lib/server/modules/content/infrastructure/meaning-check-content';
import type { ReferenceData } from '../../../src/lib/server/modules/content/domain/captures';
import { createReferenceSource } from '../../../src/lib/server/modules/content/infrastructure/reference-source';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PROMPT_FILE = path.join(REPO_ROOT, 'content', 'prompts', 'meaning-check-v1.md');

function candidate(
	gloss: string,
	pos: string | null,
	options: { senseId?: string | null; source?: 'phave' | 'wordnet'; canonical?: boolean } = {}
): MeaningCandidate {
	return {
		senseId: options.senseId ?? null,
		gloss,
		pos,
		source: options.source ?? 'wordnet',
		canonical: options.canonical ?? false
	};
}

const TWO = [
	candidate('go upward with gradual or continuous progress', 'verb', { senseId: 'sense-verb' }),
	candidate('increase in value or amount', 'verb', { senseId: 'sense-verb-2' })
];

const promptContent = (): MeaningCheckPromptContent => {
	const raw = fs.readFileSync(PROMPT_FILE, 'utf8');
	const validated = validateMeaningCheckPrompt(raw, 'content/prompts/meaning-check-v1.md');
	if (!validated.prompt) throw new Error(JSON.stringify(validated.errors));
	return validated.prompt;
};

const TASK = {
	word: 'climb',
	sentence: 'They climb the hill every morning.',
	pos: 'verb',
	selected: { senseId: 'sense-verb', gloss: 'go upward with gradual or continuous progress' },
	candidates: TWO
};

describe('Punto 51 · prompt meaning-check-v1', () => {
	it('se valida, declara versión/schema y produce hash de versión', () => {
		const raw = fs.readFileSync(PROMPT_FILE, 'utf8');
		const result = validateMeaningCheckPrompt(raw, 'content/prompts/meaning-check-v1.md');
		expect(result.errors).toEqual([]);
		expect(result.prompt?.version).toBe(MEANING_CHECK_VERSION);
		expect(result.prompt?.outputSchema).toBe('meaning-check-v1');
		expect(result.prompt?.promptVersion).toMatch(/^meaning-check@v1\+[0-9a-f]{8}$/);
		const content = validateMeaningCheckContent({
			contentDir: path.join(REPO_ROOT, 'content')
		});
		expect(content.errors).toEqual([]);
		expect(content.filesChecked).toHaveLength(1);
	});

	it('rechaza frontmatter/reglas ausentes', () => {
		const raw = fs.readFileSync(PROMPT_FILE, 'utf8');
		const withoutCorrect = raw.replace(/correct/gi, 'answer');
		const result = validateMeaningCheckPrompt(withoutCorrect, 'x.md');
		expect(result.prompt).toBeNull();
		expect(result.errors.some((error) => error.message.includes('correct'))).toBe(true);
	});
});

describe('Punto 51 · validación de salida', () => {
	it('acepta acierto aunque hint/why/correct vengan vacíos', () => {
		const result = validateMeaningCheckOutput(
			{ fits: true, hint: null, why: null, correct: null },
			{ candidates: TWO, selected: TASK.selected, sentence: TASK.sentence }
		);
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.output.correct?.senseId).toBe('sense-verb');
	});

	it('acepta fallo con why y correct real de la misma POS y distinto', () => {
		const result = validateMeaningCheckOutput(
			{
				fits: false,
				hint: 'Look at the object after the verb.',
				why: 'Another verb meaning fits better here.',
				correct: { senseId: 'sense-verb-2', gloss: 'increase in value or amount' }
			},
			{ candidates: TWO, selected: TASK.selected, sentence: TASK.sentence }
		);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.output.fits).toBe(false);
			expect(result.output.correct).toEqual({
				senseId: 'sense-verb-2',
				gloss: 'increase in value or amount',
				pos: 'verb'
			});
		}
	});

	it('rechaza correct ausente si hay >2 candidatos (no inventa; sin fallback)', () => {
		const three = [
			...TWO,
			candidate('a steep rise', 'verb', { senseId: 'sense-verb-2' })
		];
		const result = validateMeaningCheckOutput(
			{ fits: false, hint: 'Try another.', why: 'Not this one.' },
			{ candidates: three, selected: TASK.selected, sentence: TASK.sentence }
		);
		expect(result.ok).toBe(false);
	});

	it('solo hace fallback determinista con exactamente 2 candidatos', () => {
		const result = validateMeaningCheckOutput(
			{ fits: false, hint: 'Try the other one.', why: 'Not this one.' },
			{ candidates: TWO, selected: TASK.selected, sentence: TASK.sentence }
		);
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.output.correct?.senseId).toBe('sense-verb-2');
	});

	it('rechaza correct igual al elegido, de otra POS, inexistente o con campos extra', () => {
		const base = { fits: false, hint: 'h', why: 'w' };
		const { candidates, selected } = { candidates: TWO, selected: TASK.selected };
		const noun = candidate('an upward slope or grade', 'noun', { senseId: 'sense-noun' });
		const mixed = [TWO[0], TWO[1], noun];
		expect(
			validateMeaningCheckOutput(
				{ ...base, correct: { senseId: 'sense-verb', gloss: TASK.selected.gloss } },
				{ candidates, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		// Candidato de otra POS (noun) para una selección verb: no vale como correct.
		expect(
			validateMeaningCheckOutput(
				{ ...base, correct: { senseId: 'sense-noun', gloss: 'an upward slope or grade' } },
				{ candidates: mixed, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		expect(
			validateMeaningCheckOutput(
				{ ...base, correct: { senseId: 'no-existe', gloss: 'x' } },
				{ candidates: mixed, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		const invalidExtra = validateMeaningCheckOutput(
			{ ...base, correct: { senseId: 'sense-noun', gloss: 'x' }, extra: 1 },
			{ candidates: mixed, selected, sentence: TASK.sentence }
		);
		expect(invalidExtra.ok).toBe(false);
	});

	it('rechaza why ausente, hint/why demasiado largos, PII y frase completa', () => {
		const selected = TASK.selected;
		expect(
			validateMeaningCheckOutput(
				{ fits: false, correct: { senseId: 'sense-noun', gloss: 'an upward slope or grade' } },
				{ candidates: TWO, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		expect(
			validateMeaningCheckOutput(
				{ fits: false, hint: 'x'.repeat(201), why: 'w', correct: { senseId: 'sense-noun' } },
				{ candidates: TWO, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		expect(
			validateMeaningCheckOutput(
				{ fits: false, hint: 'h', why: 'w', correct: { senseId: 'sense-noun' } },
				{ candidates: TWO, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		expect(
			validateMeaningCheckOutput(
				{
					fits: false,
					hint: 'Contact me at a@b.co',
					why: 'w',
					correct: { senseId: 'sense-noun' }
				},
				{ candidates: TWO, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
		expect(
			validateMeaningCheckOutput(
				{
					fits: false,
					hint: TASK.sentence,
					why: 'w',
					correct: { senseId: 'sense-noun' }
				},
				{ candidates: TWO, selected, sentence: TASK.sentence }
			).ok
		).toBe(false);
	});
});

describe('Punto 51 · request/fake/PII', () => {
	it('redacta email/teléfono y renderiza candidatos etiquetados', () => {
		const redacted = redactMeaningPii('Write to a@b.co or call +34 600 123 456.');
		expect(redacted.redacted).toBe(true);
		expect(redacted.text).not.toContain('a@b.co');
		expect(redacted.text).toContain('[email]');
		expect(redacted.text).toContain('[phone]');
		const request = buildMeaningCheckRequest(
			{ ...TASK, sentence: 'Write to a@b.co and climb the hill.' },
			promptContent()
		);
		expect(request.ok).toBe(true);
		if (request.ok) {
			expect(request.piiRedacted).toBe(true);
			expect(request.userPrompt).toContain('[email]');
			expect(request.userPrompt).toContain('class: verb');
			expect(request.systemPrompt).toContain('fits');
		}
	});

	it('fake default: acierta con el primer candidato y falla con el otro', () => {
		const fit = fakeMeaningCheckOutput(TASK, 'default');
		expect(fit).toMatchObject({ fits: true });
		const other = { ...TASK, selected: { senseId: 'sense-verb-2', gloss: TWO[1].gloss } };
		const notFit = fakeMeaningCheckOutput(other, 'default');
		expect(notFit).toMatchObject({ fits: false });
		const validated = validateMeaningCheckOutput(notFit, {
			candidates: TWO,
			selected: other.selected,
			sentence: TASK.sentence
		});
		expect(validated.ok).toBe(true);
		if (validated.ok) expect(validated.output.correct?.senseId).toBe('sense-verb');
	});

	it('perfiles fit/not_fit/invalid/error y parseo seguro', () => {
		expect(fakeMeaningCheckOutput(TASK, 'fit')).toMatchObject({ fits: true });
		expect(fakeMeaningCheckOutput(TASK, 'not_fit')).toMatchObject({ fits: false });
		expect(validateMeaningCheckOutput(fakeMeaningCheckOutput(TASK, 'invalid'), {
			candidates: TWO,
			selected: TASK.selected,
			sentence: TASK.sentence
		}).ok).toBe(false);
		expect(() => fakeMeaningCheckOutput(TASK, 'error')).toThrow();
		expect(parseMeaningCheckFakeProfile('NOT_FIT')).toBe('not_fit');
		expect(parseMeaningCheckFakeProfile('raro')).toBe('default');
	});
});

describe('Punto 55 · decisión por defecto y mapeo legacy', () => {
	it('Review por defecto; book_only y low_frequency+rare_word → skip', () => {
		expect(defaultMeaningReview({ triageSuggested: 'high_value', triageReason: 'core_list' })).toEqual({
			choice: 'review',
			reason: 'looked_up'
		});
		expect(
			defaultMeaningReview({ triageSuggested: 'low_frequency', triageReason: 'less_common' })
		).toEqual({ choice: 'review', reason: 'looked_up' });
		expect(
			defaultMeaningReview({ triageSuggested: 'low_frequency', triageReason: 'rare_word' })
		).toEqual({ choice: 'skip', reason: 'rare_word' });
		expect(
			defaultMeaningReview({ triageSuggested: 'book_only', triageReason: 'book_specific' })
		).toEqual({ choice: 'skip', reason: 'book_specific' });
	});

	it('mapea legacy low_frequency/book_only → skip y high_value → review', () => {
		expect(legacyMeaningReview('high_value')).toEqual({ choice: 'review', reason: 'looked_up' });
		expect(legacyMeaningReview('low_frequency')).toEqual({ choice: 'skip', reason: 'rare_word' });
		expect(legacyMeaningReview('book_only')).toEqual({ choice: 'skip', reason: 'book_specific' });
		expect(legacyMeaningReview(null)).toEqual({ choice: 'review', reason: 'looked_up' });
	});
});

describe('Punto 51 · POS por contexto (heurística determinista)', () => {
	it('infiere verbo/nombre/PHaVE y deja ambiguo sin señal', async () => {
		const source = createReferenceSource({
			referenceDir: path.join(REPO_ROOT, 'content', 'reference'),
			contentDir: path.join(REPO_ROOT, 'content')
		});
		const loaded = await source.load();
		const reference: ReferenceData = loaded.reference;
		const phave = new Set(['give up']);
		expect(inferWordClass('climb', 'They climb the hill.', reference, phave)).toBe('verb');
		expect(inferWordClass('climb', 'The climb was hard.', reference, phave)).toBe('noun');
		expect(inferWordClass('climb', null, reference, phave)).toBeNull();
		expect(inferWordClass('give up', 'Never give up.', reference, phave)).toBe('verb');
	});
});
