/**
 * Cola diaria (H-202; srs.md §5.1–§5.3, §5.5, RN-01, RN-64, RN-26). Dominio
 * puro y determinista: mismas entradas → misma cola.
 *
 * - **Repaso**: vencidos (tarjeta con `dueAt` hasta el final del día local) en
 *   orden de menor retrievability, luego el más antiguo (createdAt) y luego id.
 *   Se llenan hasta el 45 % de T en minutos (presupuesto de repaso); lo que no
 *   cabe queda para mañana. Un `pending_evaluation` excluye el ítem.
 * - **Nuevos (H-207)**: solo si caben TODOS los vencidos del día. Tope RN-01
 *   (10) y PHaVE máximo `min(ritmo, mitad de los nuevos)`; de la banda activa
 *   en orden rank y sense; RN-64: dos acepciones del mismo verbo no entran el
 *   mismo día. Se siembran en `captured` (sin tarjetas) y forman los turnos
 *   `firstEncounters` (ficha FirstEncounter, no actividad); el cupo diario
 *   (`firstEncounterLimit`) se reparte entre los `first_encounter` ya
 *   completados hoy (`firstEncountersDoneToday`) y los `captured` pendientes
 *   (de hoy o de días anteriores): 4 hechos hoy → no entra un quinto. Las
 *   fichas `reported` no se siembran ni se sirven (se salta a la siguiente);
 *   `newItems` sigue siendo la lista de nuevos de hoy (para analítica/QA).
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
/** Estado de la ficha C-08 (H-207): `reported` no se siembra ni se sirve. */
export type QueueEncounterStatus = 'unreviewed' | 'validated' | 'reported';

