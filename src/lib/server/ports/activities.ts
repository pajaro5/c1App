/**
 * Puertos del módulo activities (H-203).
 *
 * La aplicación de activities solo conoce estos contratos: content (fichas
 * PHaVE C-08 y resolución `senseId`) y learner (H-201: schedule/attempts/
 * recordAttempt). El composition root (`src/lib/server/auth/activities.ts`)
 * los cablea con `getContent()` y `getLearner()`.
 */
import type {
	ActivityExamPart,
	ActivityFamily,
	ActivityKind,
	ActivityView,
	MasteryState,
	PracticeCard,
	PracticeTrack
} from '../modules/activities/domain/activity';

/** Estado del ítem para el turno (de H-201 `getItemSchedule`). */
export interface PracticeSchedule {
	learnerItemId: string;
	senseId: string | null;
	/** H-305: estructura C-07 (turnos nuevos de estructura); null en PHaVE/marco. */
	structureId?: string | null;
	masteryState: MasteryState;
	/** Día local del aprendiz (YYYY-MM-DD) para el `activityId` determinista. */
	localDay: string;
	dueTracks: readonly PracticeTrack[];
	/** Pista que toca practicar cuando vencen las dos (productiva si ≥ recognized). */
	practiceTrack: PracticeTrack | null;
}

/** Intento previo mínimo para "actividad usada menos recientemente". */
export interface PracticeAttemptSummary {
	learnerItemId: string;
	/** `activity_type` del Attempt (p. ej. drag_words). */
	activityType: string;
	family: string | null;
	occurredAt: Date;
}

export interface RecordPracticeAttemptInput {
	/** Id generado en el cliente (ADR-028); idempotente en H-201. */
	attemptId: string;
	learnerItemId: string;
	activityType: ActivityKind;
	family: ActivityFamily;
	examPart: ActivityExamPart;
	subskillCodes: string[];
	/** Respuesta cruda de la UI (sin claves). */
	response: string;
	/** Hechos; H-201 aplica `map-v1` + FSRS + transición. */
	result: {
		correct: boolean;
		latencyMs: number;
		hintsUsed: number;
		secondAttempt: boolean;
		minorErrorAccepted: boolean;
	};
	/**
	 * srs.md §3.3: si vencen las dos pistas y toca la productiva (estado ≥
	 * `recognized`), H-201 revisa también la receptiva con la misma nota (tope
	 * `good`) para que no quede vencida para mañana. Lo marca H-203 según
	 * `getItemSchedule`.
	 */
	alsoReviewReceptive?: boolean;
	occurredAt: Date;
}

export interface RecordPracticeAttemptResult {
	duplicate: boolean;
	pendingEvaluation: boolean;
	grade: 'again' | 'hard' | 'good' | 'easy' | null;
	stateBefore: MasteryState;
	stateAfter: MasteryState;
	stateChanged: boolean;
	item?: unknown;
}

export interface PracticeLearnerGateway {
	getSchedule(
		learnerId: string,
		learnerItemId: string,
		options?: { now?: Date }
	): Promise<PracticeSchedule | null>;
	listAttempts(
		learnerId: string,
		input?: { itemIds?: readonly string[]; limit?: number }
	): Promise<readonly PracticeAttemptSummary[]>;
	recordAttempt(
		learnerId: string,
		input: RecordPracticeAttemptInput
	): Promise<RecordPracticeAttemptResult>;
}

/** H-305 · ítem MC de reconocimiento C-07 armado por content (`getContent().c07.recognitionItem`). */
export interface PracticeC07Item {
	itemType: 'frame' | 'structure';
	kind: 'frame_recognition' | 'structure_recognition';
	c07Id: string;
	cardId: null;
	senseId: string | null;
	structureId: string | null;
	itemId: string | null;
	prompt: string;
	options: [string, string, string, string];
	correctIndex: 0 | 1 | 2 | 3;
	correctOption: string;
	example: string;
	explanation: string | null;
	frame: string | null;
	name: string | null;
	pattern: string | null;
	functionId: string | null;
	functionLabel: string | null;
	note: string | null;
	commonError: string | null;
	use: string[];
	register: string[];
	examTarget: { part: string; subskills: string[] } | null;
}

export interface PracticeContentGateway {
	/** Todas las fichas PHaVE C-08 (no `reported`), ordenadas por banda/rank/sense. */
	listCards(): Promise<readonly PracticeCard[]>;
	/** Resuelve el `sense_id` de `learner_items` a su ficha C-08. */
	findCardBySenseId(senseId: string): Promise<PracticeCard | null>;
	findCardById(cardId: string): Promise<PracticeCard | null>;
	/** H-305 C-07: ítem MC de reconocimiento (marco por senseId / estructura por structureId). */
	recognitionItem?(input: {
		itemType: 'frame' | 'structure';
		senseId?: string | null;
		structureId?: string | null;
	}): Promise<PracticeC07Item | null>;
}

/** Entrada de `getPracticeActivity` (la usa H-204 con la cola de H-202). */
export interface GetPracticeActivityInput {
	learnerItemId: string;
	/** Familia pedida por la cola; si falta se deriva de estado/pistas. */
	family?: ActivityFamily;
	/** Pista que toca; si falta se deriva de `dueTracks`/estado. */
	track?: PracticeTrack;
	state?: MasteryState;
	planSubskills?: readonly string[];
	/** H-305: pista de tipo C-07 que manda el turno de planning (informativo; el service resuelve por schedule). */
	itemType?: 'frame' | 'structure';
	senseId?: string | null;
	structureId?: string | null;
	/** 1 = primer intento; 2 = reintento (H-204 lo pasa al re-servir el ítem). */
	attemptNumber?: 1 | 2;
	/**
	 * Opcional: última vez usada cada actividad para este ítem según H-204
	 * (sesión/cola). Se fusiona con el historial de H-201 (gana el más reciente).
	 */
	lastUsed?: Partial<Record<ActivityKind, string | Date | null>>;
	previous?: { kind?: ActivityKind | null; verb?: string | null };
	now?: Date;
}

/** Entrada de `submitPracticeAnswer` (campos del formulario de H-204). */
export interface SubmitPracticeAnswerInput {
	/** Token opaco emitido por `getPracticeActivity`. */
	activityId: string;
	/** UUID generado por el cliente (ADR-028); idempotente en H-201. */
	attemptId: string;
	/** Respuesta cruda: índice MC `'0'..'3'`, JSON array de índices en drag, texto en fill/write. */
	response: string;
	/** Latencia visible medida por la UI (ms). */
	latencyMs: number;
	/** 1 = primer intento; 2 = reintento (mapea a `secondAttempt`). */
	attemptNumber?: 1 | 2;
	hintsUsed?: number;
	occurredAt?: Date | string;
}

export type { ActivityView };
