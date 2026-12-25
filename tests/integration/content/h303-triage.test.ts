/**
 * H-303 · Triage determinista `triage-v1` (sin BD; reglas 1–6, Gherkin
 * `primer-encuentro.md` §4.1/§10, docs-v0.8.47).
 *
 * Datos C-11 y PHaVE leídos en runtime; no se copian definiciones, ítems ni
 * claves. Regla 1/2 solo núcleo `list`/PHaVE/C-07 (las filas runtime no
 * cuentan; el servicio las filtra con `origin='list'`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	OVERLOAD_HIGH_VALUE_PER_CHAPTER,
	TRIAGE_REASONS,
	TRIAGE_RULES_VERSION,
	computeTriage,
	type TriageContext
} from '../../../src/lib/server/modules/content/domain/capture-triage';
import type { ReferenceData } from '../../../src/lib/server/modules/content/domain/captures';
import { createReferenceSource } from '../../../src/lib/server/modules/content/infrastructure/reference-source';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REFERENCE_DIR = path.join(REPO_ROOT, 'content', 'reference');
const CONTENT_DIR = path.join(REPO_ROOT, 'content');
const PHAVE_JSON = path.join(REPO_ROOT, 'docs', 'referencias', 'phave', 'phave-list-2014.json');

async function loadBase(): Promise<{
	reference: ReferenceData;
	frames: TriageContext['frames'];
	phaveVerbs: string[];
}> {
	const source = createReferenceSource({ referenceDir: REFERENCE_DIR, contentDir: CONTENT_DIR });
	const loaded = await source.load();
	const phave = JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as {
		verbs: Array<{ verb: string }>;
	};
	return {
		reference: loaded.reference,
		frames: loaded.frames,
		phaveVerbs: phave.verbs.map((entry) => entry.verb)
	};
}

function ctx(
	base: { reference: ReferenceData; frames: TriageContext['frames']; phaveVerbs: string[] },
	options: { c1Plus?: boolean; coreEntries?: TriageContext['coreEntries']; phaveVerbs?: string[] } = {}
): TriageContext {
	return {
		reference: base.reference,
		phaveVerbs: options.phaveVerbs ?? base.phaveVerbs,
		coreEntries: options.coreEntries ?? [],
		frames: base.frames,
		c1Plus: options.c1Plus ?? false
	};
}

function hasGloss(reference: ReferenceData, word: string): boolean {
	const entry = reference.glosses[word];
	return Boolean(entry && (['n', 'v', 'a', 'r'] as const).some((key) => entry[key]?.trim()));
}

function findWord(
	reference: ReferenceData,
	predicate: (word: string, zipf: number | undefined, hasGloss: boolean) => boolean
): string {
	const words = Object.keys(reference.zipf).sort();
	for (const word of words) {
		if (!/^[a-z]{3,}$/.test(word)) continue;
		if (predicate(word, reference.zipf[word], hasGloss(reference, word))) return word;
	}
	throw new Error('no word found for test');
}

describe('H-303 · constantes de triage-v1', () => {
	it('versión, razones y umbral RN-14', () => {
		expect(TRIAGE_RULES_VERSION).toBe('triage-v1');
		expect([...TRIAGE_REASONS]).toEqual([
			'core_list',
			'useful_chunk',
			'common_exam',
			'less_common',
			'book_specific',
			'rare_word'
		]);
		expect(OVERLOAD_HIGH_VALUE_PER_CHAPTER).toBe(15);
	});
});

describe('H-303 · reglas 1–6 de triage (orden y motivos)', () => {
	it('regla 1 · núcleo: verbo PHaVE o lexical_items origin=list → high_value/core_list', async () => {
		const base = await loadBase();
		const phave = computeTriage(
			{ selection: 'give up', sentence: 'She decided to give up.', proposedChunk: null, chunkAccepted: false },
			ctx(base)
		);
		expect(phave).toMatchObject({
			triageSuggested: 'high_value',
			reason: 'core_list',
			rulesVersion: 'triage-v1'
		});
		const core = computeTriage(
			{ selection: 'zibble', sentence: null, proposedChunk: null, chunkAccepted: false },
			ctx(base, { coreEntries: [{ lemma: 'zibble', kind: 'word' }] })
		);
		expect(core).toMatchObject({ triageSuggested: 'high_value', reason: 'core_list' });
	});

	it('regla 2 · chunk frecuente (multi-palabra con propuesta): Zipf de contenido, PHaVE, C-07 o lexical_items list', async () => {
		const base = await loadBase();
		// (3) todas las palabras de contenido con Zipf ≥3,5 (odds 4,28; favour 4,31).
		const byZipf = computeTriage(
			{
				selection: 'the odds',
				sentence: 'may the odds be ever in your favour',
				proposedChunk: "the odds are in someone's favour",
				chunkAccepted: false
			},
			ctx(base)
		);
		expect(byZipf).toMatchObject({ triageSuggested: 'high_value', reason: 'useful_chunk' });
		expect(byZipf.frameCapture).toBe(false);

		// (2) el chunk coincide con una entrada de núcleo origin=list (no la selección).
		const byCore = computeTriage(
			{
				selection: "in someone's favour",
				sentence: 'may the odds be ever in your favour',
				proposedChunk: "the odds are in someone's favour",
				chunkAccepted: false
			},
			ctx(base, {
				coreEntries: [{ lemma: "the odds are in someone's favour", kind: 'chunk' }]
			})
		);
		expect(byCore).toMatchObject({ triageSuggested: 'high_value', reason: 'useful_chunk' });

		// (1) el chunk contiene un verbo PHaVE del núcleo (aunque la selección no lo sea).
		const byPhave = computeTriage(
			{
				selection: 'to go',
				sentence: 'we decided to go on',
				proposedChunk: 'go on',
				chunkAccepted: false
			},
			ctx(base, { phaveVerbs: ['go on'] })
		);
		expect(byPhave).toMatchObject({ triageSuggested: 'high_value', reason: 'useful_chunk' });

		// (1) el chunk contiene un marco C-07 detectado en la frase (y frameCapture).
		const syntheticFrame = {
			id: 'fr-test',
			function: 'test',
			pattern: /zibble frame/gi
		};
		const byFrame = computeTriage(
			{
				selection: 'zibble frame',
				sentence: 'She said zibble frame and left.',
				proposedChunk: 'zibble frame',
				chunkAccepted: false
			},
			{ ...ctx(base), frames: [...base.frames, syntheticFrame] }
		);
		expect(byFrame).toMatchObject({ triageSuggested: 'high_value', reason: 'useful_chunk' });
		expect(byFrame.frameCapture).toBe(true);
	});

	it('regla 2 no aplica sin propuesta válida ni a selección de una palabra; multi-palabra usa el Zipf mínimo', async () => {
		const base = await loadBase();
		// Single-word "odds" con propuesta: regla 2 no aplica (solo multi-palabra) → regla 3 common_exam.
		const single = computeTriage(
			{
				selection: 'odds',
				sentence: 'may the odds be ever in your favour',
				proposedChunk: "the odds are in someone's favour",
				chunkAccepted: false
			},
			ctx(base)
		);
		expect(single).toMatchObject({ triageSuggested: 'high_value', reason: 'common_exam' });

		// "a bit": con propuesta (chunk frecuente por "bit" 5,37) → useful_chunk; sin propuesta → regla 3.
		const withProposal = computeTriage(
			{
				selection: 'a bit',
				sentence: 'It was a bit cold.',
				proposedChunk: 'a bit',
				chunkAccepted: false
			},
			ctx(base)
		);
		expect(withProposal).toMatchObject({ triageSuggested: 'high_value', reason: 'useful_chunk' });
		const withoutProposal = computeTriage(
			{ selection: 'a bit', sentence: 'It was a bit cold.', proposedChunk: null, chunkAccepted: false },
			ctx(base)
		);
		expect(withoutProposal).toMatchObject({ triageSuggested: 'high_value', reason: 'common_exam' });

		// Propuesta no frecuente (palabra sin dato): no aplica regla 2 → regla 5 (sin diccionario) book_only.
		const notFrequent = computeTriage(
			{
				selection: 'the zibble',
				sentence: 'the zibble is here',
				proposedChunk: 'the zibble is here',
				chunkAccepted: false
			},
			ctx(base)
		);
		expect(notFrequent).toMatchObject({
			triageSuggested: 'book_only',
			reason: 'book_specific'
		});
	});

	it('regla 3 · Zipf del lema ≥3,5 → high_value/common_exam (C-11, no la flexión)', async () => {
		const base = await loadBase();
		for (const selection of ['reluctant', 'Reluctant', 'hesitated', 'children']) {
			const result = computeTriage(
				{ selection, sentence: null, proposedChunk: null, chunkAccepted: false },
				ctx(base)
			);
			expect(result, selection).toMatchObject({
				triageSuggested: 'high_value',
				reason: 'common_exam'
			});
			expect(result.frameCapture, selection).toBe(false);
		}
	});

	it('regla 4 · Zipf 2,5–3,5: high_value si C1+ (Reading ≥180) y low_frequency si no; motivo less_common', async () => {
		const base = await loadBase();
		const phaveSet = new Set(base.phaveVerbs);
		const word = findWord(base.reference, (candidate, zipf, gloss) => {
			if (phaveSet.has(candidate) || !gloss) return false;
			if (zipf === undefined || zipf < 2.5 || zipf >= 3.5) return false;
			const entry = base.reference.glosses[candidate];
			return Boolean(entry && Object.keys(entry).length > 0);
		});
		const c1 = computeTriage(
			{ selection: word, sentence: null, proposedChunk: null, chunkAccepted: false },
			ctx(base, { c1Plus: true })
		);
		expect(c1).toMatchObject({ triageSuggested: 'high_value', reason: 'less_common' });
		const noC1 = computeTriage(
			{ selection: word, sentence: null, proposedChunk: null, chunkAccepted: false },
			ctx(base, { c1Plus: false })
		);
		expect(noC1).toMatchObject({ triageSuggested: 'low_frequency', reason: 'less_common' });
	});

	it('regla 5 · sin dato/raro + mayúscula o fuera del diccionario → book_only/book_specific', async () => {
		const base = await loadBase();
		for (const selection of ['Tesserae', 'qah303zzz', 'tesserae']) {
			const result = computeTriage(
				{ selection, sentence: null, proposedChunk: null, chunkAccepted: false },
				ctx(base)
			);
			expect(result, selection).toMatchObject({
				triageSuggested: 'book_only',
				reason: 'book_specific'
			});
		}
		// Palabra con glosa y Zipf <2,5 pero en minúscula y en diccionario → regla 6, no book_only.
		const rareInDictionary = findWord(base.reference, (candidate, zipf, gloss) => {
			if (!gloss || zipf === undefined || zipf >= 2.5) return false;
			if (base.phaveVerbs.includes(candidate)) return false;
			const entry = base.reference.glosses[candidate];
			return Boolean(entry && Object.keys(entry).length > 0);
		});
		const rare = computeTriage(
			{ selection: rareInDictionary, sentence: null, proposedChunk: null, chunkAccepted: false },
			ctx(base)
		);
		expect(rare).toMatchObject({ triageSuggested: 'low_frequency', reason: 'rare_word' });
		// La misma palabra en mayúscula → book_only/book_specific.
		const rareCapitalized = computeTriage(
			{
				selection: rareInDictionary[0]!.toUpperCase() + rareInDictionary.slice(1),
				sentence: null,
				proposedChunk: null,
				chunkAccepted: false
			},
			ctx(base)
		);
		expect(rareCapitalized).toMatchObject({
			triageSuggested: 'book_only',
			reason: 'book_specific'
		});
	});

	it('regla 6 · palabra con glosa y sin dato Zipf en minúscula → low_frequency/rare_word', () => {
		// Referencia sintética: hay glosa (diccionario) pero no Zipf; minúscula → regla 6.
		const synthetic: ReferenceData = {
			zipf: {},
			glosses: { zibble: { n: 'a made-up noun for the rule test' } }
		};
		const result = computeTriage(
			{ selection: 'zibble', sentence: null, proposedChunk: null, chunkAccepted: false },
			{ reference: synthetic, phaveVerbs: [], coreEntries: [], frames: [], c1Plus: false }
		);
		expect(result).toMatchObject({ triageSuggested: 'low_frequency', reason: 'rare_word' });
		// Misma palabra en mayúscula: regla 5 (book_only/book_specific).
		const upper = computeTriage(
			{ selection: 'Zibble', sentence: null, proposedChunk: null, chunkAccepted: false },
			{ reference: synthetic, phaveVerbs: [], coreEntries: [], frames: [], c1Plus: false }
		);
		expect(upper).toMatchObject({ triageSuggested: 'book_only', reason: 'book_specific' });
	});

	it('frameCapture: selección o chunk aceptado =/contiene marco C-07 detectado; palabra suelta dentro no', async () => {
		const base = await loadBase();
		const frames = [
			...base.frames,
			{ id: 'fr-test', function: 'test', pattern: /on the other hand/gi }
		];
		const selection = 'on the other hand';
		const sentence = 'On the other hand, the plan was cheaper.';
		const context = { ...ctx(base), frames };
		const selected = computeTriage(
			{ selection, sentence, proposedChunk: null, chunkAccepted: false },
			context
		);
		expect(selected.frameCapture).toBe(true);
		const single = computeTriage(
			{ selection: 'hand', sentence, proposedChunk: null, chunkAccepted: false },
			context
		);
		expect(single.frameCapture).toBe(false);
		const acceptedChunk = computeTriage(
			{
				selection: 'the other',
				sentence,
				proposedChunk: selection,
				chunkAccepted: true
			},
			context
		);
		expect(acceptedChunk.frameCapture).toBe(true);
	});
});
