/**
 * H-613 · Impugnación y panel IA (Writing / H-411; `evaluacion.md` §8/§8.1,
 * `reparto-papeles.md` §4, ADR-042). Dominio puro: sin BD, sin LLM, sin red.
 *
 * - `challenge-v1` reevalúa **un** criterio Writing; mismo prompt para
 *   `mode='rerun'` (1 corrida) y `mode='panel'` (3 corridas independientes,
 *   mediana en auth). Content no orquesta ni llama al LLM.
 * - `challengeAnchors` selecciona de las **32** anclas Writing C-04 (8 prompt +
 *   24 calibración) las de la **banda dada y la pedida** para el criterio; no
 *   añade anclas ni toca rúbrica/anclas/prompt `writing-eval-v1`.
 * - Salida `challenge-v1`: `{criterion, band 0–5, evidence 1–3 citas
 *   literales del texto, explanation ≤400, learner_quote_supports_higher_band}`.
 *   `validateChallengeOutput` rechaza schema/criterio/banda/citas no literales
 *   y explicación que reproduzca 5+ palabras seguidas del texto (no reescribir).
 * - Candidatos/drift ADR-042 **fuera** de H-613; sin Speaking.
 * - No se exponen textos de alumnos en mensajes/PR/tests; los tests usan texto
 *   sintético.
 */
import { z } from 'zod';
import { WRITING_CRITERIA, type EvaluationAnchorGenre } from './evaluation';
import {
	formatPromptAnchors,
	type RenderAnchor,
	type RenderPack
} from './evaluation-render';

export type ChallengeMode = 'rerun' | 'panel';
export type ChallengeCriterion = (typeof WRITING_CRITERIA)[number];
export type ChallengeGenre = Exclude<EvaluationAnchorGenre, 'long_turn'>;

export const CHALLENGE_OUTPUT_SCHEMA_VERSION = 'challenge-v1' as const;
export const CHALLENGE_MAX_EXPLANATION_CHARS = 400;
export const CHALLENGE_MIN_REPEATED_WORDS = 5;
export const CHALLENGE_MAX_QUOTE_CHARS = 200;
export const CHALLENGE_MIN_QUOTE_CHARS = 3;
export const CHALLENGE_MAX_REASON_CHARS = 240;

export interface ChallengePromptContent {
	version: 'challenge-v1';
	promptVersion: string;
	outputSchema: typeof CHALLENGE_OUTPUT_SCHEMA_VERSION;
	template: string;
}

export interface ChallengeRenderPromptInput {
	mode: ChallengeMode;
	criterion: ChallengeCriterion;
	/** Banda actual del criterio (la que el alumno impugna). */
	firstBand: number;
	/** Banda que el alumno pide; debe ser > firstBand (0–5). */
	requestedBand: number;
	/** Cita literal del texto del alumno (3–200). */
	quote: string;
	/** Motivo opcional del alumno (≤240). */
	reason?: string;
	/** Texto del alumno (el mismo del Attempt; no se modifica). */
	learnerText: string;
	/** Task de la evaluación H-411 (p. ej. AT-E2/PW-1); **sin default**. */
	taskRef: string;
	/** Género de la evaluación; si falta, se usa el del task. */
	genre?: ChallengeGenre;
}

export interface ChallengeRenderedPrompt {
	prompt: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	outputSchemaVersion: typeof CHALLENGE_OUTPUT_SCHEMA_VERSION;
	mode: ChallengeMode;
	criterion: ChallengeCriterion;
	taskRef: string;
	genre: ChallengeGenre;
}

/** Metadato de ancla C-04 seleccionada para el panel (sin texto). */
export interface ChallengeAnchor {
	id: string;
	genre: EvaluationAnchorGenre;
	set: 'prompt' | 'calibration';
	/** Banda de esta ancla en el criterio impugnado. */
	band: number;
	bands: Record<string, number>;
}

const evidenceSchema = z
	.object({
		quote: z.string().min(CHALLENGE_MIN_QUOTE_CHARS).max(CHALLENGE_MAX_QUOTE_CHARS),
		note: z.string().max(200)
	})
	.strict();

const challengeOutputSchema = z
	.object({
		schema_version: z.literal(CHALLENGE_OUTPUT_SCHEMA_VERSION),
		criterion: z.enum(WRITING_CRITERIA),
		band: z.number().int().min(0).max(5),
		evidence: z.array(evidenceSchema).min(1).max(3),
		explanation: z.string().max(CHALLENGE_MAX_EXPLANATION_CHARS),
		learner_quote_supports_higher_band: z.boolean()
	})
	.strict();

