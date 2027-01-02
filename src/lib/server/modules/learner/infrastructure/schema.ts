/**
 * Esquema `learner` para R1 (H-102, H-105, H-201): `profiles`, `learner_items`,
 * `attempts` y `review_logs`. Fuente: arquitectura §7, srs.md §6, plan.md §9,
 * modelo-datos §3.3.
 *
 * Decisiones de implementación R1 (documentadas también en el informe de
 * H-102/H-105; el arquitecto actualizará `docs/specs/modelo-datos.md`):
 * - `profiles` añade las columnas de plan.md §9 (`sessions_per_week`,
 *   `session_days`, `exam_date`, `horizon_months`) y tres columnas de H-105:
 *   `interests text[]`, `self_assessment jsonb` (blob versionado con respuestas
 *   + priors 182/172/162, σ15, peso bajo) y `updated_at`. H-108 convertirá los
 *   priors en `assessment.estimates`.
 * - `learner_items` añade `created_at`/`updated_at` (orden "el más antiguo" de
 *   srs §5.3 y auditoría básica).
 * - Las tarjetas FSRS se guardan como JSONB con fechas ISO 8601 (ver
 *   `src/lib/shared/fsrs/scheduling.ts`); son nulables: la receptiva nace en
 *   `noticed` y la productiva en `recognized`.
 *
 * FKs entre esquemas (H-002 prohíbe importar el schema de identity/content):
 * se declaran en el SQL de la migración `drizzle/0002_*`:
 *   profiles.learner_id → identity.users(id) on delete cascade
 *   learner_items.learner_id → identity.users(id) on delete cascade
 *   learner_items.sense_id → content.lexical_senses(id)
 *   learner_items.structure_id → content.grammar_structures(id)
 * Y en `drizzle/0006_learner_attempts.sql` (H-201):
 *   attempts.learner_id → identity.users(id) on delete cascade
 *   attempts.exam_item_id → content.exam_items(id)
 *   attempts/review_logs.learner_item_id → learner_items(id) cascade;
 *   review_logs.attempt_id → attempts(id) cascade (único: 1 ReviewLog por Attempt)
 * `attempts` es append-only (sin UPDATE/DELETE de aplicación; el reset #190
 * borra por aprendiz). `review_logs` no tiene `learner_id`: se une por
 * `attempt_id`/`learner_item_id`. `contexts` y el outbox quedan para R2/H-205
 * (no hay tabla outbox en R1: `AttemptRecorded`/`ItemStateChanged` no se emiten).
 */
import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	smallint,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import type { StoredFsrsCard } from '../../../../shared/fsrs/scheduling';
import type { LearnerAttemptResult } from '../../../ports/learner';
import type { ConsecutiveAgain } from '../domain/learner';
import type { SelfAssessmentRecord } from '../domain/self-assessment';

export const learnerSchema = pgSchema('learner');

