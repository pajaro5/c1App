/**
 * H-321 · Práctica de Listening de las tareas guiadas (`/app/listening/[taskId]`).
 *
 * Contenido NUEVO en `content/listening-practice/listening-practice.yaml` +
 * `audio/lp1.mp3`/`lp2.mp3`; **no** es el banco de la evaluación (`placement/
 * listening.yaml` no se lee aquí). El YAML se valida con el mismo validador
 * que `content:validate` (grupo opcional) y se cachea en memoria.
 *
 * Filtrado hacia la UI:
 * - `getListeningPracticeView`: solo contexto, audio, enunciados y opciones;
 *   ni `script` ni `answer`/`explanation` viajan en el load.
 * - `checkListeningPracticeAnswer`: corrige UNA pregunta y devuelve la clave
 *   solo después de responder.
 * - `finishListeningPractice`: exige las dos respuestas y devuelve la
 *   transcripción; el cliente no puede obtenerla antes.
 * - La finalización de la tarea guiada (H-108: Done + reflexión) se hace en la
 *   ruta con `planning.completeGuidedTask`; aquí no se crean Attempts ni se
 *   toca FSRS/evaluación.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
	validateListeningPracticeContent,
	type ListeningPracticeContent,
	type ListeningPracticeExtract,
	type ListeningPracticeItem
} from './modules/content/infrastructure/listening-practice-content';

export interface ListeningPracticeTurn {
	speaker: string;
	name: string | null;
	text: string;
}

export interface ListeningPracticeChoiceQuestionView {
	id: string;
	kind: 'choice';
	prompt: string;
	options: string[];
}

/** Part 2: la frase con hueco; nunca incluye `accepted` ni `explanation`. */
export interface ListeningPracticeGapQuestionView {
	id: string;
	kind: 'gap';
	prompt: string;
}

export type ListeningPracticeQuestionView =
	| ListeningPracticeChoiceQuestionView
	| ListeningPracticeGapQuestionView;

export interface ListeningPracticeView {
	extract: {
		id: string;
		part: number;
		variety: string;
		context: string;
		audioUrl: string;
	};
	questions: ListeningPracticeQuestionView[];
	/** Solo si la tarea ya estaba terminada (H-108 done) o tras `?/finish`. */
	transcript: ListeningPracticeTurn[] | null;
}

export type ListeningPracticeCheckOutcome =
	| {
			ok: true;
			questionId: string;
			kind: 'choice';
			correct: boolean;
			correctIndex: number;
			correctLetter: string;
			explanation: string;
	  }
	| {
			ok: true;
			questionId: string;
			kind: 'gap';
			correct: boolean;
			/** Texto canónico (primera variante de `accepted`); solo tras responder. */
			correctAnswer: string;
			explanation: string;
	  }
	| {
			ok: false;
			error: 'not_found' | 'invalid_question' | 'invalid_option' | 'invalid_answer';
	  };

export type ListeningPracticeFinishOutcome =
	| { ok: true; transcript: ListeningPracticeTurn[] }
	| { ok: false; error: 'not_found' | 'invalid_answers' };

const CONTENT_DIR = path.join(process.cwd(), 'content');
const AUDIO_MIME: Record<string, string> = {
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.m4a': 'audio/mp4',
	'.ogg': 'audio/ogg'
};

let cached: ListeningPracticeContent | null | undefined;

/** Carga validada (cacheada) del contenido nuevo; `null` si falta o no valida. */
export function loadListeningPracticeContent(): ListeningPracticeContent | null {
	if (cached !== undefined) return cached;
	const result = validateListeningPracticeContent({ contentDir: CONTENT_DIR });
	if (result.errors.length > 0 || !result.content) {
		cached = null;
		return cached;
	}
	cached = result.content;
	return cached;
}

/** Ids de tareas guiadas con práctica de Listening en la app (Today). */
export function listListeningPracticeTaskIds(): string[] {
	try {
		const content = loadListeningPracticeContent();
		return content ? content.extracts.map((extract) => extract.guided_task) : [];
	} catch {
		return [];
	}
}

function transcriptTurns(extract: ListeningPracticeExtract): ListeningPracticeTurn[] {
	const names = new Map(extract.voices.map((voice) => [voice.speaker, voice.name ?? null]));
	return extract.script.map((line) => ({
		speaker: line.speaker,
		name: names.get(line.speaker) ?? null,
		text: line.text
	}));
}

function audioDataUrl(extract: ListeningPracticeExtract): string | null {
	if (!/^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp3|wav|m4a|ogg)$/.test(extract.audio)) {
		return null;
	}
	const filePath = path.join(CONTENT_DIR, 'listening-practice', extract.audio);
	try {
		const bytes = fs.readFileSync(filePath);
		if (bytes.byteLength === 0) return null;
		const mime = AUDIO_MIME[path.extname(filePath).toLowerCase()] ?? 'audio/mpeg';
		return `data:${mime};base64,${bytes.toString('base64')}`;
	} catch {
		return null;
	}
}

