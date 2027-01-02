/**
 * H-410 · Puertos del gateway de IA y evaluación con rúbrica.
 *
 * - `LlmJsonClient`: cliente JSON (DeepSeek OpenAI-compatible o fake) con
 *   reintentos; no conoce contenido ni consentimientos.
 * - `WritingEvaluator`: evaluación de Writing con `writing-eval-v1` (prompt
 *   renderizado por content) y salida validada con Zod; guard `llm_transfer`
 *   fail-closed, redacción y ledger viven en la capa de aplicación.
 * - `EvaluationContentGateway`: datos C-04/rúbrica/prompts que expone content
 *   (`getContent().evaluation`; ver contrato task-94). Es estructural para no
 *   acoplar el módulo ai a content (H-002).
 */
import type { EvaluationOutput, WritingCriterion } from '../modules/ai/domain/eval';

export type LlmPurpose =
	| 'writing_eval'
	| 'calibration'
	| 'external_reference'
	| 'chunk'
	| 'capture_card'
	| 'weekly_writing'
	| 'creative_task'
	| 'chunk_use'
	| 'upgrade_select'
	| 'upgrade_example'
	| 'upgrade_verify'
	| 'challenge_eval'
	| 'sentence_feedback'
	| 'listening_reflection'
	| 'speaking_eval'
	| 'speaking_practice'
	| 'dictogloss'
	| 'comprehension'
	| 'comprehension_check'
	| 'weekly_review'
	| 'meaning_check'
	| 'exercise_generation'
	| 'exercise_validation'
	| 'reading_p8'
	| 'error_review';

export interface LlmUsageTokens {
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
}

export interface LlmJsonRequest<T> {
	purpose: LlmPurpose;
	messages: Array<{ role: 'system' | 'user'; content: string }>;
	temperature: number;
	timeoutMs: number;
	/** 0 = sin reintentos (ChunkProposer 2 s); por defecto 2 transitorios. */
	maxRetries?: number;
	/** Reintentos por JSON/schema inválido; por defecto 1. */
	maxInvalidRetries?: number;
	maxTokens?: number;
	model?: string;
	/** Valida y transforma el JSON; si no cumple, se reintenta (1 vez). */
	validate: (
		data: unknown
	) => { ok: true; value: T } | { ok: false; issues: string[] };
}

export interface LlmJsonResult<T> {
	data: T;
	usage: LlmUsageTokens;
	provider: 'fake' | 'deepseek';
	model: string;
	attempts: number;
	latencyMs: number;
}

export interface LlmJsonClient {
	completeJson<T>(request: LlmJsonRequest<T>): Promise<LlmJsonResult<T>>;
}

export interface UsageLedgerEntry {
	learnerId: string | null;
	purpose: LlmPurpose;
	provider: 'fake' | 'deepseek';
	model: string;
	promptVersion: string | null;
	rubricVersion: string | null;
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
	costUsd: number;
	latencyMs: number;
	attempts: number;
	status: 'ok' | 'error';
	errorCode: string | null;
	at: Date;
}

export interface UsageRecorder {
	record(entry: UsageLedgerEntry): Promise<void>;
}

/** Punto 51 · comprobación de significado (meaning-check-v1). */
export interface MeaningCheckRunInput {
	learnerId: string;
	request: {
		systemPrompt: string;
		userPrompt: string;
		temperature: number;
		promptVersion: string;
	};
	/** Valida la salida cruda del LLM (Zod/dominio content); si falla, se reintenta 1 vez. */
	validate: (raw: unknown) => { ok: true; output: unknown } | { ok: false; issues: string[] };
}

export type MeaningCheckRunResult =
	| {
			status: 'ok';
			output: unknown;
			provider: 'fake' | 'deepseek';
			model: string;
			promptVersion: string;
			usage: LlmUsageTokens;
			attempts: number;
			latencyMs: number;
	  }
	| { status: 'not_authorized' }
	| { status: 'error'; code: string };

/** Punto 51 · puerto del comprobador de significado (sin consentimiento/ledger: eso es de la app). */
export interface MeaningChecker {
	check(input: MeaningCheckRunInput): Promise<MeaningCheckRunResult>;
}

