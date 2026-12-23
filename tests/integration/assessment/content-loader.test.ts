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
