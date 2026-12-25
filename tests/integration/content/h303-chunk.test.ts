/**
 * H-303 · Propuesta de chunk (sin BD): prompt `capture-chunk-v1`, validación
 * (2–8 palabras, contiene lema, no >8 palabras seguidas copiadas RN-17),
 * normalización canónica y fake determinista (`AI_MODE=fake`).
 *
 * Datos C-11 y detectores C-07 reales leídos en runtime; no se copian ítems,
 * definiciones ni claves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	CHUNK_LIMITS,
	CHUNK_PROPOSAL_PROMPT_VERSION,
	fakeChunkProposal,
	longestCopiedWordRun,
	normalizeChunkText,
	validateChunkProposal
} from '../../../src/lib/server/modules/content/domain/capture-chunk';
import type { ReferenceData } from '../../../src/lib/server/modules/content/domain/captures';
import { createReferenceSource } from '../../../src/lib/server/modules/content/infrastructure/reference-source';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REFERENCE_DIR = path.join(REPO_ROOT, 'content', 'reference');
const CONTENT_DIR = path.join(REPO_ROOT, 'content');

async function loadBase(): Promise<{ reference: ReferenceData; frames: Awaited<ReturnType<ReturnType<typeof createReferenceSource>['load']>>['frames'] }> {
	const source = createReferenceSource({ referenceDir: REFERENCE_DIR, contentDir: CONTENT_DIR });
	const loaded = await source.load();
	return { reference: loaded.reference, frames: loaded.frames };
}

describe('H-303 · prompt capture-chunk-v1', () => {
	it('existe versionado y exige solo selection+sentence, 2–8 palabras, lema y RN-17', () => {
		expect(CHUNK_PROPOSAL_PROMPT_VERSION).toBe('capture-chunk-v1');
		const file = path.join(CONTENT_DIR, 'prompts', 'capture-chunk-v1.md');
		const text = fs.readFileSync(file, 'utf8');
		expect(text).toContain('version: capture-chunk-v1');
		expect(text).toContain('output_schema: capture-chunk-v1');
		expect(text).toMatch(/only.*selection.*sentence/i);
		expect(text).toMatch(/2 to 8 words/i);
		expect(text).toMatch(/lemma/i);
		expect(text).toMatch(/8 consecutive\s+words|more than 8/i);
		expect(text).toMatch(/Never write in Spanish/i);
		expect(text).toMatch(/proposed_chunk/);
	});
});

describe('H-303 · normalización y validación de la propuesta', () => {
	it('normaliza a canónico (minúsculas, espacios, sin puntuación de borde; apóstrofos internos)', () => {
		expect(normalizeChunkText("  The   Odds Are in Someone's Favour. ")).toEqual({
			text: "the odds are in someone's favour",
			words: ['the', 'odds', 'are', 'in', "someone's", 'favour']
		});
		expect(normalizeChunkText('  "turn down,"  ')?.text).toBe('turn down');
		expect(normalizeChunkText('   ')).toBeNull();
		expect(normalizeChunkText('a, b')).toBeNull();
	});

	it('acepta 2–8 palabras que contienen el lema de la selección (con flexiones) y normaliza', async () => {
		const { reference } = await loadBase();
		const valid = validateChunkProposal({
			selection: 'odds',
			sentence: 'may the odds be ever in your favour',
			proposal: "The Odds Are in Someone's Favour.",
			reference
		});
		expect(valid).toEqual({ ok: true, chunk: "the odds are in someone's favour" });

		const turned = validateChunkProposal({
			selection: 'turned down',
			sentence: 'She turned down the offer.',
			proposal: 'turn down',
			reference
		});
		expect(turned).toEqual({ ok: true, chunk: 'turn down' });

		// Un chunk de 1 palabra no es válido (2–8); con 2 palabras y lema con -e restaurada sí.
		expect(
			validateChunkProposal({
				selection: 'hesitated',
				sentence: 'She hesitated before answering.',
				proposal: 'hesitate',
				reference
			}).ok
		).toBe(false);
		const hesitated = validateChunkProposal({
			selection: 'hesitated',
			sentence: 'She hesitated before answering.',
			proposal: 'hesitate about',
			reference
		});
		expect(hesitated).toEqual({ ok: true, chunk: 'hesitate about' });
	});

	it('rechaza: <2 palabras, >8 palabras, no contiene el lema, o texto inválido', async () => {
		const { reference } = await loadBase();
		const sentence = 'may the odds be ever in your favour';
		const cases: Array<[string, string, unknown]> = [
			['odds', 'odds', 'odds'],
			['odds', 'one two three four five six seven eight nine', 'one two three four five six seven eight nine'],
			['odds', "the odds are in someone's favour", 'turn down'],
			['odds', sentence, 'the zibble are in your favour'],
			['odds', sentence, 42],
			['odds', sentence, ''],
			['odds', sentence, 'the odds, are in your favour']
		];
		for (const [selection, sentenceText, proposal] of cases) {
			const result = validateChunkProposal({
				selection,
				sentence: sentenceText,
				proposal,
				reference
			});
			expect(result.ok, JSON.stringify(proposal)).toBe(false);
		}
		expect(CHUNK_LIMITS.minWords).toBe(2);
		expect(CHUNK_LIMITS.maxWords).toBe(8);
		expect(CHUNK_LIMITS.maxCopiedWordsFromSentence).toBe(8);
	});

	it('RN-17: detecta secuencias copiadas y acepta hasta 8 palabras seguidas', async () => {
		const { reference } = await loadBase();
		const sentence = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet';
		expect(longestCopiedWordRun(['echo', 'foxtrot', 'golf'], sentence)).toBe(3);
		expect(longestCopiedWordRun(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'], sentence)).toBe(8);
		expect(longestCopiedWordRun(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india'], sentence)).toBe(9);
		// 8 palabras seguidas copiadas: válido (≤8 y ≤8 palabras) si contiene el lema.
		const eight = validateChunkProposal({
			selection: 'echo',
			sentence,
			proposal: 'echo foxtrot golf hotel india juliet alpha bravo',
			reference
		});
		// 8 palabras: es válido aunque no sea una secuencia contigua de la frase
		// (RN-17 solo prohíbe copiar MÁS de 8 palabras seguidas; ver más abajo).
		expect(eight).toEqual({ ok: true, chunk: 'echo foxtrot golf hotel india juliet alpha bravo' });
		const contiguous = validateChunkProposal({
			selection: 'echo',
			sentence,
			proposal: 'echo foxtrot golf hotel india juliet',
			reference
		});
		expect(contiguous).toEqual({ ok: true, chunk: 'echo foxtrot golf hotel india juliet' });
		// 9 palabras copiadas: inválido por longitud (>8) y por RN-17.
		expect(
			validateChunkProposal({
				selection: 'echo',
				sentence,
				proposal: 'echo foxtrot golf hotel india juliet alpha bravo charlie',
				reference
			}).ok
		).toBe(false);
	});
});

describe('H-303 · fake determinista (AI_MODE=fake; sin red)', () => {
	it('multi-palabra 2–8 → selección normalizada; >8 o 1 palabra sin chunk → null', async () => {
		const { frames } = await loadBase();
		const context = { phaveVerbs: ['give up', 'go on'], frames };
		expect(fakeChunkProposal('  Turn   Down ', null, context)).toBe('turn down');
		expect(fakeChunkProposal("The Odds Are in Someone's Favour.", null, context)).toBe(
			"the odds are in someone's favour"
		);
		expect(fakeChunkProposal('one two three four five six seven eight nine', null, context)).toBeNull();
		expect(fakeChunkProposal('reluctant', 'She was reluctant to speak.', context)).toBeNull();
	});

	it('una palabra dentro de un chunk PHaVE/C-07 detectado en la frase → ese chunk', async () => {
		const { frames } = await loadBase();
		const context = { phaveVerbs: ['give up', 'go on'], frames };
		expect(fakeChunkProposal('give', 'She decided to give up.', context)).toBe('give up');
		expect(fakeChunkProposal('go', 'We decided to go on.', context)).toBe('go on');
		// Marco C-07 sintético (el ejemplo real se lee en runtime; aquí el detector).
		const synthetic = [
			...frames,
			{ id: 'fr-test', function: 'test', pattern: /on the other hand/gi }
		];
		expect(
			fakeChunkProposal('hand', 'On the other hand, the plan was cheaper.', {
				phaveVerbs: [],
				frames: synthetic
			})
		).toBe('on the other hand');
		// El fake multi-palabra no usa la frase; el de una palabra sin chunk → null.
		expect(fakeChunkProposal('hand', 'The hand was cold.', { phaveVerbs: [], frames: synthetic })).toBeNull();
	});

	it('la salida del fake pasa la validación (lema, 2–8, RN-17)', async () => {
		const { reference, frames } = await loadBase();
		const context = { phaveVerbs: ['give up'], frames };
		for (const [selection, sentence] of [
			['give', 'She decided to give up.'],
			['turn down', 'She turned down the offer.']
		] as const) {
			const raw = fakeChunkProposal(selection, sentence, context);
			expect(raw).toBeTruthy();
			const validated = validateChunkProposal({
				selection,
				sentence,
				proposal: raw,
				reference
			});
			expect(validated.ok, selection).toBe(true);
		}
	});
});
