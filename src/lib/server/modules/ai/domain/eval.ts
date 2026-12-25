/**
 * H-410 · Salida validada del evaluador (evaluacion.md §3) y coste/presupuesto
 * del LLM (llm.md §2).
 *
 * - `EvaluationOutput` es el esquema `eval-output-v1` de la spec; la
 *   calibración usa solo `criteria[].band` (Writing: content,
 *   communicative_achievement, organisation, language).
 * - El coste usa los precios oficiales de DeepSeek del 2026-12-22: fuera de
 *   hora pico 0,15/0,60 USD por millón (entrada/salida) y en hora pico
 *   0,30/1,20; hora pico = 01:00–04:00 y 06:00–10:00 UTC, lunes a viernes.
 *   El fake no gasta. El tope mensual por aprendiz (`AI_LLM_BUDGET_USD_PER_LEARNER`)
 *   nunca bloquea una evaluación: solo marca aviso 80 % / excedido para que el
 *   mensaje semanal salga de plantillas (H-411/notificaciones).
 */
import { z } from 'zod';

export const WRITING_CRITERIA = [
	'content',
	'communicative_achievement',
	'organisation',
	'language'
] as const;
export type WritingCriterion = (typeof WRITING_CRITERIA)[number];

export const SPEAKING_CRITERIA = [
	'grammatical_resource',
	'lexical_resource',
	'discourse_management'
] as const;
export type SpeakingCriterion = (typeof SPEAKING_CRITERIA)[number];

const ALL_CRITERIA = [...WRITING_CRITERIA, ...SPEAKING_CRITERIA] as const;

const EvidenceSchema = z.object({
	quote: z.string().min(3).max(200),
	note: z.string().max(200)
});

const CriterionResultSchema = z.object({
	criterion: z.enum(ALL_CRITERIA),
	band: z.number().int().min(0).max(5),
	evidence: z.array(EvidenceSchema).min(1).max(3),
	reason: z.string().max(300)
});

const ImprovementSchema = z.object({
	criterion: z.string(),
	quote: z.string(),
	suggestion: z.string().max(300)
});

const outputBase = {
	schema_version: z.literal('eval-output-v1'),
	task_fulfilled: z.boolean(),
	off_topic: z.boolean(),
	criteria: z.array(CriterionResultSchema),
	strength: z.object({
		criterion: z.string(),
		quote: z.string(),
		note: z.string().max(200)
	})
};

export const EvaluationOutputSchema = z.object({
	...outputBase,
	improvements: z.array(ImprovementSchema).min(1).max(2)
});

/**
 * H-411: el evaluador de una producción puede recibir >2 mejoras del LLM; el
 * recorte a 2 es responsabilidad de content (`validateWritingOutput`), no un
 * fallo de schema (RN-12). H-410/calibración sigue usando el schema estricto.
 */
const EvaluationOutputSchemaLoose = z.object({
	...outputBase,
	improvements: z.array(ImprovementSchema).min(1)
});

export interface EvaluationOutput {
	schema_version: 'eval-output-v1';
	task_fulfilled: boolean;
	off_topic: boolean;
	criteria: Array<{
		criterion: (typeof ALL_CRITERIA)[number];
		band: number;
		evidence: Array<{ quote: string; note: string }>;
		reason: string;
	}>;
	strength: { criterion: string; quote: string; note: string };
	improvements: Array<{ criterion: string; quote: string; suggestion: string }>;
}

export type ParseEvaluationResult =
	| { ok: true; output: EvaluationOutput; bands: Partial<Record<string, number>> }
	| { ok: false; issues: string[] };

/**
 * Valida el JSON del evaluador con Zod y exige que estén exactamente los
 * criterios de la rúbrica (uno por criterio, sin repetir). `expected` es la
 * lista de criterios del género (Writing 4 / Speaking 3); si no se pasa, se
 * aceptan los 7 del esquema sin repetidos.
 */
