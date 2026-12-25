/**
 * H-410 · Dominio puro de la evaluación con rúbrica y la calibración
 * (`evaluacion.md` §3–§6): criterios, versiones de set de anclas, schema de
 * salida `eval-output-v1` y derivación de `prompt_version`.
 *
 * No lee archivos ni BD: los loaders/validadores viven en infrastructure.
 */
export const EVALUATION_OUTPUT_SCHEMA_VERSION = 'eval-output-v1' as const;

export type EvaluationKind = 'writing' | 'speaking';
export type EvaluationAnchorGenre = 'essay' | 'email_letter' | 'long_turn';

export const WRITING_CRITERIA = [
	'content',
	'communicative_achievement',
	'organisation',
	'language'
] as const;
export type WritingCriterion = (typeof WRITING_CRITERIA)[number];

/** Criterios del long turn de Speaking (los que evalúa el LLM; Pronunciation es Azure). */
export const SPEAKING_LONG_TURN_CRITERIA = [
	'grammatical_resource',
	'lexical_resource',
	'discourse_management'
] as const;
export type SpeakingLongTurnCriterion = (typeof SPEAKING_LONG_TURN_CRITERIA)[number];

/** Criterios que puede evaluar el LLM en Speaking (modo conversación añade IC y GA). */
export const SPEAKING_LLM_CRITERIA = [
	'grammatical_resource',
	'lexical_resource',
	'discourse_management',
	'interactive_communication',
	'global_achievement'
] as const;

/** Versiones de set de anclas declaradas en la cabecera `anchor_set` de los prompts. */
export const ANCHOR_SET_VERSIONS = {
	writing: 'anchors-writing-v1',
	speaking: 'anchors-speaking-v1'
} as const;

export const EVALUATION_PROMPT_FILES = {
	writing: 'writing-eval-v1',
	speaking: 'speaking-eval-v1'
} as const;

/** Parseo laxo de `prompt_version` (`nombre@versión+sha8`) para tests/UI. */
export function splitPromptVersion(version: string): { name: string; revision: string; hash: string } | null {
	const match = /^(.+)@(v\d+)\+([0-9a-f]{8})$/.exec(version);
	if (!match) return null;
	return { name: match[1], revision: match[2], hash: match[3] };
}

/** Media redondeada hacia abajo de dos (o más) bandas; `-0` se normaliza a 0. */
export function floorMean(values: readonly number[]): number {
	if (values.length === 0) return 0;
	const mean = values.reduce((total, value) => total + value, 0) / values.length;
	return Math.floor(mean);
}

/** Redondeo a 2 decimales para porcentajes/sesgos informados. */
export function round2(value: number): number {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Compara dos versiones de rúbrica: `writing-v2` supera a `writing-v1`; `null` si no son de la misma familia. */
export function rubricFamily(version: string): { family: string; revision: number } | null {
	const match = /^(.*)-v(\d+)$/.exec(version);
	if (!match) return null;
	return { family: match[1], revision: Number(match[2]) };
}
