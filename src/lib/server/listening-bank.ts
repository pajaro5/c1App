/**
 * H-801 · Listening auténtico (CU-43; C-12) — app root `/app/practice/listening`.
 *
 * - Carga C-12 desde `content/listening-bank/` o desde `R5_CONTENT_DIR`
 *   (content root o directamente la carpeta `listening-bank`). Por defecto
 *   `content/listening-bank`; si no existe, el índice queda vacío (el
 *   contenido real llega con el PR #130). Los fixtures de desarrollo se
 *   cargan con `R5_CONTENT_DIR=tests/fixtures/r5`.
 * - La vista de práctica solo entrega contexto, audio, preguntas y opciones.
 *   `answers`, `explanation` y `script` no salen hasta `finishListeningBank`
 *   (tras entregar). Part 4 no tiene `explanation`: no se inventa.
 * - El Attempt es `listening_practice` (sin FSRS/ReviewLog; `countsForEstimate:
 *   false`). El límite de 2 reproducciones vive en el reproductor cliente y no
 *   se persiste al recargar (decisión H-801; no hay tabla/estado de sesión).
 * - La captura de palabras reutiliza el mismo camino que H-314
 *   (`transcript-capture.ts` + gateway H-303); solo se permite tras entregar.
 */
import fs from 'node:fs';
import path from 'node:path';
import type {
	ListeningBankFeedback,
	ListeningBankFinishView,
	ListeningBankIndexItem,
	ListeningBankIndexView,
	ListeningBankMatchingFeedback,
	ListeningBankQuestion,
	ListeningBankSavedWord,
	ListeningBankSingleFeedback,
	ListeningBankTurn,
	ListeningBankExtractView
} from '$lib/shared/listening-bank';
import { getContent } from './content';
import { getLearner, LearnerRuleError } from './learner';
import {
	validateListeningBankContent,
	type ListeningBankContent,
	type ListeningBankExtract,
	type ListeningBankItem,
	type ListeningBankTask
} from './modules/content/infrastructure/listening-bank-content';
import type { CaptureView } from './ports/content';
import {
	saveTranscriptWord,
	updateTranscriptWord,
	TranscriptCaptureError,
	type TranscriptCaptureUpdateInput
} from './transcript-capture';

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUDIO_MIME: Record<string, string> = {
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.m4a': 'audio/mp4',
	'.ogg': 'audio/ogg'
};

export class ListeningBankError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string) {
		super(code);
		this.name = 'ListeningBankError';
		this.status = status;
		this.code = code;
	}
}

interface LoadedBank {
	content: ListeningBankContent;
	root: string;
}

let cachedKey: string | null = null;
let cached: LoadedBank | null | undefined;

/** `R5_CONTENT_DIR` puede ser el root de content o la propia carpeta listening-bank. */
function resolveContentRoot(): string {
	const raw = process.env.R5_CONTENT_DIR?.trim();
	const configured = raw ? path.resolve(process.cwd(), raw) : path.join(process.cwd(), 'content');
	if (fs.existsSync(path.join(configured, 'listening-bank.yaml'))) {
		return path.dirname(configured);
	}
	return configured;
}

function loadBank(): LoadedBank | null {
	const root = resolveContentRoot();
	if (cached !== undefined && cachedKey === root) return cached;
	const result = validateListeningBankContent({ contentDir: root });
	cachedKey = root;
	cached =
		result.errors.length === 0 && result.content ? { content: result.content, root } : null;
	return cached;
}

/** Solo para QA/dev: invalida la caché en memoria (p. ej. tras cambiar el fixture). */
export function resetListeningBankCache(): void {
	cached = undefined;
	cachedKey = null;
}

export function loadListeningBankContent(): ListeningBankContent | null {
	return loadBank()?.content ?? null;
}

/** Si el contenido está disponible para mostrar la entrada en Today/índice. */
export function hasListeningBankContent(): boolean {
	return loadBank() !== null;
}

function audioMime(filePath: string): string {
	return AUDIO_MIME[path.extname(filePath).toLowerCase()] ?? 'audio/mpeg';
}

async function audioDataUrl(root: string, extract: ListeningBankExtract): Promise<string | null> {
	if (!/^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp3|wav|m4a|ogg)$/.test(extract.audio)) return null;
	const filePath = path.join(root, 'listening-bank', extract.audio);
	try {
		const bytes = await fs.promises.readFile(filePath);
		if (bytes.length === 0) return null;
		return `data:${audioMime(filePath)};base64,${bytes.toString('base64')}`;
	} catch {
		return null;
	}
}

