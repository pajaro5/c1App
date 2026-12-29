/**
 * Esquema `assessment` — R1/R2 (H-104, H-106, H-107, H-108).
 *
 * Dueño: módulo assessment. Ningún otro módulo importa este archivo ni consulta
 * estas tablas; se habla con su capa `application` o por eventos (H-002).
 *
 * Fuentes: docs/specs/modelo-datos.md §3.4, docs/specs/puntuacion.md §9.
 * Migraciones: `drizzle/0003_assessment` (placement_sessions) y
 * `drizzle/0004_assessment` (estimates + score_observations).
 *
 * Columna extra respecto de la spec (decisión del lead para H-104/H-106):
 * `placement_sessions.result jsonb` guarda el avance y el resultado de la
 * evaluación inicial bloque 1 (vocabulario, PHaVE y etapa 1) para que H-106
 * muestre el resultado y H-108 lea la banda inicial PHaVE y el rango de
 * vocabulario. Forma: `StoredPlacementResult` en `domain/placement.ts`.
 *
 * La FK `content_release_id → content.content_releases(id)` y la self-FK de
 * `score_observations.superseded_by` se añaden en SQL a mano en la migración
 * (H-002 / Drizzle no genera esas FKs desde el schema).
 */
import { desc, sql } from 'drizzle-orm';
import {
	boolean,
	check,
	index,
	integer,
	jsonb,
	numeric,
	pgSchema,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import type { StoredPlacementResult } from '../domain/placement';

export const assessmentSchema = pgSchema('assessment');

/**
 * Evaluación inicial: una fila por aprendiz y bloque (1–3). En R1 se crea la
 * fila del bloque 1 perezosamente en el primer `?/answer` válido de H-106.
 *
 * `status` pasa a `completed` al terminar la etapa 1 (H-107); `stage2_route`
 * guarda la ruta asignada (RN-44) y `completed_at` el fin del bloque 1.
 */
export const placementSessions = assessmentSchema.table(
	'placement_sessions',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		/** H-405: `initial` (C-01/C-02) o `reassessment` (C-10, semana 3). */
		round: text('round').notNull().default('initial'),
		block: integer('block').notNull(),
		status: text('status').notNull(),
		stage2Route: text('stage2_route'),
		contentReleaseId: text('content_release_id').notNull(),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		completedAt: timestamp('completed_at', { withTimezone: true }),
		/** Extra H-104/H-106/H-107: avance y resultado del bloque 1. */
		result: jsonb('result').$type<StoredPlacementResult>()
	},
	(t) => [
		unique('placement_sessions_learner_round_block').on(t.learnerId, t.round, t.block),
		index('placement_sessions_learner').on(t.learnerId),
		check('placement_sessions_round_check', sql`${t.round} in ('initial', 'reassessment')`),
		check('placement_sessions_block_check', sql`${t.block} in (1, 2, 3)`),
		check(
			'placement_sessions_status_check',
			sql`${t.status} in ('in_progress', 'completed', 'skipped')`
		),
		check(
			'placement_sessions_stage2_route_check',
			sql`${t.stage2Route} is null or ${t.stage2Route} in ('easy', 'hard')`
		)
	]
);

/**
 * Estimación vigente e histórica por destreza (`estimate-v1`, puntuacion.md §4).
 * La vigente es la última por `computed_at` (desempate por id, UUID v7). No se
 * reescriben filas viejas (RN-08).
 */
export const estimates = assessmentSchema.table(
	'estimates',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		skill: text('skill').notNull(),
		/** Cambridge English Scale; 1 decimal. */
		mean: numeric('mean', { precision: 5, scale: 1, mode: 'number' }).notNull(),
		lo: numeric('lo', { precision: 5, scale: 1, mode: 'number' }).notNull(),
		hi: numeric('hi', { precision: 5, scale: 1, mode: 'number' }).notNull(),
		provisional: boolean('provisional').notNull(),
		source: text('source').notNull(),
		modelVersion: text('model_version').notNull(),
		evidenceCount: integer('evidence_count').notNull().default(0),
		computedAt: timestamp('computed_at', { withTimezone: true }).notNull(),
		/** Desviación típica posterior (puntuacion.md §9); 1 decimal. */
		sd: numeric('sd', { precision: 4, scale: 1, mode: 'number' }).notNull().default(15),
		conversionVersion: text('conversion_version').notNull().default('conversion-v1')
	},
	(t) => [
		index('estimates_current').on(t.learnerId, t.skill, desc(t.computedAt)),
		check(
			'estimates_skill_check',
			sql`${t.skill} in ('reading', 'use_of_english', 'writing', 'listening', 'speaking')`
		),
		check(
			'estimates_source_check',
			sql`${t.source} in ('self_assessment', 'placement', 'reassessment', 'practice', 'mock')`
		),
		check('estimates_interval_check', sql`${t.lo} <= ${t.mean} and ${t.mean} <= ${t.hi}`),
		check('estimates_sd_check', sql`${t.sd} >= 0`)
	]
);

