/**
 * H-403 · Validación determinista de la salida `eval-output-v1` de Speaking
 * (`placement.md` §8.2; monologue, long turn + Part 4 combinados).
 *
 * - Solo criterios **GR/LR/DM** (0–5), exactamente uno de cada; `content` NO
 *   evalúa IC/Global Achievement ni PRON (PRON lo aporta Azure/H-412).
 * - Mismo contrato `eval-output-v1` que H-410/H-411: `schema_version`,
 *   `task_fulfilled`, `off_topic`, `criteria`, `strength`, `improvements`.
 * - **Rechaza (ok:false → reintento)** schema/criterios/bandas/estructura.
 * - **Descarta sin ocultar bandas** (como H-411): citas de `evidence`/
 *   `strength`/`improvements` que no aparecen en la transcripción combinada y
 *   mejoras sobrantes (>2). Las bandas GR/LR/DM siguen siendo válidas; el
 *   output devuelto lleva las citas verificadas y hasta 2 mejoras.
 * - `transcript` = transcripción **combinada** que vio el LLM (con las
 *   secciones `[Long turn – PS-2]` / `[Part 4 – question 1/2]`); las citas se
 *   comprueban contra ella. Sin transcripción no se puede validar (ok:false).
 * - Sin BD, sin LLM, sin red; no hay 20 casos nuevos (solo tests C-02/C-04/
 *   PS-2/PS-4 y este validador). Sin ítems/claves/PII.
 */
import { z } from 'zod';

export const SPEAKING_FEEDBACK_CRITERIA = [
	'grammatical_resource',
	'lexical_resource',
	'discourse_management'
] as const;
export type SpeakingFeedbackCriterion = (typeof SPEAKING_FEEDBACK_CRITERIA)[number];

export const SPEAKING_OUTPUT_SCHEMA_VERSION = 'eval-output-v1' as const;
export const SPEAKING_MAX_IMPROVEMENTS = 2 as const;

const speakingCriterionEnum = z.enum(SPEAKING_FEEDBACK_CRITERIA);

const evidenceSchema = z
	.object({
		quote: z.string().min(3).max(200),
		note: z.string().max(200)
	})
	.strict();

const criterionSchema = z
	.object({
		criterion: speakingCriterionEnum,
		band: z.number().int().min(0).max(5),
		evidence: z.array(evidenceSchema).min(1).max(3),
		reason: z.string().max(300)
	})
	.strict();

const strengthSchema = z
	.object({
		criterion: speakingCriterionEnum,
		quote: z.string(),
		note: z.string().max(200)
	})
	.strict();

const improvementSchema = z
	.object({
		criterion: speakingCriterionEnum,
		quote: z.string(),
		suggestion: z.string().max(300)
	})
	.strict();

const speakingOutputSchema = z
	.object({
		schema_version: z.literal(SPEAKING_OUTPUT_SCHEMA_VERSION),
		task_fulfilled: z.boolean(),
		off_topic: z.boolean(),
		criteria: z.array(criterionSchema).min(1).max(7),
		strength: strengthSchema,
		// Se aceptan >2 y se recortan a 2 (como H-411); el schema público limita
		// a 2 mejoras, pero no se rechaza una salida por traer una de más.
		improvements: z.array(improvementSchema).min(1)
	})
	.strict();

export interface SpeakingOutputCriterion {
	criterion: SpeakingFeedbackCriterion;
	band: number;
	evidence: Array<{ quote: string; note: string }>;
	reason: string;
}

export interface SpeakingOutputData {
	schema_version: typeof SPEAKING_OUTPUT_SCHEMA_VERSION;
	task_fulfilled: boolean;
	off_topic: boolean;
	criteria: SpeakingOutputCriterion[];
	strength: { criterion: SpeakingFeedbackCriterion; quote: string; note: string } | null;
	improvements: Array<{
		criterion: SpeakingFeedbackCriterion;
		quote: string;
		suggestion: string;
	}>;
}

export interface SpeakingOutputDropped {
	/** Citas de evidence que no están en la transcripción combinada. */
	evidence: number;
	/** `strength` descartada por cita no verificable. */
	strength: boolean;
	/** Mejoras descartadas (cita no verificable o sobrantes >2). */
	improvements: number;
}

