/**
 * Reset de progreso de un aprendiz de prueba (#190, Phase 2) — orquestador
 * script-safe (imports relativos, sin `$lib`, `$env` ni `?raw`).
 *
 * Lo usan:
 * - La app: `$lib/server/auth/learner-reset` (`getLearnerReset()`) desde
 *   `/account?/reset`; allí se comprueba el flag, `authorize('learner.data.delete')`
 *   y la propiedad (solo el propio aprendiz).
 * - El CLI `pnpm learner:reset` (scripts/learner-reset.ts, infra-dev):
 *   `createLearnerResetFor(pool).resetByEmail(email)`.
 *
 * Cada módulo borra sus propias tablas a través de su API de application
 * (`deleteLearnerData`), que a su vez usa una transacción de su repositorio:
 * - assessment: `score_observations`, `estimates`, `placement_sessions`.
 * - learner: `learner_items`, `profiles`.
 * - planning: `slot_completions`, `plan_adjustments`, `plan_snapshots`.
 * No hay SQL cruzado en el orquestador. Conserva cuenta, rol, invitaciones,
 * sesiones, tokens de verificación, contenido y la auditoría previa.
 *
 * La auditoría se escribe en identity (`public.audit_log`) sin PII: acción
 * `learner.progress_reset`, `actor_id` (id interno; null en CLI), `subject_id`
 * = learnerId, `details = { source, counts, total }`. Nunca email ni nombre.
 *
 * Flag: `ALLOW_LEARNER_RESET=true` (trim, case-insensitive), apagado por
 * defecto; se lee de `process.env` en cada llamada. Si está apagado, el
 * orquestador lanza `LearnerResetUnavailableError` (o `resetByEmail` devuelve
 * `{ status: 'disabled' }`).
 *
 * Límite conocido: los borrados de cada módulo son transacciones separadas y
 * la auditoría va después; si un módulo o la auditoría fallan a mitad, el
 * reintento es idempotente (borra lo que quede y audita con los conteos de
 * esta pasada). No hay transacción distribuida entre módulos.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { authorize, type Actor, type Role } from './modules/identity/application/authorization';
import { AuthorizationError } from './modules/identity/application/errors';
import { createIdentityFor } from './modules/identity/infrastructure/composition';
import * as identitySchema from './modules/identity/infrastructure/schema';
import { createAssessmentService } from './modules/assessment/application/service';
import { createDrizzlePlacementRepository } from './modules/assessment/infrastructure/repository';
import * as assessmentSchema from './modules/assessment/infrastructure/schema';
import { createLearnerService } from './modules/learner/application/service';
import { createDrizzleLearnerRepository } from './modules/learner/infrastructure/repository';
import * as learnerSchema from './modules/learner/infrastructure/schema';
import { createPlanningService } from './modules/planning/application/service';
import { createDrizzlePlanningRepository } from './modules/planning/infrastructure/repository';
import * as planningSchema from './modules/planning/infrastructure/schema';
import { createDrizzleNotificationsRepository } from './modules/notifications/infrastructure/repository';
import * as notificationsSchema from './modules/notifications/infrastructure/schema';
import type {
	PlacementContentDirectory,
	PlacementContentGateway,
	PlacementLearnerGateway
} from './ports/assessment';
import type { SelfAssessmentSource } from './ports/learner';
import { eraseReadingP8ForReset } from './reading-p8-privacy';
import { eraseGeneratedExercisesForLearner } from './generated-exercises-privacy';
import type {
	PlanningAssessmentGateway,
	PlanningContentGateway,
	PlanningLearnerGateway
} from './ports/planning';

export type LearnerResetSource = 'account' | 'cli';

/** Conteos por tabla (nombres reales de tabla, sin esquema) de un reset. */
export interface LearnerResetCountsByTable {
	placement_sessions: number;
	estimates: number;
	score_observations: number;
	learner_items: number;
	profiles: number;
	plan_snapshots: number;
	plan_adjustments: number;
	slot_completions: number;
	/** H-811 · Libreta (solo se listan si se borraron filas). */
	notebook_entries?: number;
	notebook_occurrences?: number;
	notebook_tombstones?: number;
	/**
	 * H-201: intentos y review logs. Solo aparecen si se borraron filas (>0);
	 * sin intentos, el contrato de #190 sigue siendo las 8 claves de arriba.
	 */
	attempts?: number;
	review_logs?: number;
	/** H-204: sesiones de práctica; solo se lista si se borraron filas (>0). */
	practice_sessions?: number;
	/**
	 * H-208: avisos, preferencias y suscripciones push del aprendiz; solo se
	 * listan si se borraron filas (>0). Sin ellas, el contrato de #190 sigue
	 * siendo las 8 claves de arriba.
	 */
	notifications?: number;
	notification_preferences?: number;
	push_subscriptions?: number;
	/** H-808: solo se listan si se borraron filas (>0). */
	practice_articles?: number;
	reading_p8_captures?: number;
	reading_p8_sets?: number;
	reading_p8_answers?: number;
	/** H-810: solo se listan si se borraron filas (>0). */
	generated_exercises?: number;
	generated_exercise_audio?: number;
}

