/**
 * H-410 · Render puro del prompt de evaluación (`evaluacion.md` §4): orden
 * reglas → rúbrica → anclas de prompt (nunca las de calibración) → schema →
 * tarea → texto. Sin LLM, sin E/S y sin datos del estudiante más allá de
 * insertar `learnerText` ya minimizado por el gateway.
 */
import {
	SPEAKING_LONG_TURN_CRITERIA,
	WRITING_CRITERIA,
	type EvaluationAnchorGenre,
	type EvaluationKind
} from './evaluation';

export interface RenderAnchor {
	id: string;
	genre: EvaluationAnchorGenre;
	set: 'prompt' | 'calibration';
	text?: string;
	transcript?: string;
	bands: Record<string, number>;
	justification: Record<string, string>;
	durationSeconds?: number;
	longPauses?: number;
	wordsPerMinute?: number;
}

export interface RenderGenrePack {
	kind: EvaluationKind;
	anchorSetVersion: string;
	rubricVersion: string;
	promptVersion: string;
	prompt: { template: string };
	rubric: { text: string };
	outputSchema: { text: string };
	promptAnchors: RenderAnchor[];
	calibrationAnchors: RenderAnchor[];
	tasks: Record<string, { id: string; part: number; genre?: string }>;
	taskTexts: Record<string, string>;
}

export interface RenderPack {
	writing: RenderGenrePack;
	speaking: RenderGenrePack;
	outputSchemaVersion: string;
}

export interface RenderPromptInput {
	kind: EvaluationKind;
	genre?: EvaluationAnchorGenre;
	taskRef: string;
	learnerText: string;
	taskText?: string;
	purpose?: string;
	mode?: 'monologue' | 'conversation';
	timing?: { durationSeconds: number; longPauses: number; wordsPerMinute: number };
}

export interface RenderedPrompt {
	prompt: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	outputSchemaVersion: string;
	kind: EvaluationKind;
	genre: EvaluationAnchorGenre;
	taskRef: string;
}

/** Formato de las anclas de prompt: texto/transcript + bandas + justificación. */
export function formatPromptAnchors(
	anchors: readonly RenderAnchor[],
	genre: EvaluationAnchorGenre
): string {
	const criteria = genre === 'long_turn' ? SPEAKING_LONG_TURN_CRITERIA : WRITING_CRITERIA;
	const blocks: string[] = [];
	for (const anchor of [...anchors].sort((a, b) => a.id.localeCompare(b.id))) {
		const bands = criteria.map((criterion) => `${criterion}=${anchor.bands[criterion]}`).join(', ');
		const lines = [`### Anchor ${anchor.id}`, `Bands: ${bands}`];
		if (genre === 'long_turn') {
			lines.push(
				`Timing: duration ${anchor.durationSeconds ?? 0} s · long pauses ${anchor.longPauses ?? 0} · ${anchor.wordsPerMinute ?? 0} words per minute`
			);
		}
		lines.push(anchor.text ?? anchor.transcript ?? '');
		const justification = criteria
			.filter((criterion) => anchor.justification[criterion])
			.map((criterion) => `- ${criterion}: ${anchor.justification[criterion]}`);
		if (justification.length > 0) lines.push('Justification:', ...justification);
		blocks.push(lines.join('\n'));
	}
	return blocks.join('\n\n');
}

/**
 * Renderiza el prompt completo. Devuelve `null` si kind/genre/taskRef/timing no
 * son válidos o si queda algún placeholder sin resolver. **Solo** incluye
 * `promptAnchors` del género; las de calibración nunca se usan.
 */
export function renderEvaluationPrompt(
	pack: RenderPack,
	input: RenderPromptInput
): RenderedPrompt | null {
	if (!input || (input.kind !== 'writing' && input.kind !== 'speaking')) return null;
	const section = input.kind === 'writing' ? pack.writing : pack.speaking;
	const defaultGenre: EvaluationAnchorGenre =
		input.kind === 'speaking'
			? 'long_turn'
			: input.taskRef === 'PW-1' || input.taskRef === 'AT-E2'
				? 'essay'
				: 'email_letter';
	const genre = input.genre ?? defaultGenre;
	if (input.kind === 'speaking' && genre !== 'long_turn') return null;
	if (input.kind === 'writing' && genre !== 'essay' && genre !== 'email_letter') return null;
	// H-503: `taskText` custom solo para Writing con purpose='weekly_writing';
	// H-411 base/PW-1/placement no pasan taskText y siguen intactos.
	const customWeekly = input.kind === 'writing' && input.purpose === 'weekly_writing';
	if (input.taskText !== undefined && !customWeekly) return null;
	const customTaskText = customWeekly && typeof input.taskText === 'string' ? input.taskText.trim() : '';
	if (
		customWeekly &&
		input.taskText !== undefined &&
		(customTaskText.length === 0 || customTaskText.length > 2000)
	) {
		return null;
	}
	const task = section.tasks[input.taskRef];
	const taskText = customTaskText || section.taskTexts[input.taskRef];
	if (!taskText) return null;
	if (!customTaskText && !task) return null;
	if (task?.genre && task.genre !== genre) return null;
	if (typeof input.learnerText !== 'string' || input.learnerText.trim().length === 0) return null;
	const promptAnchors = section.promptAnchors.filter(
		(anchor) => anchor.genre === genre && anchor.set === 'prompt'
	);
	if (promptAnchors.length !== 4) return null;
	const values: Record<string, string> = {
		rubric: section.rubric.text,
		anchors: formatPromptAnchors(promptAnchors, genre),
		schema: section.outputSchema.text,
		task: taskText,
		genre,
		learner_text: input.learnerText,
		transcript: input.learnerText,
		part: String(task?.part ?? (genre === 'essay' ? 1 : 2))
	};
	if (input.kind === 'speaking') {
		if (!input.timing) return null;
		if (
			!Number.isFinite(input.timing.durationSeconds) ||
			!Number.isFinite(input.timing.longPauses) ||
			!Number.isFinite(input.timing.wordsPerMinute)
		) {
			return null;
		}
		values.mode = input.mode ?? 'monologue';
		values.duration_seconds = String(input.timing.durationSeconds);
		values.long_pauses = String(input.timing.longPauses);
		values.words_per_minute = String(input.timing.wordsPerMinute);
	}
	let failed = false;
	const prompt = section.prompt.template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
		if (!(key in values)) {
			failed = true;
			return '';
		}
		return values[key];
	});
	if (failed || /\{\{\w+\}\}/.test(prompt)) return null;
	return {
		prompt,
		promptVersion: section.promptVersion,
		rubricVersion: section.rubricVersion,
		anchorSetVersion: section.anchorSetVersion,
		outputSchemaVersion: pack.outputSchemaVersion,
		kind: input.kind,
		genre,
		taskRef: input.taskRef
	};
}
