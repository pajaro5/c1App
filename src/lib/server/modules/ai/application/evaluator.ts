/**
 * H-410 · Evaluador de Writing con rúbrica (`writing-eval-v1`).
 *
 * - Real: content renderiza el prompt (reglas→rúbrica→anclas de prompt→schema→
 *   tarea→texto); el gateway redacta email/teléfono (`[redacted]`) antes de
 *   renderizar, exige consentimiento `llm_transfer` si hay learner (fail-closed:
 *   sin consentimiento no se llama al LLM y no hay banda), llama al cliente JSON
 *   (DeepSeek) y valida la salida con Zod (`eval-output-v1`).
 * - Fake determinista: mismas versiones/ledger pero sin red; `LLM_FAKE_PROFILE`
 *   `pass` devuelve las bandas esperadas de la calibración (o 3) y `fail` las
 *   baja 2 para probar la puerta. Las bandas esperadas SOLO las usa el fake y
 *   nunca entran al prompt del proveedor real.
 * - Toda llamada (ok o error) se registra en `ai.usage_ledger` sin texto; el
 *   coste se calcula con los precios de DeepSeek (llm.md §2). Un fallo del
 *   ledger no bloquea la evaluación.
 */
import type {
	EvaluationContentGateway,
	LlmJsonClient,
	LlmUsageTokens,
	UsageLedgerEntry,
	UsageRecorder,
	WritingEvaluationInput,
	WritingEvaluationResult,
	WritingEvaluator
} from '../../../ports/ai';
import {
	WRITING_CRITERIA,
	buildEvaluationOutput,
	estimateLlmCostUsd,
	parseEvaluationOutput,
	type EvaluationOutput,
	type WritingCriterion
} from '../domain/eval';
import { LlmClientError } from '../domain/errors';
import { redactPii } from '../domain/text';
import type { AiConfig } from '../domain/config';

export interface WritingEvaluatorBaseDeps {
	config: AiConfig;
	content: EvaluationContentGateway;
	usage?: UsageRecorder;
	clock?: { now(): Date };
	/** Guard `llm_transfer` (auth). Sin él, un learnerId → not_authorized (fail-closed). */
	consent?: { hasConsent(learnerId: string): Promise<boolean> };
}

function asWritingBands(bands: Partial<Record<string, number>>): Record<WritingCriterion, number> {
	const result = {} as Record<WritingCriterion, number>;
	for (const criterion of WRITING_CRITERIA) {
		const value = bands[criterion];
		result[criterion] = typeof value === 'number' ? value : 0;
	}
	return result;
}

function safeRecord(usage: UsageRecorder | undefined, entry: UsageLedgerEntry): Promise<void> {
	if (!usage) return Promise.resolve();
	return usage.record(entry).catch(() => undefined);
}

async function hasLearnerConsent(
	deps: WritingEvaluatorBaseDeps,
	learnerId: string | null | undefined
): Promise<boolean> {
	if (!learnerId) return true;
	if (!deps.consent) return false; // fail-closed
	try {
		return await deps.consent.hasConsent(learnerId);
	} catch {
		return false;
	}
}