export const profiles = learnerSchema.table(
	'profiles',
	{
		learnerId: uuid('learner_id').primaryKey(),
		timezone: text('timezone').notNull().default('America/Bogota'),
		sessionTargetMinutes: integer('session_target_minutes').notNull().default(18),
		newItemsPerDay: integer('new_items_per_day').notNull().default(10),
		corePacePerDay: integer('core_pace_per_day').notNull().default(4),
		speechLocale: text('speech_locale').notNull().default('en-US'),
		// plan.md §9 (preferencias de capa 3)
		sessionsPerWeek: integer('sessions_per_week').notNull().default(6),
		sessionDays: smallint('session_days')
			.array()
			.notNull()
			.default(sql`'{1,2,3,4,5,6}'::smallint[]`),
		examDate: date('exam_date', { mode: 'string' }),
		horizonMonths: integer('horizon_months').notNull().default(12),
		// H-105 (R1): intereses para el input y autoevaluación con prior calculado
		interests: text('interests')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		selfAssessment: jsonb('self_assessment').$type<SelfAssessmentRecord | null>(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		check(
			'profiles_session_target_minutes_check',
			sql`${t.sessionTargetMinutes} between 5 and 60`
		),
		check('profiles_speech_locale_check', sql`${t.speechLocale} in ('en-US','en-GB')`),
		check('profiles_sessions_per_week_check', sql`${t.sessionsPerWeek} between 2 and 7`),
		check('profiles_horizon_months_check', sql`${t.horizonMonths} >= 1`),
		check(
			'profiles_session_days_check',
			sql`${t.sessionDays} <@ array[1,2,3,4,5,6,7]::smallint[]`
		)
	]
);

export const learnerItems = learnerSchema.table(
	'learner_items',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		senseId: uuid('sense_id'),
		structureId: uuid('structure_id'),
		masteryState: text('mastery_state').notNull(),
		receptiveFsrs: jsonb('receptive_fsrs').$type<StoredFsrsCard | null>(),
		productiveFsrs: jsonb('productive_fsrs').$type<StoredFsrsCard | null>(),
		advanceDays: date('advance_days', { mode: 'string' })
			.array()
			.notNull()
			.default(sql`'{}'::date[]`),
		consecutiveAgain: jsonb('consecutive_again')
			.$type<ConsecutiveAgain>()
			.notNull()
			.default(sql`'{"receptive": 0, "productive": 0}'::jsonb`),
		origin: text('origin').notNull(),
		/**
		 * H-303: captura que creó este ítem (`applyCaptureTriage`); null si el
		 * ítem preexistía o no lo creó una captura. Interno (sin texto/PII, sin
		 * FK entre módulos); no se expone en API/pull. Se usa para decidir si un
		 * retiro de triage puede borrar el ítem (`captured`, sin intentos, sin
		 * otra captura/contexto que lo referencie).
		 */
		captureId: uuid('capture_id'),
		/** Encargo final 51: ítem retirado de la cola cuando cambia el significado; historial intacto. */
		retiredAt: timestamp('retired_at', { withTimezone: true }),
		/** H-802 · H-304/H-201: última promoción captured→noticed (cuenta RN-01 del día). */
		promotedAt: timestamp('promoted_at', { withTimezone: true }),
		version: integer('version').notNull().default(1),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		/**
		 * H-205: número de la secuencia global `sync.server_seq` para el pull de
		 * sync. Lo asigna el trigger `learner_items_set_server_seq` (migración
		 * 0010) en INSERT/UPDATE; la aplicación no lo escribe.
		 */
		serverSeq: bigint('server_seq', { mode: 'number' }).notNull()
	},
	(t) => [
		index('learner_items_learner_seq').on(t.learnerId, t.serverSeq),
		uniqueIndex('learner_items_one_per_sense')
			.on(t.learnerId, t.senseId)
			.where(sql`${t.senseId} is not null`),
		uniqueIndex('learner_items_one_per_structure')
			.on(t.learnerId, t.structureId)
			.where(sql`${t.structureId} is not null`),
		index('learner_items_learner').on(t.learnerId),
		check(
			'learner_items_mastery_state_check',
			sql`${t.masteryState} in ('captured','noticed','recognized','produced_cued','produced_free','transferred')`
		),
		check(
			'learner_items_origin_check',
			sql`${t.origin} in ('capture','core','placement','tutor','error_review','dictogloss')`
		),
		check(
			'learner_items_exactly_one_target',
			sql`(${t.senseId} is null) <> (${t.structureId} is null)`
		),
		check(
			'learner_items_receptive_required',
			sql`${t.masteryState} = 'captured' or ${t.receptiveFsrs} is not null`
		),
		check(
			'learner_items_productive_required',
			sql`${t.masteryState} in ('captured','noticed') or ${t.productiveFsrs} is not null`
		)
	]
);

/**
 * Encargo final 50/54 · posición de lectura por parte (capítulo) y escala de
 * letra. La parte actual del libro se deriva de la posición más reciente del
 * libro; se borra con el aprendiz y con el capítulo (FK en la migración 0039).
 * No participa en sync de H-205 (solo lectura local/poseedor); entra en
 * exportación/borrado del aprendiz.
 */