export interface ChallengeOutput {
	schema_version: typeof CHALLENGE_OUTPUT_SCHEMA_VERSION;
	criterion: ChallengeCriterion;
	band: number;
	evidence: Array<{ quote: string; note: string }>;
	explanation: string;
	learner_quote_supports_higher_band: boolean;
}

export interface ChallengeOutputValidationInput {
	output: unknown;
	/** Texto del Attempt (no se modifica; solo se verifican citas). */
	learnerText: string;
	/** Cita que el alumno señaló como evidencia. */
	learnerQuote: string;
	/** Criterio impugnado (debe coincidir con el de la salida). */
	criterion: ChallengeCriterion;
	/** Banda pedida por el alumno (0–5). */
	requestedBand: number;
}

export type ChallengeOutputValidationResult =
	| { ok: true; output: ChallengeOutput; band: number; supportsHigherBand: boolean }
	| { ok: false; reasons: string[] };

function isCriterion(value: unknown): value is ChallengeCriterion {
	return typeof value === 'string' && (WRITING_CRITERIA as readonly string[]).includes(value);
}

function isBand(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5;
}

function wordsOf(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

/** ¿La explicación reproduce 5+ palabras seguidas del texto del alumno? */
function explanationRewrites(explanation: string, learnerText: string): boolean {
	const outputWords = wordsOf(explanation);
	const sentenceWords = wordsOf(learnerText);
	if (outputWords.length < CHALLENGE_MIN_REPEATED_WORDS || sentenceWords.length < CHALLENGE_MIN_REPEATED_WORDS) {
		return false;
	}
	const runs = new Set<string>();
	for (let i = 0; i + CHALLENGE_MIN_REPEATED_WORDS <= sentenceWords.length; i += 1) {
		runs.add(sentenceWords.slice(i, i + CHALLENGE_MIN_REPEATED_WORDS).join(' '));
	}
	for (let i = 0; i + CHALLENGE_MIN_REPEATED_WORDS <= outputWords.length; i += 1) {
		if (runs.has(outputWords.slice(i, i + CHALLENGE_MIN_REPEATED_WORDS).join(' '))) return true;
	}
	return false;
}

/**
 * Valida la salida `challenge-v1` (schema/versión, criterio, banda, citas
 * literales, learner quote, explicación ≤400 y sin reescritura). Sync.
 * Cualquier cita no literal → `ok:false` (challenge inválido → pending/retry en
 * auth; no se descarta silenciosamente).
 */
export function validateChallengeOutput(
	input: ChallengeOutputValidationInput
): ChallengeOutputValidationResult {
	if (!input || typeof input !== 'object') return { ok: false, reasons: ['schema'] };
	const reasons: string[] = [];
	const learnerText = typeof input.learnerText === 'string' ? input.learnerText : '';
	const learnerQuote = typeof input.learnerQuote === 'string' ? input.learnerQuote.trim() : '';
	if (learnerText.trim().length === 0) reasons.push('learner_text: missing');
	if (!isCriterion(input.criterion)) reasons.push('criterion: invalid');
	if (!isBand(input.requestedBand)) reasons.push('requested_band: invalid');
	if (learnerQuote.length < CHALLENGE_MIN_QUOTE_CHARS || learnerQuote.length > CHALLENGE_MAX_QUOTE_CHARS) {
		reasons.push('learner_quote: invalid');
	} else if (!learnerText.includes(learnerQuote)) {
		reasons.push('learner_quote: not found');
	}
	const parsed = challengeOutputSchema.safeParse(input.output);
	if (!parsed.success) {
		reasons.push(
			...new Set(
				parsed.error.issues.map(
					(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
				)
			)
		);
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	if (!parsed.success) return { ok: false, reasons: ['schema'] };
	const data = parsed.data;
	if (data.criterion !== input.criterion) {
		reasons.push('criterion: mismatch');
	}
	const evidence: Array<{ quote: string; note: string }> = [];
	for (let index = 0; index < data.evidence.length; index += 1) {
		const entry = data.evidence[index];
		const quote = entry.quote.trim();
		if (quote.length < CHALLENGE_MIN_QUOTE_CHARS || !learnerText.includes(quote)) {
			reasons.push(`evidence.${index}: quote not found`);
		} else {
			evidence.push({ quote: entry.quote, note: entry.note });
		}
	}
	if (explanationRewrites(data.explanation, learnerText)) {
		reasons.push('explanation_rewrites_text');
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return {
		ok: true,
		output: {
			schema_version: data.schema_version,
			criterion: data.criterion,
			band: data.band,
			evidence,
			explanation: data.explanation,
			learner_quote_supports_higher_band: data.learner_quote_supports_higher_band
		},
		band: data.band,
		supportsHigherBand: data.learner_quote_supports_higher_band
	};
}

/** Todas las anclas Writing C-04 (32: 8 prompt + 24 calibración). */
function writingAnchors(pack: Pick<RenderPack, 'writing'>): RenderAnchor[] {
	return [...pack.writing.promptAnchors, ...pack.writing.calibrationAnchors];
}

/**
 * Anclas C-04 Writing para el panel/reevaluación: las de **banda dada y
 * pedida** en el criterio; mismas 32, sin añadir. Devuelve solo metadatos
 * (sin textos); `renderChallengePrompt` usa internamente las completas.
 */
export function challengeAnchors(
	pack: Pick<RenderPack, 'writing'>,
	input: { criterion: ChallengeCriterion; originalBand: number; requestedBand: number }
): ChallengeAnchor[] {
	if (!isCriterion(input.criterion) || !isBand(input.originalBand) || !isBand(input.requestedBand)) {
		return [];
	}
	const bands = new Set([input.originalBand, input.requestedBand]);
	const selected = writingAnchors(pack).filter((anchor) =>
		bands.has(anchor.bands[input.criterion])
	);
	return selected
		.map((anchor) => ({
			id: anchor.id,
			genre: anchor.genre,
			set: anchor.set,
			band: anchor.bands[input.criterion],
			bands: { ...anchor.bands }
		}))
		.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Renderiza `challenge-v1` (mismo prompt para `rerun` y `panel`; panel = 3
 * corridas en auth). Usa `taskRef`/`genre` reales de la evaluación (sin
 * default `AT-E2`); quote literal; anclas C-04 de banda dada + pedida.
 * Devuelve null si la entrada no es válida o falta el task/plantilla.
 */
export function renderChallengePrompt(
	pack: Pick<RenderPack, 'writing'>,
	prompt: Pick<ChallengePromptContent, 'template' | 'promptVersion'>,
	input: ChallengeRenderPromptInput
): ChallengeRenderedPrompt | null {
	const mode = input.mode;
	if (mode !== 'rerun' && mode !== 'panel') return null;
	if (!isCriterion(input.criterion)) return null;
	if (!isBand(input.firstBand) || !isBand(input.requestedBand)) return null;
	if (input.requestedBand <= input.firstBand) return null;
	const learnerText = typeof input.learnerText === 'string' ? input.learnerText : '';
	if (learnerText.trim().length === 0) return null;
	const quote = typeof input.quote === 'string' ? input.quote.trim() : '';
	if (quote.length < CHALLENGE_MIN_QUOTE_CHARS || quote.length > CHALLENGE_MAX_QUOTE_CHARS) return null;
	if (!learnerText.includes(quote)) return null;
	const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
	if (reason.length > CHALLENGE_MAX_REASON_CHARS) return null;
	const taskRef = typeof input.taskRef === 'string' ? input.taskRef.trim() : '';
	if (!taskRef) return null;
	const task = pack.writing.tasks[taskRef];
	const taskText = pack.writing.taskTexts[taskRef];
	if (!task || !taskText) return null;
	const taskGenre = task.genre === 'essay' || task.genre === 'email_letter' ? task.genre : null;
	const genre = input.genre ?? taskGenre;
	if (genre !== 'essay' && genre !== 'email_letter') return null;
	const selected = challengeAnchors(pack, {
		criterion: input.criterion,
		originalBand: input.firstBand,
		requestedBand: input.requestedBand
	});
	const fullAnchors = writingAnchors(pack).filter((anchor) =>
		selected.some((chosen) => chosen.id === anchor.id)
	);
	const values: Record<string, string> = {
		rubric_version: pack.writing.rubricVersion,
		rubric: pack.writing.rubric.text,
		anchors: formatPromptAnchors(fullAnchors, genre),
		genre,
		task: taskText,
		criterion: input.criterion,
		first_band: String(input.firstBand),
		requested_band: String(input.requestedBand),
		quote,
		reason,
		learner_text: learnerText
	};
	const rendered = prompt.template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match
	);
	if (/\{\{\w+\}\}/.test(rendered)) return null;
	return {
		prompt: rendered,
		promptVersion: prompt.promptVersion,
		rubricVersion: pack.writing.rubricVersion,
		anchorSetVersion: pack.writing.anchorSetVersion,
		outputSchemaVersion: CHALLENGE_OUTPUT_SCHEMA_VERSION,
		mode,
		criterion: input.criterion,
		taskRef,
		genre
	};
}