/** Evaluador real (DeepSeek / HTTP falso en tests). */
export function createWritingEvaluator(
	deps: WritingEvaluatorBaseDeps & { client: LlmJsonClient }
): WritingEvaluator {
	const { config, content, client } = deps;
	const clock = deps.clock ?? { now: () => new Date() };

	async function evaluateWriting(input: WritingEvaluationInput): Promise<WritingEvaluationResult> {
		if (!(await hasLearnerConsent(deps, input.learnerId))) return { status: 'not_authorized' };
		const purpose = input.purpose ?? (input.learnerId ? 'writing_eval' : 'calibration');
		const at = clock.now();
		const provider = config.provider;
		const learnerId = input.learnerId ?? null;

		let rendered: Awaited<ReturnType<EvaluationContentGateway['renderPrompt']>>;
		try {
			// Minimización: solo el texto redactado viaja al prompt; content no
			// añade nombre/email/id/libro/audio.
			// H-410 bis: `taskText`/género real SOLO en external_reference; el
			// resto de propósitos mantiene exactamente el render interno.
			const external = purpose === 'external_reference';
			const taskText =
				external && typeof input.taskText === 'string' && input.taskText.trim().length > 0
					? input.taskText
					: undefined;
			rendered = await content.renderPrompt({
				kind: 'writing',
				genre: input.genre,
				taskRef: input.taskRef,
				learnerText: redactPii(input.text),
				...(input.purpose === 'weekly_writing' && input.taskText
					? { purpose: 'weekly_writing' as const, taskText: input.taskText }
					: external
						? {
								purpose: 'external_reference' as const,
								taskGenre: input.genre,
								...(taskText !== undefined ? { taskText } : {})
							}
					: {})
			});
		} catch {
			rendered = null;
		}
		if (!rendered) {
			await safeRecord(deps.usage, {
				learnerId,
				purpose,
				provider,
				model: config.model,
				promptVersion: null,
				rubricVersion: null,
				promptTokens: 0,
				completionTokens: 0,
				totalTokens: 0,
				costUsd: 0,
				latencyMs: 0,
				attempts: 0,
				status: 'error',
				errorCode: 'prompt_unavailable',
				at
			});
			return { status: 'error', code: 'prompt_unavailable' };
		}

		try {
			const result = await client.completeJson({
				purpose,
				// system fijo (sin datos) + prompt renderizado por content; el
				// prompt ya trae reglas/rúbrica/anclas/schema/tarea/texto redactado.
				messages: [
					{
						role: 'system',
						content: 'You are an experienced C1 Advanced examiner. Reply only with JSON.'
					},
					{ role: 'user', content: rendered.prompt }
				],
				temperature: 0.2,
				timeoutMs: config.rubricTimeoutMs,
				validate: (data) => {
					const parsed = parseEvaluationOutput(data, WRITING_CRITERIA, {
						allowExtraImprovements: input.allowExtraImprovements === true
					});
					if (!parsed.ok) return { ok: false, issues: parsed.issues };
					return {
						ok: true as const,
						value: {
							output: parsed.output,
							bands: asWritingBands(parsed.bands)
						}
					};
				}
			});
			const latencyMs = result.latencyMs;
			const costUsd = estimateLlmCostUsd({
				provider: result.provider,
				model: result.model,
				promptTokens: result.usage.promptTokens,
				completionTokens: result.usage.completionTokens,
				at
			});
			await safeRecord(deps.usage, {
				learnerId,
				purpose,
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				rubricVersion: rendered.rubricVersion,
				promptTokens: result.usage.promptTokens,
				completionTokens: result.usage.completionTokens,
				totalTokens: result.usage.totalTokens,
				costUsd,
				latencyMs,
				attempts: result.attempts,
				status: 'ok',
				errorCode: null,
				at
			});
			return {
				status: 'ok',
				output: result.data.output,
				bands: result.data.bands,
				usage: result.usage,
				provider: result.provider,
				model: result.model,
				attempts: result.attempts,
				promptVersion: rendered.promptVersion,
				rubricVersion: rendered.rubricVersion,
				anchorSetVersion: rendered.anchorSetVersion
			};
		} catch (caught) {
			const error =
				caught instanceof LlmClientError
					? caught
					: new LlmClientError('invalid_response', { attempts: 0 });
			await safeRecord(deps.usage, {
				learnerId,
				purpose,
				provider,
				model: config.model,
				promptVersion: rendered.promptVersion,
				rubricVersion: rendered.rubricVersion,
				promptTokens: 0,
				completionTokens: 0,
				totalTokens: 0,
				costUsd: 0,
				latencyMs: 0,
				attempts: error.attempts,
				status: 'error',
				errorCode: error.code,
				at
			});
			return { status: 'error', code: error.code };
		}
	}

	return { evaluateWriting };
}

/**
 * Fake determinista (dev/CI/calibración fake): sin red. `LLM_FAKE_PROFILE=pass`
 * devuelve las bandas esperadas (o 3 si no hay pista); `fail` las baja 2.
 */
export function createFakeWritingEvaluator(deps: WritingEvaluatorBaseDeps): WritingEvaluator {
	const { config, content } = deps;
	const clock = deps.clock ?? { now: () => new Date() };

	async function evaluateWriting(input: WritingEvaluationInput): Promise<WritingEvaluationResult> {
		if (!(await hasLearnerConsent(deps, input.learnerId))) return { status: 'not_authorized' };
		const purpose = input.purpose ?? (input.learnerId ? 'writing_eval' : 'calibration');
		const at = clock.now();
		let writing;
		try {
			const pack = await content.calibrationPack();
			writing = pack.writing;
		} catch {
			return { status: 'error', code: 'prompt_unavailable' };
		}
		const expected = input.calibration?.expectedBands;
		const source: Record<WritingCriterion, number> = {
			content: expected?.content ?? 3,
			communicative_achievement: expected?.communicative_achievement ?? 3,
			organisation: expected?.organisation ?? 3,
			language: expected?.language ?? 3
		};
		const bands = {} as Record<WritingCriterion, number>;
		for (const criterion of WRITING_CRITERIA) {
			const base = Math.max(0, Math.min(5, Math.trunc(source[criterion])));
			bands[criterion] =
				config.fakeProfile === 'fail' ? Math.max(0, base - 2) : base;
		}
		const usage: LlmUsageTokens = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
		// H-411: en una producción real (Writing) la cita debe ser literal del
		// texto del alumno; si no, content la descarta y todo sería `partial`.
		// La calibración (sin learner) mantiene la cita sintética de H-410.
		const words = input.text.trim().split(/\s+/).filter(Boolean);
		let quote = words.slice(0, 12).join(' ');
		if (quote.length < 3) quote = input.text.trim().slice(0, 60);
		quote = quote.slice(0, 200).trimEnd();
		const output: EvaluationOutput = buildEvaluationOutput(
			bands,
			input.learnerId ? { quote } : {}
		);
		await safeRecord(deps.usage, {
			learnerId: input.learnerId ?? null,
			purpose,
			provider: 'fake',
			model: config.model,
			promptVersion: writing.promptVersion,
			rubricVersion: writing.rubricVersion,
			promptTokens: 0,
			completionTokens: 0,
			totalTokens: 0,
			costUsd: 0,
			latencyMs: 0,
			attempts: 1,
			status: 'ok',
			errorCode: null,
			at
		});
		return {
			status: 'ok',
			output,
			bands,
			usage,
			provider: 'fake',
			model: config.model,
			attempts: 1,
			promptVersion: writing.promptVersion,
			rubricVersion: writing.rubricVersion,
			anchorSetVersion: writing.anchorSetVersion
		};
	}

	return { evaluateWriting };
}