export const readingPositions = learnerSchema.table(
	'reading_positions',
	{
		learnerId: uuid('learner_id').notNull(),
		chapterId: uuid('chapter_id').notNull(),
		pageIndex: integer('page_index').notNull().default(0),
		anchorOffset: integer('anchor_offset').notNull().default(0),
		fontScale: text('font_scale').notNull().default('m'),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		primaryKey({ columns: [t.learnerId, t.chapterId] }),
		index('reading_positions_learner_updated').on(t.learnerId, t.updatedAt),
		check('reading_positions_page_index_check', sql`${t.pageIndex} >= 0`),
		check('reading_positions_anchor_offset_check', sql`${t.anchorOffset} >= 0`),
		check('reading_positions_font_scale_check', sql`${t.fontScale} in ('s','m','l')`)
	]
);

/**
 * Nota DEV 44 · Speaking P1 en la app (H-807/CU-62): una fila por intento
 * (ronda 1/2) de `speak-01`. Guarda `transcript` y `feedback` (listas
 * `strengths`/`nextSteps`) para la Libreta (H-811); el audio vive en H-412
 * (no aquí), sin FK cross-módulo. Se borra con el aprendiz y entra en
 * exportación/borrado H-608; no es un Attempt ni toca FSRS/estimación.
 */
export const speakingPracticeAttempts = learnerSchema.table(
	'speaking_practice_attempts',
	{
		id: uuid('id').primaryKey().notNull(),
		learnerId: uuid('learner_id').notNull(),
		taskRef: text('task_ref').notNull().default('speak-01'),
		/** Día de práctica (UTC, `YYYY-MM-DD`): máximo una repetición por tarea/día. */
		practiceDay: date('practice_day', { mode: 'string' }).notNull(),
		round: integer('round').notNull(),
		speechAssessmentId: uuid('speech_assessment_id'),
		speechAttemptId: uuid('speech_attempt_id'),
		transcript: text('transcript'),
		feedback: jsonb('feedback'),
		status: text('status').notNull().default('pending'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		index('speaking_practice_attempts_learner').on(t.learnerId, t.practiceDay, t.createdAt),
		unique('speaking_practice_attempts_round_unique').on(
			t.learnerId,
			t.taskRef,
			t.practiceDay,
			t.round
		),
		unique('speaking_practice_attempts_speech_attempt_unique').on(
			t.learnerId,
			t.taskRef,
			t.speechAttemptId
		),
		check('speaking_practice_attempts_task_ref_check', sql`${t.taskRef} = 'speak-01'`),
		check('speaking_practice_attempts_round_check', sql`${t.round} in (1,2)`),
		check(
			'speaking_practice_attempts_status_check',
			sql`${t.status} in ('pending','feedback','unavailable','failed')`
		)
	]
);

/**
 * H-201 · `learner.attempts` (xAPI; append-only; id = UUID generado en el
 * cliente, PK → deduplica reintentos) y `learner.review_logs` (una fila por
 * intento calificado; `attempt_id` único).
 *
 * Decisiones R1 documentadas en el informe H-201 (el arquitecto actualizará
 * `docs/specs/modelo-datos.md`):
 * - `server_seq` usa la secuencia `learner.attempts_server_seq` (creada en el
 *   SQL de la migración 0006) para el cursor de sync futuro (H-205).
 * - `pending_evaluation` NO es columna: viaja en `attempts.result`
 *   (`{pendingEvaluation:true}`), sin `ReviewLog` ni cambio de FSRS/estado.
 * - FKs (en SQL las de identity/content; Drizzle las locales):
 *   attempts.learner_id → identity.users(id) on delete cascade;
 *   attempts.exam_item_id → content.exam_items(id);
 *   attempts.learner_item_id → learner_items(id) on delete cascade;
 *   review_logs.attempt_id → attempts(id) on delete cascade;
 *   review_logs.learner_item_id → learner_items(id) on delete cascade.
 *   Las cascadas permiten borrar cuenta/reset (#190) sin bloquearse.
 * - `review_logs.fsrs_before` es la tarjeta de la pista revisada antes de la
 *   revisión (nunca null en H-201: la pista existe); `fsrs_after`, la tarjeta
 *   serializada tras la revisión. `reviewed_at` = `occurred_at` del intento.
 */
export const attempts = learnerSchema.table(
	'attempts',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		learnerItemId: uuid('learner_item_id').references(() => learnerItems.id, {
			onDelete: 'cascade'
		}),
		taskId: uuid('task_id'),
		activityType: text('activity_type').notNull(),
		track: text('track'),
		examPart: text('exam_part').notNull(),
		subskillCodes: text('subskill_codes').array().notNull(),
		verb: text('verb').notNull(),
		response: jsonb('response').notNull(),
		result: jsonb('result').$type<LearnerAttemptResult | null>(),
		occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
		receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
		examItemId: uuid('exam_item_id'),
		family: text('family'),
		clockSkew: boolean('clock_skew').notNull().default(false),
		// H-205: el cursor de pull es la secuencia global `sync.server_seq`
		// (migración 0010); `learner.attempts_server_seq` queda solo para los
		// intentos anteriores a 0010. El trigger de UPDATE bumpea al evaluar.
		serverSeq: bigint('server_seq', { mode: 'number' })
			.notNull()
			.default(sql`nextval('sync.server_seq')`)
	},
	(t) => [
		index('attempts_learner_occurred').on(t.learnerId, t.occurredAt),
		index('attempts_item')
			.on(t.learnerItemId, t.occurredAt)
			.where(sql`${t.learnerItemId} is not null`),
		index('attempts_learner_seq').on(t.learnerId, t.serverSeq),
		check(
			'attempts_track_check',
			sql`${t.track} is null or ${t.track} in ('receptive','productive')`
		),
		check(
			'attempts_family_check',
			sql`${t.family} is null or ${t.family} in ('recognition','cued_recall','production','free_production','first_encounter','self_reported')`
		),
		check('attempts_subskill_codes_check', sql`cardinality(${t.subskillCodes}) >= 1`)
	]
);