function transcriptTurns(extract: ListeningBankExtract): ListeningBankTurn[] {
	const names = new Map(extract.voices.map((voice) => [voice.speaker, voice.name ?? null]));
	return extract.script.map((line) => ({
		speaker: line.speaker,
		name: names.get(line.speaker) ?? null,
		text: line.text
	}));
}

function matchingSlots(task: ListeningBankTask): Array<{ id: string; label: string }> {
	return task.answers.map((_, index) => ({
		id: `${task.id}-S${index + 1}`,
		// Número de hablante; la UI lo formatea con su copy (`Speaker {n}`).
		label: String(index + 1)
	}));
}

function questionsOf(extract: ListeningBankExtract): ListeningBankQuestion[] {
	if (extract.part === 4) {
		return extract.tasks.map((task) => ({
			kind: 'matching' as const,
			id: task.id,
			prompt: task.prompt,
			options: task.options,
			slots: matchingSlots(task)
		}));
	}
	return extract.items.map((item) => ({
		kind: 'single' as const,
		id: item.id,
		prompt: item.prompt,
		options: item.options
	}));
}

function toSavedWord(capture: CaptureView): ListeningBankSavedWord {
	return {
		id: capture.id,
		selection: capture.selection,
		sentence: capture.sentence,
		gloss: capture.gloss,
		triageSuggested: capture.triageSuggested,
		triageFinal: capture.triageFinal,
		triageReason: capture.triageReason,
		triageRulesVersion: capture.triageRulesVersion,
		senseCandidates: capture.senseCandidates.map((candidate) => ({
			senseId: candidate.senseId,
			definition: candidate.definition
		})),
		senseId: capture.senseId,
		learnerItemId: capture.learnerItemId,
		proposedChunk: capture.proposedChunk,
		chunkAccepted: capture.chunkAccepted,
		overloadWarning: capture.overloadWarning,
		chapterHighValueCount: capture.chapterHighValueCount,
		status: capture.status
	};
}

async function savedWordsForExtract(
	learnerId: string,
	extract: ListeningBankExtract
): Promise<ListeningBankSavedWord[]> {
	const sentences = new Set(extract.script.map((line) => line.text));
	const captures = await getContent().captures.listCaptures(learnerId, { origin: 'listening' });
	return captures
		.filter((capture) => capture.sentence !== null && sentences.has(capture.sentence))
		.map(toSavedWord);
}

function attemptsByExtract(
	attempts: ReadonlyArray<{ response: unknown }>
): Map<string, number> {
	const counts = new Map<string, number>();
	for (const attempt of attempts) {
		const response =
			attempt.response && typeof attempt.response === 'object'
				? (attempt.response as { extractId?: unknown })
				: null;
		if (typeof response?.extractId !== 'string') continue;
		counts.set(response.extractId, (counts.get(response.extractId) ?? 0) + 1);
	}
	return counts;
}

async function listeningAttempts(learnerId: string) {
	return getLearner().listAttempts(learnerId, {
		activityTypes: ['listening_practice'],
		limit: 500
	});
}

/** Índice: todos los extractos con estado hecho/no hecho y el siguiente sin hacer. */
export async function getListeningBankIndex(learnerId: string): Promise<ListeningBankIndexView> {
	const loaded = loadBank();
	if (!loaded) return { items: [], nextId: null };
	const counts = attemptsByExtract(await listeningAttempts(learnerId));
	const items: ListeningBankIndexItem[] = loaded.content.extracts.map((extract) => ({
		id: extract.id,
		part: extract.part,
		context: extract.context,
		done: (counts.get(extract.id) ?? 0) > 0,
		attempts: counts.get(extract.id) ?? 0
	}));
	return { items, nextId: items.find((item) => !item.done)?.id ?? null };
}

/** Vista de práctica: sin claves, explicaciones ni transcripción. */
export async function getListeningBankView(
	extractId: string
): Promise<ListeningBankExtractView | null> {
	const loaded = loadBank();
	if (!loaded) return null;
	const extract = loaded.content.extracts.find((candidate) => candidate.id === extractId);
	if (!extract) return null;
	const audioUrl = await audioDataUrl(loaded.root, extract);
	if (!audioUrl) return null;
	return {
		id: extract.id,
		part: extract.part,
		variety: extract.variety,
		context: extract.context,
		audioUrl,
		plays: loaded.content.plays,
		questions: questionsOf(extract)
	};
}

function parseAnswers(raw: unknown): Record<string, number> | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const out: Record<string, number> = {};
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (!key) return null;
		const n = typeof value === 'number' ? value : Number(value);
		if (!Number.isInteger(n)) return null;
		out[key] = n;
	}
	return out;
}

