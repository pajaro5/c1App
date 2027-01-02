/**
 * H-302/H-303 · Repositorio Drizzle de `content.captures` y apoyo de
 * triage/acepciones runtime (solo content).
 *
 * - Todas las lecturas/escrituras de capturas filtran por `learner_id` salvo
 *   `findCaptureById` (conflictos sin revelar la fila ajena).
 * - `insertCapture` no escribe `server_seq`: lo asigna el trigger
 *   `captures_set_server_seq` (INSERT/UPDATE) con `sync.server_seq`.
 * - `updateCaptureFields` aplica el LWW ya resuelto; `updateCaptureState`
 *   escribe además los campos derivados del servidor (triage, chunk, sense,
 *   learner_item, status) y `field_versions`; el trigger bumpea `server_seq`.
 * - `listCaptureCoreEntries` solo devuelve `origin='list'` (las runtime
 *   `origin='capture'` no cuentan como núcleo en reglas 1/2).
 * - `listSenseCandidates` = PHaVE + runtime (`word`/`chunk`) del lema,
 *   excluyendo acepciones cuya ficha C-08 esté `reported`; solo definición.
 * - `createRuntimeLexicalSense` reutiliza `(lemma, kind)` y su primera acepción
 *   existente; si no, crea ítem `origin='capture'` (si falta) y acepción con
 *   `definition`, sin ejemplo/frase, `source_*`/`learnability` null.
 * - `sentence` es privada: solo en filas propias; nunca se registra.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import type {
	CaptureCardPendingSense,
	CaptureCoreEntry,
	CaptureRow,
	CaptureSenseCandidate,
	CaptureStatePatch,
	ContentRepository
} from '../../../ports/content';
import type { FieldVersions } from '../domain/captures';
import type { ContentDb } from './db';
import { captures, encounterCards, lexicalItems, lexicalSenses, practiceArticles } from './schema';

export type CapturesRepository = Pick<
	ContentRepository,
	| 'findCaptureById'
	| 'getCapture'
	| 'getPracticeArticle'
	| 'listCaptures'
	| 'listChangedCaptures'
	| 'insertCapture'
	| 'updateCaptureFields'
	| 'updateCaptureState'
	| 'listCaptureCoreEntries'
	| 'listSenseCandidates'
	| 'createRuntimeLexicalSense'
	| 'countHighValueCaptures'
	| 'countHighValueByChapter'
	| 'otherCapturesReferencingItem'
	| 'listPendingCaptureCardSenses'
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
		articleId: row.articleId ?? null,
		origin: row.origin as 'reading' | 'listening' | 'reading_p8',
		selection: row.selection,
		sentence: row.sentence,
		channel: row.channel,
		lemma: row.lemma,
		zipf: row.zipf,
		triageSuggested: row.triageSuggested,
		triageFinal: row.triageFinal,
		triageRulesVersion: row.triageRulesVersion,
		triageReason: row.triageReason,
		proposedChunk: row.proposedChunk,
		chunkAccepted: row.chunkAccepted,
		senseId: row.senseId,
		learnerItemId: row.learnerItemId,
		gloss: row.gloss,
		reviewChoice: (row.reviewChoice as 'review' | 'skip' | null) ?? null,
		reviewReason: (row.reviewReason as 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null) ?? null,
		meaningStatus: (row.meaningStatus as 'verified' | 'unverified' | 'reported') ?? 'unverified',
		meaningCheckedAt: row.meaningCheckedAt ?? null,
		reportedAt: row.reportedAt ?? null,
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

		async getPracticeArticle(learnerId, articleId) {
			const rows = await db
				.select()
				.from(practiceArticles)
				.where(and(eq(practiceArticles.id, articleId), eq(practiceArticles.learnerId, learnerId)))
				.limit(1);
			const row = rows[0];
			if (!row) return null;
			return {
				id: row.id,
				learnerId: row.learnerId,
				title: row.title,
				sourceUrl: row.sourceUrl,
				sections: Array.isArray(row.sections) ? (row.sections as Array<{ key: string; text: string }>) : [],
				wordCount: row.wordCount
			};
		},

		async listCaptures(learnerId, options) {
			const filters = [eq(captures.learnerId, learnerId)];
			if (options?.chapterId) filters.push(eq(captures.chapterId, options.chapterId));
			if (options?.origin) filters.push(eq(captures.origin, options.origin));
			const rows = await db
				.select()
				.from(captures)
				.where(and(...filters))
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
				articleId: row.articleId ?? null,
				origin: row.origin,
				selection: row.selection,
				sentence: row.sentence,
				channel: row.channel,
				lemma: row.lemma,
				zipf: row.zipf === null ? null : row.zipf.toFixed(2),
				triageSuggested: row.triageSuggested ?? null,
				triageFinal: null,
				triageRulesVersion: row.triageRulesVersion ?? null,
				triageReason: row.triageReason ?? null,
				proposedChunk: row.proposedChunk ?? null,
				chunkAccepted: null,
				senseId: row.senseId ?? null,
				learnerItemId: null,
				gloss: row.gloss,
				reviewChoice: row.reviewChoice ?? null,
				reviewReason: row.reviewReason ?? null,
				meaningStatus: row.meaningStatus ?? 'unverified',
				meaningCheckedAt: row.meaningCheckedAt ?? null,
				reportedAt: row.reportedAt ?? null,
				status: row.status ?? 'new',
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
			if (Object.hasOwn(editable, 'senseId')) set.senseId = editable.senseId ?? null;
			const updated = await db
				.update(captures)
				.set(set)
				.where(and(eq(captures.id, captureId), eq(captures.learnerId, learnerId)))
				.returning();
			return updated[0] ? mapCapture(updated[0]) : null;
		},

		async updateCaptureState(learnerId, captureId, patch: CaptureStatePatch, fieldVersions) {
			const set: Record<string, unknown> = {};
			if (fieldVersions) set.fieldVersions = fieldVersions;
			const assign = <K extends keyof CaptureStatePatch>(key: K, column: string): void => {
				if (Object.hasOwn(patch, key)) set[column] = patch[key] ?? null;
			};
			assign('selection', 'selection');
			assign('sentence', 'sentence');
			assign('lemma', 'lemma');
			if (Object.hasOwn(patch, 'zipf')) {
				set.zipf = patch.zipf === null || patch.zipf === undefined ? null : patch.zipf.toFixed(2);
			}
			assign('gloss', 'gloss');
			assign('triageSuggested', 'triageSuggested');
			assign('triageFinal', 'triageFinal');
			assign('triageRulesVersion', 'triageRulesVersion');
			assign('triageReason', 'triageReason');
			assign('proposedChunk', 'proposedChunk');
			assign('chunkAccepted', 'chunkAccepted');
			assign('senseId', 'senseId');
			assign('learnerItemId', 'learnerItemId');
			assign('reviewChoice', 'reviewChoice');
			assign('reviewReason', 'reviewReason');
			assign('meaningStatus', 'meaningStatus');
			assign('meaningCheckedAt', 'meaningCheckedAt');
			assign('reportedAt', 'reportedAt');
			assign('status', 'status');
			if (Object.keys(set).length === 0) {
				return this.getCapture(learnerId, captureId);
			}
			const updated = await db
				.update(captures)
				.set(set)
				.where(and(eq(captures.id, captureId), eq(captures.learnerId, learnerId)))
				.returning();
			return updated[0] ? mapCapture(updated[0]) : null;
		},

		async listCaptureCoreEntries(): Promise<CaptureCoreEntry[]> {
			const rows = await db
				.select({ lemma: lexicalItems.lemma, kind: lexicalItems.kind })
				.from(lexicalItems)
				.where(eq(lexicalItems.origin, 'list'));
			return rows;
		},

		async listSenseCandidates(lemma: string): Promise<CaptureSenseCandidate[]> {
			const rows = await db
				.select({
					senseId: lexicalSenses.id,
					definition: lexicalSenses.definition,
					rank: lexicalSenses.sourceRank,
					senseNo: lexicalSenses.sourceSenseNo,
					itemKind: lexicalItems.kind
				})
				.from(lexicalSenses)
				.innerJoin(lexicalItems, eq(lexicalSenses.lexicalItemId, lexicalItems.id))
				.where(
					and(
						eq(lexicalItems.lemma, lemma),
						inArray(lexicalItems.kind, ['phrasal_verb', 'word', 'chunk']),
						sql`not exists (select 1 from content.encounter_cards ec where ec.sense_id = ${lexicalSenses.id} and ec.status = 'reported')`
					)
				)
				.orderBy(
					sql`case when ${lexicalItems.kind} = 'phrasal_verb' then 0 else 1 end`,
					asc(lexicalSenses.sourceRank),
					asc(lexicalSenses.sourceSenseNo),
					asc(lexicalSenses.id)
				);
			const seen = new Set<string>();
			const out: CaptureSenseCandidate[] = [];
			for (const row of rows) {
				if (seen.has(row.senseId)) continue;
				seen.add(row.senseId);
				const definition = row.definition.trim();
				if (!definition) continue;
				out.push({ senseId: row.senseId, definition });
			}
			return out;
		},

		async createRuntimeLexicalSense(input): Promise<{ senseId: string }> {
			let item = (
				await db
					.select()
					.from(lexicalItems)
					.where(and(eq(lexicalItems.lemma, input.lemma), eq(lexicalItems.kind, input.kind)))
					.limit(1)
			)[0];
			if (!item) {
				const inserted = await db
					.insert(lexicalItems)
					.values({
						id: randomUUID(),
						lemma: input.lemma,
						kind: input.kind,
						pos: input.pos,
						origin: 'capture'
					})
					.onConflictDoNothing({ target: [lexicalItems.lemma, lexicalItems.kind] })
					.returning();
				item =
					inserted[0] ??
					(
						await db
							.select()
							.from(lexicalItems)
							.where(and(eq(lexicalItems.lemma, input.lemma), eq(lexicalItems.kind, input.kind)))
							.limit(1)
					)[0];
			}
			if (!item) throw new Error('content · no se pudo crear el lexical_item runtime');
			const existingSense = (
				await db
					.select()
					.from(lexicalSenses)
					.where(eq(lexicalSenses.lexicalItemId, item.id))
					.orderBy(asc(lexicalSenses.id))
					.limit(1)
			)[0];
			if (existingSense) return { senseId: existingSense.id };
			const insertedSense = await db
				.insert(lexicalSenses)
				.values({
					id: randomUUID(),
					lexicalItemId: item.id,
					definition: input.definition
				})
				.returning();
			const createdSense = insertedSense[0];
			if (!createdSense) throw new Error('content · no se pudo crear la acepción runtime');
			return { senseId: createdSense.id };
		},

		async countHighValueCaptures(learnerId, chapterId) {
			const rows = await db
				.select({ value: count() })
				.from(captures)
				.where(
					and(
						eq(captures.learnerId, learnerId),
						eq(captures.chapterId, chapterId),
						eq(captures.triageFinal, 'high_value')
					)
				);
			return rows[0]?.value ?? 0;
		},

		async countHighValueByChapter(learnerId, chapterIds) {
			const result = new Map<string, number>();
			if (chapterIds.length === 0) return result;
			const rows = await db
				.select({ chapterId: captures.chapterId, value: count() })
				.from(captures)
				.where(
					and(
						eq(captures.learnerId, learnerId),
						inArray(captures.chapterId, [...chapterIds]),
						eq(captures.triageFinal, 'high_value')
					)
				)
				.groupBy(captures.chapterId);
			for (const row of rows) {
				if (row.chapterId) result.set(row.chapterId, row.value);
			}
			return result;
		},

		async listPendingCaptureCardSenses(): Promise<CaptureCardPendingSense[]> {
			const rows = await db
				.select({
					senseId: lexicalSenses.id,
					learnerIds: sql<string[]>`coalesce(array_agg(distinct ${captures.learnerId}) filter (where ${captures.learnerId} is not null), '{}'::uuid[])`
				})
				.from(lexicalSenses)
				.innerJoin(lexicalItems, eq(lexicalSenses.lexicalItemId, lexicalItems.id))
				.leftJoin(encounterCards, eq(encounterCards.senseId, lexicalSenses.id))
				.leftJoin(captures, eq(captures.senseId, lexicalSenses.id))
				.where(and(eq(lexicalItems.origin, 'capture'), isNull(encounterCards.senseId)))
				.groupBy(lexicalSenses.id)
				.orderBy(asc(lexicalSenses.id));
			return rows.map((row) => ({
				senseId: row.senseId,
				learnerIds: Array.isArray(row.learnerIds) ? row.learnerIds.map(String) : []
			}));
		},

		async otherCapturesReferencingItem(learnerId, itemId, excludeCaptureId) {
			const rows = await db
				.select({ id: captures.id })
				.from(captures)
				.where(
					and(
						eq(captures.learnerId, learnerId),
						eq(captures.learnerItemId, itemId),
						ne(captures.id, excludeCaptureId)
					)
				)
				.limit(1);
			return rows.length > 0;
		}
	};
}
