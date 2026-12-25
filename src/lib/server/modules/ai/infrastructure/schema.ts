/**
 * H-410 · Esquema del módulo ai: ledger de uso del LLM (`ai.usage_ledger`).
 *
 * Solo lo lee/escribe el módulo ai; el resto usa `getAi()` (application).
 * No guarda textos, prompts, respuestas ni claves: solo métricas de uso
 * (tokens, coste, versión de prompt/rúbrica, propósito, learner_id interno).
 */
import { index, integer, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const aiSchema = pgSchema('ai');

export const usageLedger = aiSchema.table(
	'usage_ledger',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id'),
		purpose: text('purpose').notNull(),
		provider: text('provider').notNull(),
		model: text('model').notNull(),
		promptVersion: text('prompt_version'),
		rubricVersion: text('rubric_version'),
		promptTokens: integer('prompt_tokens').notNull().default(0),
		completionTokens: integer('completion_tokens').notNull().default(0),
		totalTokens: integer('total_tokens').notNull().default(0),
		costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull().default('0'),
		latencyMs: integer('latency_ms').notNull().default(0),
		attempts: integer('attempts').notNull().default(0),
		status: text('status').notNull(),
		errorCode: text('error_code'),
		at: timestamp('at', { withTimezone: true }).notNull()
	},
	(t) => [
		index('usage_ledger_learner_at').on(t.learnerId, t.at),
		index('usage_ledger_at').on(t.at)
	]
);
