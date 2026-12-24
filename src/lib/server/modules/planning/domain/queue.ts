/**
 * Cola diaria (H-202; srs.md §5.1–§5.3, §5.5, RN-01, RN-64, RN-26). Dominio
 * puro y determinista: mismas entradas → misma cola.
 *
 * - **Repaso**: vencidos (tarjeta con `dueAt` hasta el final del día local) en
 *   orden de menor retrievability, luego el más antiguo (createdAt) y luego id.
 *   Se llenan hasta el 45 % de T en minutos (presupuesto de repaso); lo que no
 *   cabe queda para mañana. Un `pending_evaluation` excluye el ítem.
 * - **Nuevos**: solo si caben TODOS los vencidos del día. Tope RN-01 (10) y
 *   PHaVE máximo `min(ritmo, mitad de los nuevos)`; de la banda activa en orden
 *   rank y sense; RN-64: dos acepciones del mismo verbo no entran el mismo día.
 *   Se siembran en `captured` (sin tarjetas): el primer encuentro es H-207 y
 *   H-204 no los convierte en turnos hasta entonces; aquí se listan como
 *   `newItems` para H-207/analytics y para que la siembra sea reproducible.
 * - **Banda activa**: empieza en la banda inicial de la evaluación (H-106) y
 *   avanza mientras el 80 % de las acepciones de la banda estén en `recognized`
 *   o más (`ceil(size * 0.8)`).
 *
 * En R1 solo hay nuevos del núcleo PHaVE (C-07/otras fuentes llegarán después).
 */
/**
 * Estado de dominio del ítem (copia local; el dominio no importa ports ni
 * otros dominios, H-002). Mismos literales que `QueueMasteryState` del puerto.
 */
export type QueueMasteryState =
	| 'captured'
	| 'noticed'
	| 'recognized'
	| 'produced_cued'
	| 'produced_free'
	| 'transferred';

export const QUEUE_REVIEW_SHARE = 0.45;
export const QUEUE_MAX_NEW_ITEMS = 10; // RN-01
export const QUEUE_NEW_TURN_SECONDS = 60;
export const QUEUE_REVIEW_TURN_SECONDS = {
	recognition: 15,
	cued_recall: 25,
	production: 40
} as const;
export const PHAVE_BAND_COUNT = 6;
export const PHAVE_BAND_ADVANCE_RATIO = 0.8;

export type QueueFamily = 'recognition' | 'cued_recall' | 'production';
export type QueueTrack = 'receptive' | 'productive';

export interface QueueCatalogSense {
	senseId: string;
	lexicalItemId: string;
	verb: string;
	displayVerb: string;
	lemma: string;
	rank: number;
	sense: number;
	band: number;
}

export interface QueueItemInput {
	id: string;
	senseId: string | null;
	masteryState: QueueMasteryState;
	receptiveDue: boolean;
	productiveDue: boolean;
	createdAt: string;
	origin: string;
	/** Retrievability (0–1) de la pista que toca practicar; la calcula el servicio. */
	retrievability: number;
}

export interface DailyQueueInput {
	localDay: string;
	targetMinutes: number;
	newItemsPerDay: number;
	corePacePerDay: number;
	items: readonly QueueItemInput[];
	pendingEvaluationItemIds: readonly string[];
	catalog: readonly QueueCatalogSense[];
	/** Banda inicial de PHaVE (H-106); por defecto 1. */
	startBand: number;
	/** Ids de LearnerItem `origin=core` en `captured` creados hoy (ya sembrados). */
	seededTodayItemIds: readonly string[];
}

export interface QueueReviewTurn {
	kind: 'review';
	learnerItemId: string;
	senseId: string | null;
	lexicalItemId: string | null;
	lemma: string | null;
	displayVerb: string | null;
	masteryState: QueueMasteryState;
	track: QueueTrack;
	family: QueueFamily;
	/** §3.3: si vencen ambas y el estado es recognized+, la receptiva se revisa con tope good. */
	alsoReviewReceptive: boolean;
	dueTracks: QueueTrack[];
	retrievability: number;
	estimatedSeconds: number;
}

export interface QueueNewItem {
	kind: 'new';
	senseId: string;
	lexicalItemId: string;
	verb: string;
	lemma: string;
	displayVerb: string;
	rank: number;
	sense: number;
	band: number;
	estimatedSeconds: number;
	/** true = la siembra la hace esta generación (aún no existe LearnerItem). */
	newlySeeded: boolean;
	/** Id del LearnerItem si ya estaba sembrado hoy (captured). */
	learnerItemId: string | null;
}

