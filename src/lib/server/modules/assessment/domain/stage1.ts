/**
 * H-107 · Etapa 1 de Use of English y Reading (enrutamiento C-01; CU-02d).
 *
 * Reglas puras (manifiesto en `content/placement/routing-stage1.yaml` y
 * `content/exam-parts.yaml`; sin ítems ni claves en el código):
 * - 12 ítems: Partes 1–5. Opción múltiple (Parts 1 y 5): `options` + `answer`
 *   índice 0-based. Abiertas (Parts 2, 3 y 4): `answer_text` con respuestas
 *   aceptadas; la comparación es normalizada (mayúsculas, espacios, apóstrofos
 *   rectos) y **sin corrección parcial** (acierto total o 0).
 * - Ruta etapa 2 (RN-44): **8 de 12 ítems** o más → `hard`; 7 o menos → `easy`.
 *   El umbral se lee del YAML (`routing_threshold`), por defecto 8.
 * - Para H-108, `p` se calcula con **marcas** (`marks_per_item` de C-03):
 *   Reading = Part 1 (×1) + Part 5 (×2) → 9 marcas posibles;
 *   UoE = Part 2 (×1) + Part 3 (×1) + Part 4 (×2) → 8 marcas posibles.
 *   Un ítem solo aporta sus marcas si es totalmente correcto. La ruta, en
 *   cambio, cuenta ítems (RN-44), no marcas.
 *
 * `domain` no importa nada externo.
 */

export type Stage1Part = 1 | 2 | 3 | 4 | 5;
export type Stage1ScoreSection = 'reading' | 'use_of_english';
export type Stage2Route = 'easy' | 'hard';

/** Umbral por defecto de RN-44; el valor efectivo viene del YAML y se pasa a `gradeStage1`. */
export const STAGE1_DEFAULT_THRESHOLD = 8;

export interface Stage1ItemDefinition {
	/** Id del ítem en el banco (p. ej. R1-01); no es secreto. */
	id: string;
	part: Stage1Part;
	/** Código de subdestreza de C-03 (p. ej. RUE4.GRAM). */
	subskill: string;
	/** Parte del examen (RUE1..RUE5): ExamTarget de la ontología (RN-65). */
	examPart: string;
	difficulty: number;
	prompt: string;
	/** Sección de puntuación según C-03 (`score_section`). */
	scoreSection: Stage1ScoreSection;
	/** Marcas del ítem según C-03 (`marks_per_item`): 1 o 2. */
	marks: number;
	/** Opción múltiple: 4 opciones en orden fijo y el índice 0-based de la correcta. */
	options?: readonly string[];
	answerIndex?: number;
	/** Abierta: respuestas aceptadas (se normalizan al comparar). */
	acceptedAnswers?: readonly string[];
	/** Part 5: id del pasaje en el banco. */
	passageId?: string | null;
}

export interface Stage1SectionGrade {
	/** Ítems correctos / total de la sección (para la ruta). */
	correctItems: number;
	totalItems: number;
	/** Marcas obtenidas / posibles (para H-108, §2.4). */
	marksEarned: number;
	marksPossible: number;
}

export interface Stage1Grade {
	/** Ítems correctos sobre el total (ruta etapa 2, RN-44). */
	correct: number;
	total: number;
	answered: number;
	completed: boolean;
	route: Stage2Route | null;
	sections: {
		reading: Stage1SectionGrade;
		use_of_english: Stage1SectionGrade;
	};
	/** Resultado por ítem (id → correcto). */
	items: Record<string, boolean>;
}

/**
 * Normaliza una respuesta abierta (y las aceptadas) para comparar:
 * NFKC → apóstrofos tipográficos (`’‘`) a `'` → trim → colapsar espacios
 * internos → minúsculas. No quita puntuación ni tildes.
 */
export function normalizeStage1Answer(raw: string): string {
	return raw
		.normalize('NFKC')
		.replace(/[\u2018\u2019]/g, "'")
		.trim()
		.replace(/\s+/g, ' ')
		.toLowerCase();
}

/** true si el formato de la respuesta es válido para el ítem (no dice si es correcta). */
export function isValidStage1AnswerFormat(item: Stage1ItemDefinition, rawAnswer: string): boolean {
	if (typeof rawAnswer !== 'string') return false;
	if (item.options && item.answerIndex !== undefined) {
		// Opción múltiple: índice entero 0..options.length-1.
		return /^\d+$/.test(rawAnswer.trim()) && Number(rawAnswer.trim()) < item.options.length;
	}
	return normalizeStage1Answer(rawAnswer).length > 0;
}

/**
 * Califica una respuesta de etapa 1. Elección: el índice debe ser la opción
 * correcta (invalid format → false). Abierta: normalizada en la lista de
 * aceptadas; sin corrección parcial (paráfrasis o fuera de lista → false).
 */
export function isStage1AnswerCorrect(item: Stage1ItemDefinition, rawAnswer: string): boolean {
	if (!isValidStage1AnswerFormat(item, rawAnswer)) return false;
	if (item.options && item.answerIndex !== undefined) {
		return Number(rawAnswer.trim()) === item.answerIndex;
	}
	const accepted = item.acceptedAnswers ?? [];
	if (accepted.length === 0) return false;
	const normalized = normalizeStage1Answer(rawAnswer);
	return accepted.some((candidate) => normalizeStage1Answer(candidate) === normalized);
}

/** Ruta etapa 2 por ítems correctos: ≥ umbral → difícil; si no → fácil (RN-44). */
export function stage2RouteForScore(
	correctItems: number,
	threshold: number = STAGE1_DEFAULT_THRESHOLD
): Stage2Route {
	return correctItems >= threshold ? 'hard' : 'easy';
}

function emptySection(): Stage1SectionGrade {
	return { correctItems: 0, totalItems: 0, marksEarned: 0, marksPossible: 0 };
}

/**
 * Califica la etapa 1 completa o parcial.
 *
 * @param items Banco de 12 ítems con su sección y marcas.
 * @param answers Respuesta cruda por id de ítem (las ausentes cuentan como no respondidas).
 * @param threshold Umbral de ruta (YAML `routing_threshold`; 8).
 */
export function gradeStage1(
	items: readonly Stage1ItemDefinition[],
	answers: Readonly<Record<string, string>>,
	threshold: number = STAGE1_DEFAULT_THRESHOLD
): Stage1Grade {
	const sections = { reading: emptySection(), use_of_english: emptySection() };
	const itemsResult: Record<string, boolean> = {};
	let correct = 0;
	let answered = 0;

	for (const item of items) {
		const section = sections[item.scoreSection];
		section.totalItems += 1;
		section.marksPossible += item.marks;
		const isAnswered = Object.prototype.hasOwnProperty.call(answers, item.id);
		const answer = answers[item.id];
		const isCorrect = isAnswered && answer !== undefined && isStage1AnswerCorrect(item, answer);
		itemsResult[item.id] = isCorrect;
		if (isAnswered) answered += 1;
		if (isCorrect) {
			correct += 1;
			section.correctItems += 1;
			section.marksEarned += item.marks;
		}
	}

	const completed = answered === items.length;
	return {
		correct,
		total: items.length,
		answered,
		completed,
		route: completed ? stage2RouteForScore(correct, threshold) : null,
		sections,
		items: itemsResult
	};
}
