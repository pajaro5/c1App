/**
 * H-403 Â· Bloque 3 Â· Speaking grabado (`voz.md` Â§11, `placement.md` Â§8,
 * `evaluacion.md` Â§2.2/Â§5/Â§6, H-403/CU-02g).
 *
 * Verifica los datos C-02/C-04 que H-403 necesita, SIN copiar ni imprimir
 * consignas, transcripciones ni anclas Cambridge:
 * - C-02: `production-prompts.yaml` `speaking.long_turn` = PS-2 (60 s, 3
 *   imÃ¡genes) y `speaking.discussion` = PS-4 (2 preguntas Part 4, 60 s c/u).
 *   No hay `content/placement/speaking.yaml`; C-02 Speaking ya vive aquÃ­.
 * - C-04: 8 anclas `ANC-S2-LT-01..08` con transcripciÃ³n y bandas GR/LR/DM
 *   (4 prompt + 4 calibration; `task_ref: PS-2`); ya existen, no se redactan.
 * - EvaluaciÃ³n: `renderPrompt` Speaking de PS-2 renderiza; el pack expone las
 *   8 anclas (4+4). (La consigna PS-4 en el pack estÃ¡ pendiente de Â§8.)
 * Sin BD; solo YAML/JSON en runtime. Sin Ã­tems/claves/PII.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { afterAll, describe, expect, it } from 'vitest';
import {
	CONTENT_DIR,
	closeContentTest,
	contentService
} from './helpers';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';

afterAll(async () => {
	await closeContentTest();
});

interface SpeakingPicture {
	id: string;
	description: string;
	image: string;
	status: string;
}
interface ProductionPrompts {
	version: string;
	status: string;
	speaking: {
		long_turn: {
			id: string;
			part: number;
			subskills: string[];
			time_seconds: number;
			instructions: string;
			pictures: SpeakingPicture[];
		};
		discussion: {
			id: string;
			part: number;
			subskills: string[];
			time_seconds_per_question: number;
			questions: string[];
		};
		criteria: unknown;
	};
}
interface SpeakingAnchor {
	id: string;
	part: number;
	task_ref: string;
	transcript: string;
	set: string;
	status: string;
	bands: Record<string, number>;
}

const prod = YAML.parse(
	fs.readFileSync(path.join(CONTENT_DIR, 'placement', 'production-prompts.yaml'), 'utf8')
) as ProductionPrompts;
const anchorDir = path.join(CONTENT_DIR, 'anchors', 'speaking', 'long_turn');
const anchorFiles = fs.readdirSync(anchorDir).filter((file) => /^ANC-S2-LT-\d+\.yaml$/.test(file)).sort();
const anchors = anchorFiles.map(
	(file) => YAML.parse(fs.readFileSync(path.join(anchorDir, file), 'utf8')) as SpeakingAnchor
);

describe('H-403 Â· C-02 Speaking (PS-2 long turn + PS-4 Part 4) sin archivo speaking.yaml', () => {
	it('PS-2: long turn 60 s, subskills S2.*, consigna y 3 imÃ¡genes existentes/no vacÃ­as; PS-4: 2 preguntas, 60 s c/u', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(fs.existsSync(path.join(CONTENT_DIR, 'placement', 'speaking.yaml'))).toBe(false);

		expect(prod.status).toBe('validated');
		const longTurn = prod.speaking.long_turn;
		expect(longTurn.id).toBe('PS-2');
		expect(longTurn.part).toBe(2);
		expect(longTurn.time_seconds).toBe(60);
		expect(longTurn.subskills).toEqual(expect.arrayContaining(['S2.COMPARE', 'S2.SPECULATE']));
		expect(typeof longTurn.instructions === 'string' && longTurn.instructions.trim().length > 0).toBe(true);
		expect(longTurn.pictures).toHaveLength(3);
		const pictureIds = new Set<string>();
		for (const picture of longTurn.pictures) {
			expect(Object.keys(picture).sort()).toEqual(['description', 'id', 'image', 'status']);
			expect(picture.id.trim().length).toBeGreaterThan(0);
			expect(picture.description.trim().length).toBeGreaterThan(0);
			expect(picture.status.trim().length).toBeGreaterThan(0);
			expect(pictureIds.has(picture.id)).toBe(false);
			pictureIds.add(picture.id);
			const imagePath = path.join(CONTENT_DIR, 'placement', picture.image);
			expect(fs.existsSync(imagePath), `imagen de PS-2: ${picture.image}`).toBe(true);
			expect(fs.statSync(imagePath).size).toBeGreaterThan(0);
		}

		const discussion = prod.speaking.discussion;
		expect(discussion.id).toBe('PS-4');
		expect(discussion.part).toBe(4);
		expect(discussion.time_seconds_per_question).toBe(60);
		expect(discussion.subskills).toEqual(expect.arrayContaining(['S4.JUSTIFY', 'S4.SPECULATE']));
		expect(discussion.questions).toHaveLength(2);
		for (const question of discussion.questions) {
			expect(typeof question === 'string' && question.trim().length > 0).toBe(true);
			expect(question.trim().endsWith('?')).toBe(true);
		}
		// Sin claves/feedback en C-02 Speaking (el validador ya lo comprueba).
		for (const field of ['answer', 'answers', 'answer_text', 'feedback', 'key', 'keys', 'score', 'rubric']) {
			expect(longTurn).not.toHaveProperty(field);
			expect(discussion).not.toHaveProperty(field);
		}
	});
});

describe('H-403 Â· C-04 Speaking (8 transcripciones long turn Part 2 con bandas GR/LR/DM)', () => {
	it('8 anclas: 4 prompt + 4 calibration; transcripciÃ³n, palabras/duraciÃ³n y GR/LR/DM 1â€“5; task_ref PS-2; draft', () => {
		expect(anchorFiles).toHaveLength(8);
		expect(anchors.map((anchor) => anchor.id)).toEqual([
			'ANC-S2-LT-01',
			'ANC-S2-LT-02',
			'ANC-S2-LT-03',
			'ANC-S2-LT-04',
			'ANC-S2-LT-05',
			'ANC-S2-LT-06',
			'ANC-S2-LT-07',
			'ANC-S2-LT-08'
		]);
		expect(anchors.filter((anchor) => anchor.set === 'prompt')).toHaveLength(4);
		expect(anchors.filter((anchor) => anchor.set === 'calibration')).toHaveLength(4);
		const criteria = ['grammatical_resource', 'lexical_resource', 'discourse_management'];
		for (const anchor of anchors) {
			expect(anchor.part).toBe(2);
			expect(anchor.task_ref).toBe('PS-2');
			expect(anchor.status).toBe('draft');
			expect(typeof anchor.transcript === 'string' && anchor.transcript.trim().length > 0).toBe(true);
			expect(Object.keys(anchor.bands).sort()).toEqual([...criteria].sort());
			for (const criterion of criteria) {
				const band = anchor.bands[criterion];
				expect(Number.isInteger(band)).toBe(true);
				expect(band).toBeGreaterThanOrEqual(1);
				expect(band).toBeLessThanOrEqual(5);
			}
			// Las bandas C-04 de Speaking son GR/LR/DM; PRON viene de speech.assess
			// (Azure), no de la transcripciÃ³n ni de estas anclas.
			expect(anchor.bands).not.toHaveProperty('pronunciation');
		}
	});
});

describe('H-403 Â· evaluaciÃ³n Speaking expone PS-2 y las 8 anclas C-04', () => {
	it('pack: 4 prompt + 4 calibration long_turn; PS-2 resuelto; renderPrompt Speaking PS-2 no null', async () => {
		void contentService();
		const content = contentService();
		const pack = await content.evaluation.calibrationPack();
		expect(pack.speaking.promptAnchors).toHaveLength(4);
		expect(pack.speaking.calibrationAnchors).toHaveLength(4);
		expect([...pack.speaking.promptAnchors, ...pack.speaking.calibrationAnchors]).toHaveLength(8);
		expect(pack.speaking.tasks['PS-2']?.instructions).toBeTruthy();
		expect(pack.speaking.taskTexts['PS-2']).toBeTruthy();

		// Transcript sintÃ©tico: solo se comprueba el render, no se usa ningÃºn texto
		// de C-04/C-02 Cambridge ni se imprime.
		const rendered = await content.evaluation.renderPrompt({
			kind: 'speaking',
			genre: 'long_turn',
			taskRef: 'PS-2',
			learnerText:
				'This is a short synthetic transcript used only to check that the speaking prompt renders.',
			mode: 'monologue',
			timing: { durationSeconds: 60, longPauses: 0, wordsPerMinute: 120 }
		});
		expect(rendered).not.toBeNull();
		if (rendered) {
			expect(rendered.kind).toBe('speaking');
			expect(rendered.genre).toBe('long_turn');
			expect(rendered.taskRef).toBe('PS-2');
			expect(rendered.prompt.length).toBeGreaterThan(0);
			expect(rendered.promptVersion).toMatch(/^speaking-eval@v1\+[0-9a-f]{8}$/);
			// El prompt Speaking final incluye la transcripciÃ³n sintÃ©tica y los
			// placeholders de duraciÃ³n/pausas/velocidad; no expone las anclas de
			// calibraciÃ³n (solo las 4 de prompt).
			expect(rendered.prompt).toContain('short synthetic transcript');
			expect(rendered.prompt).not.toContain('ANC-S2-LT-05');
			expect(rendered.prompt).not.toContain('ANC-S2-LT-06');
			expect(rendered.prompt).not.toContain('ANC-S2-LT-07');
			expect(rendered.prompt).not.toContain('ANC-S2-LT-08');
		}
	});
});


describe('H-403 Â· validateSpeakingOutput (eval-output-v1, GR/LR/DM, sin IC/GA)', () => {
	const transcript = [
		'[Long turn â€“ PS-2]',
		'I usually look after my younger brother at the weekend.',
		'[Part 4 â€“ question 1]',
		'What makes a good friend?',
		'[Part 4 â€“ question 2]',
		'A good friend listens carefully and gives honest advice.'
	].join('\n');
	const validOutput = () => ({
		schema_version: 'eval-output-v1',
		task_fulfilled: true,
		off_topic: false,
		criteria: [
			{
				criterion: 'grammatical_resource',
				band: 4,
				evidence: [{ quote: 'I usually look after my younger brother', note: 'Correct present simple.' }],
				reason: 'The verb forms are accurate.'
			},
			{
				criterion: 'lexical_resource',
				band: 3,
				evidence: [{ quote: 'gives honest advice', note: 'Appropriate topic vocabulary.' }],
				reason: 'The vocabulary is adequate.'
			},
			{
				criterion: 'discourse_management',
				band: 4,
				evidence: [{ quote: 'A good friend listens carefully', note: 'Clear answer.' }],
				reason: 'The answer is organised.'
			}
		],
		strength: { criterion: 'grammatical_resource', quote: 'I usually look after my younger brother', note: 'Good tense use.' },
		improvements: [
			{ criterion: 'lexical_resource', quote: 'gives honest advice', suggestion: 'Try a more precise adjective.' }
		]
	});

	it('acepta GR/LR/DM 0â€“5 y devuelve bands; sin PRON/IC/GA', () => {
		const content = contentService();
		const result = content.evaluation.validateSpeakingOutput({ output: validOutput(), transcript });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.bands).toEqual({ grammatical_resource: 4, lexical_resource: 3, discourse_management: 4 });
		expect(Object.keys(result.bands).sort()).toEqual([
			'discourse_management',
			'grammatical_resource',
			'lexical_resource'
		]);
		expect(result.dropped).toEqual({ evidence: 0, strength: false, improvements: 0 });
		expect(result.output.criteria.map((c) => c.criterion)).toEqual([
			'grammatical_resource',
			'lexical_resource',
			'discourse_management'
		]);
		// Bandas 0 y 5 admitidas; PRON se aporta desde Azure/H-412, nunca del LLM.
		const zero = validOutput();
		zero.criteria[0].band = 0;
		zero.criteria[1].band = 5;
		const zeroOk = content.evaluation.validateSpeakingOutput({ output: zero, transcript });
		expect(zeroOk.ok).toBe(true);
	});

	it('rechaza schema, IC/GA/PRON, criterios faltantes/duplicados y bandas fuera de 0â€“5', () => {
		const content = contentService();
		const cases: Array<[string, (value: ReturnType<typeof validOutput>) => void, string]> = [
			['schema_version', (value) => { (value as { schema_version: string }).schema_version = 'other'; }, 'schema.schema_version'],
			['IC', (value) => { (value.criteria as Array<{ criterion: string }>)[2].criterion = 'interactive_communication'; }, 'schema.criteria'],
			['GA', (value) => { (value.criteria as Array<{ criterion: string }>)[2].criterion = 'global_achievement'; }, 'schema.criteria'],
			['PRON', (value) => { (value.criteria as Array<{ criterion: string }>)[2].criterion = 'pronunciation'; }, 'schema.criteria'],
			['band >5', (value) => { value.criteria[0].band = 6; }, 'schema.criteria.0.band'],
			['band <0', (value) => { value.criteria[0].band = -1; }, 'schema.criteria.0.band'],
			['band float', (value) => { value.criteria[0].band = 3.5; }, 'schema.criteria.0.band'],
			['missing LR', (value) => { value.criteria = value.criteria.filter((c) => c.criterion !== 'lexical_resource'); }, 'criteria.lexical_resource: missing'],
			['repeated GR', (value) => { value.criteria = [value.criteria[0], ...value.criteria]; }, 'criteria.grammatical_resource: repeated']
		];
		for (const [label, mutate, expected] of cases) {
			const value = validOutput();
			mutate(value);
			const result = content.evaluation.validateSpeakingOutput({ output: value, transcript });
			expect(result.ok, label).toBe(false);
			if (result.ok) continue;
			expect(result.reasons.join('|'), label).toContain(expected);
		}
	});

	it('citas no verificables y mejoras >2 se descartan sin ocultar bandas; strength no verificable â†’ null', () => {
		const content = contentService();
		const value = validOutput();
		value.criteria[0].evidence = [
			{ quote: 'a phrase that is not in the transcript at all', note: 'Not real.' },
			{ quote: 'I usually look after my younger brother', note: 'Real.' }
		];
		value.strength = { criterion: 'grammatical_resource', quote: 'not in the transcript either', note: 'Not real.' };
		value.improvements = [
			{ criterion: 'lexical_resource', quote: 'gives honest advice', suggestion: 'First.' },
			{ criterion: 'discourse_management', quote: 'A good friend listens carefully', suggestion: 'Second.' },
			{ criterion: 'grammatical_resource', quote: 'I usually look after my younger brother', suggestion: 'Third.' }
		];
		const result = content.evaluation.validateSpeakingOutput({ output: value, transcript });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.bands).toEqual({ grammatical_resource: 4, lexical_resource: 3, discourse_management: 4 });
		expect(result.dropped).toEqual({ evidence: 1, strength: true, improvements: 1 });
		const grammar = result.output.criteria.find((c) => c.criterion === 'grammatical_resource');
		expect(grammar?.evidence).toHaveLength(1);
		expect(result.output.strength).toBeNull();
		expect(result.output.improvements).toHaveLength(2);
	});

	it('transcript ausente/vacÃ­o â†’ ok:false; sin transcript no se puede validar', () => {
		const content = contentService();
		expect(content.evaluation.validateSpeakingOutput({ output: validOutput(), transcript: '   ' })).toEqual({
			ok: false,
			reasons: ['transcript: missing']
		});
		expect(content.evaluation.validateSpeakingOutput({ output: validOutput(), transcript })).toMatchObject({ ok: true });
	});
});

