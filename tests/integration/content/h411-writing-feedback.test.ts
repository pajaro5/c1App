/**
 * H-411 Â· ValidaciÃ³n determinista y feedback de Writing (CU-16; evaluacion.md
 * Â§3/Â§7/Â§12, RN-10/RN-11/RN-12): schema `writing-feedback-v1`, citas con
 * offsets UTF-16, bandas omitidas sin evidencia, strength/mejoras, "Why this
 * band?", labels/Ïƒ/versiones y negativos de content:validate.
 *
 * Textos inventados (no del banco/libro); sin Ã­tems/claves; los descriptores y
 * next_step se leen en runtime de content/rubrics/writing-v2.yaml.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CONTENT_DIR, closeContentTest, contentService } from './helpers';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	AI_EVALUATION_LABEL,
	LOW_CONFIDENCE_LABEL,
	WRITING_FEEDBACK_CRITERIA,
	locateQuote,
	suggestionCopiesText
} from '../../../src/lib/server/modules/content/domain/writing-feedback';
import type {
	EvaluationCalibrationPack,
	WritingFeedbackView
} from '../../../src/lib/server/ports/content';

afterAll(async () => {
	await closeContentTest();
});

const TEXT =
	'The committee met on Monday. They discussed the new library plan in detail. Some residents were worried about the cost, but the chair explained the budget clearly. In the end, the plan was approved with two small changes. The chair said â€œthe plan is readyâ€ after the vote.';
const QUOTES = {
	content: 'They discussed the new library plan in detail.',
	ca: 'the chair explained the budget clearly',
	org: 'In the end, the plan was approved with two small changes.',
	lang: 'The chair said "the plan is ready" after the vote.',
	strength: 'They discussed the new library plan in detail.',
	improvement: 'The committee met on Monday.'
};
const SELF_ASSESSMENT = [
	{ criterion: 'content', band: 3 },
	{ criterion: 'communicative_achievement', band: 3 },
	{ criterion: 'organisation', band: 3 },
	{ criterion: 'language', band: 3 }
];

function makeOutput(overrides: {
	contentBand?: number;
	caBand?: number;
	orgBand?: number;
	langBand?: number;
	contentEvidence?: Array<{ quote: string; note: string }>;
	caEvidence?: Array<{ quote: string; note: string }>;
	orgEvidence?: Array<{ quote: string; note: string }>;
	langEvidence?: Array<{ quote: string; note: string }>;
	strengthQuote?: string;
	improvements?: Array<{ criterion: string; quote: string; suggestion: string }>;
} = {}): Record<string, unknown> {
	const evidence = (quote: string, note = 'shows the criterion') => [{ quote, note }];
	return {
		schema_version: 'eval-output-v1',
		task_fulfilled: true,
		off_topic: false,
		criteria: [
			{
				criterion: 'content',
				band: overrides.contentBand ?? 4,
				evidence: overrides.contentEvidence ?? evidence(QUOTES.content),
				reason: 'The plan is covered and the reader is informed.'
			},
			{
				criterion: 'communicative_achievement',
				band: overrides.caBand ?? 3,
				evidence: overrides.caEvidence ?? evidence(QUOTES.ca),
				reason: 'The tone fits a report to residents.'
			},
			{
				criterion: 'organisation',
				band: overrides.orgBand ?? 4,
				evidence: overrides.orgEvidence ?? evidence(QUOTES.org),
				reason: 'Paragraphs and links make the sequence clear.'
			},
			{
				criterion: 'language',
				band: overrides.langBand ?? 4,
				evidence: overrides.langEvidence ?? evidence(QUOTES.lang),
				reason: 'A range of structures and vocabulary is used accurately.'
			}
		],
		strength: {
			criterion: 'content',
			quote: overrides.strengthQuote ?? QUOTES.strength,
			note: 'A clear opening gives the reader the context.'
		},
		improvements: overrides.improvements ?? [
			{
				criterion: 'organisation',
				quote: QUOTES.improvement,
				suggestion: 'Open with a signpost that announces the purpose of the report.'
			},
			{
				criterion: 'language',
				quote: 'Some residents were worried about the cost, but the chair explained the budget clearly.',
				suggestion: 'Try a concession pattern such as "Although some people argued that..., the chair..."'
			}
		]
	};
}

let packPromise: Promise<EvaluationCalibrationPack> | null = null;
async function rubricPack(): Promise<EvaluationCalibrationPack> {
	if (!packPromise) packPromise = contentService().evaluation.calibrationPack();
	return packPromise;
}

function tempContent(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-h411-'));
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

describe('H-411 Â· content:validate y schema writing-feedback-v1', () => {
	it('content real = 78 (incluye writing-feedback-v1) y schema vÃ¡lido; feedback schema sin texto del alumno', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(result.filesChecked).toContain('content/schemas/writing-feedback-v1.json');
		const pack = await rubricPack();
		expect(pack.writing.rubric.zero).toBeTruthy();
	});

	it('negativos: schema con text/learnerText, required incompleto, evidence sin offsets, why con nextBandNextStep', () => {
		const mutations: Array<{ label: string; mutate: (schema: Record<string, unknown>) => void; expected: string }> = [
			{
				label: 'text del alumno en la vista',
				mutate: (schema) => {
					(schema.properties as Record<string, unknown>).text = { type: 'string' };
				},
				expected: 'properties.text: must not be in the feedback view'
			},
			{
				label: 'required sin strength',
				mutate: (schema) => {
					schema.required = (schema.required as string[]).filter((field) => field !== 'strength');
				},
				expected: 'required: must include strength'
			},
			{
				label: 'evidence sin start/end',
				mutate: (schema) => {
					const defs = schema.$defs as Record<string, { properties: Record<string, unknown> }>;
					delete defs.evidence!.properties.start;
				},
				expected: '$defs.evidence.properties: must include start'
			},
			{
				label: 'why con nextBandNextStep',
				mutate: (schema) => {
					const defs = schema.$defs as Record<string, { properties: Record<string, unknown> }>;
					defs.why!.properties.nextBandNextStep = { type: 'integer' };
				},
				expected: '$defs.why.properties.nextBandNextStep: not part of the H-411 contract'
			},
			{
				label: 'lowConfidenceSource sin enum',
				mutate: (schema) => {
					(schema.properties as Record<string, unknown>).lowConfidenceSource = { type: 'string' };
				},
				expected: 'properties.lowConfidenceSource'
			},
			{
				label: 'labels sin Low confidence',
				mutate: (schema) => {
					const props = (schema.properties as Record<string, Record<string, unknown>>).labels!
						.properties as Record<string, unknown>;
					props.lowConfidence = { const: 'High confidence' };
				},
				expected: 'properties.labels.lowConfidence'
			}
		];
		for (const mutation of mutations) {
			const dir = tempContent();
			try {
				const file = path.join(dir, 'schemas', 'writing-feedback-v1.json');
				const schema = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
				mutation.mutate(schema);
				fs.writeFileSync(file, JSON.stringify(schema, null, 2));
				const result = validateContentDir(dir, { displayRoot: dir });
				expect(
					result.errors.some(
						(error) =>
							error.file.replace(/\\/g, '/').includes('schemas/writing-feedback-v1.json') &&
							error.message.includes(mutation.expected)
					),
					mutation.label
				).toBe(true);
			} finally {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		}
	});
});

describe('H-411 Â· validateWritingOutput: citas, RN-10, strength y mejoras', () => {
	it('salida vÃ¡lida: ok, output conservado, sin dropped, partial=false', async () => {
		const result = await contentService().evaluation.validateWritingOutput({
			output: makeOutput(),
			text: TEXT
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.output).toEqual(makeOutput());
		expect(result.partial).toBe(false);
		expect(result.dropped).toEqual({ quotes: 0, improvements: 0, strength: false });
	});

	it('cita invÃ¡lida se descarta; criterio sin citas â†’ banda omitida y partial (RN-10), no reintento', async () => {
		const output = makeOutput({
			contentEvidence: [{ quote: 'This sentence is not in the text.', note: 'invented' }]
		});
		const validation = await contentService().evaluation.validateWritingOutput({ output, text: TEXT });
		expect(validation.ok).toBe(true);
		if (!validation.ok) return;
		expect(validation.partial).toBe(true);
		expect(validation.dropped.quotes).toBe(1);
		expect(validation.output).toEqual(output);
		const feedback = await contentService().evaluation.writingFeedback({ output, text: TEXT });
		expect(feedback.ok).toBe(true);
		if (!feedback.ok) return;
		const content = feedback.feedback.criteria.find((criterion) => criterion.criterion === 'content')!;
		expect(content).toEqual({ criterion: 'content', band: null, shown: false, why: null, evidence: [] });
		expect(feedback.feedback.partial).toBe(true);
		// Los otros 3 criterios sÃ­ muestran banda.
		expect(feedback.feedback.criteria.filter((criterion) => criterion.shown)).toHaveLength(3);
	});

	it('strength con cita invÃ¡lida â†’ null y partial; se conserva el resto', async () => {
		const output = makeOutput({ strengthQuote: 'A quote that does not exist.' });
		const validation = await contentService().evaluation.validateWritingOutput({ output, text: TEXT });
		expect(validation.ok).toBe(true);
		if (!validation.ok) return;
		expect(validation.partial).toBe(true);
		expect(validation.dropped.strength).toBe(true);
		expect(validation.dropped.quotes).toBe(1);
		const feedback = await contentService().evaluation.writingFeedback({ output, text: TEXT });
		expect(feedback.ok).toBe(true);
		if (!feedback.ok) return;
		expect(feedback.feedback.strength).toBeNull();
		expect(feedback.feedback.partial).toBe(true);
	});

	it('mejoras: cita invÃ¡lida o suggestion con 6+ palabras seguidas â†’ se descarta; >2 se recortan a 2; 0 permitido', async () => {
		// cita invÃ¡lida: se descarta la mejora.
		const badQuote = makeOutput({
			improvements: [
				{
					criterion: 'content',
					quote: 'Not in the learner text at all.',
					suggestion: 'Plan the report around three clear sections.'
				}
			]
		});
		const r1 = await contentService().evaluation.validateWritingOutput({ output: badQuote, text: TEXT });
		expect(r1.ok).toBe(true);
		if (r1.ok) {
			expect(r1.dropped.improvements).toBe(1);
			expect(r1.dropped.quotes).toBe(1);
		}
		const f1 = await contentService().evaluation.writingFeedback({ output: badQuote, text: TEXT });
		expect(f1.ok && f1.feedback.improvements).toEqual([]);

		// suggestion que copia 6+ palabras seguidas del texto â†’ se descarta.
		expect(suggestionCopiesText('Some residents were worried about the cost, so the plan changed.', TEXT)).toBe(true);
		expect(suggestionCopiesText('Some residents were worried, but the plan changed.', TEXT)).toBe(false);
		const copied = makeOutput({
			improvements: [
				{
					criterion: 'content',
					quote: QUOTES.improvement,
					suggestion: 'Some residents were worried about the cost, so the plan changed.'
				},
				{
					criterion: 'organisation',
					quote: QUOTES.org,
					suggestion: 'Use a linking phrase that signals the result.'
				}
			]
		});
		const f2 = await contentService().evaluation.writingFeedback({ output: copied, text: TEXT });
		expect(f2.ok).toBe(true);
		if (f2.ok) {
			expect(f2.feedback.improvements).toHaveLength(1);
			expect(f2.feedback.improvements[0]!.criterion).toBe('organisation');
		}

		// 3 mejoras â†’ se recortan a las 2 primeras (no schema error).
		const three = makeOutput({
			improvements: [
				{ criterion: 'organisation', quote: QUOTES.improvement, suggestion: 'Open with a signpost for the report.' },
				{ criterion: 'language', quote: QUOTES.ca, suggestion: 'Try a conditional structure in the conclusion.' },
				{ criterion: 'content', quote: QUOTES.org, suggestion: 'Add one reason that explains the decision.' }
			]
		});
		const v3 = await contentService().evaluation.validateWritingOutput({ output: three, text: TEXT });
		expect(v3.ok).toBe(true);
		if (v3.ok) expect(v3.dropped.improvements).toBe(1);
		const f3 = await contentService().evaluation.writingFeedback({ output: three, text: TEXT });
		expect(f3.ok).toBe(true);
		if (f3.ok) {
			expect(f3.feedback.improvements).toHaveLength(2);
			expect(f3.feedback.improvements.map((entry) => entry.criterion)).toEqual(['organisation', 'language']);
		}

		// Todas invÃ¡lidas â†’ 0 mejoras permitido.
		const none = makeOutput({
			improvements: [
				{
					criterion: 'content',
					quote: QUOTES.improvement,
					suggestion: 'Some residents were worried about the cost, so the plan changed.'
				}
			]
		});
		const f4 = await contentService().evaluation.writingFeedback({ output: none, text: TEXT });
		expect(f4.ok).toBe(true);
		if (f4.ok) expect(f4.feedback.improvements).toEqual([]);
	});

	it('schema/criterios invÃ¡lidos â†’ ok:false (auth reintenta): criterio faltante, repetido, banda fuera de rango, JSON roto', async () => {
		const base = makeOutput();
		const missing = {
			...base,
			criteria: (base.criteria as unknown[]).filter(
				(entry) => (entry as { criterion: string }).criterion !== 'language'
			)
		};
		const repeated = {
			...base,
			criteria: [...(base.criteria as unknown[]), (base.criteria as Array<{ criterion: string }>)[0]]
		};
		const badBand = {
			...base,
			criteria: (base.criteria as Array<Record<string, unknown>>).map((entry) =>
				entry.criterion === 'content' ? { ...entry, band: 6 } : entry
			)
		};
		for (const [label, output] of [
			['faltante', missing],
			['repetido', repeated],
			['banda 6', badBand],
			['no objeto', 'not json'],
			['sin strength', { ...base, strength: undefined }]
		] as const) {
			const result = await contentService().evaluation.validateWritingOutput({ output, text: TEXT });
			expect(result.ok, label).toBe(false);
			if (!result.ok) expect(result.reasons.length, label).toBeGreaterThan(0);
			const feedback = await contentService().evaluation.writingFeedback({ output, text: TEXT });
			expect(feedback.ok, label).toBe(false);
		}
	});
});

describe('H-411 Â· writingFeedback: citas/offsets, Why this band?, labels y versiones', () => {
	it('citas con offsets UTF-16 y quote = tramo original; normalizaciÃ³n de espacios, comillas y mayÃºsculas', async () => {
		// Comillas rectas en la cita frente a tipogrÃ¡ficas en el texto; mayÃºsculas y espacios distintos.
		const output = makeOutput({
			langEvidence: [{ quote: 'THE CHAIR SAID "the plan is ready" AFTER the vote.', note: 'quotes' }]
		});
		const validation = await contentService().evaluation.validateWritingOutput({ output, text: TEXT });
		expect(validation.ok).toBe(true);
		const result = await contentService().evaluation.writingFeedback({ output, text: TEXT });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const language = result.feedback.criteria.find((criterion) => criterion.criterion === 'language')!;
		expect(language.shown).toBe(true);
		expect(language.evidence).toHaveLength(1);
		const evidence = language.evidence[0]!;
		expect(evidence.quote).toBe(TEXT.slice(evidence.start, evidence.end));
		expect(evidence.quote).toBe('The chair said â€œthe plan is readyâ€ after the vote.');
		expect(evidence.start).toBeGreaterThan(0);
		expect(evidence.end).toBeGreaterThan(evidence.start);
		// locateQuote: primera apariciÃ³n normalizada.
		const match = locateQuote(TEXT, 'they discussed   the new library plan in detail.');
		expect(match).not.toBeNull();
		expect(TEXT.slice(match!.start, match!.end)).toBe(QUOTES.content);
		// El feedback no incluye el texto completo ni propiedades de texto del alumno.
		expect(result.feedback).not.toHaveProperty('text');
		expect(JSON.stringify(result.feedback)).not.toContain('The committee met on Monday. They discussed');
	});

	it('Why this band?: descriptor de la banda descrita mÃ¡s cercana por debajo y next_step/nextBand segÃºn rÃºbrica', async () => {
		const pack = await rubricPack();
		const criteria = pack.writing.rubric.criteria as Record<
			string,
			{ bands: Record<string, { descriptor: string; next_step: string | null }> }
		>;
		const contentBands = criteria.content!.bands;
		const zero = pack.writing.rubric.zero!;
		const expectations: Array<{
			band: number;
			describedBand: number;
			descriptor: string;
			nextStep: string | null;
			nextBand: number | null;
		}> = [
			{ band: 5, describedBand: 5, descriptor: contentBands['5']!.descriptor, nextStep: null, nextBand: null },
			{ band: 4, describedBand: 3, descriptor: contentBands['3']!.descriptor, nextStep: contentBands['3']!.next_step, nextBand: 5 },
			{ band: 3, describedBand: 3, descriptor: contentBands['3']!.descriptor, nextStep: contentBands['3']!.next_step, nextBand: 4 },
			{ band: 2, describedBand: 1, descriptor: contentBands['1']!.descriptor, nextStep: contentBands['1']!.next_step, nextBand: 3 },
			{ band: 1, describedBand: 1, descriptor: contentBands['1']!.descriptor, nextStep: contentBands['1']!.next_step, nextBand: 2 },
			{ band: 0, describedBand: 0, descriptor: zero, nextStep: contentBands['1']!.next_step, nextBand: 1 }
		];
		for (const expected of expectations) {
			const output = makeOutput({ contentBand: expected.band });
			const result = await contentService().evaluation.writingFeedback({ output, text: TEXT });
			expect(result.ok, `banda ${expected.band}`).toBe(true);
			if (!result.ok) continue;
			const content = result.feedback.criteria.find((criterion) => criterion.criterion === 'content')!;
			expect(content.band).toBe(expected.band);
			expect(content.why).toMatchObject({
				band: expected.band,
				describedBand: expected.describedBand,
				descriptor: expected.descriptor,
				nextStep: expected.nextStep,
				nextBand: expected.nextBand
			});
			expect(content.why!.descriptor).not.toBeNull();
			expect(content.why!.quotes).toEqual(content.evidence);
			expect(content.why!.reason).toBe('The plan is covered and the reader is informed.');
		}
	});

	it('orden: strength â†’ mejoras â†’ criterios; labels, Low confidence/Ïƒ/fuente, self-assessment y versiones RN-11', async () => {
		const pack = await rubricPack();
		const result = await contentService().evaluation.writingFeedback({
			output: makeOutput(),
			text: TEXT,
			selfAssessment: SELF_ASSESSMENT,
			lowConfidence: true,
			sigma: 15,
			lowConfidenceSource: 'calibration',
			versions: { model: 'deepseek-flash' }
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const feedback: WritingFeedbackView = result.feedback;
		expect(Object.keys(feedback).slice(0, 5)).toEqual([
			'schemaVersion',
			'strength',
			'improvements',
			'criteria',
			'selfAssessment'
		]);
		expect(feedback.schemaVersion).toBe('writing-feedback-v1');
		expect(feedback.strength).not.toBeNull();
		expect(feedback.strength!.quote).toBe(TEXT.slice(feedback.strength!.start, feedback.strength!.end));
		expect(feedback.improvements.length).toBeGreaterThanOrEqual(1);
		expect(feedback.improvements.length).toBeLessThanOrEqual(2);
		for (const improvement of feedback.improvements) {
			expect(improvement.quote).toBe(TEXT.slice(improvement.start, improvement.end));
		}
		expect(feedback.criteria.map((criterion) => criterion.criterion)).toEqual([...WRITING_FEEDBACK_CRITERIA]);
		expect(feedback.criteria.every((criterion) => criterion.shown)).toBe(true);
		expect(feedback.lowConfidence).toBe(true);
		expect(feedback.sigma).toBe(15);
		expect(feedback.lowConfidenceSource).toBe('calibration');
		expect(feedback.labels).toEqual({
			aiEvaluation: AI_EVALUATION_LABEL,
			lowConfidence: LOW_CONFIDENCE_LABEL
		});
		expect(feedback.selfAssessment).toEqual(SELF_ASSESSMENT);
		expect(feedback.partial).toBe(false);
		expect(feedback.versions).toEqual({
			promptVersion: pack.writing.promptVersion,
			rubricVersion: pack.writing.rubricVersion,
			anchorSetVersion: pack.writing.anchorSetVersion,
			model: 'deepseek-flash'
		});

		// Sin Low confidence: sigma 10, label null, fuente null.
		const calibrated = await contentService().evaluation.writingFeedback({
			output: makeOutput(),
			text: TEXT,
			lowConfidence: false,
			versions: { model: 'deepseek-flash' }
		});
		expect(calibrated.ok).toBe(true);
		if (calibrated.ok) {
			expect(calibrated.feedback.lowConfidence).toBe(false);
			expect(calibrated.feedback.sigma).toBe(10);
			expect(calibrated.feedback.lowConfidenceSource).toBeNull();
			expect(calibrated.feedback.labels.lowConfidence).toBeNull();
			expect(calibrated.feedback.selfAssessment).toBeNull();
		}

		// DispersiÃ³n/both y sigma explÃ­cito.
		const dispersion = await contentService().evaluation.writingFeedback({
			output: makeOutput(),
			text: TEXT,
			lowConfidence: true,
			lowConfidenceSource: 'both',
			sigma: 15,
			versions: { model: 'deepseek-flash' }
		});
		expect(dispersion.ok && dispersion.feedback.lowConfidenceSource).toBe('both');

		// AutoevaluaciÃ³n incompleta â†’ null (la valida auth; content no rompe la vista).
		const noSelf = await contentService().evaluation.writingFeedback({
			output: makeOutput(),
			text: TEXT,
			selfAssessment: [{ criterion: 'content', band: 3 }]
		});
		expect(noSelf.ok && noSelf.feedback.selfAssessment).toBeNull();
	});
});