/**
 * Observaciones que alimentan las estimaciones (puntuacion.md §3 y §9).
 * Se guardan todas; las de `self_assessment` documentan el prior (el filtro
 * parte de él y no las vuelve a aplicar). `superseded_by` permite reemplazar
 * una observación por la revisión humana sin contar dos veces la producción.
 */
export const scoreObservations = assessmentSchema.table(
	'score_observations',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		skill: text('skill').notNull(),
		source: text('source').notNull(),
		/** Intento, evaluación o simulacro que la originó (p. ej. placement_session.id). */
		refId: uuid('ref_id'),
		raw: numeric('raw', { precision: 5, scale: 1, mode: 'number' }),
		rawMax: numeric('raw_max', { precision: 5, scale: 1, mode: 'number' }),
		scaleScore: numeric('scale_score', { precision: 5, scale: 1, mode: 'number' }).notNull(),
		belowScale: boolean('below_scale').notNull().default(false),
		sd: numeric('sd', { precision: 4, scale: 1, mode: 'number' }).notNull(),
		conversionVersion: text('conversion_version').notNull(),
		supersededBy: uuid('superseded_by'),
		occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
		recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull()
	},
	(t) => [
		index('score_obs_learner').on(t.learnerId, t.skill, t.occurredAt),
		check(
			'score_observations_skill_check',
			sql`${t.skill} in ('reading', 'use_of_english', 'writing', 'listening', 'speaking')`
		),
		check(
			'score_observations_source_check',
			sql`${t.source} in ('self_assessment', 'placement', 'reassessment', 'part_practice', 'production_llm', 'section_mock', 'full_mock')`
		)
	]
);

/**
 * H-410 · Corridas de calibración de Writing (evaluacion.md §6; llm.md §5).
 *
 * Una fila por `pnpm calibrate`: guarda el combo
 * (prompt/rúbrica/anclas/modelo), las métricas agregadas (sin textos ni bandas
 * por ancla), si §6.1 pasa (`passed`), el disparo automático y la referencia
 * externa (§6.4). La decisión de la puerta es de Pablo/admin: `decision`
 * empieza `pending` y se aprueba/rechaza una sola vez; un run nuevo vuelve a
 * `pending`. El estado vigente es el último run de la combinación actual.
 */
export const calibrationRuns = assessmentSchema.table(
	'calibration_runs',
	{
		id: uuid('id').primaryKey(),
		promptVersion: text('prompt_version').notNull(),
		rubricVersion: text('rubric_version').notNull(),
		anchorSetVersion: text('anchor_set_version').notNull(),
		model: text('model').notNull(),
		metrics: jsonb('metrics').notNull(),
		passed: boolean('passed').notNull(),
		runAt: timestamp('run_at', { withTimezone: true }).notNull(),
		autoTrigger: jsonb('auto_trigger'),
		externalReference: jsonb('external_reference').notNull().default(sql`'{}'::jsonb`),
		decision: text('decision').notNull().default('pending'),
		decidedAt: timestamp('decided_at', { withTimezone: true }),
		decidedBy: text('decided_by'),
		decisionReason: text('decision_reason')
	},
	(t) => [
		index('calibration_runs_combo').on(
			t.promptVersion,
			t.rubricVersion,
			t.anchorSetVersion,
			t.model,
			t.runAt
		),
		index('calibration_runs_run_at').on(t.runAt),
		check(
			'calibration_runs_decision_check',
			sql`${t.decision} in ('pending', 'approved', 'rejected')`
		)
	]
);

/**
 * H-411 · evaluaciones de producciones Writing (evaluacion.md §10).
 * Una por `attempt_id` (idempotencia por entrega); el texto vive en
 * `learner.attempts.response` (solo dueño); aquí solo feedback/versiones.
 * `low_confidence_source`/`sigma` son snapshot de la evaluación (no se
 * recalculan al leer); `calibrated` = la combinación pasó §6.2 al evaluar.
 */
