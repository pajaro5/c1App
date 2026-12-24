/**
 * Casos de uso del módulo learner (H-102, H-105; CU-02b, CU-03, CU-14 base).
 *
 * - H-102: siembra `captured`, primer encuentro → `noticed` con tarjeta
 *   receptiva, éxito de reconocimiento en dos días locales → `recognized` con
 *   tarjeta productiva nueva (independiente), y siembra `recognized` desde la
 *   evaluación inicial (`origin=placement`) para H-106. FSRS en
 *   `src/lib/shared/fsrs` (FSRS-6, `fsrs-params-v1`).
 * - H-105: perfil/metas/autoevaluación en `learner.profiles`; los priors
 *   (182/172/162, σ15, peso bajo) se guardan en `self_assessment` JSONB; H-108
 *   los convertirá en `assessment.estimates` (deuda documentada).
 *
 * No conoce HTTP ni Drizzle: usa puertos. La autorización de datos del
 * aprendiz se decide con `authorize()` de identity (dueño de los datos).
 */
import { authorize, type Actor } from '../../identity/application/authorization';
import { AuthorizationError } from '../../identity/application/errors';
import {
	advanceOnSuccess,
	ZERO_CONSECUTIVE_AGAIN,
	type ConsecutiveAgain,
	type ItemOrigin,
	type MasteryState,
	type ProgressionState
} from '../domain/learner';
import { isValidIsoDate, localDateInTimezone, planHorizonEnd } from '../domain/dates';
import {
	computeSelfAssessmentPriors,
	SELF_ASSESSMENT_DESCRIPTOR_COUNT,
	type SelfAssessmentPrior,
	type SelfAssessmentRecord,
	type SelfAssessmentSkill
} from '../domain/self-assessment';
import {
	DEFAULT_CORE_PACE_PER_DAY,
	DEFAULT_HORIZON_MONTHS,
	DEFAULT_NEW_ITEMS_PER_DAY,
	DEFAULT_SESSION_DAYS,
	DEFAULT_SESSION_TARGET_MINUTES,
	DEFAULT_SESSIONS_PER_WEEK,
	DEFAULT_SPEECH_LOCALE,
	DEFAULT_TIMEZONE,
	LEARNER_INTERESTS,
	isValidSessionTargetMinutes,
	isValidTimeZone,
	normalizeInterests,
	type SpeechLocale
} from '../domain/profile';
import { LearnerRuleError } from './errors';
import type {
	Clock,
	IdGenerator,
	LearnerItemRecord,
	LearnerLearningDeletion,
	LearnerProfileRecord,
	LearnerRepository,
	NewLearnerItemInput,
	SelfAssessmentInstrument,
	SelfAssessmentSource
} from '../../../ports/learner';
import { newFsrsCard, reviewFsrsCard } from '../../../../shared/fsrs/scheduling';
import type { StoredFsrsCard } from '../../../../shared/fsrs/scheduling';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEED_ORIGINS = ['core', 'capture', 'tutor'] as const;
type SeedOrigin = (typeof SEED_ORIGINS)[number];

export interface LearnerItemView {
	id: string;
	learnerId: string;
	senseId: string | null;
	structureId: string | null;
	masteryState: MasteryState;
	receptiveFsrs: StoredFsrsCard | null;
	productiveFsrs: StoredFsrsCard | null;
	advanceDays: string[];
	consecutiveAgain: ConsecutiveAgain;
	origin: ItemOrigin;
	version: number;
	createdAt: string;
	updatedAt: string;
}

export interface SelfAssessmentView {
	instrumentVersion: string;
	answers: Record<string, number>;
	priors: Record<SelfAssessmentSkill, SelfAssessmentPrior>;
	completedAt: string;
}

export interface LearnerProfileView {
	learnerId: string;
	/** ¿Existe fila en `learner.profiles`? (false = valores por defecto) */
	exists: boolean;
	timezone: string;
	sessionTargetMinutes: number;
	newItemsPerDay: number;
	corePacePerDay: number;
	speechLocale: SpeechLocale;
	sessionsPerWeek: number;
	sessionDays: number[];
	examDate: string | null;
	horizonMonths: number;
	interests: string[];
	selfAssessment: SelfAssessmentView | null;
	/** Fecha en la que acaba el horizonte del plan (RN-48): exam_date o hoy + horizon_months. */
	planHorizonEnd: string;
	updatedAt: string | null;
}

