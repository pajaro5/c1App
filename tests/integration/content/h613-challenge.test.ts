/**
 * H-613 Â· ImpugnaciÃ³n y panel IA (Writing / H-411; `evaluacion.md` Â§8/Â§8.1).
 *
 * Content: valida `content/prompts/challenge-v1.md` (+1 â†’ `content:validate`
 * 86; prompt/rÃºbrica/anclas existentes sin cambios) y expone
 * `renderChallengePrompt`, `validateChallengeOutput` y `challengeAnchors`.
 * Sin BD/LLM real; textos de alumno sintÃ©ticos; no se copian consignas,
 * anclas, textos de alumnos ni Ã­tems; no hay 20 casos nuevos.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
	CONTENT_DIR,
	closeContentTest,
	contentService
} from './helpers';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	challengePromptVersion,
	loadChallengePrompt,
	CHALLENGE_PROMPT_RELATIVE
} from '../../../src/lib/server/modules/content/infrastructure/challenge-content';
import {
	challengeAnchors as selectChallengeAnchors,
	validateChallengeOutput,
	type ChallengeAnchor
} from '../../../src/lib/server/modules/content/domain/challenge';

const tempDirs: string[] = [];
afterAll(async () => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	await closeContentTest();
});

const LEARNER_TEXT =
	'Online courses are flexible, so many adults can study after work. However, some learners miss direct contact with a teacher. In my view, a mix of both works best for most people.';
const LEARNER_QUOTE = 'Online courses are flexible';
const TASK_REF = 'AT-E2';
const GENRE = 'essay' as const;

const validOutput = () => ({
	schema_version: 'challenge-v1',
	criterion: 'content',
	band: 3,
	evidence: [
		{ quote: 'many adults can study after work', note: 'A clear example.' },
		{ quote: 'some learners miss direct contact with a teacher', note: 'A contrast.' }
	],
	explanation: 'The response answers the task and the ideas are easy to follow.',
	learner_quote_supports_higher_band: false
});

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h613-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function promptErrors(result: { errors: ContentValidationError[] }): ContentValidationError[] {
	return result.errors.filter((error) =>
		error.file.replace(/\\/g, '/').includes('prompts/challenge-v1.md')
	);
}

function withPromptMutation(mutate: (raw: string) => string): ContentValidationError[] {
	const dir = tempContentCopy();
	const promptPath = path.join(dir, CHALLENGE_PROMPT_RELATIVE);
	fs.writeFileSync(
		promptPath,
		mutate(fs.readFileSync(promptPath, 'utf8').replace(/\r\n/g, '\n')),
		'utf8'
	);
	const result = validateContentDir(dir, { displayRoot: dir });
	const errors = promptErrors(result);
	fs.rmSync(dir, { recursive: true, force: true });
	return errors;
}

describe('H-613 Â· prompt challenge-v1 validado (content:validate 89)', () => {
	it('content:validate real = 89; prompt vÃ¡lido con placeholders, datos, salida y reglas; sin archivos content nuevos', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(
			result.filesChecked.some((file) => file.replace(/\\/g, '/').endsWith('prompts/challenge-v1.md'))
		).toBe(true);

		const loaded = loadChallengePrompt(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(1);
		expect(loaded.prompt).not.toBeNull();
		const prompt = loaded.prompt!;
		expect(prompt.version).toBe('challenge-v1');
		expect(prompt.outputSchema).toBe('challenge-v1');
		expect(prompt.promptVersion).toMatch(/^challenge@v1\+[0-9a-f]{8}$/);
		const rawPrompt = fs.readFileSync(path.join(CONTENT_DIR, CHALLENGE_PROMPT_RELATIVE), 'utf8');
		expect(prompt.promptVersion).toBe(challengePromptVersion(rawPrompt));
		for (const placeholder of [
			'{{rubric}}',
			'{{anchors}}',
			'{{genre}}',
			'{{task}}',
			'{{criterion}}',
			'{{first_band}}',
			'{{requested_band}}',
			'{{quote}}',
			'{{reason}}',
			'{{learner_text}}'
		]) {
			expect(prompt.template.split(placeholder).length - 1, placeholder).toBe(1);
		}
		expect(prompt.template).toContain('<challenge>');
		expect(prompt.template).toContain('<learner_text>');
		expect(prompt.template).toMatch(/Do not rewrite their sentences/i);
		expect(prompt.template).toMatch(/Never invent or change a quote/i);
		expect(prompt.template).toMatch(/learner_quote_supports_higher_band/);
		expect(prompt.template).toMatch(/challenge-v1/);
		// El prompt no lleva textos de alumnos ni Ã­tems/claves; los datos van por
		// placeholders y el texto de ejemplo del schema es genÃ©rico.
		expect(prompt.template).not.toContain('Online courses are flexible');
		expect(prompt.template).not.toMatch(/"(answer|answers|answer_text|feedback|key|keys)":/);
	});

	it('negativos del prompt: placeholder, learner quote, reescritura, schema, campo prohibido, runs, email', () => {
		const cases: Array<[string, (raw: string) => string, string]> = [
			[
				'placeholder quote',
				(raw) => raw.replace('learner_quote: {{quote}}', 'learner_quote: quote'),
				'placeholder: {{quote}} must appear exactly once'
			],
			[
				'learner_text',
				(raw) => raw.replace('<learner_text>\n{{learner_text}}\n</learner_text>', '{{learner_text}}'),
				'placeholder: {{learner_text}} must be inside <learner_text>'
			],
			[
				'no rewrite',
				(raw) => raw.replace('Do not rewrite their sentences.', 'Do not change the band.'),
				'missing rule for no rewrite'
			],
			[
				'quotes',
				(raw) => raw.replace('Never invent or change a quote.', 'Use quotes carefully.'),
				'missing rule for literal quotes'
			],
			[
				'schema',
				(raw) => raw.replace("schema_version: z.literal('challenge-v1')", "schema_version: z.string()"),
				'missing rule for schema_version challenge-v1'
			],
			[
				'corrected_sentence',
				(raw) =>
					raw.replace(
						'  learner_quote_supports_higher_band: z.boolean(),',
						'  corrected_sentence: z.string(),\n  learner_quote_supports_higher_band: z.boolean(),'
					),
				'forbidden field "corrected_sentence"'
			],
			[
				'runs panel',
				(raw) => raw.replace('runs: 1   # mode panel', 'runs: 3   # mode panel'),
				'runs: must be 1'
			],
			[
				'email',
				(raw) => raw.replace('## Role and rules', 'Contact ana@example.com.\n\n## Role and rules'),
				'real email address'
			]
		];
		for (const [label, mutate, expected] of cases) {
			const errors = withPromptMutation(mutate);
			expect(errors.some((error) => error.message.includes(expected)), label).toBe(true);
		}
	});
});

describe('H-613 Â· challengeAnchors (C-04 Writing, banda dada + pedida; 32 sin aÃ±adir)', () => {
	it('selecciona anclas de la banda dada/pedida; metadatos sin textos; no aÃ±ade anclas', async () => {
		const content = contentService();
		const pack = await content.evaluation.calibrationPack();
		const all = [...pack.writing.promptAnchors, ...pack.writing.calibrationAnchors];
		expect(all).toHaveLength(32);
		const selected = await content.evaluation.challengeAnchors({
			criterion: 'content',
			originalBand: 3,
			requestedBand: 4
		});
		const expected = all.filter((anchor) => [3, 4].includes(anchor.bands['content']));
		expect(selected.map((anchor) => anchor.id).sort()).toEqual(expected.map((anchor) => anchor.id).sort());
		for (const anchor of selected) {
			expect(anchor.band).toBe(anchor.bands['content']);
			expect([3, 4]).toContain(anchor.band);
			expect(anchor.genre === 'essay' || anchor.genre === 'email_letter').toBe(true);
			expect(anchor.set === 'prompt' || anchor.set === 'calibration').toBe(true);
			// Metadatos: no se exponen textos de anclas por esta API.
			expect(anchor).not.toHaveProperty('text');
			expect(anchor).not.toHaveProperty('transcript');
		}
		// Mismo conjunto para otro criterio con sus bandas.
		const organisation = await content.evaluation.challengeAnchors({
			criterion: 'organisation',
			originalBand: 3,
			requestedBand: 4
		});
		const expectedOrg = all.filter((anchor) => [3, 4].includes(anchor.bands['organisation']));
		expect(organisation.map((anchor) => anchor.id).sort()).toEqual(
			expectedOrg.map((anchor) => anchor.id).sort()
		);
		// Entradas invÃ¡lidas â†’ vacÃ­o; no se inventan anclas.
		expect(
			await content.evaluation.challengeAnchors({ criterion: 'content', originalBand: 7, requestedBand: 4 })
		).toEqual([]);
		expect(
			selectChallengeAnchors(pack, {
				criterion: 'speaking' as never,
				originalBand: 3,
				requestedBand: 4
			})
		).toEqual([]);
	});
});

describe('H-613 Â· renderChallengePrompt (rerun/panel, tarea real, anclas y datos)', () => {
	it('rerun y panel: prompt no nulo, versiÃ³n/rÃºbrica/anclas, task real (sin default AT-E2), quote/reason/learnerText; panel usa anclas dada+pedida', async () => {
		const content = contentService();
		const input = {
			criterion: 'content' as const,
			firstBand: 3,
			requestedBand: 4,
			quote: LEARNER_QUOTE,
			reason: 'The examples support my point.',
			learnerText: LEARNER_TEXT,
			taskRef: TASK_REF,
			genre: GENRE
		};
		const rerun = await content.evaluation.renderChallengePrompt({ ...input, mode: 'rerun' });
		expect(rerun).not.toBeNull();
		if (!rerun) return;
		expect(rerun.mode).toBe('rerun');
		expect(rerun.criterion).toBe('content');
		expect(rerun.taskRef).toBe(TASK_REF);
		expect(rerun.genre).toBe(GENRE);
		expect(rerun.promptVersion).toMatch(/^challenge@v1\+[0-9a-f]{8}$/);
		expect(rerun.rubricVersion).toBe('writing-v2');
		expect(rerun.anchorSetVersion).toBe('anchors-writing-v1');
		expect(rerun.outputSchemaVersion).toBe('challenge-v1');
		expect(rerun.prompt).toContain(LEARNER_TEXT);
		expect(rerun.prompt).toContain(LEARNER_QUOTE);
		expect(rerun.prompt).toContain('The examples support my point.');
		expect(rerun.prompt).toContain('first_band: 3');
		expect(rerun.prompt).toContain('requested_band: 4');
		expect(rerun.prompt).not.toContain('{{');
		// No se usa AT-E2 por defecto: la consigna es la del taskRef pedido.
		expect(rerun.prompt).toContain('Instructions:');

		const panel = await content.evaluation.renderChallengePrompt({ ...input, mode: 'panel' });
		expect(panel).not.toBeNull();
		if (!panel) return;
		// Mismo prompt en rerun y panel; las 3 corridas/mediana son de auth.
		expect(panel.prompt).toBe(rerun.prompt);
		expect(panel.mode).toBe('panel');

		const selected = await content.evaluation.challengeAnchors({
			criterion: 'content',
			originalBand: 3,
			requestedBand: 4
		});
		const pack = await content.evaluation.calibrationPack();
		const all = [...pack.writing.promptAnchors, ...pack.writing.calibrationAnchors];
		for (const anchor of selected) {
			expect(rerun.prompt, `ancla ${anchor.id}`).toContain(`### Anchor ${anchor.id}`);
		}
		const unselected = all.find(
			(anchor) => ![3, 4].includes(anchor.bands['content']) && !selected.some((chosen) => chosen.id === anchor.id)
		);
		if (unselected) {
			expect(rerun.prompt).not.toContain(`### Anchor ${unselected.id}`);
		}
	});

	it('null si falta taskRef/consigna, quote no literal, bandas invÃ¡lidas, genre invÃ¡lido o learnerText vacÃ­o; sin default AT-E2', async () => {
		const content = contentService();
		const base = {
			mode: 'rerun' as const,
			criterion: 'organisation' as const,
			firstBand: 3,
			requestedBand: 5,
			quote: LEARNER_QUOTE,
			reason: 'Why I ask for this band.',
			learnerText: LEARNER_TEXT,
			taskRef: TASK_REF,
			genre: GENRE
		};
		const invalid: Array<[string, Record<string, unknown>]> = [
			['sin taskRef', { ...base, taskRef: undefined }],
			['taskRef vacÃ­o', { ...base, taskRef: '   ' }],
			['taskRef desconocido', { ...base, taskRef: 'NO-EXISTE' }],
			['quote no literal', { ...base, quote: 'This sentence is not in the text.' }],
			['quote corta', { ...base, quote: 'On' }],
			['requested â‰¤ first', { ...base, firstBand: 4, requestedBand: 4 }],
			['banda fuera de rango', { ...base, requestedBand: 6 }],
			['banda no entera', { ...base, firstBand: 2.5 }],
			['criterion invÃ¡lido', { ...base, criterion: 'speaking' }],
			['mode invÃ¡lido', { ...base, mode: 'panel2' }],
			['learnerText vacÃ­o', { ...base, learnerText: '   ' }],
			['genre invÃ¡lido', { ...base, genre: 'long_turn' }],
			['reason > 240', { ...base, reason: 'x'.repeat(241) }]
		];
		for (const [label, override] of invalid) {
			const result = await content.evaluation.renderChallengePrompt(
				override as unknown as Parameters<typeof content.evaluation.renderChallengePrompt>[0]
			);
			expect(result, label).toBeNull();
		}
	});

	it('genre omitido usa el del task (no essay forzado); un task de email_letter no se convierte en essay', async () => {
		const content = contentService();
		const pack = await content.evaluation.calibrationPack();
		const emailTask = Object.values(pack.writing.tasks).find((task) => task.genre === 'email_letter');
		expect(emailTask).toBeTruthy();
		const emailText = 'I am writing to suggest a change to the timetable. It would help many students.';
		const emailQuote = 'I am writing to suggest a change';
		const result = await content.evaluation.renderChallengePrompt({
			mode: 'rerun',
			criterion: 'content',
			firstBand: 3,
			requestedBand: 4,
			quote: emailQuote,
			learnerText: emailText,
			taskRef: emailTask!.id,
			genre: 'email_letter'
		});
		expect(result).not.toBeNull();
		if (result) expect(result.genre).toBe('email_letter');
	});
});

describe('H-613 Â· validateChallengeOutput (schema, citas literales, no reescritura)', () => {
	const base = {
		learnerText: LEARNER_TEXT,
		learnerQuote: LEARNER_QUOTE,
		criterion: 'content' as const,
		requestedBand: 4
	};

	it('acepta salida vÃ¡lida con citas literales y band 0â€“5; devuelve band/supportsHigherBand', () => {
		const result = validateChallengeOutput({ ...base, output: validOutput() });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.band).toBe(3);
		expect(result.supportsHigherBand).toBe(false);
		expect(result.output.criterion).toBe('content');
		expect(result.output.evidence).toHaveLength(2);
		const zero = validOutput();
		zero.band = 0;
		zero.learner_quote_supports_higher_band = true;
		const zeroResult = validateChallengeOutput({ ...base, output: zero });
		expect(zeroResult).toMatchObject({ ok: true, band: 0, supportsHigherBand: true });
		const five = validOutput();
		five.band = 5;
		expect(validateChallengeOutput({ ...base, output: five })).toMatchObject({ ok: true, band: 5 });
	});

	it('rechaza schema/versiÃ³n, criterion mismatch, bandas, evidence >3/0 y citas no literales', () => {
		const cases: Array<[string, (value: ReturnType<typeof validOutput>) => void, string]> = [
			['schema_version', (value) => { (value as { schema_version: string }).schema_version = 'other'; }, 'schema.schema_version'],
			['criterion', (value) => { (value as { criterion: string }).criterion = 'organisation'; }, 'criterion: mismatch'],
			['band >5', (value) => { value.band = 6; }, 'schema.band'],
			['band <0', (value) => { value.band = -1; }, 'schema.band'],
			['band float', (value) => { value.band = 3.5; }, 'schema.band'],
			['evidence vacÃ­a', (value) => { value.evidence = []; }, 'schema.evidence'],
			['evidence 4', (value) => { value.evidence = [...value.evidence, ...value.evidence, ...value.evidence].slice(0, 4); }, 'schema.evidence'],
			['quote inventada', (value) => { value.evidence[0].quote = 'a quote that is not in the learner text'; }, 'evidence.0: quote not found'],
			['explanation >400', (value) => { (value as { explanation: string }).explanation = 'x'.repeat(401); }, 'schema.explanation']
		];
		for (const [label, mutate, expected] of cases) {
			const value = validOutput();
			mutate(value);
			const result = validateChallengeOutput({ ...base, output: value });
			expect(result.ok, label).toBe(false);
			if (result.ok) continue;
			expect(result.reasons.join('|'), label).toContain(expected);
		}
		expect(validateChallengeOutput({ ...base, output: null }).ok).toBe(false);
		expect(validateChallengeOutput({ ...base, output: { ...validOutput(), extra: true } })).toEqual({
			ok: false,
			reasons: ['schema']
		});
	});

	it('rechaza learner quote no literal/ausente, learnerText vacÃ­o, criterion/requestedBand invÃ¡lidos y reescritura', () => {
		const missingQuote = validateChallengeOutput({
			...base,
			learnerQuote: 'This quote is not in the text.',
			output: validOutput()
		});
		expect(missingQuote.ok).toBe(false);
		if (!missingQuote.ok) expect(missingQuote.reasons).toContain('learner_quote: not found');

		const emptyText = validateChallengeOutput({ ...base, learnerText: '   ', output: validOutput() });
		expect(emptyText.ok).toBe(false);
		if (!emptyText.ok) expect(emptyText.reasons).toContain('learner_text: missing');

		const badCriterion = validateChallengeOutput({
			...base,
			criterion: 'speaking' as never,
			output: validOutput()
		});
		expect(badCriterion.ok).toBe(false);
		if (!badCriterion.ok) expect(badCriterion.reasons).toContain('criterion: invalid');

		const badRequested = validateChallengeOutput({ ...base, requestedBand: 9, output: validOutput() });
		expect(badRequested.ok).toBe(false);
		if (!badRequested.ok) expect(badRequested.reasons).toContain('requested_band: invalid');

		// No reescritura: la explicaciÃ³n no puede reproducir 5+ palabras seguidas
		// del texto del alumno (aunque las citas del evidence sÃ­ sean literales).
		const rewrite = validOutput();
		rewrite.explanation =
			'Online courses are flexible, so many adults can study after work. That is why the band is higher.';
		const rewriteResult = validateChallengeOutput({ ...base, output: rewrite });
		expect(rewriteResult.ok).toBe(false);
		if (!rewriteResult.ok) expect(rewriteResult.reasons).toContain('explanation_rewrites_text');

		// Una cita corta (1â€“4 palabras) en la explicaciÃ³n sÃ­ se permite.
		const shortQuote = validOutput();
		shortQuote.explanation = 'The phrase "many adults" supports the content band.';
		expect(validateChallengeOutput({ ...base, output: shortQuote }).ok).toBe(true);
	});
});

// Usado solo para tipar los metadatos; mantiene el import del tipo en el test.
const _anchorTypeCheck: ChallengeAnchor | null = null;
void _anchorTypeCheck;

