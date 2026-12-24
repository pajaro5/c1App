/**
 * Casos de uso de la evaluación inicial bloque 1 (H-104, H-106; CU-02; RN-43).
 *
 * - Estado de la evaluación para `/app` (hub, `nextStep`) y `GET /api/v1/placement/session`.
 * - H-106: prueba de vocabulario (80 palabras: 60 reales + 20 pseudopalabras) y
 *   reconocimiento PHaVE (20 acepciones en contexto), con progreso persistido
 *   por respuesta y resultado en la propia pantalla.
 * - Al completar PHaVE, siembra las acepciones reconocidas vía la API de
 *   application de learner (`recognized`, `origin=placement`, dos tarjetas) y
 *   guarda el resultado en `assessment.placement_sessions.result` para H-108.
 *
 * No conoce HTTP, Drizzle ni los esquemas de otros módulos: depende de puertos
 * (`ports/assessment.ts`). Las respuestas y el `answer` de PHaVE nunca salen al
 * cliente; la vista solo expone el ítem pendiente y, al final, el rango, la
 * fiabilidad y la banda inicial.
 */
import {
	PLACEMENT_BLOCKS,
	PLACEMENT_SCORING_VERSION,
	computeNextStep,
	computeOverallStatus,
	createEmptyPlacementResult,
	currentBlockOf,
	isStage1Complete,
	seededShuffle,
	type PlacementBlockState,
	type PlacementState,
	type Stage1AnswerRecord,
	type StoredPhaveResult,
	type StoredPlacementResult,
	type StoredStage1Result
} from '../domain/placement';
import { scorePhave, scoreVocabulary, type PhaveScoringItem } from '../domain/scoring';
import {
	ESTIMATE_CONVERSION_VERSION,
	ESTIMATE_SKILLS,
	PLACEMENT_STAGE1_SIGMA,
	computePlacementEstimates,
	stage1ScaleScore,
	type EstimateSkill,
	type PlacementEstimateResult
} from '../domain/estimates';
import {
	gradeStage1,
	isStage1AnswerCorrect,
	isValidStage1AnswerFormat,
	type Stage1Part
} from '../domain/stage1';
import type {
	AssessmentLearnerDeletion,
	Clock,
	EstimateRecord,
	IdGenerator,
	NewEstimate,
	NewScoreObservation,
	PlacementContentDirectory,
	PlacementContentGateway,
	PlacementLearnerGateway,
	PlacementPhaveContent,
	PlacementSessionRecord,
	PlacementSessionRepository,
	PlacementStage1Content,
	PlacementStage1Item,
	PlacementVocabularyContent
} from '../../../ports/assessment';

export interface VocabWordItemView {
	kind: 'word';
	/** Id opaco del ítem: en palabras es la propia palabra (no revela pseudopalabras). */
	id: string;
	word: string;
}

export interface VocabPhrasalItemView {
	kind: 'phrasal';
	id: string;
	/** Verbo PHaVE base de 2 palabras. */
	verb: string;
	/** #192 · Forma completa a mostrar en el encabezado (`verb` si no hay extra). */
	displayVerb: string;
	context: string;
	/** Cuatro opciones en orden fijo; no incluye cuál es la correcta. */
	options: string[];
}

export type VocabView =
	| {
			phase: 'words';
			progress: { current: number; total: number };
			item: VocabWordItemView;
	  }
	| {
			phase: 'phrases';
			progress: { current: number; total: number };
			item: VocabPhrasalItemView;
	  }
	| {
			phase: 'result';
			result: {
				/** Rango de tamaño estimado (siempre rango, nunca un número exacto). */
				range: { min: number; max: number };
				/** false si f > 0,25 (el rango ya viene ampliado a ±30 %). */
				reliable: boolean;
				/** Banda inicial de siembra PHaVE (1–6; con el banco actual, 1, 2 o 3). */
				phaveBand: number | null;
			};
	  };

export type VocabViewOutcome =
	| { status: 'profile_incomplete' }
	| { status: 'ok'; view: VocabView };

