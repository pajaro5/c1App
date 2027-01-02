/**
 * H-702 · Servicio de práctica UoE Parts 1–4.
 *
 * Orquesta: selección de tarea (dominio puro + intentos H-201), vista sin
 * claves, corrección RN-22, feedback por pregunta y registro de Attempt sin
 * FSRS/ReviewLog (la práctica de examen no toca el SRS; los intentos son
 * append-only). No escribe estimaciones: H-704/H-107 no están en esta rama.
 * La práctica sin tiempo no mueve la estimación; con tiempo/observación de
 * puntuación se deja marcado `timed`/`countsForEstimate` en el intento para
 * que H-704/H-107 pueda consumirlo cuando exista (no se inventa conexión).
 */
import type {
	UoeAnswerGrading,
	UoeAttemptSummary,
	UoeBank,
	UoeMode,
	UoePart,
	UoePartBank,
	UoeValidatedItem,
	UoeValidatedTask
} from '../domain/uoe';
import {
	UOE_PART_META,
	countUoeWords,
	gradeUoeAnswer,
	normalizeUoeAnswer,
	selectUoeTask
} from '../domain/uoe';

export interface UoeAttemptRecord {
	id: string;
	activityType: string;
	examPart: string;
	response: unknown;
	result: unknown;
	occurredAt: string;
	subskillCodes: string[];
}

export interface UoePracticeLearner {
	listAttempts(
		learnerId: string,
		filter?: { activityTypes?: string[]; limit?: number }
	): Promise<readonly UoeAttemptRecord[]>;
	recordUoePracticeAttempt(
		learnerId: string,
		input: {
			attemptId: string;
			taskId: string;
			part: UoePart;
			answers: Record<string, string>;
			score: number;
			rawScore: number;
			maxRawScore: number;
			timed: boolean;
			countsForEstimate: boolean;
			subskillCodes: string[];
			items: Array<{
				itemId: string;
				subskill: string;
				marks: number;
				maxMarks: number;
				score: number;
			}>;
		}
	): Promise<{ id: string; duplicate: boolean }>;
}

export interface UoePracticeDeps {
	bank: UoeBank;
	learner: UoePracticeLearner;
	now?: () => Date;
}

export interface UoeTaskView {
	id: string;
	title: string;
	part: UoePart;
	instructions: string;
	text?: string;
	items: Array<{
		id: string;
		gap?: number;
		stem?: string;
		first?: string;
		key?: string;
		second?: string;
		options?: string[];
	}>;
}

export interface UoePracticeLoad {
	available: true;
	part: UoePart;
	examPart: string;
	label: string;
	taskType: string;
	mode: UoeMode;
	recommendedMinutes: number;
	task: UoeTaskView;
	strategy: { id: string; task: string; steps: string[] } | null;
	hasSeenRecent: boolean;
	/** El servidor no corta al llegar al límite: solo avisa (cliente). */
	warnAtSeconds: number;
}

export interface UoeItemFeedback {
	itemId: string;
	gap: number | null;
	correct: boolean;
	partial: boolean;
	marks: number;
	maxMarks: number;
	score: number;
	answer: string;
	accepted: string[];
	explanation: string;
	subskill: string;
  context?: string | null;
}

export interface UoeSubmitFeedback {
	part: UoePart;
	taskId: string;
	taskTitle: string;
	mode: UoeMode;
	timed: boolean;
	rawScore: number;
	maxRawScore: number;
	score: number;
	countsForEstimate: boolean;
	items: UoeItemFeedback[];
}

export type UoeSubmitResult =
	| { status: 'ok'; feedback: UoeSubmitFeedback; duplicate: boolean }
	| { status: 'invalid'; code: 'invalid_task' | 'invalid_answers' | 'invalid_attempt' | 'attempt_conflict' }
	| { status: 'not_found' };

export interface UoePracticeService {
	parts(): Promise<
		Array<{
			part: UoePart;
			label: string;
			taskType: string;
			recommendedMinutes: number;
			available: boolean;
		}>
	>;
	load(learnerId: string, part: UoePart, mode: UoeMode): Promise<UoePracticeLoad | null>;
	submit(
		learnerId: string,
		input: { attemptId: string; taskId: string; part: UoePart; mode: UoeMode; answers: Record<string, string> }
	): Promise<UoeSubmitResult>;
}