interface GradedExtract {
	feedback: ListeningBankFeedback[];
	answers: Record<string, number>;
	items: Array<{
		itemId: string;
		subskill: string;
		correct: boolean;
		selectedIndex: number;
		correctIndex: number;
	}>;
	subskillCodes: string[];
	correctCount: number;
	totalCount: number;
}

function gradeSingleItem(
	item: ListeningBankItem,
	selected: number | undefined
): { feedback: ListeningBankSingleFeedback; item: GradedExtract['items'][number] } | null {
	if (selected === undefined || !Number.isInteger(selected) || selected < 0 || selected >= item.options.length) {
		return null;
	}
	const correct = selected === item.answer;
	return {
		feedback: {
			kind: 'single',
			id: item.id,
			correct,
			selectedIndex: selected,
			correctIndex: item.answer,
			explanation: item.explanation
		},
		item: {
			itemId: item.id,
			subskill: item.subskill,
			correct,
			selectedIndex: selected,
			correctIndex: item.answer
		}
	};
}

function gradeMatchingTask(
	task: ListeningBankTask,
	raw: Record<string, number>
): { feedback: ListeningBankMatchingFeedback; items: GradedExtract['items'] } | null {
	const slots: ListeningBankMatchingFeedback['slots'] = [];
	const items: GradedExtract['items'] = [];
	for (let index = 0; index < task.answers.length; index += 1) {
		const key = `${task.id}-S${index + 1}`;
		const selected = raw[key];
		if (
			selected === undefined ||
			!Number.isInteger(selected) ||
			selected < 0 ||
			selected >= task.options.length
		) {
			return null;
		}
		const correctIndex = task.answers[index];
		const correct = selected === correctIndex;
		slots.push({
			id: key,
			label: String(index + 1),
			correct,
			selectedIndex: selected,
			correctIndex
		});
		items.push({
			itemId: key,
			subskill: task.subskill,
			correct,
			selectedIndex: selected,
			correctIndex
		});
	}
	return {
		feedback: { kind: 'matching', id: task.id, slots },
		items
	};
}

/** Valida todas las respuestas y devuelve corrección; null si falta/invalida alguna. */
function gradeExtract(
	extract: ListeningBankExtract,
	rawAnswers: Record<string, number>
): GradedExtract | null {
	const feedback: ListeningBankFeedback[] = [];
	const answers: Record<string, number> = {};
	const items: GradedExtract['items'] = [];
	if (extract.part === 4) {
		for (const task of extract.tasks) {
			const graded = gradeMatchingTask(task, rawAnswers);
			if (!graded) return null;
			feedback.push(graded.feedback);
			items.push(...graded.items);
			for (const slot of graded.feedback.slots) {
				answers[slot.id] = slot.selectedIndex;
			}
		}
	} else {
		for (const item of extract.items) {
			const graded = gradeSingleItem(item, rawAnswers[item.id]);
			if (!graded) return null;
			feedback.push(graded.feedback);
			items.push(graded.item);
			answers[item.id] = graded.feedback.selectedIndex;
		}
	}
	const subskillCodes = [
		...new Set([
			...(extract.part === 4 ? extract.tasks : extract.items).map((entry) => entry.subskill)
		])
	];
	if (subskillCodes.length === 0) return null;
	const correctCount = items.filter((item) => item.correct).length;
	return {
		feedback,
		answers,
		items,
		subskillCodes,
		correctCount,
		totalCount: items.length
	};
}

export type ListeningBankFinishOutcome =
	| { status: 'ok'; view: ListeningBankFinishView; duplicate: boolean }
	| { status: 'not_found' }
	| { status: 'invalid'; code: 'invalid_answers' | 'invalid_attempt' | 'attempt_conflict' };

async function finishViewFor(
	learnerId: string,
	extract: ListeningBankExtract,
	graded: GradedExtract
): Promise<ListeningBankFinishView> {
	const savedWords = await savedWordsForExtract(learnerId, extract);
	const index = await getListeningBankIndex(learnerId);
	return {
		feedback: graded.feedback,
		transcript: transcriptTurns(extract),
		savedWords,
		correctCount: graded.correctCount,
		totalCount: graded.totalCount,
		nextId: index.nextId
	};
}

/**
 * Entrega de un extracto: corrige, registra un Attempt `listening_practice`
 * (idempotente por `attemptId`) y devuelve corrección + transcripción +
 * palabras guardadas. No actualiza estimaciones (`countsForEstimate:false`).
 */
