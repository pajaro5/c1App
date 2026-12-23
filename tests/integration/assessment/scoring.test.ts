/**
 * H-106 · Scoring de la evaluación inicial bloque 1 (CU-02c, RN-43).
 *
 * Casos del Gherkin (docs/backlog-mvp.md H-106) con definiciones SINTÉTICAS:
 * el banco real vive en content/placement/*.yaml y no se copia aquí (Pablo es
 * estudiante). Los tests de integración/e2e de QA leen el YAML en runtime.
 */
import { describe, expect, it } from 'vitest';
import {
	FALSE_ALARM_THRESHOLD,
	PHAVE_BAND_PASS_RATIO,
	PHAVE_LAST_BAND,
	VOCAB_RANGE_MARGIN,
	VOCAB_RANGE_MARGIN_UNRELIABLE,
	initialPhaveBand,
	scorePhave,
	scoreVocabulary,
	type PhaveScoringItem,
	type VocabularyTestDefinition
} from '../../../src/lib/server/modules/assessment/domain/scoring';
import {
	computeNextStep,
	computeOverallStatus,
	currentBlockOf,
	seededShuffle
} from '../../../src/lib/server/modules/assessment/domain/placement';

const BAND_SIZES = [2000, 1000, 1000, 1000, 2000, 3000];

/** Banco sintético con la misma forma que el validado: 6 bandas × 10 reales + 20 pseudo. */
function syntheticTest(): VocabularyTestDefinition {
	return {
		bands: BAND_SIZES.map((size, bandIndex) => ({
			id: `B${bandIndex + 1}`,
			size,
			words: Array.from({ length: 10 }, (_, i) => `real-${bandIndex + 1}-${i + 1}`)
		})),
		pseudowords: Array.from({ length: 20 }, (_, i) => `pseudo-${i + 1}`)
	};
}

function allRealWords(test: VocabularyTestDefinition): string[] {
	return test.bands.flatMap((band) => [...band.words]);
}

