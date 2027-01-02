/**
 * H-304 Â· Ficha de primer encuentro generada para una captura sin ficha
 * (`primer-encuentro.md` Â§5.1 y Â§6): prompt/schema `capture-card-v1`,
 * validador determinista, ficha compartida (`unreviewed`/`source='ai'`, sin
 * frase del libro), ficha mÃ­nima y report.
 *
 * - El LLM recibe SOLO `{chunk, definition, category}`; nunca frase, tÃ­tulo,
 *   learner ni ids (`request()` compone system+user).
 * - La ficha compartida vive en `content.encounter_cards` con `sense_id`
 *   runtime (H-303) y NO guarda la frase del libro; la mÃ­nima no se persiste.
 * - Sin Ã­tems/claves; textos de prueba inventados (no del libro); no se
 *   imprimen frases privadas ni definiciones de contenido.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	CONTENT_DIR,
	PHAVE_JSON,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	pool,
	resetContentTables
} from './helpers';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';

const BASE_INPUT = {
	chunk: 'take off',
	definition: 'to remove something you are wearing'
} as const;

const VALID_OUTPUT = {
	form: 'take off',
	definition: 'to remove something you are wearing',
	example_other_register: 'Please take off your shoes at the door.',
	partners: ['take off a coat', 'take off your shoes'],
	family: ['takeoff'],
	metaphor: null,
	now_you: {
		sentence: 'She ____ her coat before entering.',
		gap: 'full',
		accepted_lemmas: ['take off']
	}
} as const;

const BOOK_TITLE = 'The Hidden Garden';

const tempDirs: string[] = [];

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	try {
		await resetContentTables();
		await importPhaveFromFile({ db: (await import('./helpers')).db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		await closeContentTest();
	}
}, 60_000);

interface RuntimeSense {
	senseId: string;
	itemId: string;
	lemma: string;
	definition: string;
	kind: 'word' | 'chunk';
	pos: string | null;
}

async function insertRuntimeSense(
	options: {
		lemma?: string;
		kind?: 'word' | 'chunk';
		pos?: string | null;
		definition?: string;
		origin?: 'capture' | 'list';
	} = {}
): Promise<RuntimeSense> {
	const lemma = options.lemma ?? 'take off';
	const kind = options.kind ?? 'chunk';
	const pos = options.pos === undefined ? null : options.pos;
	const definition = options.definition ?? BASE_INPUT.definition;
	const origin = options.origin ?? 'capture';
	const itemId = randomUUID();
	const senseId = randomUUID();
	await pool.query(
		`insert into content.lexical_items (id, lemma, kind, pos, origin) values ($1, $2, $3, $4, $5)`,
		[itemId, lemma, kind, pos, origin]
	);
	await pool.query(
		`insert into content.lexical_senses (id, lexical_item_id, definition) values ($1, $2, $3)`,
		[senseId, itemId, definition]
	);
	return { senseId, itemId, lemma, definition, kind, pos };
}

function copyContentDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-h304-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

describe('H-304 Â· prompt/schema capture-card-v1', () => {
	it('content:validate real = 79 (incluye prompt y schema de captura) y prompt sin placeholders', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(result.filesChecked).toContain('content/prompts/capture-card-v1.md');
		expect(result.filesChecked).toContain('content/schemas/capture-card-v1.json');
		const prompt = await contentService().captureCards.prompt();
		expect(prompt).toMatchObject({
			version: 'capture-card-v1',
			contentVersion: 'capture-card-v1',
			outputSchema: 'capture-card-v1'
		});
		expect(prompt.promptVersion).toMatch(/^capture-card@v1\+[0-9a-f]{8}$/);
		expect(prompt.promptVersion).toBe(
			`capture-card@v1+${(await import('node:crypto'))
				.createHash('sha256')
				.update(prompt.raw)
				.digest('hex')
				.slice(0, 8)}`
		);
		expect(prompt.digest).toMatch(/^[0-9a-f]{64}$/);
		expect(prompt.template).not.toContain('{{');
		expect(prompt.template).not.toContain('---');
		expect(prompt.template).toContain('## Input (JSON)');
		expect(prompt.template).toContain('"chunk"');
		expect(prompt.template).toContain('"definition"');
		expect(prompt.template).toContain('"category"');
		const schema = prompt.outputSchemaJson as {
			properties: Record<string, unknown>;
			required: string[];
		};
		expect(schema.required).toEqual(
			expect.arrayContaining(['form', 'definition', 'example_other_register', 'partners', 'family', 'now_you'])
		);
		expect(schema.properties).not.toHaveProperty('example_context');
		expect(schema.properties).not.toHaveProperty('usage_pct');
		expect(schema.properties).not.toHaveProperty('status');
	});

	it('negativos: prompt con versiÃ³n/entrada prohibida y schema con campos prohibidos', () => {
		// Prompt con versiÃ³n incorrecta.
		{
			const dir = copyContentDir();
			const relative = 'prompts/capture-card-v1.md';
			const raw = fs.readFileSync(path.join(dir, relative), 'utf8');
			fs.writeFileSync(path.join(dir, relative), raw.replace('version: capture-card-v1', 'version: capture-card-v2'));
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('prompts/capture-card-v1.md') &&
						error.message.includes('frontmatter.version: must be "capture-card-v1"')
				)
			).toBe(true);
		}
		// Prompt que pide la frase del libro en la entrada.
		{
			const dir = copyContentDir();
			const relative = 'prompts/capture-card-v1.md';
			const raw = fs.readFileSync(path.join(dir, relative), 'utf8');
			fs.writeFileSync(
				path.join(dir, relative),
				raw.replace(
					'`{ "chunk": string, "definition": string, "category": string }`',
					'`{ "chunk": string, "definition": string, "category": string, "sentence": string }`'
				)
			);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('prompts/capture-card-v1.md') &&
						error.message.includes('input: must not include "sentence"')
				)
			).toBe(true);
		}
		// Prompt que pide example_context en la salida.
		{
			const dir = copyContentDir();
			const relative = 'prompts/capture-card-v1.md';
			const raw = fs.readFileSync(path.join(dir, relative), 'utf8');
			fs.writeFileSync(
				path.join(dir, relative),
				raw.replace(
					'"metaphor": "<optional mental image or null>",',
					'"metaphor": "<optional mental image or null>",\n  "example_context": "<book sentence>",'
				)
			);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('prompts/capture-card-v1.md') &&
						error.message.includes('output: must not include "example_context"')
				)
			).toBe(true);
		}
		// Schema con example_context y partners fuera de rango.
		{
			const dir = copyContentDir();
			const relative = 'schemas/capture-card-v1.json';
			const schema = JSON.parse(fs.readFileSync(path.join(dir, relative), 'utf8')) as {
				properties: Record<string, unknown>;
			};
			schema.properties.example_context = { type: 'string' };
			(schema.properties.partners as { minItems: number }).minItems = 1;
			fs.writeFileSync(path.join(dir, relative), JSON.stringify(schema, null, 2));
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('schemas/capture-card-v1.json') &&
						error.message.includes('properties.example_context: not allowed')
				)
			).toBe(true);
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('schemas/capture-card-v1.json') &&
						error.message.includes('properties.partners: must be an array of 2â€“3 partners')
				)
			).toBe(true);
		}
	});
});

describe('H-304 Â· request: el LLM recibe solo chunk, definition y category', () => {
	it('request/input devuelven SOLO los 3 campos; ni frase, ni tÃ­tulo, ni learner, ni ids; PHaVE â†’ null', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		const input = await cards.input(sense.senseId);
		expect(input).toEqual({
			chunk: 'take off',
			definition: sense.definition,
			category: 'multi-word chunk'
		});
		const request = await cards.request(sense.senseId);
		expect(request).not.toBeNull();
		const out = request!;
		expect(out.systemPrompt).toBe((await cards.prompt()).template);
		const parsed = JSON.parse(out.userPrompt) as Record<string, unknown>;
		expect(Object.keys(parsed).sort()).toEqual(['category', 'chunk', 'definition']);
		expect(parsed).toEqual(input);
		expect(out.input).toEqual(input);
		expect(out.promptVersion).toMatch(/^capture-card@v1\+[0-9a-f]{8}$/);
		expect(out.contentVersion).toBe('capture-card-v1');
		expect(out.outputSchema).toBe('capture-card-v1');
		for (const forbidden of ['sentence', 'title', 'learner', 'book', 'passage', 'chapter']) {
			expect(out.userPrompt.toLowerCase()).not.toContain(forbidden);
		}
		// word con pos â†’ categorÃ­a legible.
		const word = await insertRuntimeSense({ lemma: 'reluctant', kind: 'word', pos: 'a', definition: 'not wanting to do something' });
		expect(await cards.input(word.senseId)).toEqual({
			chunk: 'reluctant',
			definition: 'not wanting to do something',
			category: 'adjective'
		});
		// No capturable: inexistente, PHaVE (origin list) o sin definiciÃ³n vacÃ­a no aplica.
		expect(await cards.input(randomUUID())).toBeNull();
		expect(await cards.request(randomUUID())).toBeNull();
		const phaveLike = await insertRuntimeSense({ lemma: 'phave-like', origin: 'list' });
		expect(await cards.input(phaveLike.senseId)).toBeNull();
		expect(await cards.request(phaveLike.senseId)).toBeNull();
	});
});

describe('H-304 Â· validador Â§6 y ficha compartida', () => {
	it('salida vÃ¡lida: guarda unreviewed/source=ai sin frase del libro, get no expone exampleContext, idempotente', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		const saved = await cards.saveGenerated({
			senseId: sense.senseId,
			output: VALID_OUTPUT,
			bookTitle: BOOK_TITLE
		});
		expect(saved.ok).toBe(true);
		if (!saved.ok) return;
		expect(saved.created).toBe(true);
		expect(saved.card).toMatchObject({
			senseId: sense.senseId,
			form: 'take off',
			ipa: null,
			definition: 'to remove something you are wearing',
			exampleOtherRegister: 'Please take off your shoes at the door.',
			partners: ['take off a coat', 'take off your shoes'],
			family: ['takeoff'],
			metaphor: null,
			nowYou: {
				sentence: 'She ____ her coat before entering.',
				gap: 'full',
				acceptedLemmas: ['take off']
			},
			source: 'ai',
			status: 'unreviewed',
			contentVersion: 'capture-card-v1',
			minimal: false,
			cardSource: 'ai',
			cardStatus: 'unreviewed',
			cardId: null,
			usagePct: null,
			image: null,
			audioKey: null,
			audioUrl: null,
			learnability: 'none'
		});
		expect(saved.card).not.toHaveProperty('exampleContext');
		expect(JSON.stringify(saved.card)).not.toContain(BOOK_TITLE);
		expect(JSON.stringify(saved.card)).not.toContain('She took off');
		// DB: una fila compartida, sin frase del libro; la acepciÃ³n runtime no gana ejemplo.
		const row = await pool.query<{
			status: string;
			source: string;
			content_version: string;
			example_other_register: string | null;
			now_you: { accepted_lemmas?: string[] };
		}>(
			`select status, source, content_version, example_other_register, now_you
			   from content.encounter_cards where sense_id = $1`,
			[sense.senseId]
		);
		expect(row.rows).toHaveLength(1);
		expect(row.rows[0]).toMatchObject({
			status: 'unreviewed',
			source: 'ai',
			content_version: 'capture-card-v1'
		});
		expect(row.rows[0]!.now_you.accepted_lemmas).toEqual(['take off']);
		const cardsCount = await pool.query<{ n: number }>('select count(*)::int as n from content.encounter_cards');
		expect(cardsCount.rows[0]!.n).toBe(1);
		const senseRow = await pool.query<{ example: string | null }>(
			'select example from content.lexical_senses where id = $1',
			[sense.senseId]
		);
		expect(senseRow.rows[0]!.example).toBeNull();
		// get y segunda llamada (idempotente) no duplican.
		const fetched = await cards.get(sense.senseId);
		expect(fetched).toEqual(saved.card);
		const again = await cards.saveGenerated({ senseId: sense.senseId, output: VALID_OUTPUT });
		expect(again).toMatchObject({ ok: true, created: false });
		expect((await pool.query<{ n: number }>('select count(*)::int as n from content.encounter_cards')).rows[0]!.n).toBe(1);
		// get de una acepciÃ³n no-runtime devuelve null.
		const phaveLike = await insertRuntimeSense({ lemma: 'phave-like', origin: 'list' });
		expect(await cards.get(phaveLike.senseId)).toBeNull();
	});

	it('now_you verb_only: el hueco es el verbo y la partÃ­cula va despuÃ©s; accepted_lemmas debe ser el verbo', async () => {
		const sense = await insertRuntimeSense({ lemma: 'hold back', definition: 'to prevent someone from doing something' });
		const cards = contentService().captureCards;
		const base = {
			...VALID_OUTPUT,
			form: 'hold back',
			definition: 'to prevent someone from doing something',
			partners: ['hold back tears', 'hold back progress'],
			family: [],
			now_you: {
				sentence: 'Fear can ____ you back.',
				gap: 'verb_only',
				accepted_lemmas: ['hold']
			}
		};
		const ok = await cards.validateGenerated({ senseId: sense.senseId, output: base });
		expect(ok.ok).toBe(true);
		const wrongLemma = await cards.validateGenerated({
			senseId: sense.senseId,
			output: { ...base, now_you: { ...base.now_you, accepted_lemmas: ['hold back'] } }
		});
		expect(wrongLemma).toMatchObject({ ok: false });
		if (!wrongLemma.ok) expect(wrongLemma.reasons).toContain('now_you_lemma_mismatch');
		const noParticle = await cards.validateGenerated({
			senseId: sense.senseId,
			output: { ...base, now_you: { ...base.now_you, sentence: 'Fear can ____ you.' } }
		});
		expect(noParticle).toMatchObject({ ok: false });
		if (!noParticle.ok) expect(noParticle.reasons).toContain('now_you_lemma_mismatch');
	});

	it('negativos con motivos estables y sin volcar el tÃ­tulo ni texto privado', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		const cases: Array<{ label: string; patch: Record<string, unknown>; reason: string }> = [
			{
				label: 'definiciÃ³n > 15 palabras',
				patch: {
					definition:
						'to remove something that you are wearing from your body with your hands very quickly today'
				},
				reason: 'definition_too_long'
			},
			{
				label: 'form distinto del chunk',
				patch: { form: 'take off something' },
				reason: 'form_mismatch'
			},
			{
				label: 'now_you sin hueco',
				patch: { now_you: { ...VALID_OUTPUT.now_you, sentence: 'She takes off her coat.' } },
				reason: 'now_you_no_gap'
			},
			{
				label: 'now_you con dos huecos',
				patch: {
					now_you: { ...VALID_OUTPUT.now_you, sentence: 'She ____ and he ____ before entering.' }
				},
				reason: 'now_you_multiple_gaps'
			},
			{
				label: 'accepted_lemmas no coincide con el lema',
				patch: { now_you: { ...VALID_OUTPUT.now_you, accepted_lemmas: ['remove'] } },
				reason: 'now_you_lemma_mismatch'
			},
			{
				label: 'tÃ­tulo del libro en la definiciÃ³n',
				patch: { definition: `${BOOK_TITLE} is about a family.` },
				reason: 'book_title_in_output'
			},
			{
				label: 'tÃ­tulo del libro en el ejemplo',
				patch: { example_other_register: `In ${BOOK_TITLE}, a family moves house.` },
				reason: 'book_title_in_output'
			},
			{
				label: 'partners de menos',
				patch: { partners: ['take off a coat'] },
				reason: 'schema.partners'
			},
			{
				label: 'campo extra ejemplo_context',
				patch: { example_context: 'private sentence must never be accepted' },
				reason: 'schema'
			},
			{
				label: 'ipa ya no se pide al LLM',
				patch: { ipa: '/teÉªk É’f/' },
				reason: 'schema'
			}
		];
		for (const testCase of cases) {
			const result = await cards.validateGenerated({
				senseId: sense.senseId,
				output: { ...VALID_OUTPUT, ...testCase.patch },
				bookTitle: BOOK_TITLE
			});
			expect(result.ok, testCase.label).toBe(false);
			if (!result.ok) {
				expect(result.reasons, testCase.label).toContain(testCase.reason);
				// Los motivos no vuelcan el tÃ­tulo ni el texto privado.
				expect(JSON.stringify(result.reasons)).not.toContain(BOOK_TITLE);
				expect(JSON.stringify(result.reasons)).not.toContain('private sentence');
			}
		}
		// Un tÃ­tulo que NO estÃ¡ en la salida no invalida.
		const clean = await cards.validateGenerated({
			senseId: sense.senseId,
			output: VALID_OUTPUT,
			bookTitle: BOOK_TITLE
		});
		expect(clean.ok).toBe(true);
		// saveGenerated invÃ¡lido no guarda nada.
		const bad = await cards.saveGenerated({
			senseId: sense.senseId,
			output: { ...VALID_OUTPUT, definition: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen' },
			bookTitle: BOOK_TITLE
		});
		expect(bad).toMatchObject({ ok: false });
		expect((await pool.query<{ n: number }>('select count(*)::int as n from content.encounter_cards')).rows[0]!.n).toBe(0);
		// No capturable: no hay ficha ni validador para PHaVE/inexistente.
		const missing = await cards.validateGenerated({ senseId: randomUUID(), output: VALID_OUTPUT });
		expect(missing).toEqual({ ok: false, reasons: ['not_capturable'] });
		const phaveLike = await insertRuntimeSense({ lemma: 'phave-like', origin: 'list' });
		const notCap = await cards.saveGenerated({ senseId: phaveLike.senseId, output: VALID_OUTPUT });
		expect(notCap).toEqual({ ok: false, reasons: ['not_capturable'] });
	});

	it('report â†’ reported idempotente; get conserva el estado para que la UI oculte; auditorÃ­a no es de content', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		const saved = await cards.saveGenerated({ senseId: sense.senseId, output: VALID_OUTPUT });
		expect(saved.ok).toBe(true);
		expect(await cards.report(sense.senseId)).toEqual({ status: 'reported' });
		expect(await cards.report(sense.senseId)).toEqual({ status: 'reported' });
		const row = await pool.query<{ status: string }>(
			'select status from content.encounter_cards where sense_id = $1',
			[sense.senseId]
		);
		expect(row.rows[0]!.status).toBe('reported');
		const fetched = await cards.get(sense.senseId);
		expect(fetched?.status).toBe('reported');
		expect(fetched?.source).toBe('ai');
		expect(await cards.report(randomUUID())).toEqual({ status: 'not_found' });
		// Reintentar saveGenerated tras reported no revive ni duplica.
		const again = await cards.saveGenerated({ senseId: sense.senseId, output: VALID_OUTPUT });
		expect(again).toMatchObject({ ok: true, created: false });
		if (again.ok) expect(again.card.status).toBe('reported');
	});
});

describe('H-304 Â· ficha mÃ­nima (sin persistir; frase del libro solo para el dueÃ±o)', () => {
	it('buildMinimal: definiciÃ³n + frase del libro + now_you con hueco y lema; no escribe en encounter_cards', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		const captureId = randomUUID();
		const sentence = 'She took off her coat before entering the house.';
		const result = await cards.buildMinimal({
			senseId: sense.senseId,
			captureId,
			minimalReason: 'not_ready',
			sentence,
			selection: 'took off'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.card).toMatchObject({
			minimal: true,
			cardSource: 'minimal',
			cardStatus: null,
			minimalReason: 'not_ready',
			senseId: sense.senseId,
			captureId,
			form: 'take off',
			definition: BASE_INPUT.definition,
			exampleContext: sentence,
			nowYou: {
				sentence: 'She ____ her coat before entering the house.',
				gap: 'full',
				acceptedLemmas: ['take off']
			},
			cardId: null,
			learnability: 'none'
		});
		for (const absent of ['source', 'status', 'family', 'partners', 'exampleOtherRegister', 'metaphor', 'ipa', 'usagePct', 'image', 'audioKey']) {
			expect(result.card, absent).not.toHaveProperty(absent);
		}
		expect((await pool.query<{ n: number }>('select count(*)::int as n from content.encounter_cards')).rows[0]!.n).toBe(0);
		expect((await pool.query<{ n: number }>('select count(*)::int as n from content.captures')).rows[0]!.n).toBe(0);
		// Sin selection, usa la forma; si no estÃ¡ en la frase, aÃ±ade el hueco al final.
		const formMatch = await cards.buildMinimal({
			senseId: sense.senseId,
			captureId,
			minimalReason: 'reported',
			sentence: 'I will take off my jacket now.'
		});
		expect(formMatch).toMatchObject({
			ok: true,
			card: {
				minimalReason: 'reported',
				nowYou: { sentence: 'I will ____ my jacket now.', gap: 'full', acceptedLemmas: ['take off'] }
			}
		});
		const fallback = await cards.buildMinimal({
			senseId: sense.senseId,
			captureId,
			minimalReason: 'llm_unavailable',
			sentence: 'She left quickly.'
		});
		expect(fallback).toMatchObject({
			ok: true,
			card: {
				nowYou: { sentence: 'She left quickly. ____', gap: 'full', acceptedLemmas: ['take off'] }
			}
		});
	});

	it('sin frase: exampleContext null y frase genÃ©rica de Â§6.2; razones vÃ¡lidas; no se persiste', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		const captureId = randomUUID();
		for (const reason of ['no_consent', 'reported', 'llm_unavailable', 'not_ready'] as const) {
			const result = await cards.buildMinimal({
				senseId: sense.senseId,
				captureId,
				minimalReason: reason
			});
			expect(result.ok).toBe(true);
			if (!result.ok) continue;
			expect(result.card).toMatchObject({
				minimal: true,
				cardSource: 'minimal',
				cardStatus: null,
				minimalReason: reason,
				exampleContext: null,
				nowYou: {
					sentence: 'Write the word or chunk that matches the definition above: ____.',
					gap: 'full',
					acceptedLemmas: ['take off']
				},
				senseId: sense.senseId,
				captureId,
				cardId: null,
				learnability: 'none'
			});
		}
		// Frase vacÃ­a equivale a no hay frase (no es error).
		const empty = await cards.buildMinimal({
			senseId: sense.senseId,
			captureId,
			minimalReason: 'not_ready',
			sentence: '   '
		});
		expect(empty).toMatchObject({ ok: true, card: { exampleContext: null } });
		expect((await pool.query<{ n: number }>('select count(*)::int as n from content.encounter_cards')).rows[0]!.n).toBe(0);
	});

	it('mÃ­nima no capturable o sin captura: sentidos PHaVE/inexistente y captureId invÃ¡lido; report de mÃ­nima no existe', async () => {
		const sense = await insertRuntimeSense();
		const cards = contentService().captureCards;
		// Sin captura (p. ej. Ã­tem sin fila de captura) la mÃ­nima sale con captureId null.
		expect(
			await cards.buildMinimal({
				senseId: sense.senseId,
				captureId: '',
				minimalReason: 'no_consent',
				sentence: 'She left.'
			})
		).toMatchObject({ ok: true, card: { captureId: null, minimalReason: 'no_consent' } });
		expect(
			await cards.buildMinimal({
				senseId: randomUUID(),
				captureId: randomUUID(),
				minimalReason: 'not_ready',
				sentence: 'She left.'
			})
		).toEqual({ ok: false, reason: 'not_capturable' });
		const phaveLike = await insertRuntimeSense({ lemma: 'phave-like', origin: 'list' });
		expect(
			await cards.buildMinimal({
				senseId: phaveLike.senseId,
				captureId: randomUUID(),
				minimalReason: 'not_ready',
				sentence: 'She left.'
			})
		).toEqual({ ok: false, reason: 'not_capturable' });
		// La mÃ­nima no estÃ¡ en la ficha compartida: no hay nada que reportar.
		expect(await cards.report(sense.senseId)).toEqual({ status: 'not_found' });
	});
});

