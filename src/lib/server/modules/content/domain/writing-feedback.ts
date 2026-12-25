/**
 * H-411 · Validación determinista y feedback de Writing (CU-16;
 * `evaluacion.md` §3/§7/§12, RN-10/RN-11/RN-12, ADR-016).
 *
 * Reutiliza `eval-output-v1`, `writing-eval-v1` y `writing-v2` de H-410 (sin
 * prompt nuevo, sin recalibrar). El validador:
 * - `ok:false` SOLO por schema/criterios (4 criterios de Writing exactos):
 *   auth reintenta; 2 fallos → `pending`.
 * - Citas: comparación normalizada (espacios colapsados, comillas tipográficas
 *   a rectas, guiones, minúsculas), subcadena, primera aparición; `quote` en
 *   feedback es el tramo ORIGINAL `text.slice(start,end)`; offsets UTF-16.
 * - Cita inválida → se descarta; criterio sin citas válidas → banda omitida
 *   (`band:null, shown:false`) y `partial` (RN-10). `strength` con cita
 *   inválida → `strength:null` y `partial`; una mejora con cita inválida o
 *   `suggestion` que copia 6+ palabras seguidas del texto (ADR-016) se
 *   descarta; >2 mejoras se recortan a las 2 primeras; 0 mejoras permitido.
 * - Sin texto del alumno/PII en la vista (solo citas verificadas + offsets).
 */
import { z } from 'zod';

export const WRITING_FEEDBACK_SCHEMA_VERSION = 'writing-feedback-v1' as const;
export const AI_EVALUATION_LABEL = 'AI evaluation · not an official score' as const;
export const LOW_CONFIDENCE_LABEL = 'Low confidence' as const;
export const WRITING_SIGMA_LOW = 15 as const;
export const WRITING_SIGMA_CALIBRATED = 10 as const;
export const SUGGESTION_COPY_WORDS = 6 as const;

export const WRITING_FEEDBACK_CRITERIA = [
	'content',
	'communicative_achievement',
	'organisation',
	'language'
] as const;
export type WritingFeedbackCriterion = (typeof WRITING_FEEDBACK_CRITERIA)[number];

const evidenceOutputSchema = z
	.object({
		quote: z.string().min(3).max(200),
		note: z.string().max(200)
	})
	.strict();
const criterionOutputSchema = z
	.object({
		criterion: z.enum(WRITING_FEEDBACK_CRITERIA),
		band: z.number().int().min(0).max(5),
		evidence: z.array(evidenceOutputSchema).min(1).max(3),
		reason: z.string().max(300)
	})
	.strict();
/** Mismo contrato que `eval-output-v1.json` / `EvaluationOutput` de H-410 (mejoras >2 se recortan). */
export const writingOutputSchema = z
	.object({
		schema_version: z.literal('eval-output-v1'),
		task_fulfilled: z.boolean(),
		off_topic: z.boolean(),
		criteria: z.array(criterionOutputSchema).min(1).max(7),
		strength: z
			.object({
				criterion: z.string(),
				quote: z.string(),
				note: z.string().max(200)
			})
			.strict(),
		improvements: z
			.array(
				z
					.object({
						criterion: z.string(),
						quote: z.string(),
						suggestion: z.string().max(300)
					})
					.strict()
			)
			.min(1)
	})
	.strict();
export type WritingOutputData = z.infer<typeof writingOutputSchema>;

export interface WritingFeedbackVersions {
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	model: string;
}

export interface WritingFeedbackEvidence {
	/** Tramo original del texto del alumno (`text.slice(start,end)`). */
	quote: string;
	note: string;
	/** Offset inicial en el texto original (JS UTF-16). */
	start: number;
	/** Offset final exclusivo en el texto original. */
	end: number;
}

export interface WritingFeedbackStrength {
	criterion: string;
	quote: string;
	note: string;
	start: number;
	end: number;
}

export interface WritingFeedbackImprovement {
	criterion: string;
	quote: string;
	suggestion: string;
	start: number;
	end: number;
}

export interface WritingWhyBand {
	band: number;
	/** Banda descrita más cercana por debajo: 5→5, 4→3, 3→3, 2→1, 1→1, 0→0. */
	describedBand: number;
	/** Descriptor de `describedBand`; para 0, `scale.zero`. */
	descriptor: string;
	/** `next_step` de `describedBand`; 0 → `next_step` de 1; 5 → null. */
	nextStep: string | null;
	nextBand: number | null;
	quotes: WritingFeedbackEvidence[];
	reason: string;
}