export type SubmitAnswerOutcome =
	| { status: 'ok' }
	| { status: 'profile_incomplete' }
	| { status: 'error'; error: 'invalid_answer' | 'stale_item' | 'unknown' };

/** H-107 · ítem que la UI de etapa 1 puede pintar (sin claves ni explicación). */
export interface Stage1ItemView {
	id: string;
	part: Stage1Part;
	kind: 'choice' | 'open';
	prompt: string;
	/** Part 5: título + texto del pasaje; resto: null. */
	passage: string | null;
	/** Opción múltiple: 4 opciones en orden fijo; abiertas: null. */
	options: string[] | null;
	/** Part 4: `part4_instructions` del banco; resto: null. */
	instructions: string | null;
}

export interface Stage1View {
	progress: { current: number; total: number };
	item: Stage1ItemView;
}

export type Stage1ViewOutcome =
	| { status: 'profile_incomplete' }
	| { status: 'prerequisites_incomplete' }
	| { status: 'completed' }
	| { status: 'ok'; view: Stage1View };

export type SubmitStage1Outcome =
	| { status: 'profile_incomplete' }
	| { status: 'prerequisites_incomplete' }
	| { status: 'already_completed' }
	| { status: 'ok'; completed: boolean }
	| { status: 'error'; error: 'invalid_answer' | 'stale_item' | 'unknown' };

/** Estimación que consume planning / PlacementResult (H-108). */
export type PlanningEstimate = PlacementEstimateResult & { computedAt: string };
export type PlanningEstimates = Record<EstimateSkill, PlanningEstimate>;

export interface AssessmentServiceDeps {
	repository: PlacementSessionRepository;
	content: PlacementContentGateway;
	contentDirectory: PlacementContentDirectory;
	learner: PlacementLearnerGateway;
	clock: Clock;
	ids: IdGenerator;
	/** Log genérico sin datos personales ni contenido de ítems. */
	log?: (message: string) => void;
}

export interface AssessmentService {
	/** Estado de la evaluación inicial (H-104; API y hub). */
	getPlacementState(learnerId: string): Promise<PlacementState>;
	/** Carga de H-106: perfil incompleto o vista de la fase actual. */
	getVocabView(learnerId: string): Promise<VocabViewOutcome>;
	/** Acción `?/answer` de H-106 (una respuesta por petición). */
	submitAnswer(learnerId: string, input: { itemId: string; answer: string }): Promise<SubmitAnswerOutcome>;
	/** Resultado guardado del bloque 1 (lo leerá H-108: banda inicial PHaVE, rango de vocabulario). */
	getPlacementResult(learnerId: string): Promise<StoredPlacementResult | null>;
	/** H-107: vista de la etapa 1 (ítem pendiente) o estado que redirige. */
	getStage1View(learnerId: string): Promise<Stage1ViewOutcome>;
	/** H-107: registra una respuesta; la última completa el bloque 1 y calcula estimaciones. */
	submitStage1Answer(
		learnerId: string,
		input: { itemId: string; answer: string }
	): Promise<SubmitStage1Outcome>;
	/** H-108: estimaciones vigentes para planning y PlacementResult (null si bloque 1 incompleto). */
	getPlanningEstimates(learnerId: string): Promise<PlanningEstimates | null>;
	/** #190 (reset de progreso): borra sesiones, estimaciones y observaciones del aprendiz. */
	deleteLearnerData(learnerId: string): Promise<AssessmentLearnerDeletion>;
}

const BLOCK_ONE = 1 as const;
const VOCAB_SCORE_VERSION_SEED = 'vocab-v1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasOwn(record: Record<string, unknown>, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key);
}

function shuffleSeed(learnerId: string, releaseId: string, version: string): string {
	return `${learnerId}:${releaseId}:${version}:${VOCAB_SCORE_VERSION_SEED}`;
}

