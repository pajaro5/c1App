/**
 * H-504 · Pasada de mejora (`lectura-escritura.md` §4.4/§4.4.1, CU-44, ADR-016,
 * RN-89/93/94/95/25). Dominio puro: sin BD, sin LLM, sin red.
 *
 * - Un prompt `upgrade-v1` con modos `select` (hasta 6 candidatas), `example`
 *   (otro ejemplo/pista) y `verify` (rasgo sin patrón, cohesión).
 * - `validateUpgradeExample({example, sentence})` es el filtro RN-89:
 *   comparación **conservadora de lemas de palabras de contenido** sin POS
 *   tagger (stopwords/función excluidas; normalización de plural/forma verbal),
 *   más prohibición de reescribir (>5 palabras seguidas / misma frase).
 * - `validateUpgradeOutput` valida schema/literales de `select` y `verify`;
 *   `validateUpgradeExampleOutput` valida `example` + RN-89.
 * - `getContent().upgrade.catalog()` aporta `upgradesFrom` (de
 *   `functions.<f>.upgrades_from`), `use/register/wave/seedOrder/functionId` de
 *   marcos, estructuras con `detect/patternId/checkMode` y `patterns`; C-07 no
 *   cambia. El filtro 6→3, RN-93/94/95/25, descartes, pistas (máx 2),
 *   persistencia y comparación v1→v2 son de auth/planning.
 * - Nunca se devuelve ni registra el texto del alumno en `reasons`/errores; sin
 *   ítems/claves/PII ni texto del libro.
 */
import { z } from 'zod';
import { WRITING_PLAN_GENRES, type WritingPlanGenreKey } from './writing-plan';

export const UPGRADE_SCHEMA_VERSION = 'upgrade-v1' as const;
export const UPGRADE_TEMPERATURE = 0.2;
export const UPGRADE_MAX_CANDIDATES = 6;
export const UPGRADE_MAX_EXAMPLE_CHARS = 160;
export const UPGRADE_MAX_HINT_CHARS = 160;
export const UPGRADE_MAX_WHY_CHARS = 200;

export type UpgradeMode = 'select' | 'example' | 'verify';

export interface UpgradePromptContent {
	version: 'upgrade-v1';
	promptVersion: string;
	outputSchema: 'upgrade-v1';
	template: string;
}

export interface UpgradeFrameCatalogEntry {
	frameId: string;
	frame: string;
	functionId: string;
	upgradesFrom: string[];
	use: string[];
	register: string[];
	wave: 1 | 2;
	seedOrder: number;
}

export interface UpgradePatternCatalogEntry {
	id: string;
	name: string;
	register: string[];
	detect: string;
	exclude: string | null;
}

export interface UpgradeStructureCatalogEntry {
	code: string;
	name: string;
	group: number;
	register: string[];
	seedOrder: number;
	/** Regex de detección si existe; null en cohesión (`checkMode='llm'`). */
	detect: string | null;
	patternId: string | null;
	checkMode: 'llm' | null;
	pattern: UpgradePatternCatalogEntry | null;
}

export interface UpgradeCatalog {
	frames: UpgradeFrameCatalogEntry[];
	structures: UpgradeStructureCatalogEntry[];
	patterns: UpgradePatternCatalogEntry[];
}

export interface UpgradeFeatureRef {
	type: 'frame' | 'structure';
	code: string;
	name: string;
	frame?: string | null;
}

export interface UpgradeRenderInput {
	mode: UpgradeMode;
	/** Draft/texto del alumno (select/verify). */
	learnerText?: string;
	/** Frase objetivo (example). */
	sentence?: string;
	genre?: WritingPlanGenreKey;
	planFeatures?: string[];
	/** Claves permitidas: `frameId` de marcos o `code` de estructuras. */
	allowedFeatureKeys?: string[];
	feature?: UpgradeFeatureRef;
	previous?: string[];
}

export interface UpgradeRenderedPrompt {
	prompt: string;
	promptVersion: string;
	outputSchemaVersion: typeof UPGRADE_SCHEMA_VERSION;
	temperature: number;
	mode: UpgradeMode;
}