export function parseEvaluationOutput(
	data: unknown,
	expected?: readonly string[],
	options?: { allowExtraImprovements?: boolean }
): ParseEvaluationResult {
	const schema =
		options?.allowExtraImprovements === true ? EvaluationOutputSchemaLoose : EvaluationOutputSchema;
	const parsed = schema.safeParse(data);
	if (!parsed.success) {
		return {
			ok: false,
			issues: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
		};
	}
	const output = parsed.data;
	const seen = new Set<string>();
	const bands: Partial<Record<string, number>> = {};
	for (const result of output.criteria) {
		if (seen.has(result.criterion)) {
			return { ok: false, issues: [`criterio repetido: ${result.criterion}`] };
		}
		seen.add(result.criterion);
		bands[result.criterion] = result.band;
	}
	const required = expected ?? ALL_CRITERIA;
	const missing = required.filter((criterion) => !seen.has(criterion));
	const extra = [...seen].filter((criterion) => !required.includes(criterion));
	if (missing.length > 0 || extra.length > 0 || output.criteria.length !== required.length) {
		return {
			ok: false,
			issues: [
				...(missing.length ? [`faltan criterios: ${missing.join(', ')}`] : []),
				...(extra.length ? [`criterios de más: ${extra.join(', ')}`] : [])
			]
		};
	}
	return { ok: true, output, bands };
}

/** Construye una salida mínima válida (fake determinista/tests). */
export function buildEvaluationOutput(
	bands: Record<string, number>,
	options: { quote?: string } = {}
): EvaluationOutput {
	const criteria = Object.entries(bands).map(([criterion, band]) => ({
		criterion: criterion as (typeof ALL_CRITERIA)[number],
		band: Math.max(0, Math.min(5, Math.trunc(band))),
		evidence: [{ quote: options.quote ?? 'sample text', note: 'evidence from the text' }],
		reason: `Band ${band} for ${criterion}.`
	}));
	const first = criteria[0]?.criterion ?? 'content';
	return {
		schema_version: 'eval-output-v1',
		task_fulfilled: true,
		off_topic: false,
		criteria,
		strength: {
			criterion: first,
			quote: options.quote ?? 'sample text',
			note: 'clear strength'
		},
		improvements: [
			{
				criterion: first,
				quote: options.quote ?? 'sample text',
				suggestion: 'a pattern to practise'
			}
		]
	};
}

// ---------------------------------------------------------------------------
// Coste y presupuesto (llm.md §2)
// ---------------------------------------------------------------------------

/** Precios USD por millón de tokens de `deepseek-flash` (2026-12-22). */
export const DEEPSEEK_FLASH_PRICING = {
	offPeak: { input: 0.15, output: 0.6 },
	peak: { input: 0.3, output: 1.2 }
} as const;

/** Hora pico: 01:00–04:00 y 06:00–10:00 UTC, lunes a viernes. */
export function isPeakUtc(at: Date): boolean {
	const day = at.getUTCDay(); // 0 domingo … 6 sábado
	if (day === 0 || day === 6) return false;
	const hour = at.getUTCHours();
	return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

export function estimateLlmCostUsd(input: {
	provider: 'fake' | 'deepseek';
	model: string;
	promptTokens: number;
	completionTokens: number;
	at: Date;
}): number {
	if (input.provider === 'fake') return 0;
	const pricing = isPeakUtc(input.at)
		? DEEPSEEK_FLASH_PRICING.peak
		: DEEPSEEK_FLASH_PRICING.offPeak;
	const prompt = Math.max(0, input.promptTokens);
	const completion = Math.max(0, input.completionTokens);
	const cost =
		(prompt / 1_000_000) * pricing.input + (completion / 1_000_000) * pricing.output;
	// 6 decimales (micro-dólares) para que el ledger no acumule ruido.
	return Math.round(cost * 1_000_000) / 1_000_000;
}

export interface BudgetState {
	/** Mes UTC `YYYY-MM`. */
	month: string;
	spentUsd: number;
	budgetUsd: number;
	pct: number;
	/** Aviso al admin al llegar al 80 %. */
	warning80: boolean;
	exceeded: boolean;
	/** La evaluación nunca se bloquea por presupuesto (llm.md §2). */
	evaluationBlocked: false;
}

/** Rango UTC [inicio, fin) del mes de `at`. */
export function monthRangeUtc(at: Date): { start: Date; end: Date; month: string } {
	const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1, 0, 0, 0, 0));
	const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1, 0, 0, 0, 0));
	const month = `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
	return { start, end, month };
}

export function computeBudgetState(input: {
	spentUsd: number;
	budgetUsd: number;
	at: Date;
}): BudgetState {
	const { month } = monthRangeUtc(input.at);
	const budget = Math.max(0, input.budgetUsd);
	const spent = Math.max(0, input.spentUsd);
	const pct = budget > 0 ? spent / budget : spent > 0 ? Infinity : 0;
	return {
		month,
		spentUsd: Math.round(spent * 1_000_000) / 1_000_000,
		budgetUsd: budget,
		pct,
		warning80: budget > 0 ? pct >= 0.8 : spent > 0,
		exceeded: budget > 0 ? spent >= budget : spent > 0,
		evaluationBlocked: false
	};
}