/** Copia profunda suficiente del resultado guardado (solo mapas planos). */
function cloneResult(result: StoredPlacementResult): StoredPlacementResult {
	return {
		...result,
		wordAnswers: { ...result.wordAnswers },
		phaveAnswers: { ...result.phaveAnswers },
		...(result.vocabulary ? { vocabulary: result.vocabulary } : {}),
		...(result.phave ? { phave: result.phave } : {})
	};
}

/** Valida la forma mínima del JSONB y normaliza los mapas de respuestas. */
function readStoredResult(raw: StoredPlacementResult | null): StoredPlacementResult {
	if (!raw) return createEmptyPlacementResult();
	if (raw.version !== 1 || raw.scoringVersion !== PLACEMENT_SCORING_VERSION) {
		throw new Error('unsupported placement result version');
	}
	return {
		...raw,
		wordAnswers: raw.wordAnswers && typeof raw.wordAnswers === 'object' ? { ...raw.wordAnswers } : {},
		phaveAnswers: raw.phaveAnswers && typeof raw.phaveAnswers === 'object' ? { ...raw.phaveAnswers } : {}
	};
}

function scoringItems(phave: PlacementPhaveContent): PhaveScoringItem[] {
	return phave.items.map((item) => ({ id: item.id, band: item.band, correctIndex: item.answer }));
}

function vocabularyFromAnswers(
	vocab: PlacementVocabularyContent,
	wordAnswers: Record<string, boolean>
) {
	const knownWords = Object.entries(wordAnswers)
		.filter(([, known]) => known === true)
		.map(([word]) => word);
	return scoreVocabulary(vocab.test, knownWords);
}

/** Respuestas de etapa 1 guardadas (vacío si aún no hay ninguna). */
function stage1AnswersOf(result: StoredPlacementResult): Record<string, Stage1AnswerRecord> {
	return result.stage1?.answers ? { ...result.stage1.answers } : {};
}

function stage1PassageText(content: PlacementStage1Content, item: PlacementStage1Item): string | null {
	if (!item.passageId) return null;
	const passage = content.passages[item.passageId];
	if (!passage) return null;
	return passage.title ? `${passage.title}\n\n${passage.text}` : passage.text;
}

/** Vista de un ítem de etapa 1: nunca incluye answer/answer_text/explanation. */
function toStage1ItemView(content: PlacementStage1Content, item: PlacementStage1Item): Stage1ItemView {
	const isChoice = Array.isArray(item.options);
	return {
		id: item.id,
		part: item.part,
		kind: isChoice ? 'choice' : 'open',
		prompt: item.prompt,
		passage: stage1PassageText(content, item),
		options: isChoice ? [...item.options!] : null,
		instructions: item.part === 4 ? content.part4Instructions : null
	};
}

function hasStage1Prerequisites(result: StoredPlacementResult): boolean {
	return Boolean(result.vocabulary && result.phave);
}

