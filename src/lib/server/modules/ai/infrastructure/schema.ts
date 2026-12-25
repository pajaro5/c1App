/**
 * H-410 · Esquema del módulo ai: ledger de uso del LLM (`ai.usage_ledger`).
 *
 * Solo lo lee/escribe el módulo ai; el resto usa `getAi()` (application).
 * No guarda textos, prompts, respuestas ni claves: solo métricas de uso
 * (tokens, coste, versión de prompt/rúbrica, propósito, learner_id interno).
 */
import {
	boolean,
	index,
	integer,
	numeric,
	pgSchema,
	text,
	timestamp,
	uuid
} from 'drizzle-orm/pg-core';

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
		at: timestamp('at', { withTimezone: true }).notNull(),
		// H-412 · voz (voz.md §7): las filas LLM de H-410 quedan capability='llm'
		// y units/unit por defecto; las de voz usan tts|stt|assess y chars|seconds.
		capability: text('capability').notNull().default('llm'),
		units: numeric('units', { precision: 12, scale: 3 }).notNull().default('0'),
		unit: text('unit').notNull().default('tokens'),
		priceVersion: text('price_version'),
		cached: boolean('cached').notNull().default(false),
		outcome: text('outcome')
	},
	(t) => [
		index('usage_ledger_learner_at').on(t.learnerId, t.at),
		index('usage_ledger_at').on(t.at),
		index('usage_ledger_capability_learner').on(t.capability, t.learnerId, t.at)
	]
);

/**
 * H-412 · caché de TTS dinámico por `sha256(texto + voz + formato)` (voz.md
 * §4/§9). Sin datos personales: solo audio del contenido y su hash; nunca el
 * texto. Se sirve sin llamar al proveedor; el ledger registra `cached=true`.
 */
export const ttsCache = aiSchema.table('tts_cache', {
	hash: text('hash').primaryKey(),
	audioData: text('audio_data').notNull(),
	mime: text('mime').notNull(),
	voice: text('voice').notNull(),
	locale: text('locale').notNull(),
	format: text('format').notNull(),
	provider: text('provider').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull()
});
