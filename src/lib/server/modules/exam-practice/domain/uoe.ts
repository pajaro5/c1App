/**
 * H-702 · Práctica de Use of English Parts 1–4 (CU-37/CU-37a/CU-41).
 *
 * Dominio puro: formato, normalización, corrección RN-22 y selección de tarea
 * (RN-21, 60 días, subdestreza más débil). Sin BD, sin LLM, sin claves en
 * logs. Las respuestas aceptadas viven solo en el servidor y se devuelven
 * únicamente en el feedback posterior al envío.
 *
 * Part 1 (multiple-choice cloze, RUE1) se ofrece desde C-05/part1.yaml; puntúa
 * en Reading (exam-parts.yaml) pero se practica en H-702. Partes 2–4 intactas.
 */
export const UOE_PRACTICE_PARTS = [1, 2, 3, 4] as const;
export type UoePart = (typeof UOE_PRACTICE_PARTS)[number];

export function isUoePart(value: unknown): value is UoePart {
	return (
		typeof value === 'number' &&
		(UOE_PRACTICE_PARTS as readonly number[]).includes(value)
	);
}

export type UoeMode = 'timed' | 'untimed';

export interface UoePartMeta {
	part: UoePart;
	examPart: 'RUE1' | 'RUE2' | 'RUE3' | 'RUE4';
	label: string;
	task: string;
	recommendedMinutes: number;
	instructions: string;
}

/** Texto de instrucciones de formato real (no son ítems ni claves). */
export const UOE_PART_META: Record<UoePart, Omit<UoePartMeta, 'recommendedMinutes'>> = {
	1: {
		part: 1,
		examPart: 'RUE1',
		label: 'Use of English · Part 1 · multiple-choice cloze',
		task: 'multiple-choice cloze',
		instructions:
			'For questions 1–8, read the text below and decide which answer (A, B, C or D) best fits each gap.'
	},
	2: {
		part: 2,
		examPart: 'RUE2',
		label: 'Use of English · Part 2 · open cloze',
		task: 'open cloze',
		instructions:
			'For questions 1–8, read the text below and think of the word which best fits each gap. Use only one word in each gap.'
	},
	3: {
		part: 3,
		examPart: 'RUE3',
		label: 'Use of English · Part 3 · word formation',
		task: 'word formation',
		instructions:
			'For questions 1–8, read the text below. Use the word given in capitals at the end of some of the lines to form a word that fits in the gap.'
	},
	4: {
		part: 4,
		examPart: 'RUE4',
		label: 'Use of English · Part 4 · key word transformation',
		task: 'key word transformation',
		instructions:
			'For questions 1–6, complete the second sentence so that it has a similar meaning to the first sentence, using the word given. Do not change the word given. You must use between three and six words, including the word given.'
	}
};

export function partMeta(part: UoePart, recommendedMinutes: number): UoePartMeta {
	return { ...UOE_PART_META[part], recommendedMinutes };
}