export function createAssessmentService(deps: AssessmentServiceDeps): AssessmentService {
	const { repository, content, contentDirectory, learner, clock, ids } = deps;
	const log = deps.log ?? (() => {});

	async function releaseId(): Promise<string> {
		// Lee la release vigente; si aún no hay fila, la crea con el helper idempotente
		// de content (nunca se inserta a mano desde assessment).
		const current = await contentDirectory.currentReleaseId();
		if (current) return current;
		return contentDirectory.ensureReleaseId();
	}

	async function loadContent(): Promise<{
		vocab: PlacementVocabularyContent;
		phave: PlacementPhaveContent;
		releaseId: string;
	}> {
		const [vocab, phave, resolvedReleaseId] = await Promise.all([
			content.loadVocabulary(),
			content.loadPhave(),
			releaseId()
		]);
		return { vocab, phave, releaseId: resolvedReleaseId };
	}

	/**
	 * Resuelve las acepciones reconocidas y las siembra vía learner.
	 * Devuelve false si alguna acepción no está importada en content (sin
	 * sembrar nada a medias: learner es transaccional y aquí se valida antes).
	 */
	async function seedRecognizedSenses(
		learnerId: string,
		phave: PlacementPhaveContent,
		recognizedIds: readonly string[],
		now: Date
	): Promise<boolean> {
		const recognized = phave.items.filter((item) => recognizedIds.includes(item.id));
		if (recognized.length === 0) return true;
		const refs = recognized.map((item) => ({ rank: item.rank, sense: item.sense }));
		const resolved = await contentDirectory.resolvePhaveSenseIds(refs);
		const senseIds: string[] = [];
		for (const senseId of resolved) {
			if (!senseId) {
				// Sin detalle del ítem: solo un aviso de configuración.
				log('[assessment] hay acepciones PHaVE reconocidas sin importar en content');
				return false;
			}
			senseIds.push(senseId);
		}
		await learner.seedRecognized(learnerId, senseIds, now);
		return true;
	}

	/**
	 * Completa el resumen PHaVE (siembra incluida) cuando ya están las 20
	 * respuestas. Devuelve null si falta alguna acepción en content.
	 */
	async function buildPhaveSummary(
		learnerId: string,
		phave: PlacementPhaveContent,
		phaveAnswers: Record<string, number>,
		now: Date,
		options: { seed: boolean }
	): Promise<StoredPhaveResult | null> {
		const score = scorePhave(scoringItems(phave), phaveAnswers);
		if (options.seed) {
			const ok = await seedRecognizedSenses(learnerId, phave, score.recognizedIds, now);
			if (!ok) return null;
		}
		return {
			initialBand: score.initialBand,
			bands: score.bands,
			recognizedCount: score.correctCount,
			recognizedItemIds: score.recognizedIds
		};
	}

	/**
	 * Persiste el siguiente resultado. Si la fila no existe la crea (primer
	 * `?/answer` válido); si existe, hace compare-and-swap. `null` ⇒ otra
	 * petición ganó la carrera (`stale_item`).
	 */
	async function persistResult(
		learnerId: string,
		session: PlacementSessionRecord | null,
		next: StoredPlacementResult,
		contentReleaseId: string
	): Promise<SubmitAnswerOutcome> {
		if (!session) {
			const created = await repository.createBlockIfAbsent({
				id: ids.next(),
				learnerId,
				block: BLOCK_ONE,
				contentReleaseId,
				startedAt: clock.now(),
				result: next
			});
			return created ? { status: 'ok' } : { status: 'error', error: 'stale_item' };
		}
		const updated = await repository.updateResult({
			learnerId,
			block: BLOCK_ONE,
			expected: session.result,
			next
		});
		return updated ? { status: 'ok' } : { status: 'error', error: 'stale_item' };
	}

	async function getPlacementState(learnerId: string): Promise<PlacementState> {
		const [profileComplete, sessions] = await Promise.all([
			learner.isProfileComplete(learnerId),
			repository.listForLearner(learnerId)
		]);
		const byBlock = new Map(sessions.map((session) => [session.block, session] as const));
		const block1 = byBlock.get(1) ?? null;
		const result1 = block1?.result ?? null;
		const vocabularyDone = Boolean(result1?.vocabulary);
		const phaveDone = Boolean(result1?.phave);
		const block1Completed = block1?.status === 'completed';
		const stage1Done = block1Completed || isStage1Complete(result1?.stage1);
		const anyResult = vocabularyDone || phaveDone || stage1Done;

		const blocks: PlacementBlockState[] = PLACEMENT_BLOCKS.map(({ block, durationMinutes }) => {
			const session = byBlock.get(block);
			// El bloque 1 está en curso desde que hay perfil completo o algún resultado,
			// aunque todavía no exista fila (la fila nace en el primer `?/answer`).
			const status =
				session?.status ??
				(block === 1 && (profileComplete || anyResult) ? 'in_progress' : 'not_started');
			return {
				block,
				status,
				durationMinutes,
				startedAt: session ? session.startedAt.toISOString() : null,
				completedAt: session?.completedAt ? session.completedAt.toISOString() : null,
				stage2Route: session?.stage2Route ?? null
			};
		});
		const allBlocksCompleted = blocks.every((block) => block.status === 'completed');

		return {
			status: computeOverallStatus({
				hasSession: sessions.length > 0,
				profileComplete,
				anyResult,
				allBlocksCompleted
			}),
			currentBlock: currentBlockOf(blocks),
			completedBlocks: blocks.filter((block) => block.status === 'completed').length,
			nextStep: computeNextStep({
				profileComplete,
				vocabularyDone,
				phaveDone,
				stage1Done,
				block1Completed
			}),
			blocks,
			steps: {
				profile: profileComplete ? 'done' : 'pending',
				vocabulary: vocabularyDone ? 'done' : 'pending',
				phave: phaveDone ? 'done' : 'pending',
				stage1: stage1Done ? 'done' : 'pending'
			}
		};
	}

	async function getVocabView(learnerId: string): Promise<VocabViewOutcome> {
		const profileComplete = await learner.isProfileComplete(learnerId);
		if (!profileComplete) return { status: 'profile_incomplete' };

		let loaded: Awaited<ReturnType<typeof loadContent>>;
		let session: PlacementSessionRecord | null;
		try {
			[loaded, session] = await Promise.all([loadContent(), repository.findBlock(learnerId, BLOCK_ONE)]);
		} catch {
			log('[assessment] no se pudo cargar la evaluación de vocabulario');
			throw new Error('placement vocabulary unavailable');
		}
		const { vocab, phave, releaseId: currentReleaseId } = loaded;
		const stored = readStoredResult(session?.result ?? null);
		const wordsOrder = seededShuffle(vocab.allWords, shuffleSeed(learnerId, currentReleaseId, vocab.version));

		const answeredWords = wordsOrder.filter((word) => hasOwn(stored.wordAnswers, word));
		if (answeredWords.length < wordsOrder.length) {
			const nextWord = wordsOrder.find((word) => !hasOwn(stored.wordAnswers, word));
			if (!nextWord) throw new Error('placement vocabulary state is inconsistent');
			return {
				status: 'ok',
				view: {
					phase: 'words',
					progress: { current: answeredWords.length + 1, total: wordsOrder.length },
					item: { kind: 'word', id: nextWord, word: nextWord }
				}
			};
		}

		const answeredPhrases = phave.items.filter((item) => hasOwn(stored.phaveAnswers, item.id));
		if (answeredPhrases.length < phave.items.length) {
			const nextPhrase = phave.items.find((item) => !hasOwn(stored.phaveAnswers, item.id));
			if (!nextPhrase) throw new Error('placement PHaVE state is inconsistent');
			return {
				status: 'ok',
				view: {
					phase: 'phrases',
					progress: { current: answeredPhrases.length + 1, total: phave.items.length },
					item: {
						kind: 'phrasal',
						id: nextPhrase.id,
						verb: nextPhrase.verb,
						displayVerb: nextPhrase.displayVerb,
						context: nextPhrase.context,
						options: [...nextPhrase.options]
					}
				}
			};
		}

		// Resultado final: se lee lo guardado; si faltara un resumen (no debería),
		// se calcula en memoria sin sembrar ni escribir (la vista no muta).
		const vocabulary = stored.vocabulary ?? vocabularyFromAnswers(vocab, stored.wordAnswers);
		const phaveResult =
			stored.phave ??
			(await buildPhaveSummary(learnerId, phave, stored.phaveAnswers, clock.now(), { seed: false }));
		if (!phaveResult) throw new Error('placement PHaVE result is inconsistent');

		return {
			status: 'ok',
			view: {
				phase: 'result',
				result: {
					range: { min: vocabulary.range.lo, max: vocabulary.range.hi },
					reliable: !vocabulary.unreliable,
					phaveBand: phaveResult.initialBand
				}
			}
		};
	}

	async function submitAnswer(
		learnerId: string,
		input: { itemId: string; answer: string }
	): Promise<SubmitAnswerOutcome> {
		try {
			const profileComplete = await learner.isProfileComplete(learnerId);
			if (!profileComplete) return { status: 'profile_incomplete' };

			const [{ vocab, phave, releaseId: currentReleaseId }, session] = await Promise.all([
				loadContent(),
				repository.findBlock(learnerId, BLOCK_ONE)
			]);
			const current = readStoredResult(session?.result ?? null);
			const wordsOrder = seededShuffle(vocab.allWords, shuffleSeed(learnerId, currentReleaseId, vocab.version));
			const pendingWord = wordsOrder.find((word) => !hasOwn(current.wordAnswers, word)) ?? null;
			const pendingPhrase = phave.items.find((item) => !hasOwn(current.phaveAnswers, item.id)) ?? null;
			const now = clock.now();

			// Ya completado: idempotente. Si por alguna causa faltara un resumen, se
			// completa (y se siembra si falta PHaVE) antes de devolver ok.
			if (!pendingWord && !pendingPhrase) {
				if (current.vocabulary && current.phave) return { status: 'ok' };
				const next = cloneResult(current);
				if (!next.vocabulary) next.vocabulary = vocabularyFromAnswers(vocab, current.wordAnswers);
				if (!next.phave) {
					const summary = await buildPhaveSummary(learnerId, phave, current.phaveAnswers, now, {
						seed: true
					});
					if (!summary) return { status: 'error', error: 'unknown' };
					next.phave = summary;
				}
				return persistResult(learnerId, session, next, currentReleaseId);
			}

			if (pendingWord) {
				if (input.itemId !== pendingWord) return { status: 'error', error: 'stale_item' };
				if (input.answer !== 'yes' && input.answer !== 'no') {
					return { status: 'error', error: 'invalid_answer' };
				}
				const next = cloneResult(current);
				next.wordAnswers[pendingWord] = input.answer === 'yes';
				const allWordsAnswered = wordsOrder.every((word) => hasOwn(next.wordAnswers, word));
				if (allWordsAnswered) {
					next.vocabulary = vocabularyFromAnswers(vocab, next.wordAnswers);
				}
				return persistResult(learnerId, session, next, currentReleaseId);
			}

			// Fase PHaVE: se exige el ítem pendiente y una opción 0..3.
			if (!pendingPhrase || input.itemId !== pendingPhrase.id) {
				return { status: 'error', error: 'stale_item' };
			}
			if (!/^[0-3]$/.test(input.answer)) return { status: 'error', error: 'invalid_answer' };

			const next = cloneResult(current);
			next.phaveAnswers[pendingPhrase.id] = Number(input.answer);
			const allPhrasesAnswered = phave.items.every((item) => hasOwn(next.phaveAnswers, item.id));
			if (allPhrasesAnswered) {
				// Primero se resuelven y siembran las reconocidas; si falla, no se guarda
				// la última respuesta y la UI puede reintentar (siembra idempotente).
				const summary = await buildPhaveSummary(learnerId, phave, next.phaveAnswers, now, {
					seed: true
				});
				if (!summary) return { status: 'error', error: 'unknown' };
				next.phave = summary;
			}
			return persistResult(learnerId, session, next, currentReleaseId);
		} catch {
			// Sin detalles en el log (podrían incluir SQL o contenido).
			log('[assessment] no se pudo registrar la respuesta de la evaluación inicial');
			return { status: 'error', error: 'unknown' };
		}
	}

	async function loadStage1Context(learnerId: string): Promise<{
		profileComplete: boolean;
		session: PlacementSessionRecord | null;
		content: PlacementStage1Content;
		result: StoredPlacementResult;
	}> {
		const [profileComplete, session, stage1Content] = await Promise.all([
			learner.isProfileComplete(learnerId),
			repository.findBlock(learnerId, BLOCK_ONE),
			content.loadStage1()
		]);
		return {
			profileComplete,
			session,
			content: stage1Content,
			result: readStoredResult(session?.result ?? null)
		};
	}

	async function getStage1View(learnerId: string): Promise<Stage1ViewOutcome> {
		const ctx = await loadStage1Context(learnerId);
		if (!ctx.profileComplete) return { status: 'profile_incomplete' };
		if (!ctx.session || !hasStage1Prerequisites(ctx.result)) {
			return { status: 'prerequisites_incomplete' };
		}
		if (ctx.session.status === 'completed' || isStage1Complete(ctx.result.stage1)) {
			return { status: 'completed' };
		}

		const answers = stage1AnswersOf(ctx.result);
		const answered = ctx.content.items.filter((item) => hasOwn(answers, item.id)).length;
		const pending = ctx.content.items.find((item) => !hasOwn(answers, item.id));
		if (!pending) return { status: 'completed' };

		return {
			status: 'ok',
			view: {
				progress: { current: answered + 1, total: ctx.content.items.length },
				item: toStage1ItemView(ctx.content, pending)
			}
		};
	}

	async function submitStage1Answer(
		learnerId: string,
		input: { itemId: string; answer: string }
	): Promise<SubmitStage1Outcome> {
		try {
			const ctx = await loadStage1Context(learnerId);
			if (!ctx.profileComplete) return { status: 'profile_incomplete' };
			if (!ctx.session || !hasStage1Prerequisites(ctx.result)) {
				return { status: 'prerequisites_incomplete' };
			}
			if (ctx.session.status === 'completed' || isStage1Complete(ctx.result.stage1)) {
				return { status: 'already_completed' };
			}

			const answers = stage1AnswersOf(ctx.result);
			const pending = ctx.content.items.find((item) => !hasOwn(answers, item.id));
			if (!pending) return { status: 'error', error: 'unknown' };
			if (input.itemId !== pending.id) return { status: 'error', error: 'stale_item' };
			if (!isValidStage1AnswerFormat(pending, input.answer)) {
				return { status: 'error', error: 'invalid_answer' };
			}

			const now = clock.now();
			const nextAnswers: Record<string, Stage1AnswerRecord> = {
				...answers,
				[pending.id]: {
					// Se guarda la respuesta cruda; la calificación usa la normalización.
					answer: input.answer,
					correct: isStage1AnswerCorrect(pending, input.answer),
					examPart: pending.examPart,
					subskill: pending.subskill
				}
			};
			const next = cloneResult(ctx.result);
			next.stage1 = { answers: nextAnswers };

			const isLast = ctx.content.items.every((item) => hasOwn(nextAnswers, item.id));
			if (!isLast) {
				const updated = await repository.updateResult({
					learnerId,
					block: BLOCK_ONE,
					expected: ctx.session.result,
					next
				});
				return updated
					? { status: 'ok', completed: false }
					: { status: 'error', error: 'stale_item' };
			}

			// Última respuesta: calificar etapa 1 y completar bloque 1 + estimaciones
			// (placement_sessions, score_observations y estimates en una transacción).
			const rawAnswers: Record<string, string> = {};
			for (const item of ctx.content.items) {
				rawAnswers[item.id] = nextAnswers[item.id]?.answer ?? '';
			}
			const grade = gradeStage1(ctx.content.items, rawAnswers, ctx.content.routingThreshold);
			if (!grade.completed || grade.route === null) {
				return { status: 'error', error: 'unknown' };
			}
			const selfAssessment = await learner.getSelfAssessment(learnerId);
			if (!selfAssessment) return { status: 'error', error: 'unknown' };

			const stage1Stored: StoredStage1Result = {
				answers: nextAnswers,
				correct: grade.correct,
				total: grade.total,
				route: grade.route,
				sections: {
					reading: { ...grade.sections.reading },
					use_of_english: { ...grade.sections.use_of_english }
				},
				completedAt: now.toISOString()
			};
			next.stage1 = stage1Stored;

			const estimates = computePlacementEstimates({
				priors: selfAssessment.priors,
				stage1Sections: grade.sections,
				stage1CompletedAt: now
			});

			const observations: NewScoreObservation[] = [];
			for (const skill of ESTIMATE_SKILLS) {
				const prior = selfAssessment.priors[skill];
				observations.push({
					id: ids.next(),
					learnerId,
					skill,
					// Se guarda como historia; el filtro parte del prior y no la vuelve a aplicar.
					source: 'self_assessment',
					refId: null,
					raw: null,
					rawMax: null,
					scaleScore: prior.score,
					belowScale: false,
					sd: prior.sigma,
					conversionVersion: ESTIMATE_CONVERSION_VERSION,
					supersededBy: null,
					occurredAt: selfAssessment.completedAt,
					recordedAt: now
				});
			}
			for (const skill of ['reading', 'use_of_english'] as const) {
				const section = grade.sections[skill];
				observations.push({
					id: ids.next(),
					learnerId,
					skill,
					source: 'placement',
					refId: ctx.session.id,
					raw: section.marksEarned,
					rawMax: section.marksPossible,
					scaleScore: stage1ScaleScore(section),
					belowScale: false,
					sd: PLACEMENT_STAGE1_SIGMA,
					conversionVersion: ESTIMATE_CONVERSION_VERSION,
					supersededBy: null,
					occurredAt: now,
					recordedAt: now
				});
			}

			const estimateRows: NewEstimate[] = ESTIMATE_SKILLS.map((skill) => ({
				id: ids.next(),
				learnerId,
				skill,
				mean: estimates[skill].mean,
				lo: estimates[skill].lo,
				hi: estimates[skill].hi,
				sd: estimates[skill].sd,
				provisional: estimates[skill].provisional,
				source: estimates[skill].source,
				modelVersion: estimates[skill].modelVersion,
				evidenceCount: estimates[skill].evidenceCount,
				computedAt: now,
				conversionVersion: estimates[skill].conversionVersion
			}));

			const updated = await repository.completeBlockWithEstimates({
				learnerId,
				block: BLOCK_ONE,
				expected: ctx.session.result,
				next,
				stage2Route: grade.route,
				completedAt: now,
				observations,
				estimates: estimateRows
			});
			return updated
				? { status: 'ok', completed: true }
				: { status: 'error', error: 'stale_item' };
		} catch {
			log('[assessment] no se pudo registrar la respuesta de la etapa 1');
			return { status: 'error', error: 'unknown' };
		}
	}

	async function getPlanningEstimates(learnerId: string): Promise<PlanningEstimates | null> {
		const session = await repository.findBlock(learnerId, BLOCK_ONE);
		if (!session || session.status !== 'completed') return null;
		const rows = await repository.findLatestEstimates(learnerId);
		const bySkill = new Map<EstimateSkill, EstimateRecord>();
		for (const row of rows) {
			if (!bySkill.has(row.skill)) bySkill.set(row.skill, row);
		}
		const result = {} as PlanningEstimates;
		for (const skill of ESTIMATE_SKILLS) {
			const row = bySkill.get(skill);
			if (!row) return null;
			result[skill] = {
				mean: row.mean,
				lo: row.lo,
				hi: row.hi,
				sd: row.sd,
				provisional: row.provisional,
				source: row.source,
				modelVersion: row.modelVersion,
				conversionVersion: row.conversionVersion,
				evidenceCount: row.evidenceCount,
				computedAt: row.computedAt.toISOString()
			};
		}
		return result;
	}

	async function getPlacementResult(learnerId: string): Promise<StoredPlacementResult | null> {
		const session = await repository.findBlock(learnerId, BLOCK_ONE);
		return session?.result ?? null;
	}

	/**
	 * #190 (reset de progreso): borra sesiones de evaluación inicial,
	 * estimaciones y observaciones del aprendiz en una transacción. No es un
	 * caso de uso HTTP directo: lo llama el orquestador `learner-reset` tras
	 * comprobar flag, rol y propiedad. Idempotente.
	 */
	async function deleteLearnerData(learnerId: string): Promise<AssessmentLearnerDeletion> {
		if (typeof learnerId !== 'string' || !UUID_PATTERN.test(learnerId)) {
			throw new Error('assessment: learnerId no válido para el reset de progreso');
		}
		return repository.deleteAllForLearner(learnerId);
	}

	return {
		getPlacementState,
		getVocabView,
		submitAnswer,
		getPlacementResult,
		getStage1View,
		submitStage1Answer,
		getPlanningEstimates,
		deleteLearnerData
	};
}