export const reviewLogs = learnerSchema.table(
	'review_logs',
	{
		id: uuid('id').primaryKey(),
		attemptId: uuid('attempt_id')
			.notNull()
			.references(() => attempts.id, { onDelete: 'cascade' }),
		learnerItemId: uuid('learner_item_id')
			.notNull()
			.references(() => learnerItems.id, { onDelete: 'cascade' }),
		track: text('track').notNull(),
		grade: text('grade').notNull(),
		stateBefore: text('state_before').notNull(),
		stateAfter: text('state_after').notNull(),
		fsrsBefore: jsonb('fsrs_before').$type<StoredFsrsCard | null>(),
		fsrsAfter: jsonb('fsrs_after').$type<StoredFsrsCard>().notNull(),
		mappingVersion: text('mapping_version').notNull(),
		paramsVersion: text('params_version').notNull(),
		fsrsLibVersion: text('fsrs_lib_version').notNull(),
		reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull()
	},
	(t) => [
		uniqueIndex('review_logs_attempt_unique').on(t.attemptId),
		index('review_logs_item').on(t.learnerItemId, t.reviewedAt),
		check('review_logs_track_check', sql`${t.track} in ('receptive','productive')`),
		check('review_logs_grade_check', sql`${t.grade} in ('again','hard','good','easy')`),
		check(
			'review_logs_state_before_check',
			sql`${t.stateBefore} in ('captured','noticed','recognized','produced_cued','produced_free','transferred')`
		),
		check(
			'review_logs_state_after_check',
			sql`${t.stateAfter} in ('captured','noticed','recognized','produced_cued','produced_free','transferred')`
		)
	]
);

