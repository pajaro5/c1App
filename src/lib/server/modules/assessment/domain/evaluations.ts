/**
 * H-411 · dominio de evaluaciones Writing (evaluacion.md §3, §4, §6, §7, §9;
 * CU-16; RN-10/RN-11/RN-12): agregación de las 2 (o 3) corridas, mediana/media,
 * dispersión y autoevaluación inmutable. Sin FSRS ni LLM.
 */
export const WRITING_EVAL_CRITERIA = [
	'content',
	'communicative_achievement',
	'organisation',
	'language'
] as const;
export type WritingEvalCriterion = (typeof WRITING_EVAL_CRITERIA)[number];
export type WritingBands = Record<WritingEvalCriterion, number | null>;
export type WritingSelfAssessment = Record<WritingEvalCriterion, number>;

export function emptyBands(): WritingBands {
	return { content: null, communicative_achievement: null, organisation: null, language: null };
}

/** R-04: 3.ª corrida si las dos primeras difieren en 2+ bandas en algún criterio. */
export function needsThirdRun(first: WritingBands, second: WritingBands): boolean {
	for (const criterion of WRITING_EVAL_CRITERIA) {
		const a = first[criterion];
		const b = second[criterion];
		if (a === null || b === null) continue;
		if (Math.abs(a - b) >= 2) return true;
	}
	return false;
}

/**
 * Agrega bandas finales: 2 corridas → media redondeada hacia abajo; 3 →
 * mediana. Si una corrida no tiene banda en un criterio (sin evidencia), la
 * final es null (banda omitida, `partial`). Dispersión solo con 3 corridas:
 * rango > 1 en algún criterio → Low confidence por dispersión.
 */
export function aggregateBands(runBands: readonly WritingBands[]): {
	bands: WritingBands;
	runCount: 2 | 3;
	thirdRun: boolean;
	dispersion: boolean;
	partial: boolean;
} {
	const bands = emptyBands();
	const count = runBands.length >= 3 ? 3 : 2;
	let dispersion = false;
	for (const criterion of WRITING_EVAL_CRITERIA) {
		const values = runBands
			.slice(0, count)
			.map((row) => row[criterion])
			.filter((value): value is number => value !== null);
		if (values.length < count) {
			bands[criterion] = null;
			continue;
		}
		if (count === 2) {
			bands[criterion] = Math.floor((values[0] + values[1]) / 2);
		} else {
			const sorted = [...values].sort((a, b) => a - b);
			bands[criterion] = sorted[1]!;
			if (sorted[2] - sorted[0] > 1) dispersion = true;
		}
	}
	return {
		bands,
		runCount: count,
		thirdRun: count === 3,
		dispersion,
		partial: WRITING_EVAL_CRITERIA.some((criterion) => bands[criterion] === null)
	};
}

/** Low confidence = calibración H-410 no aprobada/pass/external, o dispersión. */
export function lowConfidenceFor(
	calibrationLow: boolean,
	dispersion: boolean
): {
	lowConfidence: boolean;
	lowConfidenceSource: 'calibration' | 'dispersion' | 'both' | null;
	sigma: 15 | 10;
} {
	const source = calibrationLow && dispersion ? 'both' : calibrationLow ? 'calibration' : dispersion ? 'dispersion' : null;
	const lowConfidence = source !== null;
	return { lowConfidence, lowConfidenceSource: source, sigma: lowConfidence ? 15 : 10 };
}

export function parseSelfAssessment(
	input: unknown
): { ok: true; value: WritingSelfAssessment } | { ok: false } {
	if (!input || typeof input !== 'object') return { ok: false };
	const raw = input as Record<string, unknown>;
	const value = {} as WritingSelfAssessment;
	for (const criterion of WRITING_EVAL_CRITERIA) {
		const band = raw[criterion];
		if (typeof band !== 'number' || !Number.isInteger(band) || band < 0 || band > 5) {
			return { ok: false };
		}
		value[criterion] = band;
	}
	return { ok: true, value };
}

export function sameSelfAssessment(
	a: WritingSelfAssessment | null | undefined,
	b: WritingSelfAssessment
): boolean {
	if (!a) return false;
	return WRITING_EVAL_CRITERIA.every((criterion) => a[criterion] === b[criterion]);
}

const NO_EVIDENCE_QUOTE = '__no_evidence_in_text__';

/**
 * Compone la salida final que se guarda/feedback: parte de una corrida válida
 * y fija la banda final por criterio. Si la banda final es null (sin evidencia
 * en alguna corrida), se invalida la evidencia de ese criterio para que
 * content la omita (RN-10) y marque `partial`.
 */
export function composeFinalOutput(baseOutput: unknown, finalBands: WritingBands): unknown {
	if (!baseOutput || typeof baseOutput !== 'object') return baseOutput;
	const clone = JSON.parse(JSON.stringify(baseOutput)) as {
		criteria?: Array<{ criterion?: string; band?: number; evidence?: unknown[] }>;
	};
	if (!Array.isArray(clone.criteria)) return clone;
	for (const criterion of WRITING_EVAL_CRITERIA) {
		const entry = clone.criteria.find((candidate) => candidate.criterion === criterion);
		if (!entry) continue;
		const band = finalBands[criterion];
		if (band === null) {
			entry.evidence = [{ quote: NO_EVIDENCE_QUOTE, note: '' }];
		} else {
			entry.band = band;
		}
	}
	return clone;
}