export interface LearnerResetResult {
	status: 'reset';
	learnerId: string;
	source: LearnerResetSource;
	/** Id interno del aprendiz que ejecuta (cuenta) o null (CLI). */
	actorId: string | null;
	/** Conteos por tabla (sin esquema); alias de `deletedByTable`. */
	deleted: LearnerResetCountsByTable;
	/** Conteos por tabla (sin esquema); alias de `deleted`. */
	deletedByTable: LearnerResetCountsByTable;
	total: number;
	auditAction: 'learner.progress_reset';
	/** La auditoría la escribe identity; no devuelve id (null). */
	auditId: string | null;
}

export type LearnerResetByEmailOutcome =
	| LearnerResetResult
	| { status: 'not_found' }
	| { status: 'not_learner' }
	| { status: 'disabled' };

export interface LearnerResetOptions {
	source?: LearnerResetSource;
	actorId?: string | null;
}

export interface LearnerResetService {
	/** ¿Está activo `ALLOW_LEARNER_RESET=true` ahora mismo? */
	isAvailable(): boolean;
	/** Reset del propio aprendiz autenticado (autoriza `learner.data.delete`). */
	resetForActor(actor: Actor): Promise<LearnerResetResult>;
	/** Reset por id interno (sin autorización; lo usa el CLI tras resolver el correo). */
	resetById(learnerId: string, options?: LearnerResetOptions): Promise<LearnerResetResult>;
	/** Reset por correo (CLI): resuelve cuenta y exige rol learner. */
	resetByEmail(rawEmail: string, options?: LearnerResetOptions): Promise<LearnerResetByEmailOutcome>;
}

/** El reset está desactivado por flag (`ALLOW_LEARNER_RESET`). */
export class LearnerResetUnavailableError extends Error {
	readonly code = 'reset_disabled' as const;

	constructor() {
		super('El reset de progreso está desactivado (ALLOW_LEARNER_RESET).');
		this.name = 'LearnerResetUnavailableError';
	}
}