/**
 * H-303 · `learner.contexts` (modelo-datos §3.3; RN-02; ADR-010): frases de
 * contexto de un `LearnerItem`. `book` = frase privada del libro (nunca sale
 * del espacio del estudiante); `authentic`/`personal` = aportadas por el
 * estudiante en H-304/H-403. `source` = `capture_id` (crudo) para las de
 * captura; `now_you`/otros en H-304. `text` ≤400 (recorte determinista en
 * límite de palabra al crear desde captura). `server_seq` lo asigna el trigger
 * `contexts_set_server_seq` (migración 0015) en INSERT/UPDATE; la aplicación no
 * lo escribe. `learner_id` sin FK (como el resto de learner); `learner_item_id`
 * FK cascade (`on delete cascade`): al borrar un ítem por re-triage, sus
 * contextos desaparecen.
 */
export const contexts = learnerSchema.table(
	'contexts',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		learnerItemId: uuid('learner_item_id')
			.notNull()
			.references(() => learnerItems.id, { onDelete: 'cascade' }),
		kind: text('kind').notNull(),
		text: text('text').notNull(),
		source: text('source'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		serverSeq: bigint('server_seq', { mode: 'number' }).notNull()
	},
	(t) => [
		index('contexts_item').on(t.learnerItemId),
		uniqueIndex('contexts_item_source')
			.on(t.learnerItemId, t.source)
			.where(sql`${t.source} is not null`),
		index('contexts_learner_seq').on(t.learnerId, t.serverSeq),
		check('contexts_kind_check', sql`${t.kind} in ('authentic','personal','book')`),
		check('contexts_text_length_check', sql`length(${t.text}) <= 400`)
	]
);

/**
 * H-305 · `learner.chapter_finishes` (migración 0017): un capítulo terminado por
 * el dueño y el snapshot “Spot it” de marcos C-07 notificados. `phrase` es
 * privada del dueño (ADR-010): nunca a admin/tutor/otros/logs/auditoría/LLM.
 * Sin FK cross-módulo (`chapter_id` es de content; la pertenencia la valida
 * content al detectar). No viaja por sync (fin de capítulo online); contexts e
 * items sí. Se borra en el reset #190.
 */
export const chapterFinishes = learnerSchema.table(
	'chapter_finishes',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		chapterId: uuid('chapter_id').notNull(),
		finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
		frames: jsonb('frames').$type<ChapterFinishFrame[]>().notNull().default(sql`'[]'::jsonb`)
	},
	(t) => [
		uniqueIndex('chapter_finishes_learner_chapter').on(t.learnerId, t.chapterId),
		index('chapter_finishes_learner_finished').on(t.learnerId, t.finishedAt)
	]
);

/**
 * H-304 · Primer encuentro completado con RN-01 lleno: el ítem sigue
 * `captured` (Attempt `first_encounter` ya registrado, sin FSRS) hasta que haya
 * cupo en `pending_for` (día local) y se promueva a `noticed` + receptiva.
 */
