/**
 * Repositorio Drizzle de `content_releases` y lecturas de apoyo.
 * Implementa `ContentRepository` (ports/content.ts). Solo este módulo toca sus
 * tablas; otros módulos usan `getContent().releases` / `.phave`.
 */
import { and, count, desc, eq, isNotNull, isNull, ne, or } from 'drizzle-orm';
import type {
	ContentRepository,
	C07ExamTarget,
	C07FrameRecord,
	C07StructureRecord,
	CaptureCardSenseRecord,
	EncounterCardRow,
	EncounterCardStatus,
	EncounterImageStatus,
	EncounterNowYou,
	GeneratedCaptureCard,
	Learnability,
	LearnabilityAuthorKind,
	PhaveLearnabilityRecord,
	PhaveSenseRecord
} from '../../../ports/content';
import type { ContentRelease, ContentSummary } from '../domain/content-release';
import { PHAVE_SOURCE_ID } from '../domain/phave';
import { isLearnability } from '../domain/learnability';
import type { ContentDb } from './db';
import { createCapturesRepository } from './captures';
import { createReadingRepository } from './reading';
import {
	contentReleases,
	encounterCards,
	examItemSubskills,
	examItemTargets,
	examItems,
	examParts,
	frameDetails,
	grammarPatterns,
	grammarStructures,
	lexicalItems,
	lexicalSenses,
	referenceLists,
	subskills,
	type ContentReleaseRow,
	type EncounterCardRow as EncounterCardDbRow
} from './schema';

