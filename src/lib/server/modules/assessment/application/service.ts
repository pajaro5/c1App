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
	seededShuffle,
	type PlacementBlockState,
	type PlacementState,
	type StoredPhaveResult,
	type StoredPlacementResult
} from '../domain/placement';
import { scorePhave, scoreVocabulary, type PhaveScoringItem } from '../domain/scoring';
import type {
	Clock,
	IdGenerator,
	PlacementContentDirectory,
	PlacementContentGateway,
	PlacementLearnerGateway,
	PlacementPhaveContent,
	PlacementSessionRecord,
	PlacementSessionRepository,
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
	verb: string;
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
}

const BLOCK_ONE = 1 as const;
const VOCAB_SCORE_VERSION_SEED = 'vocab-v1';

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
		const anyResult = vocabularyDone || phaveDone;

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
				completedAt: session?.completedAt ? session.completedAt.toISOString() : null
			};
		});

		return {
			status: computeOverallStatus({
				hasSession: sessions.length > 0,
				profileComplete,
				anyResult,
				block1Completed
			}),
			currentBlock: currentBlockOf(blocks),
			completedBlocks: blocks.filter((block) => block.status === 'completed').length,
			nextStep: computeNextStep({
				profileComplete,
				vocabularyDone,
				phaveDone,
				block1Completed
			}),
			blocks,
			steps: {
				profile: profileComplete ? 'done' : 'pending',
				vocabulary: vocabularyDone ? 'done' : 'pending',
				phave: phaveDone ? 'done' : 'pending'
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

	async function getPlacementResult(learnerId: string): Promise<StoredPlacementResult | null> {
		const session = await repository.findBlock(learnerId, BLOCK_ONE);
		return session?.result ?? null;
	}

	return { getPlacementState, getVocabView, submitAnswer, getPlacementResult };
}