export interface UpgradeSelectCandidate {
	sentence: string;
	start: number;
	end: number;
	featureType: 'frame' | 'structure';
	featureCode: string;
	featureName: string;
	frame: string | null;
	example: string;
	hint: string;
	why: string;
}

export interface UpgradeSelectOutput {
	candidates: UpgradeSelectCandidate[];
}

export interface UpgradeExampleOutput {
	example: string;
	hint: string;
}

export interface UpgradeVerifyOutput {
	present: boolean;
	evidence: string | null;
}

export type UpgradeOutput =
	| UpgradeSelectOutput
	| UpgradeExampleOutput
	| UpgradeVerifyOutput;

export type UpgradeValidationResult =
	| { ok: true; mode: UpgradeMode; output: UpgradeOutput }
	| { ok: false; reasons: string[] };

export type UpgradeExampleValidationResult =
	| { ok: true; example: string }
	| { ok: false; reasons: string[] };

const candidateSchema = z
	.strictObject({
		sentence: z.string().min(1).max(1000),
		start: z.number().int().min(0),
		end: z.number().int().min(0),
		featureType: z.enum(['frame', 'structure']),
		featureCode: z.string().min(1).max(120),
		featureName: z.string().min(1).max(240),
		frame: z.union([z.string().max(240), z.null()]).optional(),
		example: z.string().min(1).max(UPGRADE_MAX_EXAMPLE_CHARS),
		hint: z.string().min(1).max(UPGRADE_MAX_HINT_CHARS),
		why: z.string().min(1).max(UPGRADE_MAX_WHY_CHARS)
	})
	.strict();

const selectSchema = z.strictObject({ candidates: z.array(candidateSchema).min(1).max(UPGRADE_MAX_CANDIDATES) });
const exampleSchema = z
	.strictObject({
		example: z.string().min(1).max(UPGRADE_MAX_EXAMPLE_CHARS),
		hint: z.string().min(1).max(UPGRADE_MAX_HINT_CHARS)
	})
	.strict();
const verifySchema = z
	.strictObject({
		present: z.boolean(),
		evidence: z.union([z.string().min(1).max(200), z.null()]).optional()
	})
	.strict();

function wordsOf(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

// Lista de función/stopwords (conservadora: se excluye de "contenido").
const STOPWORDS = new Set([
	'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for', 'as', 'if', 'when', 'while',
	'although', 'though', 'because', 'since', 'unless', 'until', 'after', 'before', 'that', 'this',
	'these', 'those', 'there', 'here', 'where', 'why', 'how', 'what', 'which', 'who', 'whom', 'whose',
	'than', 'then', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
	'my', 'your', 'his', 'its', 'our', 'their', 'mine', 'yours', 'ours', 'theirs', 'myself', 'yourself',
	'himself', 'herself', 'itself', 'ourselves', 'themselves', 'am', 'is', 'are', 'was', 'were', 'be',
	'been', 'being', 'do', 'does', 'did', 'done', 'have', 'has', 'had', 'having', 'will', 'would',
	'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'to', 'of', 'in', 'on', 'at', 'by',
	'from', 'with', 'about', 'into', 'over', 'under', 'between', 'during', 'without', 'within',
	'against', 'among', 'through', 'across', 'behind', 'beyond', 'near', 'up', 'down', 'out', 'off',
	'again', 'further', 'once', 'just', 'only', 'also', 'too', 'very', 'more', 'most', 'some', 'any',
	'all', 'both', 'each', 'every', 'either', 'neither', 'not', 'no', 'never', 'other', 'another',
	'such', 'own', 'same', 'few', 'many', 'much', 'one', 'ones', 'first', 'second', 'third', 'next',
	'last', 'now', 'today', 'tomorrow', 'yesterday', 'here', 'there', 'yes', 'ok', 'well'
]);

/** Stemmer conservador (sin POS): plural/forma verbal; puede sobre-agrupar. */
function stemWord(word: string): string {
	const w = word.toLowerCase().replace(/[’]/g, "'").replace(/'s$/, '');
	if (w.length <= 3) return w;
	if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
	if (w.endsWith('ves') && w.length > 4) return `${w.slice(0, -3)}f`;
	if (w.endsWith('ing') && w.length > 5) {
		let base = w.slice(0, -3);
		if (/([b-df-hj-np-tv-z])\1$/.test(base)) base = base.slice(0, -1);
		return base;
	}
	if (w.endsWith('ied') && w.length > 4) return `${w.slice(0, -3)}y`;
	if (w.endsWith('ed') && w.length > 4) {
		let base = w.slice(0, -2);
		if (/([b-df-hj-np-tv-z])\1$/.test(base)) base = base.slice(0, -1);
		return base;
	}
	if (w.endsWith('es') && w.length > 4) return w.slice(0, -2);
	if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) return w.slice(0, -1);
	return w;
}

function contentLemmas(text: string): Set<string> {
	const lemmas = new Set<string>();
	for (const word of wordsOf(text)) {
		if (STOPWORDS.has(word)) continue;
		lemmas.add(stemWord(word));
	}
	return lemmas;
}

function hasRepeatedFive(outputText: string, sourceText: string): boolean {
	const output = wordsOf(outputText);
	const source = wordsOf(sourceText);
	if (output.length < 5 || source.length < 5) return false;
	const runs = new Set<string>();
	for (let i = 0; i + 5 <= source.length; i += 1) runs.add(source.slice(i, i + 5).join(' '));
	for (let i = 0; i + 5 <= output.length; i += 1) {
		if (runs.has(output.slice(i, i + 5).join(' '))) return true;
	}
	return false;
}

function containsPii(text: string): boolean {
	return /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) || /\+?\d[\d\s().-]{7,}\d/.test(text);
}

