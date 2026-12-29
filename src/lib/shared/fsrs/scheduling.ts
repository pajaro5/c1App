/**
 * Programación FSRS compartida cliente/servidor (srs.md §4.1, ADR-022).
 *
 * - Librería: `ts-fsrs` 6.x, fijada a **FSRS-6** (`version: 'FSRS-6'`). Ojo:
 *   ts-fsrs 6.0.1 usa FSRS-7 si no se indica versión; aquí SIEMPRE se fija
 *   FSRS-6 para respetar `fsrs-params-v1` (pesos por defecto de FSRS-6).
 * - `request_retention` 0,9 · `maximum_interval` 180 días ·
 *   `enable_short_term` false · `enable_fuzz` verdadero en la app y falso en
 *   tests (srs.md §4.1). Cambiar de versión de params obliga a revisar
 *   `params_version` en los ReviewLog (H-201) y los snapshots de tests.
 *
 * Las tarjetas se guardan en JSONB con las fechas en ISO 8601 (`dueAt`,
 * `lastReviewAt`); `serializeCard`/`deserializeCard` hacen la conversión.
 */
import { DefaultScheduler, Rating, type DefaultSchedulerCard } from 'ts-fsrs';

export const FSRS_MODEL = 'FSRS-6' as const;
export const FSRS_PARAMS_VERSION = 'fsrs-params-v1' as const;
/** Versión exacta de `ts-fsrs` (fijada en pnpm-lock); se guarda en ReviewLog (H-201). */
export const FSRS_LIB_VERSION = '6.0.1' as const;

export const FSRS_REQUEST_RETENTION = 0.9;
export const FSRS_MAXIMUM_INTERVAL_DAYS = 180;

export const FSRS_GRADES = ['again', 'hard', 'good', 'easy'] as const;
export type FsrsGrade = (typeof FSRS_GRADES)[number];

export type FsrsCard = DefaultSchedulerCard<'FSRS-6'>;
/** Tarjeta tal como se guarda en JSONB: fechas ISO 8601. */
export type StoredFsrsCard = Omit<FsrsCard, 'dueAt' | 'lastReviewAt'> & {
	dueAt: string;
	lastReviewAt: string | null;
};

export interface FsrsOptions {
	/** Verdadero en la app (reparte carga); falso en tests para ser deterministas. */
	enableFuzz?: boolean;
}

const RATING_BY_GRADE = {
	again: Rating.Again,
	hard: Rating.Hard,
	good: Rating.Good,
	easy: Rating.Easy
} as const;

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler<'FSRS-6'>>>;

const schedulers = new Map<boolean, Promise<Scheduler>>();

function schedulerFor(enableFuzz: boolean): Promise<Scheduler> {
	const cached = schedulers.get(enableFuzz);
	if (cached) return cached;
	const created = DefaultScheduler<'FSRS-6'>({
		version: FSRS_MODEL,
		desiredRetention: FSRS_REQUEST_RETENTION,
		maximumInterval: FSRS_MAXIMUM_INTERVAL_DAYS,
		enableShortTerm: false,
		enableFuzz
	});
	schedulers.set(enableFuzz, created);
	return created;
}

function iso(value: Date): string {
	return value.toISOString();
}

export function serializeCard(card: FsrsCard): StoredFsrsCard {
	return {
		...card,
		dueAt: iso(card.dueAt),
		lastReviewAt: card.lastReviewAt ? iso(card.lastReviewAt) : null
	};
}

export function deserializeCard(stored: StoredFsrsCard): FsrsCard {
	return {
		...stored,
		dueAt: new Date(stored.dueAt),
		lastReviewAt: stored.lastReviewAt ? new Date(stored.lastReviewAt) : null
	};
}

/** Tarjeta nueva (estado New) que vence en `now`. `cardId` opcional y determinista para tests. */
/** H-614 · ajuste de dificultad inicial por aprendibilidad (srs.md §4.2; RN-55). */
export const FSRS_LEARNABILITY_DELTA = {
	directional: 0,
	aspectual: 0.5,
	idiomatic: 1
} as const;

/**
 * Ajusta la dificultad de una tarjeta inicial/recién sembrada: directional sin
 * cambio, aspectual +0.5, idiomatic +1.0, tope 10. Null/ausente no toca la
 * tarjeta. Solo se usa al crear/sembrar la tarjeta (las existentes no se
 * reescriben al cambiar la aprendibilidad; H-614).
 */
export function applyLearnabilityDifficulty(
	card: StoredFsrsCard,
	learnability: 'directional' | 'aspectual' | 'idiomatic' | null | undefined
): StoredFsrsCard {
	if (!learnability) return card;
	const delta = FSRS_LEARNABILITY_DELTA[learnability];
	if (delta === 0) return card;
	return { ...card, difficulty: Math.min(10, card.difficulty + delta) };
}

export async function newFsrsCard(
	now: Date,
	options: FsrsOptions & { cardId?: string } = {}
): Promise<StoredFsrsCard> {
	const scheduler = await schedulerFor(options.enableFuzz ?? true);
	const card = scheduler.newCard({ now, ...(options.cardId ? { cardId: options.cardId } : {}) });
	return serializeCard(card);
}

/** Revisa una tarjeta guardada con una nota FSRS y devuelve la tarjeta nueva (sin mutar la entrada). */
export async function reviewFsrsCard(
	stored: StoredFsrsCard,
	grade: FsrsGrade,
	now: Date,
	options: FsrsOptions = {}
): Promise<StoredFsrsCard> {
	const scheduler = await schedulerFor(options.enableFuzz ?? true);
	const result = scheduler.review({
		card: deserializeCard(stored),
		grade: RATING_BY_GRADE[grade],
		now
	});
	return serializeCard(result.card);
}

/** Variante que además devuelve el `revlog` (para H-201, que debe guardar ReviewLog). */
export async function reviewFsrsCardWithLog(
	stored: StoredFsrsCard,
	grade: FsrsGrade,
	now: Date,
	options: FsrsOptions = {}
): Promise<{ card: StoredFsrsCard; revlog: unknown }> {
	const scheduler = await schedulerFor(options.enableFuzz ?? true);
	const result = scheduler.review({
		card: deserializeCard(stored),
		grade: RATING_BY_GRADE[grade],
		now
	});
	return { card: serializeCard(result.card), revlog: result.revlog };
}

/**
 * Retrievability de una tarjeta en `now` (0–1; H-202 ordena el repaso por
 * menor retrievability primero). Tarjeta nueva (state 0 / sin repasos) → 0
 * (es la que menos se recuerda). Usa la curva de olvido de FSRS-6 del
 * scheduler (`model.forgettingCurve`), con `elapsedDays` desde `lastReviewAt`.
 */
export async function cardRetrievability(
	stored: StoredFsrsCard,
	now: Date,
	options: FsrsOptions = {}
): Promise<number> {
	if (stored.state === 0 || stored.reps === 0 || !stored.lastReviewAt) return 0;
	const scheduler = await schedulerFor(options.enableFuzz ?? true);
	const elapsedDays = Math.max(
		0,
		(now.getTime() - new Date(stored.lastReviewAt).getTime()) / 86_400_000
	);
	const memoryState = { stability: stored.stability, difficulty: stored.difficulty };
	const value = scheduler.model.forgettingCurve(memoryState, elapsedDays);
	return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
