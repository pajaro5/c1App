/**
 * Repositorio Drizzle de `content_releases` y lecturas de apoyo.
 * Implementa `ContentRepository` (ports/content.ts). Solo este módulo toca sus
 * tablas; otros módulos usan `getContent().releases` / `.phave`.
 */
import { and, count, desc, eq, isNotNull } from 'drizzle-orm';
import type { ContentRepository, PhaveSenseRecord } from '../../../ports/content';
import type { ContentRelease, ContentSummary } from '../domain/content-release';
import { PHAVE_SOURCE_ID } from '../domain/phave';
import type { ContentDb } from './db';
import {
	contentReleases,
	examItemSubskills,
	examItemTargets,
	examItems,
	examParts,
	frameDetails,
	grammarStructures,
	lexicalItems,
	lexicalSenses,
	referenceLists,
	subskills,
	type ContentReleaseRow
} from './schema';

function toContentRelease(row: ContentReleaseRow): ContentRelease {
	const summary =
		row.summary && typeof row.summary === 'object' && !Array.isArray(row.summary)
			? (row.summary as ContentSummary)
			: {};
	return {
		id: row.id,
		commitSha: row.commitSha,
		importedAt: row.importedAt,
		summary
	};
}

export function createDrizzleContentRepository(db: ContentDb): ContentRepository {
	return {
		async currentRelease() {
			const rows = await db
				.select()
				.from(contentReleases)
				.orderBy(desc(contentReleases.importedAt), desc(contentReleases.id))
				.limit(1);
			return rows[0] ? toContentRelease(rows[0]) : null;
		},

		async getRelease(id) {
			const rows = await db
				.select()
				.from(contentReleases)
				.where(eq(contentReleases.id, id))
				.limit(1);
			return rows[0] ? toContentRelease(rows[0]) : null;
		},

		async upsertRelease(release) {
			const [row] = await db
				.insert(contentReleases)
				.values({
					id: release.id,
					commitSha: release.commitSha,
					importedAt: release.importedAt,
					summary: release.summary
				})
				.onConflictDoUpdate({
					target: contentReleases.id,
					set: {
						commitSha: release.commitSha,
						importedAt: release.importedAt,
						summary: release.summary
					}
				})
				.returning();
			if (!row) throw new Error('content_releases upsert returned no row');
			return toContentRelease(row);
		},

		async countContentSummary(): Promise<ContentSummary> {
			const [
				[referenceListCount],
				[lexicalItemCount],
				[lexicalSenseCount],
				[frameDetailCount],
				[grammarStructureCount],
				[examPartCount],
				[subskillCount],
				[examItemCount],
				[examItemSubskillCount],
				[examItemTargetCount]
			] = await Promise.all([
				db.select({ value: count() }).from(referenceLists),
				db.select({ value: count() }).from(lexicalItems),
				db.select({ value: count() }).from(lexicalSenses),
				db.select({ value: count() }).from(frameDetails),
				db.select({ value: count() }).from(grammarStructures),
				db.select({ value: count() }).from(examParts),
				db.select({ value: count() }).from(subskills),
				db.select({ value: count() }).from(examItems),
				db.select({ value: count() }).from(examItemSubskills),
				db.select({ value: count() }).from(examItemTargets)
			]);
			return {
				reference_lists: referenceListCount?.value ?? 0,
				lexical_items: lexicalItemCount?.value ?? 0,
				lexical_senses: lexicalSenseCount?.value ?? 0,
				frame_details: frameDetailCount?.value ?? 0,
				grammar_structures: grammarStructureCount?.value ?? 0,
				exam_parts: examPartCount?.value ?? 0,
				subskills: subskillCount?.value ?? 0,
				exam_items: examItemCount?.value ?? 0,
				exam_item_subskills: examItemSubskillCount?.value ?? 0,
				exam_item_targets: examItemTargetCount?.value ?? 0
			};
		},

		async listPhaveSenses(): Promise<PhaveSenseRecord[]> {
			const rows = await db
				.select({
					rank: lexicalSenses.sourceRank,
					sense: lexicalSenses.sourceSenseNo,
					senseId: lexicalSenses.id,
					lexicalItemId: lexicalItems.id,
					lemma: lexicalItems.lemma,
					definition: lexicalSenses.definition,
					example: lexicalSenses.example,
					usagePct: lexicalSenses.usagePct,
					learnability: lexicalSenses.learnability
				})
				.from(lexicalSenses)
				.innerJoin(lexicalItems, eq(lexicalSenses.lexicalItemId, lexicalItems.id))
				.where(
					and(
						eq(lexicalSenses.sourceListId, PHAVE_SOURCE_ID),
						isNotNull(lexicalSenses.sourceRank),
						isNotNull(lexicalSenses.sourceSenseNo)
					)
				);
			return rows.flatMap((row) =>
				row.rank !== null && row.sense !== null
					? [
							{
								rank: row.rank,
								sense: row.sense,
								senseId: row.senseId,
								lexicalItemId: row.lexicalItemId,
								lemma: row.lemma,
								definition: row.definition,
								example: row.example ?? null,
								usagePct:
									row.usagePct === null || row.usagePct === undefined
										? null
										: Number(row.usagePct),
								learnability:
									row.learnability === 'directional' ||
									row.learnability === 'aspectual' ||
									row.learnability === 'idiomatic'
										? row.learnability
										: null
							}
						]
					: []
			);
		}
	};
}