describe('H-106 · scoreVocabulary (RN-43)', () => {
	it('5/20 pseudopalabras marcadas: f=0,25 es fiable (no supera 0,25), corrige a la baja y da rango ±15 %', () => {
		const test = syntheticTest();
		const pseudo = test.pseudowords.slice(0, 5);
		// 6 de 10 reales por banda (36 de 60): sin corrección sería 6 000.
		const real = test.bands.flatMap((band) => band.words.slice(0, 6));
		const score = scoreVocabulary(test, [...real, ...pseudo]);

		expect(FALSE_ALARM_THRESHOLD).toBe(0.25);
		expect(score.f).toBeCloseTo(0.25, 10);
		expect(score.unreliable).toBe(false);
		for (const band of score.bands) {
			expect(band.h).toBeCloseTo(0.6, 10);
			expect(band.p).toBeCloseTo((0.6 - 0.25) / 0.75, 10);
		}
		expect(score.estimatedSize).toBe(Math.round(((0.6 - 0.25) / 0.75) * 10000));
		expect(score.estimatedSize).toBeLessThan(6000);
		expect(score.range.lo).toBe(Math.round(score.estimatedSize * (1 - VOCAB_RANGE_MARGIN)));
		expect(score.range.hi).toBe(Math.round(score.estimatedSize * (1 + VOCAB_RANGE_MARGIN)));
		expect(score.range.lo).toBeLessThan(score.estimatedSize);
		expect(score.range.hi).toBeGreaterThan(score.estimatedSize);
	});

	it('6/20 pseudopalabras (f=0,30): estimación poco fiable y rango ±30 %', () => {
		const test = syntheticTest();
		const pseudo = test.pseudowords.slice(0, 6);
		const real = test.bands.flatMap((band) => band.words.slice(0, 6));
		const score = scoreVocabulary(test, [...real, ...pseudo]);

		expect(score.f).toBeCloseTo(0.3, 10);
		expect(score.unreliable).toBe(true);
		const p = (0.6 - 0.3) / 0.7;
		expect(score.estimatedSize).toBe(Math.round(p * 10000));
		expect(score.range.lo).toBe(Math.round(score.estimatedSize * (1 - VOCAB_RANGE_MARGIN_UNRELIABLE)));
		expect(score.range.hi).toBe(Math.min(10000, Math.round(score.estimatedSize * (1 + VOCAB_RANGE_MARGIN_UNRELIABLE))));

		// Mismo número de reales que el caso de 5/20: el rango ampliado es más ancho.
		const reliableScore = scoreVocabulary(test, [...real, ...test.pseudowords.slice(0, 5)]);
		expect(score.range.hi - score.range.lo).toBeGreaterThan(
			reliableScore.range.hi - reliableScore.range.lo
		);
	});

	it('una banda con 8/10 reales y f=0,10: p=(0,8−0,1)/(1−0,1)≈0,78', () => {
		const test: VocabularyTestDefinition = {
			bands: [{ id: 'B1', size: 1000, words: Array.from({ length: 10 }, (_, i) => `w-${i + 1}`) }],
			pseudowords: Array.from({ length: 20 }, (_, i) => `p-${i + 1}`)
		};
		const known = [
			...test.bands[0]!.words.slice(0, 8),
			...test.pseudowords.slice(0, 2)
		];
		const score = scoreVocabulary(test, known);

		expect(score.f).toBeCloseTo(0.1, 10);
		expect(score.bands[0]!.h).toBeCloseTo(0.8, 10);
		expect(score.bands[0]!.p).toBeCloseTo((0.8 - 0.1) / (1 - 0.1), 10);
		expect(score.bands[0]!.p).toBeCloseTo(0.78, 2);
		expect(score.estimatedSize).toBe(Math.round(((0.8 - 0.1) / 0.9) * 1000));
		expect(score.unreliable).toBe(false);
	});

	it('recorta p a [0,1]: con más pseudopalabras que reales la corrección es 0; con todo conocido es 1', () => {
		const test = syntheticTest();
		const allReal = allRealWords(test);

		const floor = scoreVocabulary(test, test.pseudowords); // 20/20 pseudo, 0 reales
		expect(floor.f).toBe(1);
		expect(floor.unreliable).toBe(true);
		expect(floor.bands.every((band) => band.p === 0)).toBe(true);
		expect(floor.estimatedSize).toBe(0);
		expect(floor.range).toEqual({ lo: 0, hi: 0 });

		const ceiling = scoreVocabulary(test, [...allReal]); // 0 pseudo, 60 reales
		expect(ceiling.f).toBe(0);
		expect(ceiling.unreliable).toBe(false);
		expect(ceiling.bands.every((band) => band.p === 1)).toBe(true);
		expect(ceiling.estimatedSize).toBe(10000);
		expect(ceiling.range).toEqual({ lo: 8500, hi: 10000 });

		// Un caso intermedio con h < f: p se recorta a 0, no negativo.
		const mixed = scoreVocabulary(test, [...test.pseudowords, ...test.bands[0]!.words]);
		const bandWithFew = mixed.bands[0]!;
		expect(bandWithFew.p).toBe(0);
		expect(mixed.estimatedSize).toBeGreaterThanOrEqual(0);
	});

	it('las palabras que no están en el banco se ignoran y las no marcadas cuentan como "No"', () => {
		const test = syntheticTest();
		const withUnknown = scoreVocabulary(test, ['not-in-bank', 'also-not-in-bank']);
		expect(withUnknown.f).toBe(0);
		expect(withUnknown.estimatedSize).toBe(0);

		const partial = scoreVocabulary(test, [test.bands[0]!.words[0]!, test.bands[0]!.words[1]!]);
		expect(partial.bands[0]!.h).toBeCloseTo(0.2, 10);
		expect(partial.bands[1]!.h).toBe(0);
	});
});

