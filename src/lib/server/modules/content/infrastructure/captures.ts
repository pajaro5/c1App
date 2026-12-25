/**
 * H-302 · Repositorio Drizzle de `content.captures`.
 *
 * - Todas las lecturas/escrituras de capturas filtran por `learner_id` salvo
 *   `findCaptureById` (solo la usa el servicio para detectar conflictos sin
 *   devolver la fila ajena).
 * - `insertCapture` no escribe `server_seq`: lo asigna el trigger
 *   `captures_set_server_seq` (INSERT/UPDATE) con `sync.server_seq`.
 * - `updateCaptureFields` actualiza solo los campos ganadores del LWW y
 *   `field_versions`; el trigger bumpea `server_seq` en cualquier UPDATE.
 * - `listChangedCaptures` ordena por `server_seq` asc y pagina con `limit`
 *   (el servicio pide limit+1 para `hasMore`); `listCaptures` ordena por
 *   `created_at` desc (lista del capítulo/lector).
 * - `sentence` es privada: se devuelve solo en filas propias (el servicio no
 *   la expone a otros); nunca se registra.
 */
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import type { CaptureRow, ContentRepository } from '../../../ports/content';
import type { FieldVersions } from '../domain/captures';
import type { ContentDb } from './db';
import { captures } from './schema';

export type CapturesRepository = Pick<
	ContentRepository,
	| 'findCaptureById'
	| 'getCapture'
	| 'listCaptures'
	| 'listChangedCaptures'
	| 'insertCapture'
	| 'updateCaptureFields'
>;

function parseFieldVersions(value: unknown): FieldVersions {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
	const out: FieldVersions = {};
	for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
		const entry = raw as { updatedAt?: unknown; deviceId?: unknown } | null;
		if (entry && typeof entry.updatedAt === 'string') {
			out[key] = {
				updatedAt: entry.updatedAt,
				deviceId: typeof entry.deviceId === 'string' ? entry.deviceId : null
			};
		}
	}
	return out;
}

function mapCapture(row: typeof captures.$inferSelect): CaptureRow {
	return {
		id: row.id,
		learnerId: row.learnerId,
		chapterId: row.chapterId,
		selection: row.selection,
		sentence: row.sentence,
		channel: row.channel,
		lemma: row.lemma,
		zipf: row.zipf,
		triageSuggested: row.triageSuggested,
		triageFinal: row.triageFinal,
		triageRulesVersion: row.triageRulesVersion,
		proposedChunk: row.proposedChunk,
		chunkAccepted: row.chunkAccepted,
		senseId: row.senseId,
		learnerItemId: row.learnerItemId,
		gloss: row.gloss,
		status: row.status,
		createdAt: row.createdAt,
		fieldVersions: parseFieldVersions(row.fieldVersions),
		serverSeq: row.serverSeq
	};
}

export function createCapturesRepository(db: ContentDb): CapturesRepository {
	return {
		async findCaptureById(captureId) {
			const rows = await db.select().from(captures).where(eq(captures.id, captureId)).limit(1);
			return rows[0] ? mapCapture(rows[0]) : null;
		},

		async getCapture(learnerId, captureId) {
			const rows = await db
				.select()
				.from(captures)
				.where(and(eq(captures.id, captureId), eq(captures.learnerId, learnerId)))
				.limit(1);
			return rows[0] ? mapCapture(rows[0]) : null;
		},

		async listCaptures(learnerId, options) {
			const where = options?.chapterId
				? and(eq(captures.learnerId, learnerId), eq(captures.chapterId, options.chapterId))
				: eq(captures.learnerId, learnerId);
			const rows = await db
				.select()
				.from(captures)
				.where(where)
				.orderBy(desc(captures.createdAt), asc(captures.id));
			return rows.map(mapCapture);
		},

		async listChangedCaptures(learnerId, { cursor, limit }) {
			const rows = await db
				.select()
				.from(captures)
				.where(and(eq(captures.learnerId, learnerId), gt(captures.serverSeq, cursor)))
				.orderBy(asc(captures.serverSeq))
				.limit(limit);
			return rows.map(mapCapture);
		},

		async insertCapture(row) {
			// `serverSeq` lo asigna el trigger `captures_set_server_seq` en INSERT;
			// el tipo de Drizzle lo exige al no tener default en el schema.
			const values = {
				id: row.id,
				learnerId: row.learnerId,
				chapterId: row.chapterId,
				selection: row.selection,
				sentence: row.sentence,
				channel: row.channel,
				lemma: row.lemma,
				zipf: row.zipf === null ? null : row.zipf.toFixed(2),
				triageSuggested: null,
				triageFinal: null,
				triageRulesVersion: null,
				proposedChunk: null,
				chunkAccepted: null,
				senseId: null,
				learnerItemId: null,
				gloss: row.gloss,
				status: 'new',
				createdAt: row.createdAt,
				fieldVersions: row.fieldVersions
			} as unknown as typeof captures.$inferInsert;
			const inserted = await db.insert(captures).values(values).returning();
			const created = inserted[0];
			if (!created) throw new Error('content · no se pudo crear la captura');
			return mapCapture(created);
		},

		async updateCaptureFields(learnerId, captureId, patch, fieldVersions) {
			const set: Record<string, unknown> = { fieldVersions };
			const editable = patch;
			if (Object.hasOwn(editable, 'selection')) set.selection = editable.selection;
			if (Object.hasOwn(editable, 'sentence')) set.sentence = editable.sentence ?? null;
			if (Object.hasOwn(editable, 'triageFinal')) set.triageFinal = editable.triageFinal ?? null;
			if (Object.hasOwn(editable, 'chunkAccepted')) {
				set.chunkAccepted = editable.chunkAccepted ?? null;
			}
			if (Object.hasOwn(editable, 'proposedChunk')) {
				set.proposedChunk = editable.proposedChunk ?? null;
			}
			const updated = await db
				.update(captures)
				.set(set)
				.where(and(eq(captures.id, captureId), eq(captures.learnerId, learnerId)))
				.returning();
			return updated[0] ? mapCapture(updated[0]) : null;
		}
	};
}