export interface DailyQueue {
	localDay: string;
	targetMinutes: number;
	reviewBudgetSeconds: number;
	reviewSeconds: number;
	/** Banda activa calculada (puede haber avanzado respecto a `bandStart`). */
	activeBand: number;
	bandStart: number;
	bandAdjusted: boolean;
	review: QueueReviewTurn[];
	newItems: QueueNewItem[];
	deferredReviewCount: number;
	/** true si caben todos los vencidos (condición para nuevos). */
	newAllowed: boolean;
	counts: { review: number; new: number; deferred: number };
}

export function reviewBudgetSeconds(targetMinutes: number): number {
	return Math.max(0, Math.round(QUEUE_REVIEW_SHARE * targetMinutes * 60));
}

const RECOGNIZED_OR_MORE: readonly QueueMasteryState[] = [
	'recognized',
	'produced_cued',
	'produced_free',
	'transferred'
];

function clampBand(band: number): number {
	if (!Number.isFinite(band)) return 1;
	return Math.min(PHAVE_BAND_COUNT, Math.max(1, Math.round(band)));
}

/**
 * Banda activa: desde `startBand`, avanza mientras el 80 % de las acepciones de
 * la banda estén en `recognized` o más. `ceil(size * 0.8)` (p. ej. 39 → 32).
 */
export function computeActiveBand(input: {
	items: readonly QueueItemInput[];
	catalog: readonly QueueCatalogSense[];
	startBand: number;
}): number {
	let band = clampBand(input.startBand);
	const bySense = new Map<string, QueueItemInput>();
	for (const item of input.items) {
		if (item.senseId) bySense.set(item.senseId, item);
	}
	while (band < PHAVE_BAND_COUNT) {
		const bandSenses = input.catalog.filter((sense) => sense.band === band);
		if (bandSenses.length === 0) break;
		const recognized = bandSenses.filter((sense) => {
			const item = bySense.get(sense.senseId);
			return item !== undefined && RECOGNIZED_OR_MORE.includes(item.masteryState);
		}).length;
		const needed = Math.ceil(bandSenses.length * PHAVE_BAND_ADVANCE_RATIO);
		if (recognized >= needed) band += 1;
		else break;
	}
	return band;
}

/** Pista a practicar y familia estimada (srs.md §3.3; duplica la regla de learner/domain). */
export function queuePracticeTrack(
	state: QueueMasteryState,
	due: { receptive: boolean; productive: boolean }
): QueueTrack | null {
	if (state === 'captured') return null;
	if (due.receptive && due.productive) {
		return state === 'noticed' ? 'receptive' : 'productive';
	}
	if (due.productive) return 'productive';
	if (due.receptive) return 'receptive';
	return null;
}

function familyFor(state: QueueMasteryState, track: QueueTrack): QueueFamily {
	if (track === 'receptive') return 'recognition';
	if (state === 'recognized') return 'cued_recall';
	return 'production';
}