/** Mayúsculas, espacios y apóstrofos tipográficos (practica-examen.md §3). */
export function normalizeUoeAnswer(value: unknown): string {
	if (typeof value !== 'string') return '';
	return value
		.normalize('NFC')
		.replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

/**
 * Palabras según el examen: las contracciones cuentan como dos (p. ej.
 * `don't` = 2). Se separa por espacios y por el apóstrofo interno.
 */
export function countUoeWords(normalized: string): number {
	if (!normalized) return 0;
	let count = 0;
	for (const token of normalized.split(' ')) {
		if (!token) continue;
		const parts = token.split("'").filter((part) => part.length > 0);
		count += Math.max(1, parts.length);
	}
	return count;
}

function keyPresentUnchanged(normalizedAnswer: string, key: string): boolean {
	const normalizedKey = normalizeUoeAnswer(key);
	if (!normalizedKey) return false;
	const answerTokens = normalizedAnswer.split(' ');
	const keyTokens = normalizedKey.split(' ');
	if (keyTokens.length === 1) return answerTokens.includes(normalizedKey);
	for (let i = 0; i + keyTokens.length <= answerTokens.length; i += 1) {
		if (keyTokens.every((token, offset) => answerTokens[i + offset] === token)) return true;
	}
	return false;
}

function startsWithHalf(answer: string, half: string): boolean {
	return answer === half || answer.startsWith(`${half} `);
}

function endsWithHalf(answer: string, half: string): boolean {
	return answer === half || answer.endsWith(` ${half}`);
}

export interface UoeAnswerGrading {
	/** Puntos brutos de la pregunta: 0–1 en Parts 2/3; 0–2 en Part 4. */
	marks: number;
	maxMarks: number;
	/** 0–1 normalizado por pregunta (Part 4: 0, 0.5 o 1). */
	score: number;
	correct: boolean;
}

/**
 * Corrige una respuesta (RN-22).
 * - Parts 2/3: una palabra, ortografía exacta; la lista aceptada es la clave.
 * - Part 4: 0–2 puntos por mitades; la palabra clave no puede cambiar; la
 *   respuesta debe tener 3–6 palabras (contracciones = 2).
 */
export function gradeUoeAnswer(
	part: UoePart,
	answer: string,
	accepted: readonly string[],
	key?: string
): UoeAnswerGrading {
	const normalized = normalizeUoeAnswer(answer);
	const maxMarks = part === 4 ? 2 : 1;
	if (!normalized) return { marks: 0, maxMarks, score: 0, correct: false };
	// Part 1 (multiple choice), Part 2 y Part 3: 1 punto, respuesta exacta
	// (en Part 1 las aceptadas son la letra A–D y el texto de la opción).
	if (part === 1 || part === 2 || part === 3) {
		const ok = accepted.some((candidate) => normalizeUoeAnswer(candidate) === normalized);
		return { marks: ok ? 1 : 0, maxMarks: 1, score: ok ? 1 : 0, correct: ok };
	}
	const words = countUoeWords(normalized);
	if (words < 3 || words > 6) return { marks: 0, maxMarks: 2, score: 0, correct: false };
	if (!keyPresentUnchanged(normalized, key ?? '')) {
		return { marks: 0, maxMarks: 2, score: 0, correct: false };
	}
	// `answer_halves` tiene dos listas: mitad inicial aceptada y mitad final aceptada.
	const [firstHalves, secondHalves] = accepted as unknown as [
		readonly string[] | undefined,
		readonly string[] | undefined
	];
	const first = (firstHalves ?? []).map((half) => normalizeUoeAnswer(half)).filter(Boolean);
	const second = (secondHalves ?? []).map((half) => normalizeUoeAnswer(half)).filter(Boolean);
	const exact = first.some((half1) =>
		second.some((half2) => normalized === `${half1} ${half2}`)
	);
	if (exact) return { marks: 2, maxMarks: 2, score: 1, correct: true };
	const half1 = first.some((half) => startsWithHalf(normalized, half));
	const half2 = second.some((half) => endsWithHalf(normalized, half));
	const marks = (half1 ? 1 : 0) + (half2 ? 1 : 0);
	const score = Math.min(1, marks / 2);
	return { marks, maxMarks: 2, score, correct: marks === 2 };
}

export interface UoeValidatedItem {
	id: string;
	gap?: number;
	/** Part 1: opciones A–D (se muestran; la clave nunca viaja en la vista). */
	options?: string[];
	/** Part 1: índice 0–3 de la opción correcta (solo servidor). */
	answerIndex?: number;
	stem?: string;
	first?: string;
	key?: string;
	second?: string;
	answer_text?: string[];
	answer_halves?: string[][];
	subskill: string;
	explanation: string;
}

export interface UoeValidatedTask {
	id: string;
	title: string;
	part: UoePart;
	instructions: string;
	text?: string;
	items: UoeValidatedItem[];
}

export interface UoeStrategy {
	id: string;
	part: string;
	task: string;
	steps: string[];
}

export interface UoePartBank {
	part: UoePart;
	available: boolean;
	reason: 'ok' | 'missing' | 'not_validated' | 'invalid';
	tasks: UoeValidatedTask[];
	recommendedMinutes: number;
	strategy: UoeStrategy | null;
}

export interface UoeBank {
	parts: Record<UoePart, UoePartBank>;
}

export interface UoeAttemptSummary {
	/** taskId de la tarea (p. ej. UOE2-T1), guardado en response/result. */
	taskId: string;
	occurredAt: Date;
	itemScores?: ReadonlyArray<{ subskill: string; score: number; maxScore: number }>;
}

export interface UoeSelectionInput {
	tasks: ReadonlyArray<{ id: string; order: number; subskills: readonly string[] }>;
	attempts: readonly UoeAttemptSummary[];
	now: Date;
}

export interface UoeSelectionResult {
	taskId: string;
	/** false si todas las tareas se vieron en los últimos 60 días. */
	countsForEstimate: boolean;
	reason: 'unseen_weakest' | 'oldest_seen';
	/** Subdestreza más débil usada para priorizar (null si no hay evidencia). */
	weakestSubskill: string | null;
}

const SIXTY_DAYS_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * Selección (practica-examen.md §3, con la limitación de que `mastery-v1` y
 * H-704 no están en esta rama):
 * 1. tareas no vistas en 60 días (sin intento o último intento > 60 días);
 * 2. de ellas, la que más ítems dedica a la subdestreza más débil de la parte;
 *    la "debilidad" se aproxima con el acierto histórico por subdestreza de los
 *    intentos UoE de esa parte (si no hay evidencia, orden del banco);
 * 3. si todas se vieron en 60 días, la vista hace más tiempo;
 *    countsForEstimate=false (cuenta para practicar, no para estimación).
 */
export function selectUoeTask(input: UoeSelectionInput): UoeSelectionResult | null {
	if (input.tasks.length === 0) return null;
	const cutoff = input.now.getTime() - SIXTY_DAYS_MS;
	const lastSeen = new Map<string, number>();
	for (const attempt of input.attempts) {
		const at = attempt.occurredAt.getTime();
		if (!Number.isFinite(at)) continue;
		const previous = lastSeen.get(attempt.taskId);
		if (previous === undefined || at > previous) lastSeen.set(attempt.taskId, at);
	}
	// Último intento por subdestreza (todas las tareas de la parte; la parte se
	// filtra antes de llamar a esta función).
	const bySubskill = new Map<string, { score: number; maxScore: number }>();
	for (const attempt of input.attempts) {
		for (const item of attempt.itemScores ?? []) {
			if (!item.subskill || item.maxScore <= 0) continue;
			const acc = bySubskill.get(item.subskill) ?? { score: 0, maxScore: 0 };
			acc.score += item.score;
			acc.maxScore += item.maxScore;
			bySubskill.set(item.subskill, acc);
		}
	}
	let weakest: string | null = null;
	let weakestRate = Number.POSITIVE_INFINITY;
	for (const subskill of [...bySubskill.keys()].sort()) {
		const acc = bySubskill.get(subskill)!;
		const rate = acc.maxScore > 0 ? acc.score / acc.maxScore : 0;
		if (rate < weakestRate) {
			weakestRate = rate;
			weakest = subskill;
		}
	}
	const unseen = input.tasks.filter((task) => {
		const at = lastSeen.get(task.id);
		return at === undefined || at < cutoff;
	});
	if (unseen.length > 0) {
		const scored = unseen.map((task) => ({
			task,
			count: weakest ? task.subskills.filter((s) => s === weakest).length : 0
		}));
		scored.sort((a, b) => b.count - a.count || a.task.order - b.task.order || a.task.id.localeCompare(b.task.id));
		return {
			taskId: scored[0].task.id,
			countsForEstimate: true,
			reason: 'unseen_weakest',
			weakestSubskill: weakest
		};
	}
	const oldest = input.tasks
		.map((task) => ({ task, at: lastSeen.get(task.id) ?? 0 }))
		.sort((a, b) => a.at - b.at || a.task.order - b.task.order || a.task.id.localeCompare(b.task.id));
	return {
		taskId: oldest[0].task.id,
		countsForEstimate: false,
		reason: 'oldest_seen',
		weakestSubskill: weakest
	};
}
