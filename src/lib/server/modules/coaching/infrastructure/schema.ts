/**
 * H-404 · esquema `coaching` (tabla `weekly_reviews`; H-612 la mostrará).
 * H-404 crea de forma idempotente la primera revisión semanal en modo
 * `initial_assessment`; el resto de revisiones (`weekly`) son de H-612.
 */
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	date,
	index,
	jsonb,
	pgSchema,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

export const coachingSchema = pgSchema('coaching');

export const weeklyReviews = coachingSchema.table(
	'weekly_reviews',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		weekStart: date('week_start', { mode: 'string' }).notNull(),
		decision: text('decision').notNull(),
		decisionReason: text('decision_reason'),
		planAdjustmentId: uuid('plan_adjustment_id'),
		message: text('message').notNull(),
		messageSource: text('message_source').notNull(),
		studentNote: text('student_note'),
		/** H-612 · una meta para la semana siguiente (input de texto; 0038). */
		studentGoal: text('student_goal'),
		status: text('status').notNull(),
		noProduction: boolean('no_production').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		openedAt: timestamp('opened_at', { withTimezone: true }),
		completedAt: timestamp('completed_at', { withTimezone: true }),
		mode: text('mode').notNull().default('weekly'),
		signals: jsonb('signals').notNull().default(sql`'{}'::jsonb`)
	},
	(t) => [
		unique('weekly_reviews_learner_week_unique').on(t.learnerId, t.weekStart),
		uniqueIndex('weekly_reviews_initial_unique')
			.on(t.learnerId)
			.where(sql`${t.mode} = 'initial_assessment'`),
		index('weekly_reviews_learner_week').on(t.learnerId, t.weekStart),
		check(
			'weekly_reviews_mode_check',
			sql`${t.mode} in ('initial_assessment', 'weekly')`
		)
	]
);
