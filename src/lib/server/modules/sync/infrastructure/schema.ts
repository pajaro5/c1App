/**
 * Esquema `sync` (H-205; sync.md §3.2, API-eventos §2.1; migración 0010).
 *
 * - `processed_mutations`: idempotencia del push por `mutation_id` (UUID v7 del
 *   cliente); retención 30 días (el módulo poda en cada push). PK global:
 *   una mutación no puede pertenecer a dos aprendices (`mutation_conflict`).
 * - `server_seq`: **secuencia global** del cursor de pull. La usan (por
 *   trigger SQL, sin que este schema importe otros) `learner.learner_items`,
 *   `planning.plan_snapshots` y el default de `learner.attempts.server_seq`.
 *   La asigna siempre la base (`nextval`), nunca la aplicación.
 *
 * FKs entre esquemas en `drizzle/0010_sync.sql`:
 *   processed_mutations.learner_id → identity.users(id) ON DELETE CASCADE.
 */
import { index, pgSchema, timestamp, uuid } from 'drizzle-orm/pg-core';

export const syncSchema = pgSchema('sync');

export const syncServerSeq = syncSchema.sequence('server_seq');

export const processedMutations = syncSchema.table(
	'processed_mutations',
	{
		mutationId: uuid('mutation_id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('processed_mutations_learner').on(t.learnerId, t.processedAt)]
);