export interface WritingFeedbackCriterionView {
	criterion: WritingFeedbackCriterion;
	/** null = banda NO mostrada (sin citas válidas; RN-10). */
	band: number | null;
	shown: boolean;
	why: WritingWhyBand | null;
	evidence: WritingFeedbackEvidence[];
}

export interface WritingFeedbackSelfAssessment {
	criterion: WritingFeedbackCriterion;
	band: number;
}

export type LowConfidenceSource = 'calibration' | 'dispersion' | 'both';

export interface WritingFeedbackView {
	schemaVersion: typeof WRITING_FEEDBACK_SCHEMA_VERSION;
	strength: WritingFeedbackStrength | null;
	improvements: WritingFeedbackImprovement[];
	criteria: WritingFeedbackCriterionView[];
	selfAssessment: WritingFeedbackSelfAssessment[] | null;
	lowConfidence: boolean;
	sigma: number;
	lowConfidenceSource: LowConfidenceSource | null;
	labels: { aiEvaluation: string; lowConfidence: string | null };
	partial: boolean;
	versions: WritingFeedbackVersions;
}

export interface WritingDroppedReport {
	/** Citas inválidas descartadas (evidence + strength + mejoras). */
	quotes: number;
	/** Mejoras descartadas (cita inválida, 6+ palabras, o sobrantes >2). */
	improvements: number;
	strength: boolean;
}

export interface WritingOutputValidation {
	ok: true;
	output: WritingOutputData;
	/** Banda por criterio; null = no visible (sin citas válidas; RN-10). */
	bands: Record<WritingFeedbackCriterion, number | null>;
	partial: boolean;
	dropped: WritingDroppedReport;
}

export type WritingOutputValidationResult =
	| WritingOutputValidation
	| { ok: false; reasons: string[] };

export type WritingFeedbackResult =
	| { ok: true; feedback: WritingFeedbackView }
	| { ok: false; reasons: string[] };

export interface WritingFeedbackInput {
	output: unknown;
	text: string;
	selfAssessment?: unknown;
	lowConfidence?: boolean;
	sigma?: number;
	lowConfidenceSource?: LowConfidenceSource | null;
	versions?: Partial<WritingFeedbackVersions>;
	/** Objeto `criteria` de `content/rubrics/writing-v2.yaml` (lo inyecta content). */
	rubricCriteria: Record<string, unknown>;
	/** `scale.zero` de la rúbrica. */
	rubricZero?: string | null;
	/** Valores por defecto de versiones (prompt/rúbrica/anclas del pack H-410). */
	defaults?: { promptVersion?: string; rubricVersion?: string; anchorSetVersion?: string };
}

/** Entrada pública (sin la rúbrica inyectada por content). */
export type WritingFeedbackPublicInput = Omit<
	WritingFeedbackInput,
	'rubricCriteria' | 'rubricZero' | 'defaults'
>;

// ---------------------------------------------------------------------------
// Normalización de texto y citas
// ---------------------------------------------------------------------------
function foldChar(char: string): string {
	switch (char) {
		case '‘':
		case '’':
		case '‚':
		case '‛':
		case '´':
		case '`':
			return "'";
		case '“':
		case '”':
		case '„':
		case '‟':
			return '"';
		case '–':
		case '—':
			return '-';
		default:
			return char;
	}
}

interface NormalizedText {
	text: string;
	/** Para cada carácter normalizado, su índice en el texto original. */
	map: number[];
}

/**
 * Normaliza para comparar citas: espacios colapsados, comillas tipográficas a
 * rectas, guiones, minúsculas. Guarda el mapa a los índices originales.
 */
export function normalizeForQuote(text: string): NormalizedText {
	let normalized = '';
	const map: number[] = [];
	let pendingSpace = false;
	let started = false;
	for (let index = 0; index < text.length; index += 1) {
		const raw = text[index];
		const folded = foldChar(raw).toLowerCase();
		if (/\s/.test(folded)) {
			if (started) pendingSpace = true;
			continue;
		}
		if (pendingSpace) {
			normalized += ' ';
			map.push(index);
			pendingSpace = false;
		}
		started = true;
		for (const char of folded) {
			normalized += char;
			map.push(index);
		}
	}
	return { text: normalized, map };
}

function normalizeQuote(quote: string): string {
	return normalizeForQuote(quote).text;
}

interface QuoteMatch {
	start: number;
	end: number;
}

