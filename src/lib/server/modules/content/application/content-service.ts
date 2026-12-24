/**
 * Servicio de aplicación de content: releases, catálogo PHaVE y fichas de
 * práctica (H-202/H-203). No importa infrastructure (H-002): recibe el
 * repositorio y la fuente de fichas por inyección.
 */
import type {
	ContentReleaseDirectory,
	ContentRepository,
	EncounterCard,
	EncounterCardRow,
	EncounterDirectory,
	EncounterReportResult,
	EncounterStatusRecord,
	NotificationTemplateDirectory,
	NotificationTemplateSource,
	PhaveSenseDirectory,
	PhaveSenseRecord,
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
	/** Plantillas de aviso N-L1 (`content/notifications`, H-208). */
	notificationSource: NotificationTemplateSource;
	/** Release por defecto (tag `docs-v*` o constantes; ver infrastructure/release-ref.ts). */
	releaseRef: ContentReleaseRef;
	clock: { now(): Date };
}

export interface ContentService {
	releases: ContentReleaseDirectory;
	phave: PhaveSenseDirectory;
	/** H-207: fichas del primer encuentro (C-08, `content.encounter_cards`). */
	encounters: EncounterDirectory;
	/** H-208: plantillas de aviso (`content/notifications`, N-L1). */
	notifications: NotificationTemplateDirectory;
}

/** `PHV-<rank3>-<sense>` (clave estable de la ficha C-08). */
function encounterCardId(rank: number, sense: number): string {
	return `PHV-${String(rank).padStart(3, '0')}-${sense}`;
}

export function createContentService(deps: ContentServiceDeps): ContentService {
	const { repository, cardSource, notificationSource, releaseRef, clock } = deps;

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

	// H-207: ficha C-08 (tabla encounter_cards) + datos derivados de la acepción
	// PHaVE (rank/sense/band/cardId, definición literal, ejemplo, usage y
	// learnability). `report` NO escribe auditoría: la escribe la ruta de
	// practice (identity) con action `content.encounter_reported`.
	const buildEncounterCard = (
		row: EncounterCardRow,
		sensesById: Map<string, PhaveSenseRecord>
	): EncounterCard | null => {
		const sense = sensesById.get(row.senseId);
		if (!sense) return null;
		return {
			senseId: row.senseId,
			cardId: encounterCardId(sense.rank, sense.sense),
			rank: sense.rank,
			sense: sense.sense,
			band: phaveBand(sense.rank),
			form: row.form,
			ipa: row.ipa,
			definition: row.definition,
			definitionList: sense.definition,
			usagePct: sense.usagePct,
			exampleContext: sense.example,
			exampleOtherRegister: row.exampleOtherRegister,
			partners: row.partners,
			family: row.family,
			metaphor: row.metaphor,
			learnability: sense.learnability,
			nowYou: row.nowYou,
			image: { key: row.imageKey, alt: row.imageAlt, status: row.imageStatus },
			audioKey: row.audioKey,
			status: row.status,
			source: row.source,
			contentVersion: row.contentVersion
		};
	};

	const loadEncounterContext = async () => {
		const [rows, senses] = await Promise.all([
			repository.listEncounterCards(),
			repository.listPhaveSenses()
		]);
		return { rows, sensesById: new Map(senses.map((sense) => [sense.senseId, sense] as const)) };
	};

	const encounters: EncounterDirectory = {
		list: async () => {
			const { rows, sensesById } = await loadEncounterContext();
			return rows
				.flatMap((row) => {
					const card = buildEncounterCard(row, sensesById);
					return card ? [card] : [];
				})
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		},

		listStatuses: async (): Promise<EncounterStatusRecord[]> => {
			const { rows, sensesById } = await loadEncounterContext();
			return rows
				.flatMap((row) => {
					const sense = sensesById.get(row.senseId);
					if (!sense) return [];
					return [
						{
							senseId: row.senseId,
							cardId: encounterCardId(sense.rank, sense.sense),
							rank: sense.rank,
							sense: sense.sense,
							status: row.status
						}
					];
				})
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
		},

		getBySenseId: async (senseId) => {
			const { rows, sensesById } = await loadEncounterContext();
			const row = rows.find((candidate) => candidate.senseId === senseId);
			return row ? buildEncounterCard(row, sensesById) : null;
		},

		report: async (senseId, options): Promise<EncounterReportResult> => {
			// La auditoría (`content.encounter_reported`) la registra la ruta de
			// practice; aquí solo se conserva la ficha marcada para el admin y
			// para que no se siembre ni se muestre. `actorId` se acepta por firma.
			void options;
			const result = await repository.reportEncounterCard(senseId);
			return { status: result.found ? 'reported' : 'not_found' };
		}
	};

	// H-208: plantillas de aviso (N-L1) leídas de `content/notifications`.
	// `get` devuelve la plantilla con `title`/`body`/`action` listos para in-app
	// y push (N-L1 no tiene variables); `null` si no existe.
	const notifications: NotificationTemplateDirectory = {
		get: async (template) => {
			const id = template.trim().toUpperCase();
			const templates = await notificationSource.listTemplates();
			return templates.find((candidate) => candidate.template === id) ?? null;
		},
		list: () => notificationSource.listTemplates()
	};

	return { releases, phave, encounters, notifications };
}