function catalogBySense(catalog: readonly QueueCatalogSense[]): Map<string, QueueCatalogSense> {
	return new Map(catalog.map((sense) => [sense.senseId, sense]));
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Construye la cola diaria (pura). No siembra: marca `newlySeeded` para el servicio. */
export function buildDailyQueue(input: DailyQueueInput): DailyQueue {
	const budget = reviewBudgetSeconds(input.targetMinutes);
	const pending = new Set(input.pendingEvaluationItemIds);
	const catalog = catalogBySense(input.catalog);
	const activeBand = computeActiveBand({
		items: input.items,
		catalog: input.catalog,
		startBand: input.startBand
	});

	// ---- Repaso (vencidos hasta el 45 % de T) ----
	const dueItems: Array<QueueReviewTurn & { createdAt: string }> = [];
	for (const item of input.items) {
		if (item.masteryState === 'captured') continue;
		if (pending.has(item.id)) continue;
		const due = { receptive: item.receptiveDue, productive: item.productiveDue };
		if (!due.receptive && !due.productive) continue;
		const track = queuePracticeTrack(item.masteryState, due);
		if (!track) continue;
		const family = familyFor(item.masteryState, track);
		const sense = item.senseId ? catalog.get(item.senseId) : undefined;
		const dueTracks: QueueTrack[] = [];
		if (due.receptive) dueTracks.push('receptive');
		if (due.productive) dueTracks.push('productive');
		dueItems.push({
			kind: 'review',
			learnerItemId: item.id,
			senseId: item.senseId,
			lexicalItemId: sense?.lexicalItemId ?? null,
			lemma: sense?.lemma ?? sense?.verb ?? null,
			displayVerb: sense?.displayVerb ?? null,
			masteryState: item.masteryState,
			track,
			family,
			alsoReviewReceptive:
				due.receptive && due.productive && item.masteryState !== 'noticed',
			dueTracks,
			retrievability: Number.isFinite(item.retrievability) ? item.retrievability : 0,
			estimatedSeconds: QUEUE_REVIEW_TURN_SECONDS[family],
			createdAt: item.createdAt
		});
	}
	dueItems.sort(
		(a, b) =>
			a.retrievability - b.retrievability ||
			compareText(a.createdAt, b.createdAt) ||
			compareText(a.learnerItemId, b.learnerItemId)
	);
	const review: QueueReviewTurn[] = [];
	let reviewSeconds = 0;
	for (const candidate of dueItems) {
		if (reviewSeconds + candidate.estimatedSeconds > budget) break;
		review.push({
			kind: 'review',
			learnerItemId: candidate.learnerItemId,
			senseId: candidate.senseId,
			lexicalItemId: candidate.lexicalItemId,
			lemma: candidate.lemma,
			displayVerb: candidate.displayVerb,
			masteryState: candidate.masteryState,
			track: candidate.track,
			family: candidate.family,
			alsoReviewReceptive: candidate.alsoReviewReceptive,
			dueTracks: candidate.dueTracks,
			retrievability: candidate.retrievability,
			estimatedSeconds: candidate.estimatedSeconds
		});
		reviewSeconds += candidate.estimatedSeconds;
	}
	const deferredReviewCount = dueItems.length - review.length;
	const newAllowed = deferredReviewCount === 0;

	// ---- Nuevos (solo si caben todos los vencidos) ----
	const newItems: QueueNewItem[] = [];
	if (newAllowed) {
		const maxNew = Math.max(0, Math.min(QUEUE_MAX_NEW_ITEMS, Math.floor(input.newItemsPerDay)));
		const coreMax = Math.max(
			0,
			Math.min(Math.floor(input.corePacePerDay), Math.floor(maxNew / 2))
		);
		const covered = new Set<string>();
		for (const item of input.items) {
			if (item.senseId) covered.add(item.senseId);
		}
		const seededToday = new Set(input.seededTodayItemIds);
		const usedVerbs = new Set<string>();
		// Acepciones ya sembradas hoy (captured, core): se listan como nuevos de hoy.
		const seededCatalog = input.catalog
			.filter((sense) => {
				const item = input.items.find(
					(candidate) => candidate.id && seededToday.has(candidate.id) && candidate.senseId === sense.senseId
				);
				return item !== undefined && item.origin === 'core' && item.masteryState === 'captured';
			})
			.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		for (const sense of seededCatalog) {
			const item = input.items.find(
				(candidate) => seededToday.has(candidate.id) && candidate.senseId === sense.senseId
			);
			usedVerbs.add(sense.lexicalItemId);
			newItems.push({
				kind: 'new',
				senseId: sense.senseId,
				lexicalItemId: sense.lexicalItemId,
				verb: sense.verb,
				lemma: sense.lemma,
				displayVerb: sense.displayVerb,
				rank: sense.rank,
				sense: sense.sense,
				band: sense.band,
				estimatedSeconds: QUEUE_NEW_TURN_SECONDS,
				newlySeeded: false,
				learnerItemId: item?.id ?? null
			});
		}
		let remaining = Math.max(0, coreMax - newItems.length);
		const candidates = input.catalog
			.filter(
				(sense) =>
					sense.band === activeBand &&
					!covered.has(sense.senseId) &&
					!usedVerbs.has(sense.lexicalItemId)
			)
			.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		for (const sense of candidates) {
			if (remaining <= 0) break;
			// RN-64: dos acepciones del mismo verbo no entran el mismo día.
			if (usedVerbs.has(sense.lexicalItemId)) continue;
			usedVerbs.add(sense.lexicalItemId);
			newItems.push({
				kind: 'new',
				senseId: sense.senseId,
				lexicalItemId: sense.lexicalItemId,
				verb: sense.verb,
				lemma: sense.lemma,
				displayVerb: sense.displayVerb,
				rank: sense.rank,
				sense: sense.sense,
				band: sense.band,
				estimatedSeconds: QUEUE_NEW_TURN_SECONDS,
				newlySeeded: true,
				learnerItemId: null
			});
			remaining -= 1;
		}
		newItems.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
	}

	return {
		localDay: input.localDay,
		targetMinutes: input.targetMinutes,
		reviewBudgetSeconds: budget,
		reviewSeconds,
		activeBand,
		bandStart: clampBand(input.startBand),
		bandAdjusted: activeBand !== clampBand(input.startBand),
		review,
		newItems,
		deferredReviewCount,
		newAllowed,
		counts: { review: review.length, new: newItems.length, deferred: deferredReviewCount }
	};
}