function textValue(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

function attemptUoe(attempt: UoeAttemptRecord): {
	taskId: string;
	part: number;
	score: number;
	rawScore: number;
	maxRawScore: number;
	timed: boolean;
	countsForEstimate: boolean;
	items: Array<{ itemId: string; subskill: string; marks: number; maxMarks: number; score: number }>;
} | null {
	if (attempt.activityType !== 'uoe_practice') return null;
	const response =
		attempt.response && typeof attempt.response === 'object'
			? (attempt.response as Record<string, unknown>)
			: {};
	const result =
		attempt.result && typeof attempt.result === 'object'
			? (attempt.result as Record<string, unknown>)
			: {};
	const uoe =
		result.uoePractice && typeof result.uoePractice === 'object'
			? (result.uoePractice as Record<string, unknown>)
			: null;
	if (!uoe) return null;
	const taskId = typeof uoe.taskId === 'string' ? uoe.taskId : typeof response.taskId === 'string' ? response.taskId : '';
	const part = typeof uoe.part === 'number' ? uoe.part : typeof response.part === 'number' ? response.part : NaN;
	if (!taskId || !Number.isFinite(part)) return null;
	const items = Array.isArray(uoe.items)
		? (uoe.items as Array<Record<string, unknown>>).map((item) => ({
				itemId: textValue(item.itemId),
				subskill: textValue(item.subskill),
				marks: Number(item.marks ?? 0),
				maxMarks: Number(item.maxMarks ?? 0),
				score: Number(item.score ?? 0)
			}))
		: [];
	return {
		taskId,
		part,
		score: Number(uoe.score ?? 0),
		rawScore: Number(uoe.rawScore ?? 0),
		maxRawScore: Number(uoe.maxRawScore ?? 0),
		timed: uoe.timed === true,
		countsForEstimate: uoe.countsForEstimate === true,
		items
	};
}

function toTaskView(task: UoeValidatedTask): UoeTaskView {
	const view: UoeTaskView = {
		id: task.id,
		title: task.title,
		part: task.part,
		instructions: task.instructions,
		items: task.items.map((item) => {
			const viewItem: UoeTaskView['items'][number] = {
				id: item.id,
				gap: item.gap,
				stem: item.stem,
				first: item.first,
				key: item.key,
				second: item.second
			};
			if (item.options) viewItem.options = [...item.options];
			return viewItem;
		})
	};
	if (task.text !== undefined) view.text = task.text;
	return view;
}

function optionLetter(index: number): string {
	return String.fromCharCode(65 + index);
}

function acceptedFor(item: UoeValidatedItem, part: UoePart): string[] {
	// Part 1: letra A–D y texto de la opción correcta (ambos se aceptan al
	// corregir; solo se devuelven en el feedback posterior al envío).
	if (part === 1) {
		const index = item.answerIndex;
		if (typeof index !== 'number' || index < 0 || index > 3) return [];
		const option = item.options?.[index];
		return option ? [optionLetter(index), option] : [];
	}
	if (part === 2 || part === 3) return item.answer_text ? [...item.answer_text] : [];
	const [firstHalves, secondHalves] = (item.answer_halves ?? [[], []]) as [string[], string[]];
	const out: string[] = [];
	for (const first of firstHalves ?? []) {
		for (const second of secondHalves ?? []) {
			if (first && second) out.push(`${first} ${second}`);
		}
	}
	return out;
}

function gradingFor(item: UoeValidatedItem, part: UoePart, answer: string): UoeAnswerGrading {
	if (part === 4) {
		return gradeUoeAnswer(part, answer, (item.answer_halves ?? []) as unknown as string[], item.key);
	}
	return gradeUoeAnswer(part, answer, acceptedFor(item, part));
}

function resolveCustomerPart(part: UoePart, bank: UoeBank): UoePartBank | null {
	return bank.parts[part] ?? null;
}

/** Extrae respuestas del formulario: `answer_<itemId>` (sin claves). */
export function readUoeAnswers(form: FormData, items: readonly { id: string }[]): Record<string, string> {
	const answers: Record<string, string> = {};
	for (const item of items) {
		const raw = form.get(`answer_${item.id}`);
		answers[item.id] = typeof raw === 'string' ? raw : '';
	}
	return answers;
}

function validateAnswerMap(
	items: readonly { id: string }[],
	answers: Record<string, string>
): Record<string, string> | null {
	if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return null;
	const out: Record<string, string> = {};
	for (const item of items) {
		const value = answers[item.id];
		if (typeof value !== 'string' || value.length > 300) return null;
		out[item.id] = value;
	}
	return out;
}

export function createUoePracticeService(deps: UoePracticeDeps): UoePracticeService {
	const now = deps.now ?? (() => new Date());

	async function attemptsFor(learnerId: string, part: UoePart): Promise<{
		all: readonly UoeAttemptRecord[];
		partAttempts: readonly UoeAttemptRecord[];
		summary: UoeAttemptSummary[];
	}> {
		const all = await deps.learner.listAttempts(learnerId, {
			activityTypes: ['uoe_practice'],
			limit: 500
		});
		const partAttempts = all.filter((attempt) => attempt.examPart === `RUE${part}`);
		const summary: UoeAttemptSummary[] = [];
		for (const attempt of partAttempts) {
			const parsed = attemptUoe(attempt);
			if (!parsed || parsed.part !== part) continue;
			summary.push({
				taskId: parsed.taskId,
				occurredAt: new Date(attempt.occurredAt),
				itemScores: parsed.items.map((item) => ({
					subskill: item.subskill,
					score: item.marks,
					maxScore: item.maxMarks
				}))
			});
		}
		return { all, partAttempts, summary };
	}

	return {
		async parts() {
			const parts: UoePart[] = [1, 2, 3, 4];
			return parts.map((part) => {
				const bank = deps.bank.parts[part];
				const meta = UOE_PART_META[part];
				return {
					part,
					label: meta.label,
					taskType: meta.task,
					recommendedMinutes: bank.recommendedMinutes,
					available: bank.available
				};
			});
		},

		async load(learnerId, part, mode) {
			const bank = resolveCustomerPart(part, deps.bank);
			if (!bank || !bank.available) return null;
			const { summary } = await attemptsFor(learnerId, part);
			const selection = selectUoeTask({
				tasks: bank.tasks.map((task, order) => ({
					id: task.id,
					order,
					subskills: task.items.map((item) => item.subskill)
				})),
				attempts: summary,
				now: now()
			});
			if (!selection) return null;
			const task = bank.tasks.find((candidate) => candidate.id === selection.taskId);
			if (!task) return null;
			const meta = UOE_PART_META[part];
			return {
				available: true,
				part,
				examPart: meta.examPart,
				label: meta.label,
				taskType: meta.task,
				mode,
				recommendedMinutes: bank.recommendedMinutes,
				task: toTaskView(task),
				strategy: bank.strategy
					? { id: bank.strategy.id, task: bank.strategy.task, steps: bank.strategy.steps }
					: null,
				hasSeenRecent: summary.some((attempt) => attempt.taskId === task.id),
				warnAtSeconds: bank.recommendedMinutes * 60
			};
		},

		async submit(learnerId, input) {
			const bank = resolveCustomerPart(input.part, deps.bank);
			if (!bank || !bank.available) return { status: 'not_found' };
			const task = bank.tasks.find((candidate) => candidate.id === input.taskId);
			if (!task) return { status: 'invalid', code: 'invalid_task' };
			const answers = validateAnswerMap(task.items, input.answers);
			if (!answers) return { status: 'invalid', code: 'invalid_answers' };
			const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
			if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId)) {
				return { status: 'invalid', code: 'invalid_attempt' };
			}
			const { summary, partAttempts } = await attemptsFor(learnerId, input.part);
			const existing = partAttempts.find((attempt) => attempt.id === attemptId);
			if (existing) {
				const parsed = attemptUoe(existing);
				if (!parsed || parsed.taskId !== task.id) return { status: 'invalid', code: 'attempt_conflict' };
				const stored =
					existing.response && typeof existing.response === 'object'
						? (existing.response as Record<string, unknown>).answers
						: null;
				const storedAnswers = validateAnswerMap(
					task.items,
					(stored && typeof stored === 'object' && !Array.isArray(stored)
						? stored
						: {}) as Record<string, string>
				);
				if (!storedAnswers) return { status: 'invalid', code: 'attempt_conflict' };
				const feedback = buildFeedback(
					task,
					input.part,
					parsed.timed ? 'timed' : 'untimed',
					parsed,
					storedAnswers
				);
				return { status: 'ok', feedback, duplicate: true };
			}
			const selection = selectUoeTask({
				tasks: bank.tasks.map((candidate, order) => ({
					id: candidate.id,
					order,
					subskills: candidate.items.map((item) => item.subskill)
				})),
				attempts: summary,
				now: now()
			});
			const countsForEstimate = selection?.taskId === task.id ? selection.countsForEstimate : false;
			const items: UoeItemFeedback[] = [];
			let rawScore = 0;
			let maxRawScore = 0;
			for (const item of task.items) {
				const grading = gradingFor(item, input.part, answers[item.id] ?? '');
				rawScore += grading.marks;
				maxRawScore += grading.maxMarks;
				items.push({
					itemId: item.id,
					gap: item.gap ?? null,
					correct: grading.correct,
					partial: input.part === 4 && grading.marks > 0 && grading.marks < 2,
					marks: grading.marks,
					maxMarks: grading.maxMarks,
					score: grading.score,
					answer: normalizeUoeAnswer(answers[item.id] ?? ''),
					accepted: acceptedFor(item, input.part),
					explanation: item.explanation,
					subskill: item.subskill,
					context: (item.stem ?? item.first ?? task.text ?? task.title ?? '').slice(0, 200) || null,
				});
			}
			const score = maxRawScore > 0 ? rawScore / maxRawScore : 0;
			const timed = input.mode === 'timed';
			const subskillCodes = [...new Set(task.items.map((item) => item.subskill))];
			if (subskillCodes.length === 0) return { status: 'invalid', code: 'invalid_answers' };
			let recorded: { id: string; duplicate: boolean };
			try {
				recorded = await deps.learner.recordUoePracticeAttempt(learnerId, {
					attemptId,
					taskId: task.id,
					part: input.part,
					answers,
					score,
					rawScore,
					maxRawScore,
					timed,
					countsForEstimate,
					subskillCodes,
					items: items.map((item) => ({
						itemId: item.itemId,
						subskill: item.subskill,
						marks: item.marks,
						maxMarks: item.maxMarks,
						score: item.marks / item.maxMarks
					}))
				});
			} catch {
				return { status: 'invalid', code: 'invalid_attempt' };
			}
			const feedback: UoeSubmitFeedback = {
				part: input.part,
				taskId: task.id,
				taskTitle: task.title,
				mode: input.mode,
				timed,
				rawScore,
				maxRawScore,
				score,
				countsForEstimate,
				items
			};
			return { status: 'ok', feedback, duplicate: recorded.duplicate };
		}
	};
}