function isGenre(value: unknown): value is WritingPlanGenreKey {
	return typeof value === 'string' && (WRITING_PLAN_GENRES as readonly string[]).includes(value);
}

function featureKey(frame: UpgradeFrameCatalogEntry): string {
	return frame.frameId;
}
function structureKey(structure: UpgradeStructureCatalogEntry): string {
	return structure.code;
}

function formatFeatureList(catalog: UpgradeCatalog, allowedKeys?: string[]): string {
	const allowed = allowedKeys ? new Set(allowedKeys) : null;
	const lines: string[] = [];
	for (const frame of catalog.frames) {
		if (allowed && !allowed.has(featureKey(frame))) continue;
		lines.push(
			`- frame | key: ${featureKey(frame)} | name: ${frame.frame} | function: ${frame.functionId} | upgradesFrom: ${frame.upgradesFrom.join(', ')} | use: ${frame.use.join(', ')} | register: ${frame.register.join(', ')}`
		);
	}
	for (const structure of catalog.structures) {
		if (allowed && !allowed.has(structureKey(structure))) continue;
		lines.push(
			`- structure | key: ${structureKey(structure)} | name: ${structure.name} | register: ${structure.register.join(', ')} | pattern: ${structure.patternId ?? 'none'} | check: ${structure.checkMode ?? 'pattern'}`
		);
	}
	return lines.join('\n');
}

function formatFeatureRef(feature: UpgradeFeatureRef | undefined): string {
	if (!feature || (feature.type !== 'frame' && feature.type !== 'structure')) return '';
	const code = typeof feature.code === 'string' ? feature.code.trim() : '';
	const name = typeof feature.name === 'string' ? feature.name.trim() : '';
	if (!code || !name) return '';
	return `${feature.type} | key: ${code} | name: ${name}${feature.frame ? ` | frame: ${feature.frame}` : ''}`;
}

/**
 * Valida RN-89/no reescritura de un ejemplo frente a la frase del alumno:
 * - sin lemas de contenido compartidos (conservador, sin POS; stopwords fuera);
 * - no reescritura: ni la misma frase normalizada ni 5+ palabras seguidas de la
 *   frase (citas de 1–4 permitidas); sin devolver palabras de la frase.
 */