export interface QueueCatalogSense {
	senseId: string;
	lexicalItemId: string;
	verb: string;
	displayVerb: string;
	lemma: string;
	rank: number;
	sense: number;
	band: number;
	/** H-310: definición de la acepción (ficha/frase «You already know»). */
	definition?: string | null;
	/** H-207: estado de la ficha de primer encuentro (`content.encounter_cards`). */
	encounterStatus?: QueueEncounterStatus | null;
	/** H-207: id de ficha C-08 (p. ej. PHV-001-1), si existe. */
	cardId?: string | null;
	/** H-207: aprendibilidad de la acepción (variantes de la ficha). */
	learnability?: 'directional' | 'aspectual' | 'idiomatic' | null;
	/** H-207: false = la acepción no tiene ficha C-08 (no se siembra ni se sirve como FE). */
	hasEncounterCard?: boolean;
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
	/**
	 * H-305: C-07 `noticed` con tarjeta nueva sin repasar (reps=0). No es un
	 * repaso vencido: entra por `newItems`/getPracticeState como ítem nuevo.
	 */
	c07New?: boolean;
	/**
	 * H-305: C-07 ya practicado hoy (p. ej. fallo `again` del turno nuevo). No
	 * se re-sirve como repaso el mismo día (C-07 solo tiene reconocimiento MC
	 * en H-305; vuelve a su repaso cuando venza). El cupo RN-01 ya lo ocupa.
	 */
	c07DoneToday?: boolean;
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
	/**
	 * Ids de LearnerItem `origin=core` creados hoy (sembrados hoy; `captured` o
	 * ya completados). El servicio los calcula por día local, excluyendo fichas
	 * `reported`.
	 */
	seededTodayItemIds: readonly string[];
	/**
	 * H-207 / RN-01: primeros encuentros ya completados hoy (`attempts`
	 * `first_encounter` del día local). El cupo diario es
	 * `min(ritmo, mitad de nuevos)`; cuentan completados + captured pendientes.
	 */
	firstEncountersDoneToday?: number;
	/**
	 * H-207: si content aún no expone `encounter_cards` (modo compatibilidad
	 * temporal), false → comportamiento H-202/H-204 (captured excluidos, sin
	 * FirstEncounter). En la app es true cuando la API de content existe.
	 */
	firstEncountersEnabled?: boolean;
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

/**
 * H-305 · nuevo C-07 (marco o estructura) que entra hoy como ITEM NUEVO (no
 * FirstEncounter; sin FSRS de repaso). Cuenta en RN-01 junto a los PHaVE.
 * - `unserved:true`: aún no practicado hoy (se sirve como turno `noticed`).
 * - `unserved:false`: ya practicado hoy como nuevo (ocupa cupo RN-01; no se
 *   vuelve a servir como nuevo).
 * `origin:'noticing'` (contexto `book` de la frase detectada) va antes que
 * `'seed_order'` (fallback de 7 días, contexto `authentic` de ejemplo C-07).
 */
export interface QueueC07NewItem {
	kind: 'new';
	itemType: 'frame' | 'structure';
	learnerItemId: string;
	senseId: string | null;
	structureId: string | null;
	frameId: string | null;
	code: string | null;
	label: string;
	functionId: string | null;
	functionLabel: string | null;
	wave: 1 | 2 | null;
	group: 1 | 2 | 3 | 4 | null;
	origin: 'noticing' | 'seed_order';
	estimatedSeconds: number;
	newlySeeded: boolean;
	unserved: boolean;
	// Compatibilidad de forma con `QueueNewItem` (PHaVE) para consumidores
	// existentes (`newItems` es una unión): C-07 no tiene rank/banda/PHaVE.
	lexicalItemId: string;
	verb: string;
	lemma: string;
	displayVerb: string;
	rank: number;
	sense: number;
	band: number;
}

export type QueueNewItemEntry = QueueNewItem | QueueC07NewItem;

/**
 * Turno de primer encuentro (H-207): ítem `captured` que se sirve como ficha
 * FirstEncounter (no como actividad Drag/Fill/Write). Los `reported` no
 * aparecen. El servicio normaliza `newlySeeded:false` y asigna `learnerItemId`.
 */
export interface QueueFirstEncounter {
	kind: 'first_encounter';
	learnerItemId: string | null;
	senseId: string;
	lexicalItemId: string;
	rank: number | null;
	sense: number | null;
	band: number | null;
	cardId: string | null;
	status: 'unreviewed' | 'validated' | null;
	/** true = hay que sembrarlo ahora (captured, origin core) antes de servirlo. */
	newlySeeded: boolean;
	estimatedSeconds: number;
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
	/** H-202 PHaVE + H-305 C-07 (marcos/estructuras) como nuevos del día. */
	newItems: QueueNewItemEntry[];
	/** H-207: turnos FirstEncounter de hoy (captured pendientes + siembra), orden rank/sense. */
	firstEncounters: QueueFirstEncounter[];
	/** H-207 / RN-01: cupo diario de primeros encuentros (`min(ritmo, mitad de nuevos)`). */
	firstEncounterLimit: number;
	deferredReviewCount: number;
	/** true si caben todos los vencidos (condición para nuevos). */
	newAllowed: boolean;
	/** Forma estable de H-202 (`{review,new,deferred}`); no añadir claves aquí. */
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
	// H-310/RN-100: acepciones anteriores del mismo verbo deben estar en recognized+.
	// Se aplica al servir `captured` y al sembrar nuevas; nunca borra ítems.
	const itemsBySense = new Map<string, QueueItemInput>();
	for (const item of input.items) {
		if (item.senseId) itemsBySense.set(item.senseId, item);
	}
	const sensesByVerb = new Map<string, QueueCatalogSense[]>();
	for (const sense of input.catalog) {
		const list = sensesByVerb.get(sense.lexicalItemId);
		if (list) list.push(sense);
		else sensesByVerb.set(sense.lexicalItemId, [sense]);
	}
	const senseUnlocked = (senseId: string): boolean => {
		const sense = catalog.get(senseId);
		if (!sense) return true;
		const earlier = (sensesByVerb.get(sense.lexicalItemId) ?? []).filter(
			(candidate) => candidate.sense < sense.sense
		);
		return earlier.every((previous) => {
			const item = itemsBySense.get(previous.senseId);
			return item !== undefined && RECOGNIZED_OR_MORE.includes(item.masteryState);
		});
	};
	const activeBand = computeActiveBand({
		items: input.items,
		catalog: input.catalog,
		startBand: input.startBand
	});

