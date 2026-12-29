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
	/** Género real (essay/email_letter/…; en external_reference puede ser report/review…). */
	genre?: string;
	taskRef: string;
	/** H-410 bis · solo external_reference: consigna real de la muestra. */
	taskText?: string;
	/** H-410 bis · solo external_reference: género real de la muestra. */
	taskGenre?: string;
	/** H-410 bis · activa el modo externo (taskText/taskGenre); interno no lo pasa. */
	purpose?: string;
	learnerText: string;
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
	/** Para external_reference es el `anchorGenre` (essay/email_letter); interno = género. */
	genre: string;
	anchorGenre: EvaluationAnchorGenre;
	taskGenre: string;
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
	const requestedGenre = typeof input.genre === 'string' && input.genre.trim().length > 0
		? input.genre.trim().toLowerCase()
		: defaultGenre;
	// H-410 bis · modo externo SOLO con purpose='external_reference' + taskText:
	// `{{task}}`=taskText real, `{{genre}}`=género real (`taskGenre`, no se
	// fuerza report/review/proposal a essay); anclas/rúbrica/schema no cambian:
	// para géneros sin anclas propias se usan las 4 de essay (`anchorGenre`).
	// Sin taskText (legacy o interno) se mantiene exactamente el render actual.
	const external =
		input.purpose === 'external_reference' &&
		input.kind === 'writing' &&
		typeof input.taskText === 'string' &&
		input.taskText.trim().length > 0;
	const externalTaskText = external ? input.taskText!.trim() : null;
	// H-503 · consigna custom SOLO con purpose='weekly_writing' (H-411 base intacto);
	// se evalúa con las anclas del género (essay/email; report/review/proposal usan
	// las 4 de essay, igual que el modo externo de H-410 bis).
	const customWeekly = input.kind === 'writing' && input.purpose === 'weekly_writing';
	// H-410 bis: sin purpose external/weekly, `taskText` se ignora y se
	// mantiene el render interno (AT-E2/PW-1 intactos); H-503 solo lo usa
	// con `purpose='weekly_writing'`.
	const weeklyTaskText =
		customWeekly && typeof input.taskText === 'string' ? input.taskText.trim() : null;
	if (
		customWeekly &&
		input.taskText !== undefined &&
		(weeklyTaskText === null || weeklyTaskText.length === 0 || weeklyTaskText.length > 2000)
	) {
		return null;
	}
	// H-405 · consigna custom de Speaking para la reevaluación (C-10, PS-6/PS-8):
	// mismo prompt/rúbrica/anclas de long_turn; `{{task}}` es la consigna real de
	// la forma B. Sin este purpose el render interno sigue exigiendo PS-2.
	const customSpeaking =
		input.kind === 'speaking' &&
		input.purpose === 'reassessment_speaking' &&
		typeof input.taskText === 'string' &&
		input.taskText.trim().length > 0;
	const speakingTaskText = customSpeaking ? input.taskText!.trim() : null;
	if (customSpeaking && (speakingTaskText === null || speakingTaskText.length > 2000)) return null;
	const taskGenreRaw =
		typeof input.taskGenre === 'string' && input.taskGenre.trim().length > 0
			? input.taskGenre.trim().toLowerCase()
			: requestedGenre;
	const taskGenre = taskGenreRaw.replace(/\s+/g, '_').replace('email/letter', 'email_letter');
	const externalTaskGenre =
		taskGenre === 'essay' ||
		taskGenre === 'email_letter' ||
		taskGenre === 'report' ||
		taskGenre === 'review' ||
		taskGenre === 'proposal'
			? taskGenre
			: null;
	let anchorGenre: EvaluationAnchorGenre;
	let taskText: string | undefined;
	let promptGenre: string;
	if (external || weeklyTaskText) {
		if (!externalTaskGenre) return null;
		anchorGenre = externalTaskGenre === 'email_letter' ? 'email_letter' : 'essay';
		taskText = external ? externalTaskText! : weeklyTaskText!;
		promptGenre = externalTaskGenre;
	} else if (speakingTaskText) {
		if (requestedGenre !== 'long_turn') return null;
		anchorGenre = 'long_turn';
		taskText = speakingTaskText;
		promptGenre = 'long_turn';
	} else {
		if (input.kind === 'speaking') {
			if (requestedGenre !== 'long_turn') return null;
			anchorGenre = 'long_turn';
		} else if (requestedGenre !== 'essay' && requestedGenre !== 'email_letter') {
			return null;
		} else {
			anchorGenre = requestedGenre;
		}
		const task = section.tasks[input.taskRef];
		const contentTaskText = section.taskTexts[input.taskRef];
		if (!task || !contentTaskText) return null;
		if (task.genre && task.genre !== anchorGenre) return null;
		taskText = contentTaskText;
		promptGenre = anchorGenre;
	}
	const task = section.tasks[input.taskRef];
	if (typeof input.learnerText !== 'string' || input.learnerText.trim().length === 0) return null;
	const promptAnchors = section.promptAnchors.filter(
		(anchor) => anchor.genre === anchorGenre && anchor.set === 'prompt'
	);
	if (promptAnchors.length !== 4) return null;
	const values: Record<string, string> = {
		rubric: section.rubric.text,
		anchors: formatPromptAnchors(promptAnchors, anchorGenre),
		schema: section.outputSchema.text,
		task: taskText ?? '',
		genre: promptGenre,
		learner_text: input.learnerText,
		transcript: input.learnerText,
		part: String(task?.part ?? (input.kind === 'speaking' ? 2 : 1))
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
		// En external_reference `genre` es el anchorGenre usado para las anclas;
		// el género real del enunciado queda en `taskGenre` (y en `{{genre}}`).
		genre: anchorGenre,
		anchorGenre,
		taskGenre: promptGenre,
		taskRef: input.taskRef
	};
}