export interface SaveProfileInput {
	/** null = "I don't have a date yet"; 'YYYY-MM-DD' = fecha de examen. */
	examDate: string | null;
	sessionTargetMinutes: number;
	interests: readonly string[];
	/** Respuestas de la autoevaluación (id de descriptor → 1..4). Si se omite, se conserva la guardada. */
	selfAssessmentAnswers?: Record<string, unknown>;
}

export interface PlacementProfileStatus {
	/** true ⇔ hay fila en profiles Y autoevaluación completa (10 descriptores). */
	profileComplete: boolean;
	selfAssessmentComplete: boolean;
	examDate: string | null;
	horizonMonths: number;
}

export interface SeedCapturedInput {
	senseId?: string;
	structureId?: string;
	origin?: SeedOrigin;
	now?: Date;
}

export interface LearnerServiceDeps {
	repository: LearnerRepository;
	selfAssessmentSource: SelfAssessmentSource;
	clock?: Clock;
	ids: IdGenerator;
	fsrs?: { enableFuzz?: boolean };
}

function toItemView(item: LearnerItemRecord): LearnerItemView {
	return {
		id: item.id,
		learnerId: item.learnerId,
		senseId: item.senseId,
		structureId: item.structureId,
		masteryState: item.masteryState,
		receptiveFsrs: item.receptiveFsrs,
		productiveFsrs: item.productiveFsrs,
		advanceDays: [...item.advanceDays],
		consecutiveAgain: { ...item.consecutiveAgain },
		origin: item.origin,
		version: item.version,
		createdAt: item.createdAt.toISOString(),
		updatedAt: item.updatedAt.toISOString()
	};
}

function defaultProfileRecord(learnerId: string, now: Date): LearnerProfileRecord {
	return {
		learnerId,
		timezone: DEFAULT_TIMEZONE,
		sessionTargetMinutes: DEFAULT_SESSION_TARGET_MINUTES,
		newItemsPerDay: DEFAULT_NEW_ITEMS_PER_DAY,
		corePacePerDay: DEFAULT_CORE_PACE_PER_DAY,
		speechLocale: DEFAULT_SPEECH_LOCALE,
		sessionsPerWeek: DEFAULT_SESSIONS_PER_WEEK,
		sessionDays: [...DEFAULT_SESSION_DAYS],
		examDate: null,
		horizonMonths: DEFAULT_HORIZON_MONTHS,
		interests: [],
		selfAssessment: null,
		updatedAt: now
	};
}

function toProfileView(
	record: LearnerProfileRecord | null,
	learnerId: string,
	now: Date
): LearnerProfileView {
	const base = record ?? defaultProfileRecord(learnerId, now);
	const timezone = isValidTimeZone(base.timezone) ? base.timezone : DEFAULT_TIMEZONE;
	const today = localDateInTimezone(now, timezone);
	const selfAssessment: SelfAssessmentView | null = base.selfAssessment
		? {
				instrumentVersion: base.selfAssessment.instrumentVersion,
				answers: { ...base.selfAssessment.answers },
				priors: { ...base.selfAssessment.priors },
				completedAt: base.selfAssessment.completedAt
			}
		: null;
	return {
		learnerId,
		exists: record !== null,
		timezone,
		sessionTargetMinutes: base.sessionTargetMinutes,
		newItemsPerDay: base.newItemsPerDay,
		corePacePerDay: base.corePacePerDay,
		speechLocale: base.speechLocale,
		sessionsPerWeek: base.sessionsPerWeek,
		sessionDays: [...base.sessionDays],
		examDate: base.examDate,
		horizonMonths: base.horizonMonths,
		interests: [...base.interests],
		selfAssessment,
		planHorizonEnd: planHorizonEnd({
			examDate: base.examDate,
			horizonMonths: base.horizonMonths,
			today
		}),
		updatedAt: record ? record.updatedAt.toISOString() : null
	};
}

