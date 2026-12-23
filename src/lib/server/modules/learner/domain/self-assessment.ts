/**
 * Autoevaluación "can do" (C-01; CU-02b; H-105) y prior por destreza.
 *
 * Fuente de los 10 descriptores, escala e instrucciones:
 * `content/placement/self-assessment.yaml` (v1.0.0, validado). La regla de
 * prior está en `puntuacion.md` §2.4: "prior C1" = 182, "prior B2 alto" = 172,
 * "prior B2" = 162, con σ 15 (peso bajo; se reemplaza con la primera
 * evidencia). Aquí solo se calcula y guarda el prior; H-108 lo convertirá en
 * `assessment.estimates` (deuda documentada).
 */

export const SELF_ASSESSMENT_SKILLS = [
	'reading',
	'listening',
	'writing',
	'speaking',
	'use_of_english'
] as const;
export type SelfAssessmentSkill = (typeof SELF_ASSESSMENT_SKILLS)[number];

export const SELF_ASSESSMENT_LEVELS = ['B2', 'C1'] as const;
export type SelfAssessmentLevel = (typeof SELF_ASSESSMENT_LEVELS)[number];

/** Escala de 4 puntos de `self-assessment.yaml`: 1 Not yet … 4 Easily. */
export const SELF_ASSESSMENT_MIN_VALUE = 1;
export const SELF_ASSESSMENT_MAX_VALUE = 4;
export const SELF_ASSESSMENT_DESCRIPTOR_COUNT = 10;

export const PRIOR_KINDS = ['b2', 'b2_high', 'c1'] as const;
export type PriorKind = (typeof PRIOR_KINDS)[number];

/** Puntuación inicial en Cambridge English Scale (puntuacion.md §2.4). */
export const PRIOR_SCORES: Record<PriorKind, number> = {
	b2: 162,
	b2_high: 172,
	c1: 182
};
/** Error típico del prior de autoevaluación (puntuacion.md §9: σ 15). */
export const PRIOR_SIGMA = 15;
/** Peso bajo: se reemplaza con la primera evidencia (propuesta §4.3). */
export const PRIOR_WEIGHT = 'low' as const;

export interface SelfAssessmentPrior {
	prior: PriorKind;
	score: number;
	sigma: number;
	weight: typeof PRIOR_WEIGHT;
}

/** Blob versionado que se guarda en `learner.profiles.self_assessment`. */
export interface SelfAssessmentRecord {
	instrumentVersion: string;
	answers: Record<string, number>;
	priors: Record<SelfAssessmentSkill, SelfAssessmentPrior>;
	completedAt: string;
}

export interface SelfAssessmentDescriptorLike {
	id: string;
	skill: string;
	level: string;
}

/**
 * Regla de `self-assessment.yaml` por destreza, con B2 y C1:
 * - B2 >= 3 y C1 >= 3 → prior C1 (182)
 * - B2 >= 3 y C1 < 3 → prior B2 alto (172)
 * - resto → prior B2 (162)
 */
export function priorForSkill(b2: number, c1: number): PriorKind {
	if (b2 >= 3 && c1 >= 3) return 'c1';
	if (b2 >= 3 && c1 < 3) return 'b2_high';
	return 'b2';
}

export function priorRecord(kind: PriorKind): SelfAssessmentPrior {
	return {
		prior: kind,
		score: PRIOR_SCORES[kind],
		sigma: PRIOR_SIGMA,
		weight: PRIOR_WEIGHT
	};
}

export type ComputePriorsResult =
	| {
			ok: true;
			answers: Record<string, number>;
			priors: Record<SelfAssessmentSkill, SelfAssessmentPrior>;
	  }
	| { ok: false; reason: 'missing_answers' | 'invalid_instrument' };

/**
 * Calcula los priors a partir de las respuestas del aprendiz. Exige los 10
 * descriptores (uno B2 y uno C1 por destreza) con valores enteros 1..4.
 */
export function computeSelfAssessmentPriors(
	rawAnswers: Record<string, unknown>,
	descriptors: readonly SelfAssessmentDescriptorLike[]
): ComputePriorsResult {
	const bySkill = new Map<SelfAssessmentSkill, { b2?: string; c1?: string }>();
	for (const descriptor of descriptors) {
		if (!SELF_ASSESSMENT_SKILLS.includes(descriptor.skill as SelfAssessmentSkill)) {
			return { ok: false, reason: 'invalid_instrument' };
		}
		if (!SELF_ASSESSMENT_LEVELS.includes(descriptor.level as SelfAssessmentLevel)) {
			return { ok: false, reason: 'invalid_instrument' };
		}
		const skill = descriptor.skill as SelfAssessmentSkill;
		const current = bySkill.get(skill) ?? {};
		if (descriptor.level === 'B2') current.b2 = descriptor.id;
		else current.c1 = descriptor.id;
		bySkill.set(skill, current);
	}
	if (descriptors.length !== SELF_ASSESSMENT_DESCRIPTOR_COUNT) {
		return { ok: false, reason: 'invalid_instrument' };
	}
	for (const skill of SELF_ASSESSMENT_SKILLS) {
		const entries = bySkill.get(skill);
		if (!entries?.b2 || !entries.c1) return { ok: false, reason: 'invalid_instrument' };
	}

	const answers: Record<string, number> = {};
	const priors = {} as Record<SelfAssessmentSkill, SelfAssessmentPrior>;
	for (const descriptor of descriptors) {
		const raw = rawAnswers[descriptor.id];
		const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
		if (
			typeof value !== 'number' ||
			!Number.isInteger(value) ||
			value < SELF_ASSESSMENT_MIN_VALUE ||
			value > SELF_ASSESSMENT_MAX_VALUE
		) {
			return { ok: false, reason: 'missing_answers' };
		}
		answers[descriptor.id] = value;
	}
	// Debe haber exactamente una respuesta por descriptor (ni de más ni de menos).
	if (Object.keys(answers).length !== SELF_ASSESSMENT_DESCRIPTOR_COUNT) {
		return { ok: false, reason: 'missing_answers' };
	}

	for (const skill of SELF_ASSESSMENT_SKILLS) {
		const entries = bySkill.get(skill);
		if (!entries?.b2 || !entries.c1) return { ok: false, reason: 'invalid_instrument' };
		const b2 = answers[entries.b2];
		const c1 = answers[entries.c1];
		if (b2 === undefined || c1 === undefined) {
			return { ok: false, reason: 'missing_answers' };
		}
		priors[skill] = priorRecord(priorForSkill(b2, c1));
	}
	return { ok: true, answers, priors };
}