/** Flag `ALLOW_LEARNER_RESET`: solo `true` (trim, sin distinguir mayúsculas). */
export function isLearnerResetAllowed(source: NodeJS.ProcessEnv = process.env): boolean {
	return source.ALLOW_LEARNER_RESET?.trim().toLowerCase() === 'true';
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LearnerResetIdentityGateway {
	findAccountByEmail(rawEmail: string): Promise<{ userId: string; role: Role | null } | null>;
	recordLearnerProgressReset(input: {
		learnerId: string;
		actorId?: string | null;
		source: LearnerResetSource;
		counts: Record<string, number>;
		total: number;
	}): Promise<void>;
}

export interface LearnerResetDeps {
	assessment: {
		deleteLearnerData(learnerId: string): Promise<{
			placementSessions: number;
			estimates: number;
			scoreObservations: number;
		}>;
	};
	learner: {
		deleteLearnerData(learnerId: string): Promise<{
			learnerItems: number;
			profiles: number;
			attempts: number;
			reviewLogs: number;
		}>;
	};
	planning: {
		deleteLearnerData(learnerId: string): Promise<{
			planSnapshots: number;
			planAdjustments: number;
			slotCompletions: number;
			practiceSessions: number;
		}>;
	};
	/** H-811: la Libreta borra entries/occurrences/tombstones del aprendiz. */
	notebook?: {
		deleteLearnerData(learnerId: string): Promise<{
			notebookEntries: number;
			notebookOccurrences: number;
			notebookTombstones: number;
		}>;
	};
	/** H-808: borra capturas reading_p8, sets/answers y artículos privados (por aplicación). */
	readingP8?: {
		deleteForReset(learnerId: string): Promise<Record<string, number>>;
	};
	/** H-810: ejercicios generados + audio privado. */
	generated?: {
		deleteForReset(learnerId: string): Promise<Record<string, number>>;
	};
	/** H-208: borra notificaciones, preferencias y suscripciones push (por aplicación). */
	notifications?: {
		deleteAllForUser(userId: string): Promise<{
			notifications: number;
			preferences: number;
			pushSubscriptions: number;
		}>;
	};
	identity: LearnerResetIdentityGateway;
	isAllowed?: () => boolean;
}

export function createLearnerResetService(deps: LearnerResetDeps): LearnerResetService {
	const isAllowed = deps.isAllowed ?? (() => isLearnerResetAllowed());

	async function resetById(
		learnerId: string,
		options: LearnerResetOptions = {}
	): Promise<LearnerResetResult> {
		if (!isAllowed()) throw new LearnerResetUnavailableError();
		if (typeof learnerId !== 'string' || !UUID_PATTERN.test(learnerId)) {
			throw new Error('learner-reset: learnerId no válido');
		}
		const source: LearnerResetSource = options.source ?? 'account';
		const actorId = options.actorId ?? null;

		// Cada módulo borra lo suyo en su propia transacción (hijas antes que padres).
		const assessment = await deps.assessment.deleteLearnerData(learnerId);
		const learning = await deps.learner.deleteLearnerData(learnerId);
		const planning = await deps.planning.deleteLearnerData(learnerId);
		const readingP8 = deps.readingP8 ? await deps.readingP8.deleteForReset(learnerId) : {};
		const generated = deps.generated ? await deps.generated.deleteForReset(learnerId) : {};
		const notif = deps.notifications
			? await deps.notifications.deleteAllForUser(learnerId)
			: { notifications: 0, preferences: 0, pushSubscriptions: 0 };
		// H-811 · H-608: la Libreta entra en el reset de progreso (borrado real
		// y tombstones), a través de su gateway.
		const notebook = deps.notebook ? await deps.notebook.deleteLearnerData(learnerId) : null;

		const deleted: LearnerResetCountsByTable = {
			placement_sessions: assessment.placementSessions,
			estimates: assessment.estimates,
			score_observations: assessment.scoreObservations,
			learner_items: learning.learnerItems,
			profiles: learning.profiles,
			plan_snapshots: planning.planSnapshots,
			plan_adjustments: planning.planAdjustments,
			slot_completions: planning.slotCompletions
		};
		// H-201/H-204: los intentos/review logs/sesiones solo se listan si se borraron filas.
		if (learning.attempts > 0) deleted.attempts = learning.attempts;
		if (learning.reviewLogs > 0) deleted.review_logs = learning.reviewLogs;
		if (planning.practiceSessions > 0) deleted.practice_sessions = planning.practiceSessions;
		// H-208: avisos/preferencias/suscripciones solo si se borraron filas.
		if ((readingP8.practice_articles ?? 0) > 0) deleted.practice_articles = readingP8.practice_articles;
		if ((readingP8.reading_p8_captures ?? 0) > 0) deleted.reading_p8_captures = readingP8.reading_p8_captures;
		if ((readingP8.reading_p8_sets ?? 0) > 0) deleted.reading_p8_sets = readingP8.reading_p8_sets;
		if ((readingP8.reading_p8_answers ?? 0) > 0) deleted.reading_p8_answers = readingP8.reading_p8_answers;
		if ((generated.generated_exercises ?? 0) > 0) deleted.generated_exercises = generated.generated_exercises;
		if ((generated.generated_exercise_audio ?? 0) > 0) deleted.generated_exercise_audio = generated.generated_exercise_audio;
		if (notif.notifications > 0) deleted.notifications = notif.notifications;
		if (notif.preferences > 0) deleted.notification_preferences = notif.preferences;
		if (notif.pushSubscriptions > 0) deleted.push_subscriptions = notif.pushSubscriptions;
		if (notebook && notebook.notebookEntries > 0) deleted.notebook_entries = notebook.notebookEntries;
		if (notebook && notebook.notebookOccurrences > 0) {
			deleted.notebook_occurrences = notebook.notebookOccurrences;
		}
		if (notebook && notebook.notebookTombstones > 0) {
			deleted.notebook_tombstones = notebook.notebookTombstones;
		}
		const total =
			deleted.placement_sessions +
			deleted.estimates +
			deleted.score_observations +
			deleted.learner_items +
			deleted.profiles +
			deleted.plan_snapshots +
			deleted.plan_adjustments +
			deleted.slot_completions +
			(deleted.attempts ?? 0) +
			(deleted.review_logs ?? 0) +
			(deleted.practice_sessions ?? 0) +
			(deleted.notifications ?? 0) +
			(deleted.notification_preferences ?? 0) +
			(deleted.push_subscriptions ?? 0) +
			(deleted.notebook_entries ?? 0) +
			(deleted.notebook_occurrences ?? 0) +
			(deleted.notebook_tombstones ?? 0) +
			(deleted.practice_articles ?? 0) +
			(deleted.reading_p8_captures ?? 0) +
			(deleted.reading_p8_sets ?? 0) +
			(deleted.reading_p8_answers ?? 0) +
			(deleted.generated_exercises ?? 0) +
			(deleted.generated_exercise_audio ?? 0);

		await deps.identity.recordLearnerProgressReset({
			learnerId,
			actorId,
			source,
			counts: { ...deleted },
			total
		});
		return {
			status: 'reset',
			learnerId,
			source,
			actorId,
			deleted,
			deletedByTable: { ...deleted },
			total,
			auditAction: 'learner.progress_reset',
			auditId: null
		};
	}

	async function resetForActor(actor: Actor): Promise<LearnerResetResult> {
		if (!isAllowed()) throw new LearnerResetUnavailableError();
		const decision = authorize(actor, 'learner.data.delete', { ownerId: actor.userId });
		if (!decision.allowed) throw new AuthorizationError(decision);
		return resetById(actor.userId, { source: 'account', actorId: actor.userId });
	}

	async function resetByEmail(
		rawEmail: string,
		options: LearnerResetOptions = {}
	): Promise<LearnerResetByEmailOutcome> {
		if (!isAllowed()) return { status: 'disabled' };
		const account = await deps.identity.findAccountByEmail(rawEmail);
		if (!account) return { status: 'not_found' };
		if (account.role !== 'learner') return { status: 'not_learner' };
		return resetById(account.userId, {
			source: options.source ?? 'cli',
			actorId: options.actorId ?? null
		});
	}

	return {
		isAvailable: () => isAllowed(),
		resetForActor,
		resetById,
		resetByEmail
	};
}

export interface CreateLearnerResetForOptions {
	/** Secreto para el hasher de identity (la auditoría no lo usa); por defecto `AUTH_SECRET`. */
	authSecret?: string;
	isAllowed?: () => boolean;
}

/**
 * Construye el orquestador sobre un pool de PostgreSQL (para CLI/scripts y
 * tests de integración). Las services de los módulos se montan solo para el
 * borrado: sus dependencias de contenido/assessment/learner son inertes y no
 * se llaman en este flujo. La auditoría usa la service de identity.
 */
export function createLearnerResetFor(
	pool: pg.Pool,
	options: CreateLearnerResetForOptions = {}
): LearnerResetService {
	const authSecret = options.authSecret ?? process.env.AUTH_SECRET ?? 'learner-reset-audit-only';
	const clock = { now: () => new Date() };

	const assessmentService = createAssessmentService({
		repository: createDrizzlePlacementRepository(drizzle(pool, { schema: assessmentSchema })),
		content: {} as unknown as PlacementContentGateway,
		contentDirectory: {} as unknown as PlacementContentDirectory,
		learner: {} as unknown as PlacementLearnerGateway,
		clock,
		ids: { next: () => randomUUID() }
	});
	const learnerService = createLearnerService({
		repository: createDrizzleLearnerRepository(drizzle(pool, { schema: learnerSchema })),
		selfAssessmentSource: {} as unknown as SelfAssessmentSource,
		clock,
		ids: { v7: () => randomUUID() },
		fsrs: { enableFuzz: false }
	});
	const planningService = createPlanningService({
		repository: createDrizzlePlanningRepository(drizzle(pool, { schema: planningSchema })),
		content: {} as unknown as PlanningContentGateway,
		assessment: {} as unknown as PlanningAssessmentGateway,
		learner: {} as unknown as PlanningLearnerGateway,
		clock,
		ids: { next: () => randomUUID() }
	});
	const identityService = createIdentityFor(
		drizzle(pool, { schema: identitySchema }),
		authSecret
	);
	const notificationsRepository = createDrizzleNotificationsRepository(
		drizzle(pool, { schema: notificationsSchema })
	);

	return createLearnerResetService({
		assessment: { deleteLearnerData: (learnerId) => assessmentService.deleteLearnerData(learnerId) },
		learner: { deleteLearnerData: (learnerId) => learnerService.deleteLearnerData(learnerId) },
		planning: { deleteLearnerData: (learnerId) => planningService.deleteLearnerData(learnerId) },
		readingP8: {
			deleteForReset: (learnerId) => eraseReadingP8ForReset(pool, learnerId)
		},
		generated: {
			deleteForReset: (learnerId) => eraseGeneratedExercisesForLearner(pool, learnerId)
		},
		notifications: {
			deleteAllForUser: (userId) => notificationsRepository.deleteAllForUser(userId)
		},
		notebook: {
			deleteLearnerData: async (learnerId) => {
				const occ = await pool.query('delete from learner.notebook_occurrences where learner_id=$1', [learnerId]);
				const entries = await pool.query('delete from learner.notebook_entries where learner_id=$1', [learnerId]);
				const tombstones = await pool.query(
					'delete from learner.notebook_tombstones where learner_id=$1',
					[learnerId]
				);
				return {
					notebookEntries: entries.rowCount ?? 0,
					notebookOccurrences: occ.rowCount ?? 0,
					notebookTombstones: tombstones.rowCount ?? 0
				};
			}
		},
		identity: {
			findAccountByEmail: (rawEmail) => identityService.findAccountByEmail(rawEmail),
			recordLearnerProgressReset: (input) => identityService.recordLearnerProgressReset(input)
		},
		...(options.isAllowed ? { isAllowed: options.isAllowed } : {})
	});
}
