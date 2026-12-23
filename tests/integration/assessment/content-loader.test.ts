/**
 * H-106 · Carga en runtime de los bancos de placement (content/placement/*.yaml).
 *
 * Se leen los YAML reales en runtime, sin copiar ítems ni claves al test: solo
 * se comprueban forma y recuentos (60 reales en 6 bandas + 20 pseudopalabras;
 * 20 acepciones PHaVE: 10 de banda 1 y 10 de banda 2; 4 opciones; answer 0..3).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createYamlPlacementContentGateway } from '../../../src/lib/server/modules/assessment/infrastructure/placement-content-loader';

const contentDir = fileURLToPath(new URL('../../../content/placement', import.meta.url));

describe('H-106 · loader de content/placement', () => {
	it('vocabulario: 6 bandas × 10 palabras reales + 20 pseudopalabras, sin duplicados', async () => {
		const gateway = createYamlPlacementContentGateway({ contentDir });
		const vocab = await gateway.loadVocabulary();

		expect(vocab.version).toBeTruthy();
		expect(vocab.test.bands).toHaveLength(6);
		expect(vocab.test.bands.map((band) => band.size)).toEqual([2000, 1000, 1000, 1000, 2000, 3000]);
		expect(vocab.test.bands.every((band) => band.words.length === 10)).toBe(true);
		expect(vocab.test.pseudowords).toHaveLength(20);
		expect(vocab.allWords).toHaveLength(80);
		expect(new Set(vocab.allWords).size).toBe(80);
		// ni una palabra real se repite como pseudopalabra
		const realWords = new Set(vocab.test.bands.flatMap((band) => band.words));
		expect(vocab.test.pseudowords.some((word) => realWords.has(word))).toBe(false);
	});

	it('PHaVE: 20 acepciones (10 banda 1 y 10 banda 2), 4 opciones y answer 0..3', async () => {
		const gateway = createYamlPlacementContentGateway({ contentDir });
		const phave = await gateway.loadPhave();

		expect(phave.version).toBeTruthy();
		expect(phave.items).toHaveLength(20);
		expect(phave.items.filter((item) => item.band === 1)).toHaveLength(10);
		expect(phave.items.filter((item) => item.band === 2)).toHaveLength(10);
		expect(new Set(phave.items.map((item) => item.id)).size).toBe(20);
		expect(new Set(phave.items.map((item) => `${item.rank}:${item.sense}`)).size).toBe(20);
		for (const item of phave.items) {
			expect(item.options).toHaveLength(4);
			expect(new Set(item.options).size).toBe(4);
			expect(Number.isInteger(item.answer)).toBe(true);
			expect(item.answer).toBeGreaterThanOrEqual(0);
			expect(item.answer).toBeLessThanOrEqual(3);
			expect(item.context.length).toBeGreaterThan(0);
		}
	});

	it('dos cargas seguidas devuelven el mismo contenido (sin estado compartido)', async () => {
		const gateway = createYamlPlacementContentGateway({ contentDir });
		const [a, b] = await Promise.all([gateway.loadVocabulary(), gateway.loadVocabulary()]);
		expect(a).toEqual(b);
	});

	it('directorio inexistente: error de contenido, sin filtrar la ruta ni ítems', async () => {
		const gateway = createYamlPlacementContentGateway({ contentDir: `${contentDir}/__no_existe__` });
		await expect(gateway.loadVocabulary()).rejects.toThrow(
			'content/placement/vocab-yes-no.yaml: no se pudo leer el banco'
		);
	});
});

describe('H-107 · loader de la etapa 1 (routing-stage1 + exam-parts)', () => {
	it('12 ítems, umbral 8, Parts 1–5 con opciones/abiertas y claves válidas', async () => {
		const gateway = createYamlPlacementContentGateway({ contentDir });
		const stage1 = await gateway.loadStage1();

		expect(stage1.version).toBeTruthy();
		expect(stage1.routingThreshold).toBe(8);
		expect(stage1.part4Instructions.trim().length).toBeGreaterThan(0);
		expect(stage1.items).toHaveLength(12);
		expect(new Set(stage1.items.map((item) => item.id)).size).toBe(12);

		const perPart = new Map<number, number>();
		for (const item of stage1.items) {
			perPart.set(item.part, (perPart.get(item.part) ?? 0) + 1);
			expect(item.examPart).toBe(`RUE${item.part}`);
			expect(item.subskill.startsWith(`RUE${item.part}.`)).toBe(true);
			expect(item.difficulty).toBeGreaterThanOrEqual(1);
			expect(item.difficulty).toBeLessThanOrEqual(3);
			expect(item.prompt.trim().length).toBeGreaterThan(0);
			if (item.part === 1 || item.part === 5) {
				expect(item.options).toHaveLength(4);
				expect(new Set(item.options).size).toBe(4);
				expect(item.answerIndex).toBeGreaterThanOrEqual(0);
				expect(item.answerIndex).toBeLessThan(4);
				expect(item.acceptedAnswers).toBeUndefined();
			} else {
				expect(item.options).toBeUndefined();
				expect(item.answerIndex).toBeUndefined();
				expect(item.acceptedAnswers && item.acceptedAnswers.length > 0).toBe(true);
			}
			if (item.part === 4) {
				expect(item.acceptedAnswers && item.acceptedAnswers.length >= 2).toBe(true);
			}
			if (item.part === 5) {
				expect(item.passageId).toBeTruthy();
				expect(stage1.passages[item.passageId!]).toBeTruthy();
			}
		}
		expect(Object.fromEntries(perPart)).toEqual({ 1: 3, 2: 2, 3: 2, 4: 2, 5: 3 });

		// H-108: marcas y secciones de C-03 (Reading = Parts 1 y 5; UoE = Parts 2–4).
		const marksFor = (part: number) =>
			stage1.items.filter((item) => item.part === part).reduce((sum, item) => sum + item.marks, 0);
		const readingItems = stage1.items.filter((item) => item.scoreSection === 'reading');
		const uoeItems = stage1.items.filter((item) => item.scoreSection === 'use_of_english');
		expect(readingItems.every((item) => item.part === 1 || item.part === 5)).toBe(true);
		expect(uoeItems.every((item) => item.part >= 2 && item.part <= 4)).toBe(true);
		expect(marksFor(1)).toBe(3); // 3 × 1
		expect(marksFor(5)).toBe(6); // 3 × 2 → Reading 9
		expect(marksFor(2)).toBe(2); // 2 × 1
		expect(marksFor(3)).toBe(2); // 2 × 1
		expect(marksFor(4)).toBe(4); // 2 × 2 → UoE 8
		expect(readingItems.reduce((sum, item) => sum + item.marks, 0)).toBe(9);
		expect(uoeItems.reduce((sum, item) => sum + item.marks, 0)).toBe(8);
	});

	it('directorio inexistente: error de la etapa 1 sin filtrar ítems', async () => {
		const gateway = createYamlPlacementContentGateway({ contentDir: `${contentDir}/__no_existe__` });
		await expect(gateway.loadStage1()).rejects.toThrow(/no se pudo leer el banco/);
	});
});