/** Busca la cita normalizada como subcadena; devuelve offsets UTF-16 en el original. */
export function locateQuote(text: string, quote: string): QuoteMatch | null {
	const needle = normalizeQuote(quote);
	if (!needle) return null;
	const haystack = normalizeForQuote(text);
	const at = haystack.text.indexOf(needle);
	if (at < 0) return null;
	const start = haystack.map[at];
	const last = haystack.map[at + needle.length - 1];
	if (start === undefined || last === undefined) return null;
	return { start, end: last + 1 };
}

function wordsOf(text: string): string[] {
	return normalizeForQuote(text)
		.text.split(/[^a-z0-9']+/)
		.filter(Boolean);
}

/**
 * ¿La sugerencia copia 6 o más palabras seguidas del texto del alumno?
 * (ADR-016; tokens normalizados, sin mayúsculas/puntuación).
 */
export function suggestionCopiesText(suggestion: string, learnerText: string): boolean {
	const suggestionWords = wordsOf(suggestion);
	const textWords = wordsOf(learnerText);
	if (suggestionWords.length < SUGGESTION_COPY_WORDS || textWords.length < SUGGESTION_COPY_WORDS) {
		return false;
	}
	for (let index = 0; index + SUGGESTION_COPY_WORDS <= textWords.length; index += 1) {
		const window = textWords.slice(index, index + SUGGESTION_COPY_WORDS).join(' ');
		if (!window) continue;
		for (
			let candidate = 0;
			candidate + SUGGESTION_COPY_WORDS <= suggestionWords.length;
			candidate += 1
		) {
			if (suggestionWords.slice(candidate, candidate + SUGGESTION_COPY_WORDS).join(' ') === window) {
				return true;
			}
		}
	}
	return false;
}

// ---------------------------------------------------------------------------
// Rúbrica / "Why this band?"
// ---------------------------------------------------------------------------
interface RubricBand {
	descriptor?: string;
	next_step?: string | null;
}

function rubricBands(
	rubricCriteria: Record<string, unknown>,
	criterion: string
): Record<string, RubricBand> {
	const raw = rubricCriteria[criterion];
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const bands = (raw as { bands?: unknown }).bands;
	if (!bands || typeof bands !== 'object' || Array.isArray(bands)) return {};
	const out: Record<string, RubricBand> = {};
	for (const [key, value] of Object.entries(bands as Record<string, unknown>)) {
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			const record = value as Record<string, unknown>;
			out[key] = {
				...(typeof record.descriptor === 'string' ? { descriptor: record.descriptor } : {}),
				...(typeof record.next_step === 'string' || record.next_step === null
					? { next_step: record.next_step }
					: {})
			};
		}
	}
	return out;
}

/** Banda descrita más cercana por debajo: 5→5, 4→3, 3→3, 2→1, 1→1, 0→0. */
export function describedBandFor(band: number): number {
	if (band >= 5) return 5;
	if (band >= 3) return 3;
	if (band >= 1) return 1;
	return 0;
}

/**
 * "Why this band?" (contrato H-411): descriptor de la banda descrita más
 * cercana por debajo (0 → zero); nextStep = next_step de esa banda descrita
 * (0 → next_step de 1; 5 → null); nextBand = band+1 si band<5; citas y reason.
 */
export function buildWhyBand(args: {
	criterion: string;
	band: number;
	reason: string;
	quotes: WritingFeedbackEvidence[];
	rubricCriteria: Record<string, unknown>;
	rubricZero?: string | null;
}): WritingWhyBand {
	const bands = rubricBands(args.rubricCriteria, args.criterion);
	const describedBand = describedBandFor(args.band);
	let descriptor: string;
	let nextStep: string | null;
	if (describedBand === 0) {
		descriptor = (args.rubricZero ?? '').trim();
		nextStep = bands['1']?.next_step ?? null;
	} else {
		descriptor = (bands[String(describedBand)]?.descriptor ?? '').trim();
		nextStep = describedBand === 5 ? null : (bands[String(describedBand)]?.next_step ?? null);
	}
	return {
		band: args.band,
		describedBand,
		descriptor,
		nextStep,
		nextBand: args.band < 5 ? args.band + 1 : null,
		quotes: args.quotes,
		reason: args.reason
	};
}

// ---------------------------------------------------------------------------
// Evidencia / strength / mejoras
// ---------------------------------------------------------------------------
function validEvidence(
	evidence: Array<{ quote: string; note: string }>,
	text: string
): { valid: WritingFeedbackEvidence[]; dropped: number } {
	const valid: WritingFeedbackEvidence[] = [];
	let dropped = 0;
	for (const entry of evidence) {
		const match = locateQuote(text, entry.quote);
		if (!match) {
			dropped += 1;
			continue;
		}
		valid.push({
			quote: text.slice(match.start, match.end),
			note: entry.note,
			start: match.start,
			end: match.end
		});
	}
	return { valid, dropped };
}

interface ParsedCriteria {
	criterion: WritingFeedbackCriterion;
	band: number;
	reason: string;
	evidence: WritingFeedbackEvidence[];
	droppedEvidence: number;
}

function parseOutput(
	output: unknown,
	text: string
):
	| {
			ok: true;
			data: WritingOutputData;
			parsed: ParsedCriteria[];
	  }
	| { ok: false; reasons: string[] } {
	const parsed = writingOutputSchema.safeParse(output);
	if (!parsed.success) {
		const reasons = [
			...new Set(
				parsed.error.issues.map(
					(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
				)
			)
		];
		return { ok: false, reasons };
	}
	const data = parsed.data;
	const counts = new Map<string, number>();
	for (const criterion of data.criteria) {
		counts.set(criterion.criterion, (counts.get(criterion.criterion) ?? 0) + 1);
	}
	const reasons: string[] = [];
	for (const criterion of WRITING_FEEDBACK_CRITERIA) {
		if (!counts.has(criterion)) reasons.push(`criteria.${criterion}: missing`);
		else if ((counts.get(criterion) ?? 0) > 1) reasons.push(`criteria.${criterion}: repeated`);
	}
	if (reasons.length > 0) return { ok: false, reasons };
	const results: ParsedCriteria[] = [];
	for (const criterion of WRITING_FEEDBACK_CRITERIA) {
		const raw = data.criteria.find((entry) => entry.criterion === criterion);
		if (!raw) continue;
		const evidence = validEvidence(raw.evidence, text);
		results.push({
			criterion,
			band: raw.band,
			reason: raw.reason,
			evidence: evidence.valid,
			droppedEvidence: evidence.dropped
		});
	}
	return { ok: true, data, parsed: results };
}

function normalizeSelfAssessment(input: unknown): WritingFeedbackSelfAssessment[] | null {
	if (input === null || input === undefined) return null;
	const entries: Array<{ criterion: unknown; band: unknown }> = [];
	if (Array.isArray(input)) {
		for (const entry of input) {
			if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
				const record = entry as Record<string, unknown>;
				entries.push({ criterion: record.criterion, band: record.band });
			}
		}
	} else if (typeof input === 'object') {
		for (const [criterion, band] of Object.entries(input as Record<string, unknown>)) {
			entries.push({ criterion, band });
		}
	} else {
		return null;
	}
	const byCriterion = new Map<WritingFeedbackCriterion, number>();
	for (const entry of entries) {
		if (
			typeof entry.criterion !== 'string' ||
			!(WRITING_FEEDBACK_CRITERIA as readonly string[]).includes(entry.criterion) ||
			typeof entry.band !== 'number' ||
			!Number.isInteger(entry.band) ||
			entry.band < 0 ||
			entry.band > 5
		) {
			return null;
		}
		byCriterion.set(entry.criterion as WritingFeedbackCriterion, entry.band);
	}
	if (WRITING_FEEDBACK_CRITERIA.some((criterion) => !byCriterion.has(criterion))) return null;
	return WRITING_FEEDBACK_CRITERIA.map((criterion) => ({
		criterion,
		band: byCriterion.get(criterion) as number
	}));
}

function versionsFor(input: WritingFeedbackInput): WritingFeedbackVersions {
	const defaults = input.defaults ?? {};
	return {
		promptVersion: input.versions?.promptVersion ?? defaults.promptVersion ?? '',
		rubricVersion: input.versions?.rubricVersion ?? defaults.rubricVersion ?? '',
		anchorSetVersion: input.versions?.anchorSetVersion ?? defaults.anchorSetVersion ?? '',
		model: input.versions?.model ?? ''
	};
}

function normalizeLowConfidenceSource(
	value: unknown,
	lowConfidence: boolean
): LowConfidenceSource | null {
	if (!lowConfidence) return null;
	if (value === 'calibration' || value === 'dispersion' || value === 'both') return value;
	return null;
}

interface ComputedFeedback {
	view: WritingFeedbackView;
	validation: WritingOutputValidation;
}

function computeFeedback(
	input: WritingFeedbackInput
): { ok: true; computed: ComputedFeedback } | { ok: false; reasons: string[] } {
	if (typeof input.text !== 'string' || input.text.trim().length === 0) {
		return { ok: false, reasons: ['text: is required'] };
	}
	const parsed = parseOutput(input.output, input.text);
	if (!parsed.ok) return parsed;
	const dropped: WritingDroppedReport = { quotes: 0, improvements: 0, strength: false };
	const criteria: WritingFeedbackCriterionView[] = [];
	const bands = {} as Record<WritingFeedbackCriterion, number | null>;
	let hiddenCriteria = 0;
	for (const entry of parsed.parsed) {
		dropped.quotes += entry.droppedEvidence;
		if (entry.evidence.length === 0) {
			hiddenCriteria += 1;
			bands[entry.criterion] = null;
			criteria.push({ criterion: entry.criterion, band: null, shown: false, why: null, evidence: [] });
			continue;
		}
		bands[entry.criterion] = entry.band;
		criteria.push({
			criterion: entry.criterion,
			band: entry.band,
			shown: true,
			why: buildWhyBand({
				criterion: entry.criterion,
				band: entry.band,
				reason: entry.reason,
				quotes: entry.evidence,
				rubricCriteria: input.rubricCriteria,
				rubricZero: input.rubricZero ?? null
			}),
			evidence: entry.evidence
		});
	}

	// Strength: cita inválida → strength:null + partial; no se inventa.
	let strength: WritingFeedbackStrength | null = null;
	const strengthMatch = locateQuote(input.text, parsed.data.strength.quote);
	if (strengthMatch) {
		strength = {
			criterion: parsed.data.strength.criterion,
			quote: input.text.slice(strengthMatch.start, strengthMatch.end),
			note: parsed.data.strength.note,
			start: strengthMatch.start,
			end: strengthMatch.end
		};
	} else {
		dropped.strength = true;
		dropped.quotes += 1;
	}

	// Mejoras: máximo 2 (se recortan las 2 primeras); cita inválida o sugerencia
	// que copia 6+ palabras seguidas → se descarta. 0 mejoras permitido.
	const rawImprovements = parsed.data.improvements.slice(0, 2);
	dropped.improvements += Math.max(0, parsed.data.improvements.length - rawImprovements.length);
	const improvements: WritingFeedbackImprovement[] = [];
	for (const improvement of rawImprovements) {
		const match = locateQuote(input.text, improvement.quote);
		if (!match) {
			dropped.improvements += 1;
			dropped.quotes += 1;
			continue;
		}
		if (suggestionCopiesText(improvement.suggestion, input.text)) {
			dropped.improvements += 1;
			continue;
		}
		improvements.push({
			criterion: improvement.criterion,
			quote: input.text.slice(match.start, match.end),
			suggestion: improvement.suggestion,
			start: match.start,
			end: match.end
		});
	}

	const partial = hiddenCriteria > 0 || dropped.strength;
	const lowConfidence = input.lowConfidence === true;
	const sigma =
		typeof input.sigma === 'number' && Number.isFinite(input.sigma) && input.sigma > 0
			? input.sigma
			: lowConfidence
				? WRITING_SIGMA_LOW
				: WRITING_SIGMA_CALIBRATED;
	const view: WritingFeedbackView = {
		schemaVersion: WRITING_FEEDBACK_SCHEMA_VERSION,
		strength,
		improvements,
		criteria,
		selfAssessment: normalizeSelfAssessment(input.selfAssessment),
		lowConfidence,
		sigma,
		lowConfidenceSource: normalizeLowConfidenceSource(input.lowConfidenceSource, lowConfidence),
		labels: {
			aiEvaluation: AI_EVALUATION_LABEL,
			lowConfidence: lowConfidence ? LOW_CONFIDENCE_LABEL : null
		},
		partial,
		versions: versionsFor(input)
	};
	const validation: WritingOutputValidation = {
		ok: true,
		output: parsed.data,
		bands,
		partial,
		dropped
	};
	return { ok: true, computed: { view, validation } };
}

/** Validación/saneado para auth: `ok:false` solo por schema/criterios (reintento). */
export function validateWritingOutput(input: WritingFeedbackInput): WritingOutputValidationResult {
	const result = computeFeedback(input);
	if (!result.ok) return result;
	return result.computed.validation;
}

/** Vista de feedback para UI/API (o `ok:false` si schema/criterios inválidos). */
export function buildWritingFeedback(input: WritingFeedbackInput): WritingFeedbackResult {
	const result = computeFeedback(input);
	if (!result.ok) return result;
	return { ok: true, feedback: result.computed.view };
}

export type WritingFeedbackViewType = WritingFeedbackView;
export type WritingFeedbackEvidenceType = WritingFeedbackEvidence;
export type WritingFeedbackCriterionViewType = WritingFeedbackCriterionView;
