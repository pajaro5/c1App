/**
 * Esquema `planning` (H-108; plan.md §9; migración 0005_planning).
 *
 * - `plan_snapshots`: una fila por aprendiz/semana/versión. `plan-v1` guarda
 *   `inputs` reproducibles, `allocation` (%), `slots`, `writing_genre`,
 *   `guards_applied` y `explanations` (textos para el estudiante, sin
 *   "pass"/"fail"). `status='provisional'` en R1 (H-108); `validated` es CU-60.
 * - `plan_adjustments`: capa 2 (tutor IA; ADR-041). En R1 solo se leen ajustes
 *   `weight`/`focus` vigentes para el cálculo; no hay UI/endpoint (H-404).
 * - `slot_completions`: tabla mínima de H-108 para que "Done" + reflexión de
 *   una línea de las tareas guiadas (`self_reported` / `weekly_writing`) sea
 *   real y persistente en Today. H-204 sustituirá/extenderá este registro con
 *   la sesión diaria completa; es una adición documentada a plan.md §9.
 *
 * H-002: este schema NO importa identity/content/learner/assessment. Las FK
 * `learner_id → identity.users(id)` se añaden en el SQL de la migración 0005.
 * `slot_completions.plan_snapshot_id` sí es FK local (mismo módulo).
 */
import { sql } from 'drizzle-orm';
import {
	bigint,
	check,
	date,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

export const planningSchema = pgSchema('planning');

export const planSnapshots = planningSchema.table(
	'plan_snapshots',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		weekStart: date('week_start', { mode: 'string' }).notNull(),
		version: integer('version').notNull(),
		status: text('status').notNull(),
		algorithmVersion: text('algorithm_version').notNull(),
		inputs: jsonb('inputs').notNull(),
		allocation: jsonb('allocation').notNull(),
		slots: jsonb('slots').notNull(),
		writingGenre: text('writing_genre').notNull(),
		guardsApplied: jsonb('guards_applied').notNull(),
		explanations: jsonb('explanations').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		/**
		 * H-205: número de la secuencia global `sync.server_seq` para el pull de
		 * sync. Lo asigna el trigger `plan_snapshots_set_server_seq` (migración
		 * 0010) en INSERT/UPDATE; la aplicación no lo escribe.
		 */
		serverSeq: bigint('server_seq', { mode: 'number' }).notNull()
	},
	(table) => [
		index('plan_snapshots_learner_seq').on(table.learnerId, table.serverSeq),
		uniqueIndex('plan_snapshots_learner_week_version').on(
			table.learnerId,
			table.weekStart,
			table.version
		),
		index('plan_snapshots_learner_week').on(table.learnerId, table.weekStart),
		check('plan_snapshots_status_check', sql`${table.status} in ('provisional','validated')`),
		check('plan_snapshots_version_check', sql`${table.version} >= 1`),
		check('plan_snapshots_algorithm_check', sql`${table.algorithmVersion} = 'plan-v1'`),
		check(
			'plan_snapshots_writing_genre_check',
			sql`${table.writingGenre} in ('essay','email_letter','proposal','report','review')`
		)
	]
);

export const planAdjustments = planningSchema.table(
	'plan_adjustments',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		authorKind: text('author_kind').notNull(),
		kind: text('kind').notNull(),
		skill: text('skill'),
		params: jsonb('params').notNull(),
		reason: text('reason').notNull(),
		validFrom: date('valid_from', { mode: 'string' }).notNull(),
		validTo: date('valid_to', { mode: 'string' }),
		status: text('status').notNull().default('active'),
		supersededBy: uuid('superseded_by'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('plan_adjustments_one_active')
			.on(table.learnerId, table.kind, sql`coalesce(${table.skill}, '*')`)
			.where(sql`${table.status} = 'active'`),
		index('plan_adjustments_learner').on(table.learnerId),
		check('plan_adjustments_author_kind_check', sql`${table.authorKind} in ('ai_tutor','learner')`),
		check(
			'plan_adjustments_kind_check',
			sql`${table.kind} in ('weight','focus','pace','exam_date','task','pin','core','pause')`
		),
		check(
			'plan_adjustments_skill_check',
			sql`${table.skill} is null or ${table.skill} in ('reading','use_of_english','writing','listening','speaking')`
		),
		check('plan_adjustments_reason_len', sql`length(${table.reason}) between 5 and 280`),
		check(
			'plan_adjustments_status_check',
			sql`${table.status} in ('active','expired','superseded','revoked')`
		),
		check(
			'plan_adjustments_valid_to_required',
			sql`${table.kind} not in ('weight','pause') or ${table.validTo} is not null`
		),
		check(
			'plan_adjustments_max_weeks',
			sql`${table.validTo} is null or ${table.validTo} <= ${table.validFrom} + 56`
		),
		check(
			'plan_adjustments_valid_range',
			sql`${table.validTo} is null or ${table.validTo} >= ${table.validFrom}`
		)
	]
);

export const slotCompletions = planningSchema.table(
	'slot_completions',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		planSnapshotId: uuid('plan_snapshot_id')
			.notNull()
			.references(() => planSnapshots.id, { onDelete: 'cascade' }),
		slotKey: text('slot_key').notNull(),
		skill: text('skill').notNull(),
		kind: text('kind').notNull(),
		reflection: text('reflection').notNull(),
		completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('slot_completions_learner_snapshot_slot').on(
			table.learnerId,
			table.planSnapshotId,
			table.slotKey
		),
		index('slot_completions_learner').on(table.learnerId),
		check(
			'slot_completions_skill_check',
			sql`${table.skill} in ('reading','use_of_english','writing','listening','speaking')`
		),
		check(
			'slot_completions_kind_check',
			sql`${table.kind} in ('self_reported','weekly_writing')`
		),
		check('slot_completions_reflection_len', sql`length(${table.reflection}) between 1 and 280`)
	]
);

/**
 * H-204 · sesión diaria de práctica (`planning.practice_sessions`; migración
 * 0007). Una fila por aprendiz y día local (RN-03 y retoma): `started_at` fija
 * el reloj de la sesión (`elapsedSeconds = now − started_at`); `capSeconds =
 * 1,2 × T`; a partir de T se ofrece terminar (`offerEnd`); `review_finished_at`
 * marca el paso al cierre (`?/finish` o tope); `closed_at` marca el cierre
 * completado (`?/close`); `one_chunk_item_id` es el chunk elegido para mañana
 * (id de `learner.learner_items`; sin FK cruzada, H-002).
 *
 * H-204 es una adición documentada a plan.md §9 (el arquitecto la incorporará
 * a `modelo-datos.md`); FK `learner_id → identity.users(id)` en el SQL de 0007.
 */
export const practiceSessions = planningSchema.table(
	'practice_sessions',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		localDay: date('local_day', { mode: 'string' }).notNull(),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
		reviewFinishedAt: timestamp('review_finished_at', { withTimezone: true }),
		closedAt: timestamp('closed_at', { withTimezone: true }),
		oneChunkItemId: uuid('one_chunk_item_id'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('practice_sessions_learner_day').on(table.learnerId, table.localDay),
		index('practice_sessions_learner').on(table.learnerId, table.startedAt)
	]
);