describe('H-106 · scorePhave e initialPhaveBand', () => {
	const items: PhaveScoringItem[] = [
		...Array.from({ length: 10 }, (_, i) => ({ id: `A-${i + 1}`, band: 1, correctIndex: i % 4 })),
		...Array.from({ length: 10 }, (_, i) => ({ id: `B-${i + 1}`, band: 2, correctIndex: (i + 1) % 4 }))
	];

	/** Respuestas: las `correct` primeras de cada banda aciertan; el resto fallan. */
	function answers(correctBand1: number, correctBand2: number): Record<string, number> {
		const result: Record<string, number> = {};
		for (const item of items) {
			const limit = item.band === 1 ? correctBand1 : correctBand2;
			const position = Number(item.id.slice(2)) - 1;
			result[item.id] = position < limit ? item.correctIndex : (item.correctIndex + 1) % 4;
		}
		return result;
	}

	it('banda 1 con 9/10 y banda 2 con 4/10 ⇒ banda inicial 2 y 13 reconocidas', () => {
		const score = scorePhave(items, answers(9, 4));
		expect(score.bands).toEqual([
			{ band: 1, known: 9, total: 10 },
			{ band: 2, known: 4, total: 10 }
		]);
		expect(score.recognizedIds).toHaveLength(13);
		expect(score.recognizedIds).toContain('A-1');
		expect(score.recognizedIds).not.toContain('A-10');
		expect(score.correctCount).toBe(13);
		expect(score.initialBand).toBe(2);
	});

	it('initialPhaveBand: primera banda con <8/10; si todas las evaluadas pasan, la siguiente (tope 6)', () => {
		expect(initialPhaveBand([{ band: 1, known: 9, total: 10 }, { band: 2, known: 4, total: 10 }])).toBe(2);
		expect(initialPhaveBand([{ band: 1, known: 8, total: 10 }, { band: 2, known: 8, total: 10 }])).toBe(3);
		expect(initialPhaveBand([{ band: 1, known: 7, total: 10 }, { band: 2, known: 10, total: 10 }])).toBe(1);
		expect(initialPhaveBand([{ band: 1, known: 10, total: 10 }])).toBe(2);
		expect(
			initialPhaveBand(
				Array.from({ length: 6 }, (_, i) => ({ band: i + 1, known: 10, total: 10 }))
			)
		).toBe(PHAVE_LAST_BAND);
		expect(initialPhaveBand([])).toBe(1);
		expect(PHAVE_BAND_PASS_RATIO).toBe(0.8);
	});

	it('sin respuesta o respuesta fuera de rango cuenta como no reconocida; ids extra se ignoran', () => {
		const partial: Record<string, number> = {};
		// solo A-1 correcta; A-2 ausente; el resto con índice inválido o incorrecto
		partial['A-1'] = items[0]!.correctIndex;
		partial['A-2'] = 99;
		partial['extra'] = 0;
		const score = scorePhave(items, partial);
		expect(score.recognizedIds).toEqual(['A-1']);
		expect(score.bands[0]).toEqual({ band: 1, known: 1, total: 10 });
		expect(score.bands[1]).toEqual({ band: 2, known: 0, total: 10 });
		expect(score.initialBand).toBe(1);
	});

	it('un acierto en la opción correcta (0-based) es reconocida y no importa el orden de las bandas', () => {
		const unordered: PhaveScoringItem[] = [
			{ id: 'X-2', band: 2, correctIndex: 3 },
			{ id: 'X-1', band: 1, correctIndex: 0 }
		];
		const score = scorePhave(unordered, { 'X-1': 0, 'X-2': 2 });
		expect(score.bands).toEqual([
			{ band: 1, known: 1, total: 1 },
			{ band: 2, known: 0, total: 1 }
		]);
		expect(score.recognizedIds).toEqual(['X-1']);
		expect(score.initialBand).toBe(2);
	});
});