export const firstEncounterPending = learnerSchema.table(
	'first_encounter_pending',
	{
		learnerItemId: uuid('learner_item_id')
			.primaryKey()
			.references(() => learnerItems.id, { onDelete: 'cascade' }),
		learnerId: uuid('learner_id').notNull(),
		attemptId: uuid('attempt_id').notNull(),
		pendingFor: date('pending_for', { mode: 'string' }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull()
	},
	(t) => [index('first_encounter_pending_learner_for').on(t.learnerId, t.pendingFor)]
);

export type ChapterFinishFrame = {
	frameId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	phrase: string;
	match: { start: number; end: number };
	wave: 1 | 2;
	noticedAt: string;
};

/**
 * H-307/H-309 · Corrección al momento de la frase propia (RN-97/RN-99). Una
 * fila por Attempt; **sin la frase** (sigue en `learner.attempts`).
 * `status`: done (veredicto+explicación), failed (fallo tras reintento),
 * not_authorized (sin `llm_transfer`, 0 llamada). `reported` para admin.
 *
 * H-309 (0031): `tip_fragment`/`tip_note` (consejo de naturalidad, ambos o
 * ninguno), `context` (chunk/sense/definition para reintentar sin releer el
 * FirstEncounter), `retry_of`/`retry_index` (0 = intento inicial; 1/2 =
 * reintentos; máximo 2). `attempt_id` sigue siendo el Attempt de la frase.
 */
export const sentenceFeedback = learnerSchema.table(
	'sentence_feedback',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		attemptId: uuid('attempt_id')
			.notNull()
			.references(() => attempts.id, { onDelete: 'cascade' }),
		learnerItemId: uuid('learner_item_id').references(() => learnerItems.id, {
			onDelete: 'cascade'
		}),
		senseId: uuid('sense_id'),
		status: text('status').notNull(),
		verdict: text('verdict'),
		explanation: text('explanation'),
		example: text('example'),
		tipFragment: text('tip_fragment'),
		tipNote: text('tip_note'),
		context: jsonb('context').$type<{ chunk: string; sense: string; definition: string } | null>(),
		retryOf: uuid('retry_of').references(() => attempts.id, { onDelete: 'cascade' }),
		retryIndex: integer('retry_index').notNull().default(0),
		failureCode: text('failure_code'),
		promptVersion: text('prompt_version').notNull().default('sentence-feedback-v1'),
		reported: boolean('reported').notNull().default(false),
		reportedAt: timestamp('reported_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull()
	},
	(t) => [
		unique('sentence_feedback_attempt_unique').on(t.attemptId),
		uniqueIndex('sentence_feedback_retry_unique')
			.on(t.retryOf, t.retryIndex)
			.where(sql`${t.retryOf} is not null`),
		index('sentence_feedback_learner').on(t.learnerId),
		index('sentence_feedback_reported')
			.on(t.reportedAt)
			.where(sql`${t.reported} = true`),
		check('sentence_feedback_status_check', sql`${t.status} in ('done', 'failed', 'not_authorized')`),
		check(
			'sentence_feedback_verdict_check',
			sql`${t.verdict} is null or ${t.verdict} in ('correct', 'minor', 'incorrect')`
		),
		check(
			'sentence_feedback_failure_code_check',
			sql`${t.failureCode} is null or ${t.failureCode} in ('timeout', 'network', 'invalid_output', 'provider_error')`
		),
		check(
			'sentence_feedback_status_shape_check',
			sql`(${t.status} = 'done' and ${t.verdict} is not null and ${t.explanation} is not null and ${t.failureCode} is null)
			 or (${t.status} = 'failed' and ${t.verdict} is null and ${t.explanation} is null and ${t.example} is null and ${t.failureCode} is not null)
			 or (${t.status} = 'not_authorized' and ${t.verdict} is null and ${t.explanation} is null and ${t.example} is null and ${t.failureCode} is null)`
		),
		check(
			'sentence_feedback_tip_shape_check',
			sql`(${t.tipFragment} is null and ${t.tipNote} is null) or (${t.tipFragment} is not null and ${t.tipNote} is not null)`
		),
		check(
			'sentence_feedback_tip_status_check',
			sql`${t.status} = 'done' or (${t.tipFragment} is null and ${t.tipNote} is null)`
		),
		check(
			'sentence_feedback_retry_shape_check',
			sql`(${t.retryOf} is null and ${t.retryIndex} = 0) or (${t.retryOf} is not null and ${t.retryIndex} in (1, 2))`
		)
	]
);

export type LearnerProfileRow = typeof profiles.$inferSelect;
export type LearnerItemRow = typeof learnerItems.$inferSelect;
export type LearnerContextRow = typeof contexts.$inferSelect;
export type AttemptRow = typeof attempts.$inferSelect;
export type ReviewLogRow = typeof reviewLogs.$inferSelect;
export type ChapterFinishRow = typeof chapterFinishes.$inferSelect;
export type FirstEncounterPendingRow = typeof firstEncounterPending.$inferSelect;
