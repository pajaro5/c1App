/**
 * Esquema `learner` para R1 (H-102, H-105): `profiles` y `learner_items`.
 * Fuente: arquitectura §7, srs.md §6, plan.md §9, modelo-datos §3.3.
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
 * NO incluye review_logs, attempts ni contexts (H-201/H-202/R2).
 */
import { sql } from 'drizzle-orm';
import {
	check,
	date,
	index,
	integer,
	jsonb,
	pgSchema,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import type { StoredFsrsCard } from '../../../../shared/fsrs/scheduling';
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
		version: integer('version').notNull().default(1),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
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
			sql`${t.origin} in ('capture','core','placement','tutor')`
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

export type LearnerProfileRow = typeof profiles.$inferSelect;
export type LearnerItemRow = typeof learnerItems.$inferSelect;