export function validateUpgradeExample(input: {
	example: string;
	sentence: string;
}): UpgradeExampleValidationResult {
	const reasons: string[] = [];
	const example = typeof input?.example === 'string' ? input.example.trim() : '';
	const sentence = typeof input?.sentence === 'string' ? input.sentence.trim() : '';
	if (sentence.length === 0) reasons.push('sentence: missing');
	if (example.length === 0) reasons.push('example: empty');
	if (example.length > UPGRADE_MAX_EXAMPLE_CHARS) reasons.push('example: too_long');
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	if (wordsOf(example).join(' ') === wordsOf(sentence).join(' ')) {
		reasons.push('no_rewrite');
	}
	if (hasRepeatedFive(example, sentence)) reasons.push('no_rewrite_5_words');
	const sentenceLemmas = contentLemmas(sentence);
	const exampleLemmas = contentLemmas(example);
	for (const lemma of exampleLemmas) {
		if (sentenceLemmas.has(lemma)) {
			reasons.push('shared_content_lemma');
			break;
		}
	}
	if (containsPii(example)) reasons.push('pii_in_output');
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return { ok: true, example };
}

/** Valida `upgrade-v1` `example` ({example, hint}) + RN-89. */
export function validateUpgradeExampleOutput(input: {
	output: unknown;
	sentence: string;
}): UpgradeValidationResult {
	const parsed = exampleSchema.safeParse(input?.output);
	if (!parsed.success) {
		return {
			ok: false,
			reasons: [
				...new Set(
					parsed.error.issues.map(
						(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
					)
				)
			]
		};
	}
	const checked = validateUpgradeExample({ example: parsed.data.example, sentence: input.sentence });
	if (!checked.ok) return checked;
	if (containsPii(parsed.data.hint)) return { ok: false, reasons: ['pii_in_output'] };
	if (hasRepeatedFive(parsed.data.hint, input.sentence)) {
		return { ok: false, reasons: ['no_rewrite_5_words'] };
	}
	return {
		ok: true,
		mode: 'example',
		output: { example: parsed.data.example.trim(), hint: parsed.data.hint.trim() }
	};
}

export function validateUpgradeSelectOutput(input: {
	output: unknown;
	learnerText: string;
}): UpgradeValidationResult {
	const learnerText = typeof input?.learnerText === 'string' ? input.learnerText : '';
	const parsed = selectSchema.safeParse(input?.output);
	if (!parsed.success) {
		return {
			ok: false,
			reasons: [
				...new Set(
					parsed.error.issues.map(
						(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
					)
				)
			]
		};
	}
	if (learnerText.length === 0) return { ok: false, reasons: ['learner_text: missing'] };
	const reasons: string[] = [];
	const seen = new Set<string>();
	const candidates: UpgradeSelectCandidate[] = [];
	for (let index = 0; index < parsed.data.candidates.length; index += 1) {
		const candidate = parsed.data.candidates[index];
		const prefix = `candidates.${index}`;
		if (
			candidate.start < 0 ||
			candidate.end <= candidate.start ||
			candidate.end > learnerText.length ||
			learnerText.slice(candidate.start, candidate.end) !== candidate.sentence
		) {
			reasons.push(`${prefix}: sentence not literal at start/end`);
		}
		if (seen.has(candidate.sentence)) reasons.push(`${prefix}: duplicated sentence`);
		seen.add(candidate.sentence);
		if (wordsOf(candidate.hint).length > 0 && hasRepeatedFive(candidate.hint, learnerText)) {
			reasons.push(`${prefix}: hint no_rewrite_5_words`);
		}
		if (hasRepeatedFive(candidate.why, learnerText)) {
			reasons.push(`${prefix}: why no_rewrite_5_words`);
		}
		if (containsPii(candidate.example) || containsPii(candidate.hint) || containsPii(candidate.why)) {
			reasons.push(`${prefix}: pii_in_output`);
		}
		candidates.push({
			sentence: candidate.sentence,
			start: candidate.start,
			end: candidate.end,
			featureType: candidate.featureType,
			featureCode: candidate.featureCode,
			featureName: candidate.featureName,
			frame: candidate.frame ?? null,
			example: candidate.example,
			hint: candidate.hint,
			why: candidate.why
		});
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return { ok: true, mode: 'select', output: { candidates } };
}

export function validateUpgradeVerifyOutput(input: {
	output: unknown;
	learnerText: string;
}): UpgradeValidationResult {
	const learnerText = typeof input?.learnerText === 'string' ? input.learnerText : '';
	const parsed = verifySchema.safeParse(input?.output);
	if (!parsed.success) {
		return {
			ok: false,
			reasons: [
				...new Set(
					parsed.error.issues.map(
						(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
					)
				)
			]
		};
	}
	if (learnerText.length === 0) return { ok: false, reasons: ['learner_text: missing'] };
	const evidence = parsed.data.evidence === undefined || parsed.data.evidence === null
		? null
		: parsed.data.evidence.trim();
	if (evidence !== null && evidence.length > 0 && !learnerText.includes(evidence)) {
		return { ok: false, reasons: ['evidence: not literal'] };
	}
	return {
		ok: true,
		mode: 'verify',
		output: { present: parsed.data.present, evidence: evidence && evidence.length > 0 ? evidence : null }
	};
}

/** Validador genérico por modo (`select|example|verify`). Sync. */
export function validateUpgradeOutput(input: {
	mode: UpgradeMode;
	output: unknown;
	learnerText?: string;
	sentence?: string;
}): UpgradeValidationResult {
	if (input.mode === 'select') {
		return validateUpgradeSelectOutput({ output: input.output, learnerText: input.learnerText ?? '' });
	}
	if (input.mode === 'verify') {
		return validateUpgradeVerifyOutput({ output: input.output, learnerText: input.learnerText ?? '' });
	}
	if (input.mode === 'example') {
		return validateUpgradeExampleOutput({
			output: input.output,
			sentence: typeof input.sentence === 'string' ? input.sentence : ''
		});
	}
	return { ok: false, reasons: ['mode: invalid'] };
}

/** Renderiza `upgrade-v1` en el modo pedido. `null` si la entrada no es válida. */
export function renderUpgradePrompt(
	prompt: Pick<UpgradePromptContent, 'template' | 'promptVersion'>,
	catalog: UpgradeCatalog,
	input: UpgradeRenderInput
): UpgradeRenderedPrompt | null {
	const mode = input?.mode;
	if (mode !== 'select' && mode !== 'example' && mode !== 'verify') return null;
	let learnerText = '';
	let sentence = '';
	let genre = '';
	let feature = '';
	let planFeatures = '';
	let features = '';
	let previous = '';
	if (mode === 'select') {
		learnerText = typeof input.learnerText === 'string' ? input.learnerText : '';
		if (learnerText.trim().length === 0) return null;
		if (!isGenre(input.genre)) return null;
		genre = input.genre;
		planFeatures = (input.planFeatures ?? []).map((entry) => String(entry)).join(', ');
		features = formatFeatureList(catalog, input.allowedFeatureKeys);
		if (!features) return null;
	} else if (mode === 'example') {
		sentence = typeof input.sentence === 'string' ? input.sentence.trim() : '';
		if (!sentence) return null;
		feature = formatFeatureRef(input.feature);
		if (!feature) return null;
		previous = (input.previous ?? []).map((entry) => String(entry)).join(' | ');
	} else {
		learnerText = typeof input.learnerText === 'string' ? input.learnerText : '';
		if (learnerText.trim().length === 0) return null;
		feature = formatFeatureRef(input.feature);
		if (!feature) return null;
	}
	const values: Record<string, string> = {
		mode,
		genre,
		learner_text: learnerText,
		sentence,
		feature,
		plan_features: planFeatures,
		features,
		previous
	};
	const rendered = prompt.template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match
	);
	if (/\{\{\w+\}\}/.test(rendered)) return null;
	return {
		prompt: rendered,
		promptVersion: prompt.promptVersion,
		outputSchemaVersion: UPGRADE_SCHEMA_VERSION,
		temperature: UPGRADE_TEMPERATURE,
		mode
	};
}
