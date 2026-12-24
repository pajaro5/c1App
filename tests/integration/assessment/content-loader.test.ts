/**
 * H-106 · Carga en runtime de los bancos de placement (content/placement/*.yaml).
 *
 * Se leen los YAML reales en runtime, sin copiar ítems ni claves al test: solo
 * se comprueban forma y recuentos (60 reales en 6 bandas + 20 pseudopalabras;
 * 20 acepciones PHaVE: 10 de banda 1 y 10 de banda 2; 4 opciones; answer 0..3).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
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

	it('PHaVE: 20 acepciones (10 banda 1 y 10 banda 2), 4 opciones, answer 0..3 y displayVerb', async () => {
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
			// #192: `verb` base de 2 palabras; `displayVerb` es `verb` o `verb` + 1 palabra.
			expect(item.verb).toBe(item.verb.trim().replace(/\s+/g, ' '));
			expect(item.verb.split(' ')).toHaveLength(2);
			expect(typeof item.displayVerb).toBe('string');
			expect(item.displayVerb.length).toBeGreaterThan(0);
			if (item.displayVerb === item.verb) continue;
			expect(item.displayVerb.startsWith(`${item.verb} `)).toBe(true);
			const extra = item.displayVerb.slice(item.verb.length + 1);
			expect(extra.length).toBeGreaterThan(0);
			expect(extra.includes(' ')).toBe(false);
			expect(item.displayVerb).toBe(item.displayVerb.trim().replace(/\s+/g, ' '));
		}
		// El banco 1.1.0 tiene al menos una forma de 3 palabras (se lee de display_verb).
		expect(phave.items.some((item) => item.displayVerb !== item.verb)).toBe(true);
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

describe('#192 · loader PHaVE: display_verb coherente con verb', () => {
	/** Copia temporal del banco real con un ítem manipulado en runtime (sin copiar ítems al test). */
	function withEditedPhave(edit: (item: Record<string, unknown>) => void): string {
		const source = YAML.parse(
			readFileSync(path.join(contentDir, 'phave-recognition.yaml'), 'utf8')
		) as { items: Record<string, unknown>[] };
		const first = source.items[0];
		if (!first) throw new Error('expected at least one PHaVE item');
		delete first.display;
		edit(first);
		const root = mkdtempSync(path.join(tmpdir(), 'c1-phave-'));
		const placementDir = path.join(root, 'placement');
		mkdirSync(placementDir, { recursive: true });
		writeFileSync(path.join(placementDir, 'phave-recognition.yaml'), YAML.stringify(source), 'utf8');
		return placementDir;
	}

	it('acepta display_verb = verb + 1 palabra y lo expone como displayVerb', async () => {
		let expectedVerb = '';
		const placementDir = withEditedPhave((item) => {
			expectedVerb = String(item.verb);
			item.display_verb = `${expectedVerb} extra`;
		});
		try {
			const gateway = createYamlPlacementContentGateway({ contentDir: placementDir });
			const phave = await gateway.loadPhave();
			const first = phave.items[0];
			expect(first?.verb).toBe(expectedVerb);
			expect(first?.displayVerb).toBe(`${expectedVerb} extra`);
		} finally {
			rmSync(path.dirname(placementDir), { recursive: true, force: true });
		}
	});

	it('rechaza display_verb que no es verb + exactamente 1 palabra (sin exponer ítems)', async () => {
		let expectedVerb = '';
		const placementDir = withEditedPhave((item) => {
			expectedVerb = String(item.verb);
			// Forma de 3 palabras que no empieza por el verbo base.
			item.display_verb = 'not the base extra';
		});
		try {
			const gateway = createYamlPlacementContentGateway({ contentDir: placementDir });
			await expect(gateway.loadPhave()).rejects.toThrow(/display_verb incoherente con verb/);
			expect(expectedVerb.split(' ')).toHaveLength(2);
		} finally {
			rmSync(path.dirname(placementDir), { recursive: true, force: true });
		}
	});

	it('rechaza display_verb con espacios sobrantes o con 2 palabras extra', async () => {
		for (const make of [
			(verb: string) => ` ${verb} extra`,
			(verb: string) => `${verb} extra extra`,
			(verb: string) => verb
		]) {
			let expectedVerb = '';
			const placementDir = withEditedPhave((item) => {
				expectedVerb = String(item.verb);
				item.display_verb = make(expectedVerb);
			});
			try {
				const gateway = createYamlPlacementContentGateway({ contentDir: placementDir });
				await expect(gateway.loadPhave()).rejects.toThrow(/display_verb/);
			} finally {
				rmSync(path.dirname(placementDir), { recursive: true, force: true });
			}
		}
	});
});