export interface SpeakingOutputValidation {
	ok: true;
	output: SpeakingOutputData;
	/** Bandas GR/LR/DM 0–5 (siempre presentes; las citas no las ocultan). */
	bands: Record<SpeakingFeedbackCriterion, number>;
	dropped: SpeakingOutputDropped;
}

export type SpeakingOutputValidationResult =
	| SpeakingOutputValidation
	| { ok: false; reasons: string[] };

export interface SpeakingOutputValidationInput {
	output: unknown;
	/** Transcripción combinada que se envió al LLM (long turn + Part 4). */
	transcript: string;
}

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

/** Normaliza comillas/tipografía, espacios y mayúsculas para verificar citas. */
function normalizeForQuote(text: string): string {
	return [...text].map(foldChar).join('').replace(/\s+/g, ' ').trim().toLowerCase();
}

function quoteInTranscript(quote: string, normalizedTranscript: string): boolean {
	const normalizedQuote = normalizeForQuote(quote);
	if (normalizedQuote.length < 3) return false;
	return normalizedTranscript.includes(normalizedQuote);
}

/**
 * Valida la salida Speaking. Sync; auth lo usa en el `validate` de
 * `completeJson` (reintento) y para decidir si la corrida es válida.
 *
 * - `ok:false` solo por schema/criterios GR/LR/DM/bandas/transcripción ausente.
 * - Citas no verificables y mejoras >2 se **descartan** y se cuentan en
 *   `dropped`; `bands` se devuelven siempre (GR/LR/DM 0–5).
 */
export function validateSpeakingOutput(input: SpeakingOutputValidationInput): SpeakingOutputValidationResult {
	if (!input || typeof input !== 'object') return { ok: false, reasons: ['schema'] };
	const transcript = typeof input.transcript === 'string' ? input.transcript.trim() : '';
	if (transcript.length === 0) return { ok: false, reasons: ['transcript: missing'] };
	const parsed = speakingOutputSchema.safeParse(input.output);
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
	for (const criterion of SPEAKING_FEEDBACK_CRITERIA) {
		if (!counts.has(criterion)) reasons.push(`criteria.${criterion}: missing`);
		else if ((counts.get(criterion) ?? 0) > 1) reasons.push(`criteria.${criterion}: repeated`);
	}
	if (reasons.length > 0) return { ok: false, reasons };

	const normalizedTranscript = normalizeForQuote(transcript);
	let droppedEvidence = 0;
	const criteria: SpeakingOutputCriterion[] = [];
	const bands = {} as Record<SpeakingFeedbackCriterion, number>;
	for (const criterion of SPEAKING_FEEDBACK_CRITERIA) {
		const raw = data.criteria.find((entry) => entry.criterion === criterion);
		if (!raw) continue;
		bands[criterion] = raw.band;
		const evidence = raw.evidence.filter((entry) => {
			const valid = quoteInTranscript(entry.quote, normalizedTranscript);
			if (!valid) droppedEvidence += 1;
			return valid;
		});
		criteria.push({
			criterion: raw.criterion,
			band: raw.band,
			evidence,
			reason: raw.reason
		});
	}

	let droppedStrength = false;
	let strength: SpeakingOutputData['strength'] = null;
	if (quoteInTranscript(data.strength.quote, normalizedTranscript)) {
		strength = data.strength;
	} else {
		droppedStrength = true;
	}

	let droppedImprovements = 0;
	const verifiedImprovements = data.improvements.filter((entry) => {
		const valid = quoteInTranscript(entry.quote, normalizedTranscript);
		if (!valid) droppedImprovements += 1;
		return valid;
	});
	if (verifiedImprovements.length > SPEAKING_MAX_IMPROVEMENTS) {
		droppedImprovements += verifiedImprovements.length - SPEAKING_MAX_IMPROVEMENTS;
	}
	const improvements = verifiedImprovements.slice(0, SPEAKING_MAX_IMPROVEMENTS);

	return {
		ok: true,
		output: {
			schema_version: data.schema_version,
			task_fulfilled: data.task_fulfilled,
			off_topic: data.off_topic,
			criteria,
			strength,
			improvements
		},
		bands,
		dropped: {
			evidence: droppedEvidence,
			strength: droppedStrength,
			improvements: droppedImprovements
		}
	};
}