	// ---- Repaso (vencidos hasta el 45 % de T) ----
	const dueItems: Array<QueueReviewTurn & { createdAt: string }> = [];
	for (const item of input.items) {
		if (item.masteryState === 'captured') continue;
		// H-305: un C-07 `noticed` con tarjeta nueva sin repasar (reps=0) es un
		// ITEM NUEVO, no un repaso vencido: lo sirve `newItems`/getPracticeState.
		// Solo C-07 (marcado por el servicio); los `noticed` PHaVE siguen igual.
		// Un C-07 ya practicado hoy no se re-sirve como repaso el mismo día
		// (fallo `again` no repite el MC; el cupo RN-01 ya está ocupado).
		if (item.c07New === true || item.c07DoneToday === true) continue;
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

	// ---- Nuevos y primeros encuentros (solo si caben todos los vencidos) ----
	const newItems: QueueNewItem[] = [];
	const firstEncounters: QueueFirstEncounter[] = [];
	const maxNew = Math.max(0, Math.min(QUEUE_MAX_NEW_ITEMS, Math.floor(input.newItemsPerDay)));
	const coreMax = Math.max(
		0,
		Math.min(Math.floor(input.corePacePerDay), Math.floor(maxNew / 2))
	);
	const firstEncounterLimit = coreMax;
	const feEnabled = input.firstEncountersEnabled !== false;
	const doneToday = feEnabled
		? Math.max(
				0,
				Math.min(firstEncounterLimit, Math.floor(input.firstEncountersDoneToday ?? 0))
			)
		: 0;
	if (newAllowed) {
		const covered = new Set<string>();
		for (const item of input.items) {
			if (item.senseId) covered.add(item.senseId);
		}
		const isReported = (senseId: string | null): boolean =>
			senseId !== null && catalog.get(senseId)?.encounterStatus === 'reported';
		const seededToday = new Set(input.seededTodayItemIds);
		// "Nuevos de hoy": core creados hoy (capturados o ya completados), no reportados.
		const todayNewItems = input.items.filter(
			(item) =>
				seededToday.has(item.id) &&
				item.origin === 'core' &&
				item.senseId !== null &&
				!isReported(item.senseId) &&
				catalog.has(item.senseId) &&
				(feEnabled || item.masteryState === 'captured')
		);
		// RN-64: los verbos de lo creado hoy ya ocupan su cupo del día.
		const usedVerbs = new Set<string>();
		for (const item of todayNewItems) {
			const sense = item.senseId ? catalog.get(item.senseId) : undefined;
			if (sense) usedVerbs.add(sense.lexicalItemId);
		}
		// Captured pendientes de primer encuentro (hoy o de días anteriores), no
		// reportados, orden rank/sense; los que no caben en el cupo quedan para mañana.
		const pendingCaptured = input.items
			.filter(
				(item) =>
					feEnabled &&
					item.masteryState === 'captured' &&
					!pending.has(item.id) &&
					item.senseId !== null &&
					!isReported(item.senseId) &&
					catalog.has(item.senseId) &&
					catalog.get(item.senseId)?.hasEncounterCard !== false &&
					senseUnlocked(item.senseId)
			)
			.sort((a, b) => {
				const senseA = catalog.get(a.senseId as string);
				const senseB = catalog.get(b.senseId as string);
				return (
					(senseA?.rank ?? Number.MAX_SAFE_INTEGER) -
						(senseB?.rank ?? Number.MAX_SAFE_INTEGER) ||
					(senseA?.sense ?? Number.MAX_SAFE_INTEGER) -
						(senseB?.sense ?? Number.MAX_SAFE_INTEGER) ||
					compareText(a.id, b.id)
				);
			});
		const availableForPending = Math.max(0, firstEncounterLimit - doneToday);
		// RN-64 sigue vigente tambiÃ©n para pendientes: un verbo por dÃ­a. Un
		// `captured` de hoy puede servirse (su verbo ya estÃ¡ en `usedVerbs` por
		// `todayNewItems`); solo lo bloquean los ya completados hoy o los
		// pendientes servidos antes con el mismo verbo.
		const completedTodayVerbs = new Set<string>();
		for (const item of todayNewItems) {
			if (item.masteryState === 'captured') continue;
			const sense = item.senseId ? catalog.get(item.senseId) : undefined;
			if (sense) completedTodayVerbs.add(sense.lexicalItemId);
		}
		const servedPending: typeof pendingCaptured = [];
		const servedPendingVerbs = new Set<string>();
		for (const item of pendingCaptured) {
			if (servedPending.length >= availableForPending) break;
			const sense = catalog.get(item.senseId as string);
			if (!sense) continue;
			if (completedTodayVerbs.has(sense.lexicalItemId) || servedPendingVerbs.has(sense.lexicalItemId)) {
				continue;
			}
			servedPending.push(item);
			servedPendingVerbs.add(sense.lexicalItemId);
		}
		for (const verb of servedPendingVerbs) usedVerbs.add(verb);
		const servedPendingIds = new Set(servedPending.map((item) => item.id));
		// Nuevos de hoy = completados hoy + captured de hoy que sí entran en el cupo + siembra.
		const todayNewItemsFinal = feEnabled
			? todayNewItems.filter(
					(item) => item.masteryState !== 'captured' || servedPendingIds.has(item.id)
				)
			: todayNewItems;
		for (const item of todayNewItemsFinal) {
			const sense = catalog.get(item.senseId as string);
			if (!sense) continue;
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
				learnerItemId: item.id
			});
		}
		for (const item of servedPending) {
			const sense = catalog.get(item.senseId as string);
			if (!sense) continue;
			firstEncounters.push({
				kind: 'first_encounter',
				learnerItemId: item.id,
				senseId: sense.senseId,
				lexicalItemId: sense.lexicalItemId,
				rank: sense.rank,
				sense: sense.sense,
				band: sense.band,
				cardId: sense.cardId ?? null,
				status:
					sense.encounterStatus === 'validated' || sense.encounterStatus === 'unreviewed'
						? sense.encounterStatus
						: null,
				newlySeeded: false,
				estimatedSeconds: QUEUE_NEW_TURN_SECONDS
			});
		}
		// Siembra: llena los huecos del cupo diario; salta fichas reportadas y no
		// repite verbo el mismo día (RN-64).
		let remaining = feEnabled
			? Math.max(0, availableForPending - servedPending.length)
			: Math.max(0, coreMax - todayNewItemsFinal.length);
		const candidates = input.catalog
			.filter(
				(sense) =>
					sense.band === activeBand &&
					sense.encounterStatus !== 'reported' &&
					sense.hasEncounterCard !== false &&
					!covered.has(sense.senseId) &&
					!usedVerbs.has(sense.lexicalItemId) &&
					senseUnlocked(sense.senseId)
			)
			.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		for (const sense of candidates) {
			if (remaining <= 0) break;
			if (usedVerbs.has(sense.lexicalItemId)) continue;
			usedVerbs.add(sense.lexicalItemId);
			const status =
				sense.encounterStatus === 'validated' || sense.encounterStatus === 'unreviewed'
					? sense.encounterStatus
					: null;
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
			if (feEnabled) firstEncounters.push({
				kind: 'first_encounter',
				learnerItemId: null,
				senseId: sense.senseId,
				lexicalItemId: sense.lexicalItemId,
				rank: sense.rank,
				sense: sense.sense,
				band: sense.band,
				cardId: sense.cardId ?? null,
				status,
				newlySeeded: true,
				estimatedSeconds: QUEUE_NEW_TURN_SECONDS
			});
			remaining -= 1;
		}
		newItems.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		firstEncounters.sort(
			(a, b) =>
				(a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) ||
				(a.sense ?? Number.MAX_SAFE_INTEGER) - (b.sense ?? Number.MAX_SAFE_INTEGER) ||
				compareText(a.learnerItemId ?? '~', b.learnerItemId ?? '~')
		);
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
		firstEncounters,
		firstEncounterLimit,
		deferredReviewCount,
		newAllowed,
		counts: { review: review.length, new: newItems.length, deferred: deferredReviewCount }
	};
}
