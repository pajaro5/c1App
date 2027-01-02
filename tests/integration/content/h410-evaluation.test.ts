/**
 * H-410 Â· C-04 / evaluaciÃ³n: anclas (40), rÃºbricas, prompts, schema JSON,
 * scoring y referencia externa sin textos; API `getContent().evaluation`
 * (pack de calibraciÃ³n, render de prompt, prompt de chunk).
 *
 * Los textos de las anclas C-04, los descriptores de rÃºbrica y las consignas
 * se leen en runtime de content/; NO se copian a este archivo ni se imprimen.
 * No se copian textos de Cambridge (solo enlaces/notas/bandas). Sin BD: la API
 * de evaluaciÃ³n lee YAML/JSON versionado.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTENT_DIR, closeContentTest, contentService } from './helpers';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	EVALUATION_OUTPUT_SCHEMA_VERSION,
	WRITING_CRITERIA,
	SPEAKING_LONG_TURN_CRITERIA,
	floorMean,
	splitPromptVersion
} from '../../../src/lib/server/modules/content/domain/evaluation';
import type {
	EvaluationAnchor,
	EvaluationCalibrationPack,
	EvaluationExternalReference
} from '../../../src/lib/server/ports/content';

const tempDirs: string[] = [];

beforeAll(() => {
	// helpers abre el pool de tests; la API de evaluaciÃ³n no consulta BD.
	void contentService();
});
afterAll(async () => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	await closeContentTest();
});

function copyContentDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-h410-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function readYaml(dir: string, relative: string): Record<string, unknown> {
	return YAML.parse(fs.readFileSync(path.join(dir, relative), 'utf8')) as Record<string, unknown>;
}

function writeYaml(dir: string, relative: string, data: unknown): void {
	fs.writeFileSync(path.join(dir, relative), YAML.stringify(data));
}

function writeJson(dir: string, relative: string, data: unknown): void {
	fs.writeFileSync(path.join(dir, relative), `${JSON.stringify(data, null, 2)}\n`);
}

function readJson(dir: string, relative: string): Record<string, unknown> {
	return JSON.parse(fs.readFileSync(path.join(dir, relative), 'utf8')) as Record<string, unknown>;
}

let pack: EvaluationCalibrationPack;
let external: EvaluationExternalReference;

beforeAll(async () => {
	const evaluation = contentService().evaluation;
	pack = await evaluation.calibrationPack();
	external = await evaluation.externalReference();
});

function writingCheck(anchor: EvaluationAnchor): void {
	expect(anchor.rubric, anchor.id).toBe('writing-v2');
	expect(anchor.status, anchor.id).toBe('draft');
	expect(anchor.graderType, anchor.id).toBe('ai');
	expect(anchor.gradingRuns, anchor.id).toHaveLength(2);
	expect(Object.keys(anchor.bands).sort(), anchor.id).toEqual([...WRITING_CRITERIA].sort());
	expect(anchor.text, anchor.id).toBeTruthy();
	expect(anchor.transcript, anchor.id).toBeUndefined();
	expect(anchor.regrades, anchor.id).toBeInstanceOf(Array);
	expect(anchor.justification, anchor.id).toBeTruthy();
	for (const criterion of WRITING_CRITERIA) {
		const regrade = anchor.regrades?.find((entry) => entry.criterion === criterion);
		const fromRuns = floorMean([
			anchor.gradingRuns[0]?.[criterion] ?? 0,
			anchor.gradingRuns[1]?.[criterion] ?? 0
		]);
		expect(anchor.bands[criterion], `${anchor.id}.${criterion}`).toBe(regrade ? regrade.band : fromRuns);
	}
}

function speakingCheck(anchor: EvaluationAnchor): void {
	expect(anchor.rubric, anchor.id).toBeNull();
	expect(anchor.status, anchor.id).toBe('draft');
	expect(anchor.graderType, anchor.id).toBe('ai');
	expect(anchor.gradingRuns, anchor.id).toHaveLength(2);
	expect(Object.keys(anchor.bands).sort(), anchor.id).toEqual([...SPEAKING_LONG_TURN_CRITERIA].sort());
	expect(anchor.transcript, anchor.id).toBeTruthy();
	expect(anchor.text, anchor.id).toBeUndefined();
	expect(anchor.regrades, anchor.id).toBeUndefined();
	expect(anchor.durationSeconds, anchor.id).toBeGreaterThan(0);
	expect(anchor.longPauses, anchor.id).toBeGreaterThanOrEqual(0);
	expect(anchor.wordsPerMinute, anchor.id).toBeGreaterThan(0);
	for (const criterion of SPEAKING_LONG_TURN_CRITERIA) {
		expect(anchor.bands[criterion], `${anchor.id}.${criterion}`).toBe(
			floorMean([
				anchor.gradingRuns[0]?.[criterion] ?? 0,
				anchor.gradingRuns[1]?.[criterion] ?? 0
			])
		);
	}
}

describe('H-410 Â· content:validate (81 archivos: 27 base/R1/R2/C-07 + 50 de H-410)', () => {
	it('el content/ real valida sin errores e incluye anclas, rÃºbricas, prompts, schema y scoring', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		for (const file of [
			'content/rubrics/writing-v1.yaml',
			'content/rubrics/writing-v2.yaml',
			'content/rubrics/speaking-v1.yaml',
			'content/prompts/writing-eval-v1.md',
			'content/prompts/speaking-eval-v1.md',
			'content/scoring/conversion-v1.yaml',
			'content/schemas/eval-output-v1.json',
			'content/anchors/writing/tasks.yaml',
			'content/anchors/external-references.yaml',
			'content/anchors/external-check-2026-12-23.yaml'
		]) {
			expect(result.filesChecked).toContain(file);
		}
		expect(
			result.filesChecked.filter((file) => /content\/anchors\/(writing\/essay|writing\/email_letter|speaking\/long_turn)\/ANC-/.test(file))
		).toHaveLength(40);
	});

	it('negativos: banda final incoherente, ancla no draft, prompt con ancla de calibraciÃ³n, schema, rÃºbrica, external con texto y scoring', () => {
		// 1) banda final de Content incoherente con regrade/media.
		{
			const dir = copyContentDir();
			const relative = 'anchors/writing/essay/ANC-W1-ESS-01.yaml';
			const doc = readYaml(dir, relative);
			const id = String(doc.id);
			const bands = doc.bands as Record<string, number>;
			bands.content = ((bands.content ?? 0) + 1) % 6;
			writeYaml(dir, relative, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			const hits = result.errors.filter((error) => error.itemId === id);
			expect(hits.some((hit) => hit.message.startsWith('bands.content: must be'))).toBe(true);
		}
		// 2) ancla validada (debe seguir draft hasta la referencia externa).
		{
			const dir = copyContentDir();
			const relative = 'anchors/speaking/long_turn/ANC-S2-LT-01.yaml';
			const doc = readYaml(dir, relative);
			const id = String(doc.id);
			doc.status = 'validated';
			writeYaml(dir, relative, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			const hits = result.errors.filter((error) => error.itemId === id);
			expect(hits.some((hit) => hit.message.includes('anchors must remain draft'))).toBe(true);
		}
		// 3) prompt con un ancla de calibraciÃ³n dentro (id y texto).
		{
			const dir = copyContentDir();
			const calibration = pack.writing.calibrationAnchors[0]!;
			const relative = 'prompts/writing-eval-v1.md';
			const file = path.join(dir, relative);
			const original = fs.readFileSync(file, 'utf8');
			fs.writeFileSync(
				file,
				original.replace('## Output schema', `## Anchor\n${calibration.id}\n${calibration.text ?? ''}\n\n## Output schema`)
			);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('prompts/writing-eval-v1.md') &&
						error.message.includes(`calibration anchor ${calibration.id}`)
				)
			).toBe(true);
		}
		// 4) prompt con rÃºbrica desconocida.
		{
			const dir = copyContentDir();
			const relative = 'prompts/writing-eval-v1.md';
			const file = path.join(dir, relative);
			const original = fs.readFileSync(file, 'utf8');
			fs.writeFileSync(file, original.replace('rubric: writing-v2', 'rubric: writing-v9'));
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('prompts/writing-eval-v1.md') &&
						error.message.includes('unknown rubric writing-v9')
				)
			).toBe(true);
		}
		// 5) schema sin `required` completo.
		{
			const dir = copyContentDir();
			const relative = 'schemas/eval-output-v1.json';
			const schema = readJson(dir, relative);
			schema.required = (schema.required as string[]).filter((field) => field !== 'improvements');
			writeJson(dir, relative, schema);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(result.errors.some((error) => error.message.includes('required: must include improvements'))).toBe(true);
		}
		// 6) rÃºbrica sin la banda 3 de un criterio.
		{
			const dir = copyContentDir();
			const relative = 'rubrics/writing-v2.yaml';
			const doc = readYaml(dir, relative);
			const criteria = doc.criteria as Record<string, { bands: Record<string, unknown> }>;
			delete criteria.content!.bands['3'];
			writeYaml(dir, relative, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(result.errors.some((error) => error.message.includes('bands.3: is required'))).toBe(true);
		}
		// 7) referencia externa con un campo de texto (no permitido: solo enlaces/notas/bandas).
		{
			const dir = copyContentDir();
			const relative = 'anchors/external-references.yaml';
			const doc = readYaml(dir, relative);
			const writing = doc.writing as Array<{ samples: Array<Record<string, unknown>> }>;
			writing[0]!.samples[0]!.text = 'not allowed';
			writeYaml(dir, relative, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('external-references.yaml') &&
						error.message.includes('sample field text is not allowed')
				)
			).toBe(true);
		}
		// 8) check externo con un texto (no permitido).
		{
			const dir = copyContentDir();
			const relative = 'anchors/external-check-2026-12-23.yaml';
			const doc = readYaml(dir, relative);
			const samples = doc.samples as Array<Record<string, unknown>>;
			samples[0]!.text = 'not allowed';
			writeYaml(dir, relative, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				result.errors.some(
					(error) =>
						error.file.replace(/\\/g, '/').includes('external-check-2026-12-23.yaml') &&
						error.message.includes('not allowed (no texts)')
				)
			).toBe(true);
		}
		// 9) scoring con puntos no monÃ³tonos.
		{
			const dir = copyContentDir();
			const relative = 'scoring/conversion-v1.yaml';
			const doc = readYaml(dir, relative);
			const sections = doc.sections as Record<string, { points: number[][] }>;
			sections.reading!.points = [
				[50, 210],
				[17, 142]
			];
			writeYaml(dir, relative, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(result.errors.some((error) => error.message.includes('points: marks and scale must increase'))).toBe(true);
		}
	});
});

describe('H-410 Â· pack de calibraciÃ³n C-04 (Writing 32; Speaking 8 expuesto)', () => {
	it('Writing: 8 prompt (4 essay + 4 email) + 24 calibration (12+12); Speaking: 4 + 4; todas draft/ai/2 runs', () => {
		const writing = pack.writing;
		const speaking = pack.speaking;
		expect(writing.kind).toBe('writing');
		expect(writing.promptAnchors).toHaveLength(8);
		expect(writing.calibrationAnchors).toHaveLength(24);
		expect(writing.promptAnchors.filter((anchor) => anchor.genre === 'essay')).toHaveLength(4);
		expect(writing.promptAnchors.filter((anchor) => anchor.genre === 'email_letter')).toHaveLength(4);
		expect(writing.calibrationAnchors.filter((anchor) => anchor.genre === 'essay')).toHaveLength(12);
		expect(writing.calibrationAnchors.filter((anchor) => anchor.genre === 'email_letter')).toHaveLength(12);
		expect(speaking.promptAnchors).toHaveLength(4);
		expect(speaking.calibrationAnchors).toHaveLength(4);
		expect(speaking.promptAnchors.every((anchor) => anchor.genre === 'long_turn')).toBe(true);
		expect(speaking.calibrationAnchors.every((anchor) => anchor.genre === 'long_turn')).toBe(true);
		expect([...writing.promptAnchors, ...writing.calibrationAnchors]).toHaveLength(32);
		expect([...speaking.promptAnchors, ...speaking.calibrationAnchors]).toHaveLength(8);
		for (const anchor of writing.promptAnchors) writingCheck(anchor);
		for (const anchor of writing.calibrationAnchors) writingCheck(anchor);
		for (const anchor of speaking.promptAnchors) speakingCheck(anchor);
		for (const anchor of speaking.calibrationAnchors) speakingCheck(anchor);
		// Sets disjuntos y sin ids repetidos.
		const ids = [...writing.promptAnchors, ...writing.calibrationAnchors, ...speaking.promptAnchors, ...speaking.calibrationAnchors].map(
			(anchor) => anchor.id
		);
		expect(new Set(ids).size).toBe(40);
		// Writing: 17 anclas con Content recalificado con writing-v2 (regrade) y media final.
		const regraded = [...writing.promptAnchors, ...writing.calibrationAnchors].filter((anchor) =>
			(anchor.regrades ?? []).some(
				(regrade) => regrade.criterion === 'content' && regrade.band !== regrade.previousBand
			)
		);
		expect(regraded.length).toBe(17);
		expect(writing.anchorSetVersion).toBe('anchors-writing-v1');
		expect(speaking.anchorSetVersion).toBe('anchors-speaking-v1');
	});

	it('versiones, digests, prompt/rubric/schema y tareas: writing-eval@v1+sha8 y writing-v2; eval-output-v1', () => {
		expect(pack.outputSchemaVersion).toBe(EVALUATION_OUTPUT_SCHEMA_VERSION);
		expect(pack.writing.rubricVersion).toBe('writing-v2');
		expect(pack.speaking.rubricVersion).toBe('speaking-v1');
		expect(pack.writing.prompt.version).toBe('writing-eval-v1');
		expect(pack.speaking.prompt.version).toBe('speaking-eval-v1');
		expect(pack.writing.promptVersion).toMatch(/^writing-eval@v1\+[0-9a-f]{8}$/);
		expect(pack.speaking.promptVersion).toMatch(/^speaking-eval@v1\+[0-9a-f]{8}$/);
		expect(pack.writing.promptVersion).toBe(pack.writing.prompt.promptVersion);
		expect(splitPromptVersion(pack.writing.promptVersion)).toMatchObject({
			name: 'writing-eval',
			revision: 'v1'
		});
		for (const digest of [
			pack.writing.promptDigest,
			pack.writing.rubricDigest,
			pack.writing.anchorsDigest,
			pack.writing.outputSchemaDigest
		]) {
			expect(digest).toMatch(/^[0-9a-f]{64}$/);
		}
		expect(pack.writing.promptDigest).toBe(pack.writing.prompt.digest);
		expect(pack.writing.rubricDigest).toBe(pack.writing.rubric.digest);
		expect(pack.writing.outputSchemaDigest).toBe(pack.writing.outputSchema.digest);
		expect(pack.writing.prompt.status).toBe('draft');
		expect(pack.writing.prompt.temperature).toBe(0.2);
		expect(pack.writing.prompt.runs).toBe(2);
		expect(pack.writing.prompt.template).not.toContain('---');
		expect(pack.writing.prompt.template).toContain('{{learner_text}}');
		for (const criterion of WRITING_CRITERIA) {
			expect(pack.writing.rubric.text).toContain(criterion);
		}
		expect(pack.writing.rubric.text).toContain('Band 5:');
		expect(pack.writing.rubric.text).toContain('Band 3:');
		expect(pack.writing.rubric.text).toContain('Band 1:');
		// Schema JSON: eval-output-v1 con criterios, bandas 0-5, 1-3 citas y 1-2 mejoras.
		const schema = pack.writing.outputSchema.jsonSchema as Record<string, unknown>;
		expect(pack.writing.outputSchema.version).toBe('eval-output-v1');
		expect(JSON.parse(pack.writing.outputSchema.text)).toEqual(schema);
		expect(schema.$schema).toContain('json-schema.org');
		const props = schema.properties as Record<string, unknown>;
		expect((props.schema_version as { const: string }).const).toBe('eval-output-v1');
		const defs = schema.$defs as Record<string, { properties?: Record<string, { enum?: string[] }> }>;
		const enumValues = defs.criterion_result?.properties?.criterion?.enum ?? [];
		for (const criterion of [
			...WRITING_CRITERIA,
			...SPEAKING_LONG_TURN_CRITERIA
		]) {
			expect(enumValues).toContain(criterion);
		}
		// Tareas: consignas resueltas (PW-1 de production-prompts; AT-* de tasks.yaml; PS-2 de production-prompts).
		expect(Object.keys(pack.writing.tasks).sort()).toEqual(['AT-E2', 'AT-L1', 'AT-L2', 'PW-1']);
		for (const ref of ['PW-1', 'AT-E2', 'AT-L1', 'AT-L2']) {
			expect(pack.writing.tasks[ref]?.instructions, ref).toBeTruthy();
			expect(pack.writing.taskTexts[ref], ref).toContain('Instructions:');
		}
		expect(pack.speaking.tasks['PS-2']?.instructions).toBeTruthy();
		expect(pack.speaking.taskTexts['PS-2']).toContain('Instructions:');
	});
});

describe('H-410 Â· referencia externa Â§6.4 sin textos Cambridge', () => {
	it('13 muestras Writing + 7 notas Speaking; check writing-v1/Claude; mÃ©tricas 69 % Content/âˆ’1,23 y 88 %/âˆ’0,38; no vigente', () => {
		expect(external.present).toBe(true);
		expect(external.referencesVersion).toBe('0.1.0');
		expect(external.references?.writingSamples).toBe(13);
		expect(external.references?.speakingSamples).toBe(7);
		expect(external.references?.writingSources.length).toBe(2);
		expect(external.references?.speakingSources.length).toBe(3);
		expect(external.references?.notUsed.length).toBe(1);
		expect(external.referenceRubric).toBe('writing-v1');
		expect(external.check).not.toBeNull();
		const check = external.check!;
		expect(check).toMatchObject({
			grader: 'claude-opus-5-6',
			graderType: 'ai',
			gradedAt: '2026-12-23',
			rubric: 'writing-v1',
			passed: false
		});
		expect(check.samples).toHaveLength(13);
		const content = check.summary.perCriterion['content']!;
		expect(content).toMatchObject({ exact: 1, within1: 9, n: 13, meanBias: -1.23 });
		expect(content.within1Pct).toBeCloseTo(69.23, 1);
		expect(check.summary.perCriterion['communicative_achievement']).toMatchObject({
			exact: 6,
			within1: 12,
			n: 13,
			meanBias: 0
		});
		expect(check.summary.perCriterion['organisation']).toMatchObject({
			exact: 6,
			within1: 12,
			n: 13,
			meanBias: -0.31
		});
		expect(check.summary.perCriterion['language']).toMatchObject({
			exact: 9,
			within1: 13,
			n: 13,
			meanBias: 0
		});
		expect(check.summary.total).toMatchObject({
			exact: 22,
			within1: 46,
			n: 52,
			meanBias: -0.38
		});
		expect(check.summary.total.within1Pct).toBeCloseTo(88.46, 1);
		expect(check.summary.total.exactPct).toBeCloseTo(42.31, 1);
		// La puerta Â§6.4 exige un check vigente (Writing writing-v2/DeepSeek) que hoy no existe.
		expect(external.current).toBe(false);
		expect(external.currentPassing).toBe(false);
		expect(external.note).toMatch(/writing-v2/);
		expect(external.note?.toLowerCase()).toContain('low confidence');
		// Sin textos de Cambridge: solo enlaces, notas, refs y bandas en el objeto.
		const json = JSON.stringify(external);
		for (const forbidden of ['"text"', '"transcript"', '"commentary"']) {
			expect(json, forbidden).not.toContain(forbidden);
		}
		const forbiddenKeys = new Set(['text', 'transcript', 'commentary', 'body', 'sample_text']);
		const walk = (value: unknown): void => {
			if (Array.isArray(value)) {
				for (const entry of value) walk(entry);
			} else if (value && typeof value === 'object') {
				for (const [key, entry] of Object.entries(value)) {
					expect(forbiddenKeys.has(key), `external reference key ${key}`).toBe(false);
					walk(entry);
				}
			}
		};
		walk(external);
		for (const source of external.references?.writingSources ?? []) {
			expect(source.source).toMatch(/^https:\/\//);
			for (const sample of source.samples) {
				expect(Object.keys(sample).sort()).toEqual(['bands', 'genre', 'ref']);
				expect(sample.bands).toHaveLength(4);
			}
		}
		for (const source of external.references?.speakingSources ?? []) {
			expect(source.source).toMatch(/^https:\/\//);
			for (const sample of source.samples) {
				expect(Object.keys(sample).sort()).toEqual(['bands', 'ref']);
				expect(sample.bands).toHaveLength(3);
			}
		}
		for (const sample of check.samples) {
			expect(Object.keys(sample).sort()).toEqual(['pass1', 'pass2', 'ref']);
		}
	});
});

describe('H-410 Â· renderPrompt: rÃºbricaâ†’anclas de promptâ†’schemaâ†’tareaâ†’texto; nunca calibraciÃ³n', () => {
	it('Writing (32 anclas): prompt completo, solo las 4 anclas prompt del gÃ©nero, sin anclas de calibraciÃ³n', async () => {
		const evaluation = contentService().evaluation;
		const writing = pack.writing;
		for (const anchor of [...writing.promptAnchors, ...writing.calibrationAnchors]) {
			if (anchor.genre === 'long_turn') continue;
			const rendered = await evaluation.renderPrompt({
				kind: 'writing',
				genre: anchor.genre,
				taskRef: anchor.taskRef,
				learnerText: anchor.text as string
			});
			expect(rendered, anchor.id).not.toBeNull();
			const out = rendered!;
			expect(out).toMatchObject({
				promptVersion: writing.promptVersion,
				rubricVersion: 'writing-v2',
				anchorSetVersion: 'anchors-writing-v1',
				outputSchemaVersion: 'eval-output-v1',
				kind: 'writing',
				genre: anchor.genre,
				taskRef: anchor.taskRef
			});
			expect(out.prompt).not.toContain('{{');
			expect(out.prompt).toContain(anchor.text);
			expect(out.prompt).toContain(writing.rubric.text);
			expect(out.prompt).toContain(writing.outputSchema.text);
			expect(out.prompt).toContain(writing.taskTexts[anchor.taskRef] as string);
			expect(out.prompt).toContain('<learner_text>');
			expect(out.prompt).toContain('</learner_text>');
			// Las 4 anclas prompt del gÃ©nero sÃ­ estÃ¡n; las de calibraciÃ³n y las del otro gÃ©nero no.
			const promptAnchors = writing.promptAnchors.filter((entry) => entry.genre === anchor.genre);
			expect(promptAnchors).toHaveLength(4);
			for (const promptAnchor of promptAnchors) {
				expect(out.prompt).toContain(`Anchor ${promptAnchor.id}`);
				expect(out.prompt).toContain(promptAnchor.text as string);
			}
			for (const calibrationAnchor of writing.calibrationAnchors) {
				expect(out.prompt).not.toContain(calibrationAnchor.id);
				// El texto del ancla evaluada ES el learner_text; las demÃ¡s de calibraciÃ³n no entran.
				if (calibrationAnchor.id !== anchor.id) {
					expect(out.prompt).not.toContain(calibrationAnchor.text as string);
				}
			}
			for (const other of writing.promptAnchors.filter((entry) => entry.genre !== anchor.genre)) {
				expect(out.prompt).not.toContain(other.id);
			}
			// Orden: rÃºbrica antes que anclas, anclas antes que schema, schema antes que tarea, tarea antes que texto.
			const positions = [
				out.prompt.indexOf(writing.rubric.text),
				out.prompt.indexOf(`Anchor ${promptAnchors[0]!.id}`),
				out.prompt.indexOf(writing.outputSchema.text),
				out.prompt.indexOf(writing.taskTexts[anchor.taskRef] as string),
				// El tag real es el Ãºltimo: las reglas mencionan <learner_text> antes.
				out.prompt.lastIndexOf('<learner_text>')
			];
			expect(positions.every((position) => position >= 0)).toBe(true);
			expect([...positions].sort((a, b) => a - b)).toEqual(positions);
		}
	});

	it('Speaking (8 anclas) requiere timing y mode; usa transcript y no las anclas de calibraciÃ³n', async () => {
		const evaluation = contentService().evaluation;
		const speaking = pack.speaking;
		for (const anchor of [...speaking.promptAnchors, ...speaking.calibrationAnchors]) {
			const rendered = await evaluation.renderPrompt({
				kind: 'speaking',
				genre: 'long_turn',
				taskRef: anchor.taskRef,
				learnerText: anchor.transcript as string,
				mode: 'monologue',
				timing: {
					durationSeconds: anchor.durationSeconds as number,
					longPauses: anchor.longPauses as number,
					wordsPerMinute: anchor.wordsPerMinute as number
				}
			});
			expect(rendered, anchor.id).not.toBeNull();
			const out = rendered!;
			expect(out).toMatchObject({
				promptVersion: speaking.promptVersion,
				rubricVersion: 'speaking-v1',
				anchorSetVersion: 'anchors-speaking-v1'
			});
			expect(out.prompt).not.toContain('{{');
			expect(out.prompt).toContain(anchor.transcript as string);
			expect(out.prompt).toContain(speaking.rubric.text);
			expect(out.prompt).toContain(speaking.taskTexts['PS-2'] as string);
			for (const promptAnchor of speaking.promptAnchors) {
				expect(out.prompt).toContain(`Anchor ${promptAnchor.id}`);
			}
			for (const calibrationAnchor of speaking.calibrationAnchors) {
				expect(out.prompt).not.toContain(calibrationAnchor.id);
				// El transcript del ancla evaluada ES el learner_text; las demÃ¡s no entran.
				if (calibrationAnchor.id !== anchor.id) {
					expect(out.prompt).not.toContain(calibrationAnchor.transcript as string);
				}
			}
			expect(out.prompt).toContain('Mode: monologue');
			expect(out.prompt).toContain(`duration ${anchor.durationSeconds} s`);
		}
		// Sin timing no hay prompt de Speaking.
		expect(
			await evaluation.renderPrompt({
				kind: 'speaking',
				genre: 'long_turn',
				taskRef: 'PS-2',
				learnerText: 'Some transcript.'
			})
		).toBeNull();
	});

	it('null: taskRef desconocido, texto vacÃ­o, gÃ©nero incompatible o kind/genre cruzados', async () => {
		const evaluation = contentService().evaluation;
		const anchor = pack.writing.calibrationAnchors.find((entry) => entry.genre === 'essay')!;
		expect(
			await evaluation.renderPrompt({
				kind: 'writing',
				genre: 'essay',
				taskRef: 'NO-EXISTE',
				learnerText: anchor.text as string
			})
		).toBeNull();
		expect(
			await evaluation.renderPrompt({
				kind: 'writing',
				genre: 'essay',
				taskRef: anchor.taskRef,
				learnerText: '   '
			})
		).toBeNull();
		expect(
			await evaluation.renderPrompt({
				kind: 'writing',
				genre: 'long_turn',
				taskRef: anchor.taskRef,
				learnerText: anchor.text as string
			})
		).toBeNull();
		expect(
			await evaluation.renderPrompt({
				kind: 'speaking',
				genre: 'essay',
				taskRef: 'PS-2',
				learnerText: anchor.text as string,
				timing: { durationSeconds: 60, longPauses: 1, wordsPerMinute: 140 }
			})
		).toBeNull();
		// Tarea de email_letter con gÃ©nero essay: no se cruzan consigna y anclas.
		expect(
			await evaluation.renderPrompt({
				kind: 'writing',
				genre: 'essay',
				taskRef: 'AT-L1',
				learnerText: anchor.text as string
			})
		).toBeNull();
	});
});

describe('H-410 Â· prompt capture-chunk-v1 para el ChunkProposer real', () => {
	it('capturePrompt/captureChunkPrompt: versiÃ³n, template con selection+sentence, sin frontmatter', async () => {
		const evaluation = contentService().evaluation;
		const prompt = await evaluation.capturePrompt();
		expect(prompt).toMatchObject({
			version: 'capture-chunk-v1',
			promptVersion: 'capture-chunk-v1',
			outputSchema: 'capture-chunk-v1'
		});
		expect(prompt.digest).toMatch(/^[0-9a-f]{64}$/);
		expect(prompt.template).not.toContain('---');
		// Sin placeholders: el prompt declara Input (JSON) y el adaptador envÃ­a {selection, sentence} como mensaje de usuario.
		expect(prompt.template).toContain('Input (JSON)');
		expect(prompt.template).toContain('proposed_chunk');
		expect(await evaluation.captureChunkPrompt()).toEqual(prompt);
	});
});

