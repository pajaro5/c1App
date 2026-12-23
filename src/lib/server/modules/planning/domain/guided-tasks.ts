/**
 * Tareas guiadas fuera de la app (plan.md §4.6; H-108 Gherkin).
 *
 * En R1 no hay actividad propia para Reading, Listening ni Speaking, y la
 * tarea semanal de Writing se hace fuera de la app: esos slots son
 * `self_reported` (o `weekly_writing`) y se muestran en Today con "Done" + una
 * pregunta de reflexión de una línea. Cuentan minutos para el plan, pero NO
 * cambian ninguna estimación.
 *
 * Los textos por defecto salen de plan.md §4.6 (Listening/Speaking) y se
 * completan para Reading/Writing. Si content-dev publica
 * `content/guided-tasks/guided-tasks.yaml` (C-19), planning lo carga y usa sus
 * variantes por destreza; estos textos quedan como respaldo.
 */
import type { Skill } from './plan-types';

export interface GuidedTaskTemplate {
	id: string | null;
	skill: Skill;
	title: string;
	instructions: string;
	reflectionPrompt: string;
	minutes: number | null;
	examPart: number | null;
}

export const FALLBACK_GUIDED_TASKS: Record<string, GuidedTaskTemplate[]> = {
	listening: [
		{
			id: 'fallback-listen-01',
			skill: 'listening',
			title: 'Listen and note opinions',
			instructions:
				'Listen to 6–8 minutes of a podcast or interview of your choice. Note two opinions and how the speaker signals them.',
			reflectionPrompt: 'What did you listen to, and how did the speaker signal their opinion?',
			minutes: null,
			examPart: null
		}
	],
	speaking: [
		{
			id: 'fallback-speak-01',
			skill: 'speaking',
			title: 'Record a one-minute answer',
			instructions:
				'Record yourself for 1 minute answering: What is one thing you would change about your city, and why? Listen back once.',
			reflectionPrompt: 'What did you say, and what would you change next time?',
			minutes: null,
			examPart: null
		}
	],
	reading: [
		{
			id: 'fallback-read-01',
			skill: 'reading',
			title: 'Read and note a phrase',
			instructions:
				"Read 6–8 minutes of an article or a chapter of your book. Note the writer's opinion and one phrase you want to use.",
			reflectionPrompt: 'What did you read, and which phrase will you use?',
			minutes: null,
			examPart: null
		}
	],
	writing: [
		{
			id: 'fallback-write-01',
			skill: 'writing',
			title: 'Weekly writing',
			instructions:
				'Write this week’s text. Plan two main points and your opinion, write it in one go, then check it once.',
			reflectionPrompt: 'What did you write about, and what will you check next time?',
			minutes: 35,
			examPart: null
		}
	]
};

/**
 * Elige la variante de tarea guiada para un slot (determinista por índice).
 * Si `preferredExamPart` coincide con la parte del ScoreBand, prioriza las
 * variantes de contenido de esa parte (C-19); si no hay, usa la lista completa.
 */
export function pickGuidedTask(input: {
	skill: Skill;
	index: number;
	preferredExamPart?: number | null;
	templates?: Partial<Record<string, readonly GuidedTaskTemplate[]>>;
}): GuidedTaskTemplate | null {
	const fromContent = input.templates?.[input.skill];
	const list =
		fromContent && fromContent.length > 0
			? fromContent
			: (FALLBACK_GUIDED_TASKS[input.skill] ?? []);
	if (list.length === 0) return null;
	if (input.preferredExamPart !== undefined && input.preferredExamPart !== null) {
		const matching = list.filter((template) => template.examPart === input.preferredExamPart);
		if (matching.length > 0) return matching[input.index % matching.length] ?? null;
	}
	return list[input.index % list.length] ?? null;
}