function findExtract(taskId: string): ListeningPracticeExtract | null {
	const content = loadListeningPracticeContent();
	if (!content) return null;
	return content.extracts.find((extract) => extract.guided_task === taskId) ?? null;
}

function findItem(extract: ListeningPracticeExtract, questionId: string): ListeningPracticeItem | null {
	return extract.items.find((item) => item.id === questionId) ?? null;
}

function parseOption(raw: unknown): number | null {
	const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
	return Number.isInteger(value) && value >= 0 && value <= 3 ? value : null;
}

/**
 * Nota DEV 43 · normaliza una respuesta de hueco (Part 2): trim, minúsculas,
 * espacios colapsados y puntuación final fuera (también apóstrofos tipográficos).
 * Devuelve `null` si queda vacía.
 */
export function normalizeGapAnswer(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const normalized = raw
		.normalize('NFKC')
		.trim()
		.toLowerCase()
		.replace(/[’‘]/g, "'")
		.replace(/\s+/g, ' ')
		.replace(/[.!?,;:]+$/u, '')
		.trim();
	return normalized === '' ? null : normalized;
}

function parseGapAnswer(raw: unknown): string | null {
	return normalizeGapAnswer(raw);
}

/**
 * Vista segura para el load de `/app/listening/[taskId]`.
 * `transcriptUnlocked` solo debe ser true si la tarea ya está Done (H-108); si
 * no, la transcripción solo llega por `finishListeningPractice` tras responder
 * las dos preguntas.
 */
export function getListeningPracticeView(
	taskId: string,
	options: { transcriptUnlocked?: boolean } = {}
): ListeningPracticeView | null {
	const extract = findExtract(taskId);
	if (!extract) return null;
	const audioUrl = audioDataUrl(extract);
	if (!audioUrl) return null;
	return {
		extract: {
			id: extract.id,
			part: extract.part,
			variety: extract.variety,
			context: extract.context,
			audioUrl
		},
		questions: extract.items.map((item) =>
			item.kind === 'gap'
				? { id: item.id, kind: 'gap' as const, prompt: item.prompt }
				: {
						id: item.id,
						kind: 'choice' as const,
						prompt: item.prompt,
						options: [...item.options]
					}
		),
		transcript: options.transcriptUnlocked ? transcriptTurns(extract) : null
	};
}

/**
 * Corrige una pregunta; la clave solo se devuelve aquí, tras responder.
 * `input` acepta `{ option }` (choice) o `{ answer }` (gap); por compatibilidad
 * también un valor crudo como tercer argumento (opción o texto).
 */
export function checkListeningPracticeAnswer(
	taskId: string,
	questionId: string,
	input: unknown
): ListeningPracticeCheckOutcome {
	const extract = findExtract(taskId);
	if (!extract) return { ok: false, error: 'not_found' };
	const item = findItem(extract, questionId);
	if (!item) return { ok: false, error: 'invalid_question' };
	const payload =
		typeof input === 'object' && input !== null && !Array.isArray(input)
			? (input as { option?: unknown; answer?: unknown })
			: { option: input };
	if (item.kind === 'gap') {
		const answer = parseGapAnswer(payload.answer ?? payload.option);
		if (answer === null) return { ok: false, error: 'invalid_answer' };
		const accepted = item.accepted.map((candidate) => normalizeGapAnswer(candidate) ?? '');
		return {
			ok: true,
			questionId: item.id,
			kind: 'gap',
			correct: accepted.includes(answer),
			correctAnswer: item.accepted[0]?.trim() ?? '',
			explanation: item.explanation
		};
	}
	const index = parseOption(payload.option ?? payload.answer);
	if (index === null) return { ok: false, error: 'invalid_option' };
	return {
		ok: true,
		questionId: item.id,
		kind: 'choice',
		correct: index === item.answer,
		correctIndex: item.answer,
		correctLetter: String.fromCharCode(65 + item.answer),
		explanation: item.explanation
	};
}

/**
 * Cierra la práctica: exige respuesta válida para cada ítem (opción en choice;
 * texto no vacío en gap) y solo entonces devuelve la transcripción. No exige
 * que las respuestas sean correctas.
 */
export function finishListeningPractice(
	taskId: string,
	answers: unknown
): ListeningPracticeFinishOutcome {
	const extract = findExtract(taskId);
	if (!extract) return { ok: false, error: 'not_found' };
	if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) {
		return { ok: false, error: 'invalid_answers' };
	}
	const record = answers as Record<string, unknown>;
	for (const item of extract.items) {
		const raw = record[item.id];
		if (item.kind === 'gap') {
			if (parseGapAnswer(raw) === null) return { ok: false, error: 'invalid_answers' };
		} else if (parseOption(raw) === null) {
			return { ok: false, error: 'invalid_answers' };
		}
	}
	return { ok: true, transcript: transcriptTurns(extract) };
}

/** Transcripción completa (solo servidor; para el load cuando done). */
export function getListeningPracticeTranscript(taskId: string): ListeningPracticeTurn[] | null {
	const extract = findExtract(taskId);
	return extract ? transcriptTurns(extract) : null;
}
