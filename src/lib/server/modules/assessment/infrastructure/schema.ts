/**
 * Esquema `assessment` — R1 (H-104, H-106).
 *
 * Dueño: módulo assessment. Ningún otro módulo importa este archivo ni consulta
 * estas tablas; se habla con su capa `application` o por eventos (H-002).
 *
 * Fuente: docs/specs/modelo-datos.md §3.4. Migración `drizzle/0003_assessment`.
 *
 * Columna extra respecto de la spec (decisión del lead para H-104/H-106):
 * `result jsonb` guarda el avance y el resultado de la evaluación inicial
 * bloque 1 (vocabulario + PHaVE) para que H-106 muestre el resultado y H-108
 * lea la banda inicial PHaVE y el rango de vocabulario. Forma:
 * `StoredPlacementResult` en `domain/placement.ts`. Es nullable: las filas que
 * creen otros bloques (H-107/H-108) pueden dejarla nula hasta tener resultado.
 *
 * La FK `content_release_id → content.content_releases(id)` se añade en SQL a
 * mano en la migración (H-002: assessment no importa el schema de content).
 */
import { sql } from 'drizzle-orm';
import {
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
	timestamp,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import type { StoredPlacementResult } from '../domain/placement';

export const assessmentSchema = pgSchema('assessment');

/**
 * Evaluación inicial: una fila por aprendiz y bloque (1–3). En R1 solo se crea
 * la fila del bloque 1, perezosamente en el primer `?/answer` válido de H-106.
 *
 * `status` queda `in_progress` tras H-106: la etapa 1 de Use of English y
 * Reading (H-107) completa el bloque 1. `completed_at` solo se rellena al
 * completar el bloque.
 */
export const placementSessions = assessmentSchema.table(
	'placement_sessions',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		block: integer('block').notNull(),
		status: text('status').notNull(),
		stage2Route: text('stage2_route'),
		contentReleaseId: text('content_release_id').notNull(),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		completedAt: timestamp('completed_at', { withTimezone: true }),
		/** Extra H-106/H-104 (documentada arriba): avance y resultado de vocab/PHaVE. */
		result: jsonb('result').$type<StoredPlacementResult>()
	},
	(t) => [
		unique('placement_sessions_learner_block').on(t.learnerId, t.block),
		index('placement_sessions_learner').on(t.learnerId),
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