export async function finishListeningBank(
	learnerId: string,
	extractId: string,
	input: { attemptId: string; answers: unknown }
): Promise<ListeningBankFinishOutcome> {
	const loaded = loadBank();
	if (!loaded) return { status: 'not_found' };
	const extract = loaded.content.extracts.find((candidate) => candidate.id === extractId);
	if (!extract) return { status: 'not_found' };
	const attemptId = typeof input?.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_PATTERN.test(attemptId)) return { status: 'invalid', code: 'invalid_attempt' };
	const rawAnswers = parseAnswers(input?.answers);
	if (!rawAnswers) return { status: 'invalid', code: 'invalid_answers' };

	const existing = await getLearner().getAttempt(learnerId, attemptId);
	if (existing) {
		const storedResponse =
			existing.attempt.response && typeof existing.attempt.response === 'object'
				? (existing.attempt.response as { extractId?: unknown; answers?: unknown })
				: null;
		if (
			existing.attempt.activityType !== 'listening_practice' ||
			storedResponse?.extractId !== extract.id
		) {
			return { status: 'invalid', code: 'attempt_conflict' };
		}
		const storedAnswers = parseAnswers(storedResponse.answers);
		const graded = storedAnswers ? gradeExtract(extract, storedAnswers) : null;
		if (!graded) return { status: 'invalid', code: 'attempt_conflict' };
		return {
			status: 'ok',
			view: await finishViewFor(learnerId, extract, graded),
			duplicate: true
		};
	}

	const graded = gradeExtract(extract, rawAnswers);
	if (!graded) return { status: 'invalid', code: 'invalid_answers' };
	const score = graded.totalCount > 0 ? graded.correctCount / graded.totalCount : 0;
	try {
		await getLearner().recordListeningPracticeAttempt(learnerId, {
			attemptId,
			extractId: extract.id,
			part: extract.part,
			answers: graded.answers,
			score,
			rawScore: graded.correctCount,
			maxRawScore: graded.totalCount,
			subskillCodes: graded.subskillCodes,
			items: graded.items
		});
	} catch (caught) {
		if (caught instanceof LearnerRuleError) {
			return {
				status: 'invalid',
				code: caught.code === 'attempt_conflict' ? 'attempt_conflict' : 'invalid_attempt'
			};
		}
		throw caught;
	}
	return { status: 'ok', view: await finishViewFor(learnerId, extract, graded), duplicate: false };
}

/** ¿El aprendiz ya entregó este extracto? (la captura solo se permite tras entregar). */
async function hasCompletedExtract(learnerId: string, extractId: string): Promise<boolean> {
	const attempts = await listeningAttempts(learnerId);
	return attemptsByExtract(attempts).has(extractId);
}

export interface ListeningBankWordInput {
	extractId: string;
	turnIndex: number;
	start: unknown;
	end: unknown;
}

/**
 * Guarda una palabra de la transcripción (solo tras entregar el extracto).
 * Reutiliza `saveTranscriptWord` (H-314/H-303): `origin='listening'`,
 * deduplicación y triage sugerido; devuelve la captura para pintar el triage.
 */
export async function saveListeningBankWord(
	learnerId: string,
	input: ListeningBankWordInput
): Promise<{ capture: ListeningBankSavedWord; created: boolean }> {
	const extractId = typeof input?.extractId === 'string' ? input.extractId.trim() : '';
	const turnIndex = input?.turnIndex;
	if (!extractId || typeof turnIndex !== 'number' || !Number.isInteger(turnIndex) || turnIndex < 0) {
		throw new ListeningBankError(400, 'invalid_selection');
	}
	const extract = loadBank()?.content.extracts.find((candidate) => candidate.id === extractId);
	const line = extract?.script[turnIndex];
	if (!extract || !line) throw new ListeningBankError(400, 'invalid_selection');
	if (!(await hasCompletedExtract(learnerId, extractId))) {
		throw new ListeningBankError(409, 'invalid_state');
	}
	try {
		const result = await saveTranscriptWord(learnerId, {
			sentence: line.text,
			start: input.start,
			end: input.end
		});
		const capture = await getContent().captures.getCapture(learnerId, result.captureId);
		if (!capture) throw new ListeningBankError(502, 'capture_failed');
		return { capture: toSavedWord(capture), created: result.created };
	} catch (caught) {
		if (caught instanceof TranscriptCaptureError) {
			throw new ListeningBankError(caught.status, caught.code);
		}
		throw caught;
	}
}

/** Confirma/cambia triage de una palabra guardada desde esta pantalla. */
export async function updateListeningBankWord(
	learnerId: string,
	input: TranscriptCaptureUpdateInput
): Promise<ListeningBankSavedWord> {
	try {
		const capture = await updateTranscriptWord(learnerId, input);
		return toSavedWord(capture);
	} catch (caught) {
		if (caught instanceof TranscriptCaptureError) {
			throw new ListeningBankError(caught.status, caught.code);
		}
		throw caught;
	}
}