export const evaluations = assessmentSchema.table(
	'evaluations',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		attemptId: uuid('attempt_id').notNull(),
		kind: text('kind').notNull().default('writing'),
		genre: text('genre'),
		taskRef: text('task_ref').notNull(),
		status: text('status').notNull(),
		output: jsonb('output'),
		runs: jsonb('runs'),
		lowConfidence: boolean('low_confidence').notNull().default(false),
		lowConfidenceSource: text('low_confidence_source'),
		sigma: integer('sigma'),
		bands: jsonb('bands'),
		selfAssessment: jsonb('self_assessment'),
		selfAssessmentAt: timestamp('self_assessment_at', { withTimezone: true }),
		/** H-613: versión de la evaluación (1 = original; hijas = challenge/panel). */
		version: integer('version').notNull().default(1),
		parentEvaluationId: uuid('parent_evaluation_id'),
		supersededBy: uuid('superseded_by'),
		changedCriterion: text('changed_criterion'),
		changedAt: timestamp('changed_at', { withTimezone: true }),
		rubricVersion: text('rubric_version').notNull(),
		promptVersion: text('prompt_version').notNull(),
		anchorSetVersion: text('anchor_set_version').notNull(),
		provider: text('provider').notNull(),
		model: text('model').notNull(),
		calibrated: boolean('calibrated').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		completedAt: timestamp('completed_at', { withTimezone: true })
	},
	(t) => [
		// H-613: una raíz por intento; las versiones hijas comparten attempt_id.
		uniqueIndex('evaluations_attempt_root_unique')
			.on(t.attemptId)
			.where(sql`${t.parentEvaluationId} is null`),
		index('evaluations_parent_idx').on(t.parentEvaluationId),
		index('evaluations_learner_created').on(t.learnerId, t.createdAt),
		index('evaluations_status').on(t.status),
		check('evaluations_kind_check', sql`${t.kind} in ('writing', 'speaking')`),
		check(
			'evaluations_status_check',
			sql`${t.status} in ('queued', 'running', 'completed', 'changed', 'partial', 'pending', 'not_authorized')`
		),
		check(
			'evaluations_low_confidence_source_check',
			sql`${t.lowConfidenceSource} is null or ${t.lowConfidenceSource} in ('calibration', 'dispersion', 'both')`
		),
		check('evaluations_sigma_check', sql`${t.sigma} is null or ${t.sigma} in (10, 15)`)
	]
);

/**
 * H-412 · evaluaciones de pronunciación (voz.md §7; H-403 las consume).
 * `audio_data` es retención staging de H-412 (base64; 90 días) mientras no
 * hay Spaces/H-403; `audio_key` queda para el almacenamiento definitivo.
 * `prosody` es siempre null si `locale='en-GB'` (check).
 */
export const speechAssessments = assessmentSchema.table(
	'speech_assessments',
	{
		id: uuid('id').primaryKey(),
		attemptId: uuid('attempt_id').notNull(),
		learnerId: uuid('learner_id').notNull(),
		locale: text('locale').notNull(),
		scripted: boolean('scripted').notNull().default(false),
		context: text('context').notNull(),
		referenceText: text('reference_text'),
		status: text('status').notNull().default('pending'),
		accuracy: numeric('accuracy', { precision: 5, scale: 2 }),
		fluency: numeric('fluency', { precision: 5, scale: 2 }),
		completeness: numeric('completeness', { precision: 5, scale: 2 }),
		/** H-403: PronScore de Azure (0–100) para la banda S.PRON. */
		pronScore: numeric('pron_score', { precision: 5, scale: 2 }),
		prosody: numeric('prosody', { precision: 5, scale: 2 }),
		transcript: text('transcript'),
		words: jsonb('words'),
		audioKey: text('audio_key'),
		audioData: text('audio_data'),
		audioMime: text('audio_mime'),
		audioDeleteAfter: timestamp('audio_delete_after', { withTimezone: true }),
		provider: text('provider'),
		providerVersion: text('provider_version'),
		failureCode: text('failure_code'),
		retryCount: integer('retry_count').notNull().default(0),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
		completedAt: timestamp('completed_at', { withTimezone: true })
	},
	(t) => [
		unique('speech_assessments_attempt_unique').on(t.attemptId),
		index('speech_assessments_learner_created').on(t.learnerId, t.createdAt),
		index('speech_assessments_status').on(t.status),
		check('speech_assessments_locale_check', sql`${t.locale} in ('en-US', 'en-GB')`),
		check(
			'speech_assessments_context_check',
			sql`${t.context} in ('speaking_eval', 'shadowing')`
		),
		check(
			'speech_assessments_status_check',
			sql`${t.status} in ('pending', 'done', 'unavailable')`
		),
		check(
			'speech_assessments_prosody_check',
			sql`${t.locale} = 'en-US' or ${t.prosody} is null`
		)
	]
);

/**
 * H-412 · outbox de `SpeechAssessed` (sin audio, transcripción ni palabras;
 * solo ids/estado/puntuaciones/versiones) para coaching/analytics (H-403+).
 */
export const speechOutbox = assessmentSchema.table(
	'speech_outbox',
	{
		id: uuid('id').primaryKey(),
		eventType: text('event_type').notNull(),
		assessmentId: uuid('assessment_id').notNull(),
		learnerId: uuid('learner_id').notNull(),
		payload: jsonb('payload').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		processedAt: timestamp('processed_at', { withTimezone: true })
	},
	(t) => [index('speech_outbox_created').on(t.createdAt)]
);