function toEncounterCardRow(row: EncounterCardDbRow): EncounterCardRow {
	const asArray = (value: unknown): string[] =>
		Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
	// En BD `now_you` guarda el JSON de §9 (`accepted_lemmas`); la API expone camelCase.
	const rawNowYou =
		row.nowYou && typeof row.nowYou === 'object' && !Array.isArray(row.nowYou)
			? (row.nowYou as Record<string, unknown>)
			: {};
	const rawAccepted = rawNowYou.accepted_lemmas ?? rawNowYou.acceptedLemmas;
	const nowYou: EncounterNowYou = {
		sentence: typeof rawNowYou.sentence === 'string' ? rawNowYou.sentence : '',
		gap: rawNowYou.gap === 'verb_only' ? 'verb_only' : 'full',
		acceptedLemmas: asArray(rawAccepted)
	};
	return {
		senseId: row.senseId,
		form: row.form,
		ipa: row.ipa,
		definition: row.definition,
		exampleOtherRegister: row.exampleOtherRegister,
		partners: asArray(row.partners),
		family: asArray(row.family),
		metaphor: row.metaphor,
		nowYou,
		imageKey: row.imageKey,
		imageAlt: row.imageAlt,
		imageStatus: row.imageStatus as EncounterImageStatus,
		audioKey: row.audioKey,
		status: row.status as EncounterCardStatus,
		source: row.source === 'author' ? 'author' : 'ai',
		contentVersion: row.contentVersion
	};
}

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
				[grammarPatternCount],
				[examPartCount],
				[subskillCount],
				[examItemCount],
				[examItemSubskillCount],
				[examItemTargetCount],
				[encounterCardCount]
			] = await Promise.all([
				db.select({ value: count() }).from(referenceLists),
				db.select({ value: count() }).from(lexicalItems),
				db.select({ value: count() }).from(lexicalSenses),
				db.select({ value: count() }).from(frameDetails),
				db.select({ value: count() }).from(grammarStructures),
				db.select({ value: count() }).from(grammarPatterns),
				db.select({ value: count() }).from(examParts),
				db.select({ value: count() }).from(subskills),
				db.select({ value: count() }).from(examItems),
				db.select({ value: count() }).from(examItemSubskills),
				db.select({ value: count() }).from(examItemTargets),
				db.select({ value: count() }).from(encounterCards)
			]);
			return {
				reference_lists: referenceListCount?.value ?? 0,
				lexical_items: lexicalItemCount?.value ?? 0,
				lexical_senses: lexicalSenseCount?.value ?? 0,
				frame_details: frameDetailCount?.value ?? 0,
				grammar_structures: grammarStructureCount?.value ?? 0,
				grammar_patterns: grammarPatternCount?.value ?? 0,
				exam_parts: examPartCount?.value ?? 0,
				subskills: subskillCount?.value ?? 0,
				exam_items: examItemCount?.value ?? 0,
				exam_item_subskills: examItemSubskillCount?.value ?? 0,
				exam_item_targets: examItemTargetCount?.value ?? 0,
				encounter_cards: encounterCardCount?.value ?? 0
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
		},

		/** H-614 · acepciones PHaVE con learnability, autor, fecha y motivo (sin PII de alumnos). */
	async listPhaveLearnability(): Promise<PhaveLearnabilityRecord[]> {
		const rows = await db
			.select({
				senseId: lexicalSenses.id,
				rank: lexicalSenses.sourceRank,
				sense: lexicalSenses.sourceSenseNo,
				lemma: lexicalItems.lemma,
				definition: lexicalSenses.definition,
				learnability: lexicalSenses.learnability,
				learnabilityAuthorKind: lexicalSenses.learnabilityAuthorKind,
				learnabilitySetBy: lexicalSenses.learnabilitySetBy,
				learnabilitySetAt: lexicalSenses.learnabilitySetAt,
				learnabilityReason: lexicalSenses.learnabilityReason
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
		return rows.flatMap((row) => {
			if (row.rank === null || row.sense === null) return [];
			const learnability = isLearnability(row.learnability) ? row.learnability : null;
			const authorKind: LearnabilityAuthorKind | null =
				learnability === null
					? null
					: row.learnabilityAuthorKind === 'system'
						? 'system'
						: 'admin';
			return [
				{
					senseId: row.senseId,
					rank: row.rank,
					sense: row.sense,
					lemma: row.lemma,
					definition: row.definition,
					learnability,
					authorKind,
					authorId: row.learnabilitySetBy ?? null,
					setAt: row.learnabilitySetAt ?? null,
					reason: row.learnabilityReason ?? null
				}
			];
		});
	},

	/** H-614 · etiqueta vigente de una acepción (para siembras futuras); null si no hay. */
	async getSenseLearnability(senseId: string): Promise<Learnability | null> {
		const [row] = await db
			.select({ learnability: lexicalSenses.learnability })
			.from(lexicalSenses)
			.where(eq(lexicalSenses.id, senseId))
			.limit(1);
		return row && isLearnability(row.learnability) ? row.learnability : null;
	},

	/**
	 * H-614 · escribe la aprendibilidad en content (nunca en learner). Con
	 * onlyIfSystemOrUnset no pisa una etiqueta de admin/legado (la regla solo
	 * asigna sobre null o sobre una etiqueta previa de system).
	 */
	async setPhaveLearnability(input: {
		senseId: string;
		learnability: Learnability;
		authorKind: LearnabilityAuthorKind;
		authorId: string | null;
		reason: string;
		now: Date;
		onlyIfSystemOrUnset: boolean;
	}): Promise<{ updated: boolean }> {
		const guarded = input.onlyIfSystemOrUnset
			? or(isNull(lexicalSenses.learnability), eq(lexicalSenses.learnabilityAuthorKind, 'system'))
			: undefined;
		const rows = await db
			.update(lexicalSenses)
			.set({
				learnability: input.learnability,
				learnabilityAuthorKind: input.authorKind,
				learnabilitySetBy: input.authorId,
				learnabilitySetAt: input.now,
				learnabilityReason: input.reason
			})
			.where(
				and(
					eq(lexicalSenses.id, input.senseId),
					eq(lexicalSenses.sourceListId, PHAVE_SOURCE_ID),
					...(guarded ? [guarded] : [])
				)
			)
			.returning({ id: lexicalSenses.id });
		return { updated: rows.length > 0 };
	},

	async listEncounterCards(): Promise<EncounterCardRow[]> {
			const rows = await db.select().from(encounterCards);
			return rows.map(toEncounterCardRow);
		},

		// H-304 · acepción runtime de H-303 (item `origin='capture'`, sin lista
		// PHaVE ni `source_list_id`): solo esas pueden tener ficha generada.
		async getCaptureCardSense(senseId: string): Promise<CaptureCardSenseRecord | null> {
			const [row] = await db
				.select({
					senseId: lexicalSenses.id,
					lemma: lexicalItems.lemma,
					kind: lexicalItems.kind,
					pos: lexicalItems.pos,
					origin: lexicalItems.origin,
					definition: lexicalSenses.definition,
					sourceListId: lexicalSenses.sourceListId
				})
				.from(lexicalSenses)
				.innerJoin(lexicalItems, eq(lexicalSenses.lexicalItemId, lexicalItems.id))
				.where(eq(lexicalSenses.id, senseId))
				.limit(1);
			if (!row || row.origin !== 'capture' || row.sourceListId !== null) return null;
			return {
				senseId: row.senseId,
				lemma: row.lemma,
				kind: row.kind === 'chunk' ? 'chunk' : 'word',
				pos: row.pos ?? null,
				definition: row.definition
			};
		},

		// H-304 · ficha compartida: se inserta solo si no existe; la frase del
		// libro no forma parte de `encounter_cards` (nunca llega aquí).
		async insertGeneratedCaptureCard(input: {
			senseId: string;
			card: GeneratedCaptureCard;
			contentVersion: string;
		}): Promise<{ row: EncounterCardRow; created: boolean }> {
			const values = {
				senseId: input.senseId,
				form: input.card.form,
				ipa: input.card.ipa,
				definition: input.card.definition,
				exampleOtherRegister: input.card.exampleOtherRegister,
				partners: input.card.partners,
				family: input.card.family,
				metaphor: input.card.metaphor,
				nowYou: {
					sentence: input.card.nowYou.sentence,
					gap: input.card.nowYou.gap,
					accepted_lemmas: input.card.nowYou.acceptedLemmas
				},
				imageKey: null,
				imageAlt: null,
				imageStatus: 'pending',
				audioKey: null,
				status: 'unreviewed',
				source: 'ai',
				contentVersion: input.contentVersion,
				validatedBy: null,
				validatedAt: null
			};
			const inserted = await db
				.insert(encounterCards)
				.values(values)
				.onConflictDoNothing({ target: encounterCards.senseId })
				.returning();
			const createdRow = inserted[0];
			if (createdRow) return { row: toEncounterCardRow(createdRow), created: true };
			const [existing] = await db
				.select()
				.from(encounterCards)
				.where(eq(encounterCards.senseId, input.senseId))
				.limit(1);
			if (!existing) throw new Error('content · no se pudo guardar la ficha de captura');
			return { row: toEncounterCardRow(existing), created: false };
		},

		async reportEncounterCard(senseId: string): Promise<{ found: boolean; alreadyReported: boolean }> {
			const [existing] = await db
				.select({ status: encounterCards.status })
				.from(encounterCards)
				.where(eq(encounterCards.senseId, senseId))
				.limit(1);
			if (!existing) return { found: false, alreadyReported: false };
			const alreadyReported = existing.status === 'reported';
			// Marca la ficha (y su imagen) como reportadas sin borrarla; conserva
			// el resto de campos para el admin. Idempotente.
			await db
				.update(encounterCards)
				.set({ status: 'reported', imageStatus: 'reported' })
				.where(eq(encounterCards.senseId, senseId));
			return { found: true, alreadyReported };
		},

		// H-207 bis · fija la clave de la imagen subida. La condición de guarda
		// (no reportada, con alt) se repite en SQL para no revivir una ficha o
		// imagen reportada ni siquiera en una carrera.
		async setEncounterImage(input): Promise<{ updated: boolean }> {
			const rows = await db
				.update(encounterCards)
				.set({ imageKey: input.imageKey, imageStatus: 'generated' })
				.where(
					and(
						eq(encounterCards.senseId, input.senseId),
						ne(encounterCards.status, 'reported'),
						ne(encounterCards.imageStatus, 'reported'),
						isNotNull(encounterCards.imageAlt)
					)
				)
				.returning({ senseId: encounterCards.senseId });
			return { updated: rows.length > 0 };
		},

		// H-210 · fija `audio_key` (idempotente en datos: misma clave = mismo valor).
		// La guarda `status != reported` se repite en SQL para no revivir una
		// ficha reportada ni siquiera en una carrera.
		async setEncounterAudio(input): Promise<{ updated: boolean }> {
			const rows = await db
				.update(encounterCards)
				.set({ audioKey: input.audioKey })
				.where(
					and(
						eq(encounterCards.senseId, input.senseId),
						ne(encounterCards.status, 'reported')
					)
				)
				.returning({ senseId: encounterCards.senseId });
			return { updated: rows.length > 0 };
		},

		// H-305 · catálogo C-07 (marcos/estructuras importados).
		async listC07Frames(): Promise<C07FrameRecord[]> {
			const rows = await db
				.select({
					frameId: frameDetails.frameId,
					itemId: lexicalItems.id,
					senseId: lexicalSenses.id,
					frame: lexicalItems.lemma,
					functionId: frameDetails.function,
					functionOrder: frameDetails.functionOrder,
					seedOrder: frameDetails.seedOrder,
					wave: frameDetails.wave,
					use: frameDetails.use,
					register: frameDetails.register,
					example: frameDetails.example,
					note: frameDetails.note,
					detect: frameDetails.detect,
					structureCode: frameDetails.structureCode,
					detectVia: frameDetails.detectVia,
					alsoIn: frameDetails.alsoIn,
					examTarget: frameDetails.examTarget
				})
				.from(frameDetails)
				.innerJoin(lexicalSenses, eq(lexicalSenses.id, frameDetails.senseId))
				.innerJoin(lexicalItems, eq(lexicalItems.id, lexicalSenses.lexicalItemId))
				.orderBy(frameDetails.seedOrder);
			return rows.map((row) => ({
				frameId: row.frameId,
				itemId: row.itemId,
				senseId: row.senseId,
				frame: row.frame,
				functionId: row.functionId as C07FrameRecord['functionId'],
				functionOrder: row.functionOrder,
				seedOrder: row.seedOrder,
				wave: row.wave === 2 ? 2 : 1,
				use: row.use,
				register: row.register,
				example: row.example,
				note: row.note,
				detect: row.detect,
				structureCode: row.structureCode,
				detectVia: row.detectVia,
				alsoIn: row.alsoIn,
				examTarget: asExamTarget(row.examTarget)
			}));
		},

		async listC07Structures(): Promise<C07StructureRecord[]> {
			const rows = await db
				.select()
				.from(grammarStructures)
				.orderBy(grammarStructures.seedOrder);
			return rows.map((row) => ({
				structureId: row.id,
				code: row.code,
				name: row.name,
				pattern: row.pattern,
				status: row.status,
				group: row.groupNo as C07StructureRecord['group'],
				seedOrder: row.seedOrder,
				layer: row.layer,
				detect: row.detect,
				detectPatternId: row.detectPatternId,
				checkMode: row.checkMode,
				register: row.register,
				frames: row.frames,
				alsoIn: row.alsoIn,
				examTarget: asExamTarget(row.examTarget),
				commonError: row.commonError,
				note: row.note,
				cefrLevel: row.cefrLevel,
				egpRef: row.egpRef,
				examples: Array.isArray(row.examples)
					? row.examples.filter((entry): entry is string => typeof entry === 'string')
					: []
			}));
		},

		// H-301 · lectura privada (books/chapters): las consultas viven en
		// infrastructure/reading.ts; aquí solo se mezclan en el repositorio.
		...createReadingRepository(db),

		// H-302 · capturas del lector: consultas en infrastructure/captures.ts.
		...createCapturesRepository(db)
	};
}

function asExamTarget(value: unknown): C07ExamTarget | null {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const raw = value as Record<string, unknown>;
	if (typeof raw.part !== 'string' || !Array.isArray(raw.subskills)) return null;
	const subskills = raw.subskills.filter((entry): entry is string => typeof entry === 'string');
	if (!raw.part || subskills.length === 0) return null;
	return { part: raw.part, subskills };
}