function cardIdFor(itemId: string, track: 'receptive' | 'productive'): string {
	return `${itemId}:${track}`;
}

export type LearnerService = ReturnType<typeof createLearnerService>;

export function createLearnerService(deps: LearnerServiceDeps) {
	const { repository, selfAssessmentSource, ids } = deps;
	const clock: Clock = deps.clock ?? { now: () => new Date() };
	const enableFuzz = deps.fsrs?.enableFuzz ?? true;
	const fsrsOptions = { enableFuzz };

	function now(): Date {
		return clock.now();
	}

	function assertAllowed(actor: Actor, action: 'learner.data.read' | 'learner.data.write'): void {
		const decision = authorize(actor, action, { ownerId: actor.userId });
		if (!decision.allowed) throw new AuthorizationError(decision);
	}

	function assertLearnerId(learnerId: string): string {
		if (typeof learnerId !== 'string' || !UUID_PATTERN.test(learnerId)) {
			throw new LearnerRuleError('invalid_learner_id');
		}
		return learnerId;
	}

	async function timezoneFor(learnerId: string): Promise<string> {
		const profile = await repository.findProfile(learnerId);
		return profile && isValidTimeZone(profile.timezone) ? profile.timezone : DEFAULT_TIMEZONE;
	}

	// ------------------------------------------------------------------
	// H-105 · Perfil, metas y autoevaluación
	// ------------------------------------------------------------------

	/** Instrumento C-01 (descriptores, escala, instrucciones) desde `content/placement/self-assessment.yaml`. */
	function getSelfAssessmentInstrument(): SelfAssessmentInstrument {
		return selfAssessmentSource.load();
	}

	function getInterestOptions(): typeof LEARNER_INTERESTS {
		return LEARNER_INTERESTS;
	}

	/** Perfil del aprendiz autenticado (solo el dueño; admin no lee datos de aprendizaje). */
	async function getProfile(actor: Actor): Promise<LearnerProfileView> {
		assertAllowed(actor, 'learner.data.read');
		const record = await repository.findProfile(actor.userId);
		return toProfileView(record, actor.userId, now());
	}

	/** API interna (sin actor) para otros módulos: H-108, estado de H-105 en `/app`. */
	async function getProfileForLearner(learnerId: string): Promise<LearnerProfileView> {
		const record = await repository.findProfile(learnerId);
		return toProfileView(record, learnerId, now());
	}

	/** Estado de H-105 que necesita placement-dev para `/app` y/o exigir perfil antes de H-106. */
	async function getPlacementProfileStatus(learnerId: string): Promise<PlacementProfileStatus> {
		const record = await repository.findProfile(learnerId);
		const answers = record?.selfAssessment?.answers ?? null;
		const selfAssessmentComplete =
			record !== null &&
			record.selfAssessment !== null &&
			answers !== null &&
			Object.keys(answers).length === SELF_ASSESSMENT_DESCRIPTOR_COUNT;
		return {
			profileComplete: selfAssessmentComplete,
			selfAssessmentComplete,
			examDate: record?.examDate ?? null,
			horizonMonths: record?.horizonMonths ?? DEFAULT_HORIZON_MONTHS
		};
	}

	/** Priors de autoevaluación para H-108 (que los convertirá en `assessment.estimates`). */
	async function getSelfAssessmentPriors(
		learnerId: string
	): Promise<Record<SelfAssessmentSkill, SelfAssessmentPrior> | null> {
		const record = await repository.findProfile(learnerId);
		return record?.selfAssessment?.priors ?? null;
	}

	/**
	 * Guarda perfil/metas y, si vienen respuestas, la autoevaluación con sus
	 * priors calculados. Todo o nada (una sola fila). Valida en servidor:
	 * minutos 5-60, fecha real y no pasada (zona del aprendiz), intereses de la
	 * lista cerrada y los 10 descriptores.
	 */
	async function saveProfile(actor: Actor, input: SaveProfileInput): Promise<LearnerProfileView> {
		assertAllowed(actor, 'learner.data.write');
		const at = now();
		const existing = await repository.findProfile(actor.userId);
		const timezone =
			existing && isValidTimeZone(existing.timezone) ? existing.timezone : DEFAULT_TIMEZONE;

		if (!isValidSessionTargetMinutes(input.sessionTargetMinutes)) {
			throw new LearnerRuleError('minutes_out_of_range');
		}

		const interests = normalizeInterests(input.interests ?? []);
		if (!interests) throw new LearnerRuleError('invalid_interests');

		let examDate: string | null = null;
		if (input.examDate !== null) {
			const raw = typeof input.examDate === 'string' ? input.examDate.trim() : '';
			if (!isValidIsoDate(raw)) throw new LearnerRuleError('invalid_exam_date');
			const today = localDateInTimezone(at, timezone);
			if (raw < today) throw new LearnerRuleError('exam_date_in_past');
			examDate = raw;
		}

		let selfAssessment: SelfAssessmentRecord | null;
		if (input.selfAssessmentAnswers !== undefined) {
			const instrument = selfAssessmentSource.load();
			const computed = computeSelfAssessmentPriors(
				input.selfAssessmentAnswers,
				instrument.descriptors
			);
			if (!computed.ok) {
				if (computed.reason === 'invalid_instrument') {
					throw new Error('El instrumento de autoevaluación (C-01) no es válido.');
				}
				throw new LearnerRuleError('missing_assessment');
			}
			selfAssessment = {
				instrumentVersion: instrument.version,
				answers: computed.answers,
				priors: computed.priors,
				completedAt: at.toISOString()
			};
		} else {
			// `?/goals` no reenvía la autoevaluación: se conserva la guardada.
			selfAssessment = existing?.selfAssessment ?? null;
		}

		const record: LearnerProfileRecord = {
			learnerId: actor.userId,
			timezone,
			sessionTargetMinutes: input.sessionTargetMinutes,
			newItemsPerDay: existing?.newItemsPerDay ?? DEFAULT_NEW_ITEMS_PER_DAY,
			corePacePerDay: existing?.corePacePerDay ?? DEFAULT_CORE_PACE_PER_DAY,
			speechLocale: existing?.speechLocale ?? DEFAULT_SPEECH_LOCALE,
			sessionsPerWeek: existing?.sessionsPerWeek ?? DEFAULT_SESSIONS_PER_WEEK,
			sessionDays: existing?.sessionDays ?? [...DEFAULT_SESSION_DAYS],
			examDate,
			horizonMonths: existing?.horizonMonths ?? DEFAULT_HORIZON_MONTHS,
			interests,
			selfAssessment,
			updatedAt: at
		};
		const saved = await repository.upsertProfile(record);
		return toProfileView(saved, actor.userId, at);
	}

	// ------------------------------------------------------------------
	// H-102 · LearnerItem, dos pistas FSRS y siembra
	// ------------------------------------------------------------------

	/** Siembra un ítem del núcleo (o captura/tutor) en `captured`, sin tarjetas. Idempotente. */
	async function seedCapturedItem(
		learnerId: string,
		input: SeedCapturedInput
	): Promise<{ item: LearnerItemView; created: boolean }> {
		const learner = assertLearnerId(learnerId);
		const at = input.now ?? now();
		const hasSense = typeof input.senseId === 'string' && input.senseId.length > 0;
		const hasStructure = typeof input.structureId === 'string' && input.structureId.length > 0;
		if (hasSense === hasStructure) throw new LearnerRuleError('invalid_target');
		const senseId = hasSense ? (input.senseId as string) : null;
		const structureId = hasStructure ? (input.structureId as string) : null;
		if (
			(senseId !== null && !UUID_PATTERN.test(senseId)) ||
			(structureId !== null && !UUID_PATTERN.test(structureId))
		) {
			throw new LearnerRuleError('invalid_target');
		}
		const origin = input.origin ?? 'core';
		if (!(SEED_ORIGINS as readonly string[]).includes(origin)) {
			throw new LearnerRuleError('invalid_origin');
		}

		const existing = senseId
			? await repository.findItemBySense(learner, senseId)
			: await repository.findItemByStructure(learner, structureId as string);
		if (existing) return { item: toItemView(existing), created: false };

		const id = ids.v7(at);
		const result = await repository.insertItemsIfAbsent([
			{
				id,
				learnerId: learner,
				senseId,
				structureId,
				masteryState: 'captured',
				receptiveFsrs: null,
				productiveFsrs: null,
				advanceDays: [],
				consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
				origin,
				version: 1,
				createdAt: at,
				updatedAt: at
			}
		]);
		if (result.created[0]) return { item: toItemView(result.created[0]), created: true };
		const raced = senseId
			? await repository.findItemBySense(learner, senseId)
			: await repository.findItemByStructure(learner, structureId as string);
		if (!raced) throw new Error('No se pudo sembrar el LearnerItem');
		return { item: toItemView(raced), created: false };
	}

	/**
	 * Primer encuentro completado (CU-31/§5.5): `captured` → `noticed`, con la
	 * tarjeta receptiva revisada `good` en ese momento; la productiva sigue
	 * nula. Idempotente: si el ítem ya no está en `captured`, no lo toca.
	 */
	async function completeFirstEncounter(
		learnerId: string,
		itemId: string,
		options: { now?: Date } = {}
	): Promise<{ item: LearnerItemView; transitioned: boolean }> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, itemId);
		if (!item) throw new LearnerRuleError('item_not_found');
		if (item.masteryState !== 'captured') {
			return { item: toItemView(item), transitioned: false };
		}
		const at = options.now ?? now();
		const fresh = await newFsrsCard(at, {
			cardId: cardIdFor(item.id, 'receptive'),
			...fsrsOptions
		});
		const receptiveFsrs = await reviewFsrsCard(fresh, 'good', at, fsrsOptions);
		const updated = await repository.updateItem(learner, item.id, {
			masteryState: 'noticed',
			receptiveFsrs,
			productiveFsrs: item.productiveFsrs,
			advanceDays: [],
			consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
			version: item.version + 1,
			updatedAt: at
		});
		if (!updated) throw new LearnerRuleError('item_not_found');
		return { item: toItemView(updated), transitioned: true };
	}

	/**
	 * Éxito de reconocimiento (familia `recognition`, pista receptiva; RN-36,
	 * RN-61, RN-04). Revisa la tarjeta receptiva con `good`; dos días locales
	 * distintos en `noticed` hacen pasar a `recognized` y crean la tarjeta
	 * productiva nueva (vence hoy), independiente de la receptiva. Desde
	 * `recognized` en adelante el estado no sube y la productiva no cambia.
	 *
	 * H-201 (intentos + ReviewLog) reutilizará esta transición; aquí no se
	 * escriben `attempts` ni `review_logs` (fuera de 0002).
	 */
	async function recordRecognitionSuccess(
		learnerId: string,
		itemId: string,
		options: { now?: Date; localDay?: string } = {}
	): Promise<LearnerItemView> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, itemId);
		if (!item) throw new LearnerRuleError('item_not_found');
		if (item.masteryState === 'captured') {
			throw new LearnerRuleError('invalid_state_transition');
		}
		const at = options.now ?? now();
		const localDay = options.localDay ?? localDateInTimezone(at, await timezoneFor(learner));

		const receptiveBase: StoredFsrsCard =
			item.receptiveFsrs ??
			(await newFsrsCard(at, {
				cardId: cardIdFor(item.id, 'receptive'),
				...fsrsOptions
			}));
		const receptiveFsrs = await reviewFsrsCard(receptiveBase, 'good', at, fsrsOptions);

		const current: ProgressionState = {
			masteryState: item.masteryState,
			advanceDays: item.advanceDays,
			consecutiveAgain: item.consecutiveAgain
		};
		const progression = advanceOnSuccess(current, 'recognition', localDay);
		let productiveFsrs = item.productiveFsrs;
		if (progression.masteryState === 'recognized' && productiveFsrs === null) {
			productiveFsrs = await newFsrsCard(at, {
				cardId: cardIdFor(item.id, 'productive'),
				...fsrsOptions
			});
		}
		const updated = await repository.updateItem(learner, item.id, {
			masteryState: progression.masteryState,
			receptiveFsrs,
			productiveFsrs,
			advanceDays: [...progression.advanceDays],
			consecutiveAgain: progression.consecutiveAgain,
			version: item.version + 1,
			updatedAt: at
		});
		if (!updated) throw new LearnerRuleError('item_not_found');
		return toItemView(updated);
	}

	/**
	 * Siembra por evaluación inicial (srs.md §3.2; H-106): para cada acepción
	 * PHaVE reconocida crea un `LearnerItem` `recognized` con `origin=placement`,
	 * receptiva revisada `good` en `now` y productiva nueva que vence hoy.
	 * Idempotente por learner+sentido; en una transacción (si una FK falla, no
	 * se crea ninguno). `senseIds` deben existir en `content.lexical_senses`.
	 */
	async function seedRecognizedFromPlacement(
		learnerId: string,
		senseIds: readonly string[],
		options: { now?: Date } = {}
	): Promise<{ createdIds: string[]; skippedSenseIds: string[] }> {
		const learner = assertLearnerId(learnerId);
		const unique: string[] = [];
		for (const senseId of senseIds) {
			if (typeof senseId !== 'string' || !UUID_PATTERN.test(senseId)) {
				throw new LearnerRuleError('invalid_sense_id');
			}
			if (!unique.includes(senseId)) unique.push(senseId);
		}
		if (unique.length === 0) return { createdIds: [], skippedSenseIds: [] };

		const at = options.now ?? now();
		const inputs: NewLearnerItemInput[] = [];
		for (const senseId of unique) {
			const id = ids.v7(at);
			const receptiveNew = await newFsrsCard(at, {
				cardId: cardIdFor(id, 'receptive'),
				...fsrsOptions
			});
			const receptiveFsrs = await reviewFsrsCard(receptiveNew, 'good', at, fsrsOptions);
			const productiveFsrs = await newFsrsCard(at, {
				cardId: cardIdFor(id, 'productive'),
				...fsrsOptions
			});
			inputs.push({
				id,
				learnerId: learner,
				senseId,
				structureId: null,
				masteryState: 'recognized',
				receptiveFsrs,
				productiveFsrs,
				advanceDays: [],
				consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
				origin: 'placement',
				version: 1,
				createdAt: at,
				updatedAt: at
			});
		}
		const result = await repository.insertItemsIfAbsent(inputs);
		return {
			createdIds: result.created.map((item) => item.id),
			skippedSenseIds: result.skipped
				.map((item) => item.senseId)
				.filter((value): value is string => typeof value === 'string')
		};
	}

	/** Ítems del aprendiz (API interna para H-201/H-202 y tests). */
	async function listLearnerItems(learnerId: string): Promise<LearnerItemView[]> {
		const learner = assertLearnerId(learnerId);
		const items = await repository.listItems(learner);
		return items.map(toItemView);
	}

	async function getLearnerItem(learnerId: string, itemId: string): Promise<LearnerItemView | null> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, itemId);
		return item ? toItemView(item) : null;
	}

	/**
	 * #190 (reset de progreso): borra ítems y perfil del aprendiz en una
	 * transacción. No es un caso de uso HTTP directo: lo llama el orquestador
	 * `learner-reset` después de comprobar flag, rol y propiedad. Idempotente.
	 */
	async function deleteLearnerData(learnerId: string): Promise<LearnerLearningDeletion> {
		const learner = assertLearnerId(learnerId);
		return repository.deleteAllForLearner(learner);
	}

	return {
		// H-105
		getSelfAssessmentInstrument,
		getInterestOptions,
		getProfile,
		getProfileForLearner,
		getPlacementProfileStatus,
		getSelfAssessmentPriors,
		saveProfile,
		// H-102
		seedCapturedItem,
		completeFirstEncounter,
		recordRecognitionSuccess,
		seedRecognizedFromPlacement,
		listLearnerItems,
		getLearnerItem,
		// #190 (reset de progreso; orquestado por learner-reset)
		deleteLearnerData
	};
}

export type { SelfAssessmentInstrument };