function buildFeedback(
	task: UoeValidatedTask,
	part: UoePart,
	mode: UoeMode,
	parsed: NonNullable<ReturnType<typeof attemptUoe>>,
	answers: Record<string, string>
): UoeSubmitFeedback {
	// Re-corrige con las respuestas guardadas en el intento original cuando es
	// un reintento idempotente; nunca revela claves de ítems no respondidos.
	const items: UoeItemFeedback[] = task.items.map((item) => {
		const answer = answers[item.id] ?? '';
		const grading = gradingFor(item, part, answer);
		return {
			itemId: item.id,
			gap: item.gap ?? null,
			correct: grading.correct,
			partial: part === 4 && grading.marks > 0 && grading.marks < 2,
			marks: grading.marks,
			maxMarks: grading.maxMarks,
			score: grading.score,
			answer: normalizeUoeAnswer(answer),
			accepted: acceptedFor(item, part),
			explanation: item.explanation,
			subskill: item.subskill,
			context: (item.stem ?? item.first ?? task.text ?? task.title ?? '').slice(0, 200) || null,
		};
	});
	const rawScore = items.reduce((sum, item) => sum + item.marks, 0);
	const maxRawScore = items.reduce((sum, item) => sum + item.maxMarks, 0);
	return {
		part,
		taskId: task.id,
		taskTitle: task.title,
		mode,
		timed: mode === 'timed',
		rawScore,
		maxRawScore,
		score: maxRawScore > 0 ? rawScore / maxRawScore : 0,
		countsForEstimate: parsed.countsForEstimate,
		items
	};
}

/** Texto con huecos para Parts 2/3: sustituye `(n) ___` por un marcador. */
export function splitUoeText(text: string): Array<{ kind: 'text'; value: string } | { kind: 'gap'; gap: number }> {
	const parts: Array<{ kind: 'text'; value: string } | { kind: 'gap'; gap: number }> = [];
	const regex = /\((\d+)\)\s*_{2,}/g;
	let last = 0;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(text)) !== null) {
		if (match.index > last) parts.push({ kind: 'text', value: text.slice(last, match.index) });
		parts.push({ kind: 'gap', gap: Number(match[1]) });
		last = regex.lastIndex;
	}
	if (last < text.length) parts.push({ kind: 'text', value: text.slice(last) });
	return parts;
}

export { countUoeWords };