describe('H-104 · estado de la evaluación inicial', () => {
	const steps = {
		profileComplete: false,
		vocabularyDone: false,
		phaveDone: false,
		stage1Done: false,
		block1Completed: false
	};

	it('nextStep: profile → vocab → stage1 → result', () => {
		expect(computeNextStep(steps)).toBe('profile');
		expect(computeNextStep({ ...steps, profileComplete: true })).toBe('vocab');
		expect(
			computeNextStep({ ...steps, profileComplete: true, vocabularyDone: true, phaveDone: false })
		).toBe('vocab');
		// Tras H-106, la etapa 1 sigue pendiente.
		expect(
			computeNextStep({ ...steps, profileComplete: true, vocabularyDone: true, phaveDone: true })
		).toBe('stage1');
		// Tras H-107 (etapa 1 hecha) el CTA es el resultado provisional.
		expect(
			computeNextStep({
				...steps,
				profileComplete: true,
				vocabularyDone: true,
				phaveDone: true,
				stage1Done: true
			})
		).toBe('result');
		expect(
			computeNextStep({
				...steps,
				profileComplete: true,
				vocabularyDone: true,
				phaveDone: true,
				stage1Done: true,
				block1Completed: true
			})
		).toBe('result');
	});

	it('status: not_started → in_progress; completed solo con los 3 bloques', () => {
		expect(
			computeOverallStatus({ hasSession: false, profileComplete: false, anyResult: false, allBlocksCompleted: false })
		).toBe('not_started');
		expect(
			computeOverallStatus({ hasSession: false, profileComplete: true, anyResult: false, allBlocksCompleted: false })
		).toBe('in_progress');
		expect(
			computeOverallStatus({ hasSession: true, profileComplete: true, anyResult: false, allBlocksCompleted: false })
		).toBe('in_progress');
		// Bloque 1 completado pero bloques 2–3 pendientes: la evaluación sigue en curso.
		expect(
			computeOverallStatus({ hasSession: true, profileComplete: true, anyResult: true, allBlocksCompleted: false })
		).toBe('in_progress');
		expect(
			computeOverallStatus({ hasSession: true, profileComplete: true, anyResult: true, allBlocksCompleted: true })
		).toBe('completed');
	});

	it('currentBlock: primer bloque no completado', () => {
		expect(
			currentBlockOf([
				{ block: 1, status: 'in_progress' },
				{ block: 2, status: 'not_started' },
				{ block: 3, status: 'not_started' }
			])
		).toBe(1);
		expect(
			currentBlockOf([
				{ block: 1, status: 'completed' },
				{ block: 2, status: 'in_progress' },
				{ block: 3, status: 'not_started' }
			])
		).toBe(2);
		expect(
			currentBlockOf([
				{ block: 1, status: 'completed' },
				{ block: 2, status: 'completed' },
				{ block: 3, status: 'completed' }
			])
		).toBe(3);
	});
});

describe('H-106 · orden determinista de palabras', () => {
	it('mismo seed ⇒ mismo orden; distinto seed ⇒ orden distinto; no pierde ítems', () => {
		const test = syntheticTest();
		const words = [...test.bands.flatMap((band) => [...band.words]), ...test.pseudowords];
		const a = seededShuffle(words, 'learner-a:release:vocab-v1');
		const b = seededShuffle(words, 'learner-a:release:vocab-v1');
		const c = seededShuffle(words, 'learner-b:release:vocab-v1');
		expect(a).toEqual(b);
		expect(a).not.toEqual(c);
		expect(new Set(a).size).toBe(80);
		expect(a.slice().sort()).toEqual(words.slice().sort());
		// reales y pseudopalabras quedan mezclados (no 60 reales seguidos de 20 pseudo)
		const pseudos = new Set(test.pseudowords);
		const firstPseudoIndex = a.findIndex((word) => pseudos.has(word));
		expect(firstPseudoIndex).toBeGreaterThan(-1);
		expect(firstPseudoIndex).toBeLessThan(40);
	});
});