export interface WritingEvaluationInput {
	text: string;
	/** Género real; interno/placement/H-411 siguen usando essay|email_letter. */
	genre: string;
	taskRef: string;
	/**
	 * H-410 bis · SOLO `purpose='external_reference'`: consigna real de la
	 * muestra; H-503 · `purpose='weekly_writing'`: consigna semanal custom.
	 * El evaluador la pasa a `renderPrompt` (sustituye a AT-E2);
	 * nunca se usa en calibration interna/placement/H-307/H-411.
	 */
	taskText?: string;
	/** Si viene, se exige consentimiento `llm_transfer` (fail-closed) y se atribuye el uso. */
	learnerId?: string | null;
	purpose?: 'writing_eval' | 'calibration' | 'external_reference' | 'weekly_writing';
	/**
	 * H-411: acepta >2 mejoras en la salida del LLM para que content las recorte
	 * a 2 (RN-12) en lugar de fallar el schema/reintentar; H-410 (calibración)
	 * mantiene el máximo 2 estricto por defecto.
	 */
	allowExtraImprovements?: boolean;
	/**
	 * SOLO para el evaluador fake determinista en calibración: bandas esperadas
	 * para el perfil pass/fail. El proveedor real NO las incluye en el prompt
	 * (la minimización es texto+consigna+rúbrica+anclas de prompt).
	 */
	calibration?: { expectedBands?: Partial<Record<WritingCriterion, number>> };
}

export interface WritingEvaluationOk {
	status: 'ok';
	output: EvaluationOutput;
	bands: Record<WritingCriterion, number>;
	usage: LlmUsageTokens;
	provider: 'fake' | 'deepseek';
	model: string;
	attempts: number;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
}

export type WritingEvaluationResult =
	| WritingEvaluationOk
	| { status: 'not_authorized' }
	| { status: 'error'; code: string };

export interface WritingEvaluator {
	evaluateWriting(input: WritingEvaluationInput): Promise<WritingEvaluationResult>;
}

/** Check externo vigente/pasado (evaluacion §6.4); sin textos de Cambridge. */
export interface EvaluationExternalReference {
	present: boolean;
	current: boolean;
	currentPassing: boolean;
	referenceRubric?: string | null;
	note?: string | null;
	check?: {
		grader?: string;
		graderType?: string;
		gradedAt?: string;
		rubric?: string;
		summary?: unknown;
	} | null;
}

export interface EvaluationAnchor {
	id: string;
	genre: string;
	set: 'prompt' | 'calibration';
	taskRef: string;
	text?: string;
	transcript?: string;
	bands: Record<string, number>;
	gradingRuns?: Array<Record<string, number>>;
	status?: string;
}

export interface EvaluationTask {
	id: string;
	part?: number;
	genre: string;
	instructions?: string;
	notes?: unknown;
	words?: { min: number; max: number };
}

export interface EvaluationGenrePack {
	kind: 'writing' | 'speaking';
	anchorSetVersion: string;
	rubricVersion: string;
	promptVersion: string;
	prompt: {
		version: string;
		temperature: number;
		runs: number;
		status?: string;
		template: string;
	};
	rubric: { version: string; text: string; criteria?: Record<string, unknown> };
	outputSchema: { version: string; jsonSchema?: unknown; text: string };
	promptAnchors: EvaluationAnchor[];
	calibrationAnchors: EvaluationAnchor[];
	tasks: Record<string, EvaluationTask>;
}

export interface EvaluationCalibrationPack {
	writing: EvaluationGenrePack;
	speaking?: EvaluationGenrePack;
	/** Content lo expone aparte (`evaluation.externalReference()`); aquí opcional. */
	externalReference?: EvaluationExternalReference;
	outputSchemaVersion: string;
}

export interface RenderedPrompt {
	prompt: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	outputSchemaVersion: string;
	kind: string;
	genre: string;
	taskRef: string;
}

export interface RenderedPromptInput {
	kind: 'writing' | 'speaking';
	genre?: string;
	taskRef: string;
	/** Texto ya redactado por el gateway (`[redacted]`); content no redacta. */
	learnerText: string;
	mode?: 'monologue' | 'conversation';
	timing?: { durationSeconds?: number; longPauses?: number; wordsPerMinute?: number };
}

export interface CaptureChunkPrompt {
	version: string;
	template: string;
	raw?: string;
	digest?: string;
	promptVersion?: string;
}

/**
 * Contrato real de `getContent().evaluation` (task-94): `calibrationPack()`,
 * `externalReference()`, `renderPrompt()` y `captureChunkPrompt()`.
 */
export interface EvaluationContentGateway {
	calibrationPack(): Promise<EvaluationCalibrationPack>;
	externalReference(): Promise<EvaluationExternalReference>;
	renderPrompt(input: RenderedPromptInput): Promise<RenderedPrompt | null>;
	captureChunkPrompt(): Promise<CaptureChunkPrompt>;
}
