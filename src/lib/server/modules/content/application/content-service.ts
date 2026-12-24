/**
 * Servicio de aplicación de content: releases, catálogo PHaVE y fichas de
 * práctica (H-202/H-203). No importa infrastructure (H-002): recibe el
 * repositorio y la fuente de fichas por inyección.
 */
import type {
	ContentReleaseDirectory,
	ContentRepository,
	PhaveSenseDirectory,
	PracticeCard,
	PracticeCardSource
} from '../../../ports/content';
import { normalizeContentReleaseInput } from '../domain/content-release';
import { phaveBand, phaveDisplayVerb } from '../domain/phave';

export interface ContentReleaseRef {
	id: string;
	commitSha: string;
}

export interface ContentServiceDeps {
	repository: ContentRepository;
	/** Fichas C-08 + contextos de práctica (infrastructure/practice-cards.ts). */
	cardSource: PracticeCardSource;
	/** Release por defecto (tag `docs-v*` o constantes; ver infrastructure/release-ref.ts). */
	releaseRef: ContentReleaseRef;
	clock: { now(): Date };
}

export interface ContentService {
	releases: ContentReleaseDirectory;
	phave: PhaveSenseDirectory;
}

export function createContentService(deps: ContentServiceDeps): ContentService {
	const { repository, cardSource, releaseRef, clock } = deps;

	const releases: ContentReleaseDirectory = {
		current: () => repository.currentRelease(),
		get: (id) => repository.getRelease(id),
		ensure: async (input) => {
			const normalized = normalizeContentReleaseInput(input);
			const id = normalized.id ?? releaseRef.id;
			const commitSha = normalized.commitSha ?? releaseRef.commitSha;
			if (!id || !commitSha) {
				throw new Error('content release needs a non-empty id and commitSha');
			}
			const summary = normalized.summary ?? (await repository.countContentSummary());
			const importedAt = normalized.importedAt ?? clock.now();
			return repository.upsertRelease({ id, commitSha, importedAt, summary });
		}
	};

	const phave: PhaveSenseDirectory = {
		resolveSenses: async (refs) => {
			if (refs.length === 0) return [];
			const rows = await repository.listPhaveSenses();
			const byKey = new Map(
				rows.map((row) => [`${row.rank}:${row.sense}`, row] as const)
			);
			return refs.map((ref) => {
				const hit = byKey.get(`${ref.rank}:${ref.sense}`);
				if (!hit) {
					return {
						rank: ref.rank,
						sense: ref.sense,
						senseId: null,
						lexicalItemId: null,
						lemma: null
					};
				}
				return {
					rank: ref.rank,
					sense: ref.sense,
					senseId: hit.senseId,
					lexicalItemId: hit.lexicalItemId,
					lemma: hit.lemma
				};
			});
		},

		// H-202 (cola/siembra) y H-203 (definición/ejemplo/forma): catálogo
		// completo de acepciones PHaVE importadas, ordenado por rank y sense.
		list: async () => {
			const rows = await repository.listPhaveSenses();
			return rows
				.slice()
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense)
				.map((row) => ({
					senseId: row.senseId,
					lexicalItemId: row.lexicalItemId,
					verb: row.lemma,
					lemma: row.lemma,
					displayVerb: phaveDisplayVerb(row.lemma, row.definition),
					sense: row.sense,
					rank: row.rank,
					band: phaveBand(row.rank),
					definition: row.definition,
					example: row.example,
					usagePct: row.usagePct,
					learnability: row.learnability
				}));
		},

		// H-203: fichas C-08 unidas a lexical_senses por (rank, sense, verb).
		// Solo devuelve fichas de acepciones importadas (si PHaVE no está
		// importada, la lista es vacía): un LearnerItem siempre tiene senseId.
		listPracticeCards: async (): Promise<PracticeCard[]> => {
			const [senses, cards] = await Promise.all([
				repository.listPhaveSenses(),
				cardSource.listCards()
			]);
			const byKey = new Map(
				senses.map((sense) => [`${sense.rank}:${sense.sense}`, sense] as const)
			);
			return cards
				.flatMap((card) => {
					const sense = byKey.get(`${card.rank}:${card.sense}`);
					if (!sense || sense.lemma !== card.form) return [];
					return [{ senseId: sense.senseId, ...card }];
				})
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		},

		findCardBySenseId: async (senseId) => {
			const [senses, cards] = await Promise.all([
				repository.listPhaveSenses(),
				cardSource.listCards()
			]);
			const sense = senses.find((candidate) => candidate.senseId === senseId);
			if (!sense) return null;
			const card = cards.find(
				(candidate) =>
					candidate.rank === sense.rank &&
					candidate.sense === sense.sense &&
					candidate.form === sense.lemma
			);
			return card ? { senseId: sense.senseId, ...card } : null;
		}
	};

	return { releases, phave };
}
