/**
 * Servicio de aplicación de content: releases, catálogo PHaVE y fichas de
 * práctica (H-202/H-203). No importa infrastructure (H-002): recibe el
 * repositorio y la fuente de fichas por inyección.
 */
import { randomUUID } from 'node:crypto';
import type {
	CaptureChannel,
	CaptureDelta,
	CaptureDirectory,
	CaptureOutcome,
	CaptureRow,
	CaptureStatus,
	CaptureTriage,
	CaptureView,
	ContentReleaseDirectory,
	ContentRepository,
	EncounterAudioSetResult,
	EncounterCard,
	EncounterCardRow,
	EncounterDirectory,
	EncounterImageSetResult,
	EncounterReportResult,
	EncounterReportedSummary,
	EncounterStatusRecord,
	LegalDirectory,
	LegalDocumentSource,
	LegalPage,
	NotificationTemplateDirectory,
	NotificationTemplateSource,
	PrivacyNotice,
	PhaveSenseDirectory,
	PhaveSenseRecord,
	PracticeCard,
	PracticeCardSource,
	ReferenceSource,
	ReadingBook,
	ReadingBookInput,
	ReadingBookResult,
	ReadingBookRow,
	ReadingChapterDetail,
	ReadingChapterDetailRow,
	ReadingChapterInput,
	ReadingChapterResult,
	ReadingChapterSummary,
	ReadingChapterSummaryRow,
	ReadingDirectory
} from '../../../ports/content';
import {
	LEGAL_PAGE_DOCUMENTS,
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DRAFT_NOTICE,
	PRIVACY_NOTICE_LEGAL_ES_URL
} from '../../../../shared/legal';
import {
	applyCaptureFieldLww,
	computeGloss,
	findReaderChunks,
	initialFieldVersions,
	isCaptureChannel,
	isUuid,
	normalizeSelection,
	normalizeSentence,
	validateCaptureCreate,
	validateCaptureFields,
	type FieldVersions,
	type GlossResult
} from '../domain/captures';
import { normalizeContentReleaseInput } from '../domain/content-release';
import { encounterAudioKey, encounterAudioPublicUrl } from '../domain/encounter-audio';
import {
	LegalDocumentError,
	renderLegalHtmlDocument
} from '../domain/legal';
import { phaveBand, phaveDisplayVerb } from '../domain/phave';
import {
	validateBookValues,
	validateChapterValues,
	validatePassageValue
} from '../domain/reading';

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
	/** Textos legales versionados (`content/legal`, H-306). */
	legalSource: LegalDocumentSource;
	/** Datos C-11 + marcos C-07 del Reader (H-302). */
	referenceSource: ReferenceSource;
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
	/** H-301: lectura privada del estudiante (`content.books`/`chapters`; ADR-010). */
	reading: ReadingDirectory;
	/** H-306: textos legales versionados (aviso de privacidad EN + versión legal ES). */
	legal: LegalDirectory;
	/** H-302: capturas del lector, Reader (pasaje/chunks/glosa C-11) y sync de capturas. */
	captures: CaptureDirectory;
}

export type {
	LegalPage,
	PrivacyNotice,
	PrivacyNoticeLegalVersion,
	PrivacyNoticeSection
} from '../../../ports/content';

/** `PHV-<rank3>-<sense>` (clave estable de la ficha C-08). */
function encounterCardId(rank: number, sense: number): string {
	return `PHV-${String(rank).padStart(3, '0')}-${sense}`;
}

export function createContentService(deps: ContentServiceDeps): ContentService {
	const {
		repository,
		cardSource,
		notificationSource,
		legalSource,
		referenceSource,
		releaseRef,
		clock
	} = deps;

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
			// H-210: audio solo si hay clave y la ficha no está reportada.
			audioUrl:
				row.status === 'reported' ? null : encounterAudioPublicUrl(row.audioKey),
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
		},

		// H-207 bis · `/admin`: solo identificación/contexto seguros; nunca
		// `nowYou`, `acceptedLemmas`, respuestas ni el resto de la ficha.
		listReportedSummaries: async (): Promise<EncounterReportedSummary[]> => {
			const { rows, sensesById } = await loadEncounterContext();
			return rows
				.flatMap((row) => {
					if (row.status !== 'reported') return [];
					const sense = sensesById.get(row.senseId);
					if (!sense) return [];
					const summary: EncounterReportedSummary = {
						cardId: encounterCardId(sense.rank, sense.sense),
						senseId: row.senseId,
						form: row.form,
						band: phaveBand(sense.rank),
						definition: row.definition,
						status: 'reported'
					};
					return [summary];
				})
				.sort((a, b) => a.band - b.band || a.cardId.localeCompare(b.cardId));
		},

		// H-207 bis · `content:images`: fija la imagen ya convertida/subida por
		// el almacenamiento; nunca revive ficha/imagen `reported` y exige alt.
		setImage: async (cardId, input): Promise<EncounterImageSetResult> => {
			const { rows, sensesById } = await loadEncounterContext();
			const row = rows.find((candidate) => {
				const sense = sensesById.get(candidate.senseId);
				return sense !== undefined && encounterCardId(sense.rank, sense.sense) === cardId;
			});
			if (!row) return 'not_found';
			if (row.status === 'reported' || row.imageStatus === 'reported') return 'reported';
			if (!row.imageAlt) return 'missing_alt';
			if (row.imageKey === input.key && row.imageStatus === 'generated') return 'unchanged';
			const result = await repository.setEncounterImage({
				senseId: row.senseId,
				imageKey: input.key
			});
			if (result.updated) return 'updated';
			// Carrera con un reporte: se conserva el estado seguro.
			const { rows: freshRows } = await loadEncounterContext();
			const fresh = freshRows.find((candidate) => candidate.senseId === row.senseId);
			if (
				!fresh ||
				fresh.status === 'reported' ||
				fresh.imageStatus === 'reported'
			) {
				return 'reported';
			}
			if (!fresh.imageAlt) return 'missing_alt';
			return fresh.imageKey === input.key && fresh.imageStatus === 'generated'
				? 'unchanged'
				: 'updated';
		},

		// H-210 · `content:audio`: fija el MP3 ya generado/guardado. Nunca revive
		// una ficha `reported`; exige la clave lógica `phave/{cardId}.mp3`.
		setAudio: async (cardId, input): Promise<EncounterAudioSetResult> => {
			if (input.key !== encounterAudioKey(cardId)) return 'invalid_key';
			const { rows, sensesById } = await loadEncounterContext();
			const row = rows.find((candidate) => {
				const sense = sensesById.get(candidate.senseId);
				return sense !== undefined && encounterCardId(sense.rank, sense.sense) === cardId;
			});
			if (!row) return 'not_found';
			if (row.status === 'reported') return 'reported';
			if (row.audioKey === input.key) return 'unchanged';
			const result = await repository.setEncounterAudio({
				senseId: row.senseId,
				audioKey: input.key
			});
			if (result.updated) return 'updated';
			// Carrera con un reporte: se conserva el estado seguro.
			const { rows: freshRows } = await loadEncounterContext();
			const fresh = freshRows.find((candidate) => candidate.senseId === row.senseId);
			if (!fresh || fresh.status === 'reported') return 'reported';
			return fresh.audioKey === input.key ? 'unchanged' : 'updated';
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

	// H-301: lectura privada del estudiante (lectura-escritura.md §2; ADR-010;
	// RN-87). Todas las operaciones se filtran por `learnerId`; los listados
	// (`listBooks`/`getBook`) nunca devuelven `passage`; el texto solo sale en
	// `getChapter`, `createChapter` y `updateChapterPassage` del dueño. Los
	// errores no incluyen el texto; ajeno e inexistente → null/*_not_found.
	const mapChapterSummary = (row: ReadingChapterSummaryRow): ReadingChapterSummary => ({
		id: row.id,
		bookId: row.bookId,
		number: row.number,
		title: row.title,
		createdAt: row.createdAt.toISOString(),
		serverSeq: row.serverSeq
	});
	const mapChapterDetail = (row: ReadingChapterDetailRow): ReadingChapterDetail => ({
		...mapChapterSummary(row),
		passage: row.passage ?? ''
	});
	const sortChapters = (list: ReadingChapterSummary[]): ReadingChapterSummary[] =>
		[...list].sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
	const mapBook = (row: ReadingBookRow, chapters: ReadingChapterSummary[]): ReadingBook => ({
		id: row.id,
		title: row.title,
		author: row.author,
		createdAt: row.createdAt.toISOString(),
		serverSeq: row.serverSeq,
		chapters: sortChapters(chapters)
	});

	const reading: ReadingDirectory = {
		listBooks: async (learnerId) => {
			const [bookRows, chapterRows] = await Promise.all([
				repository.listReadingBooks(learnerId),
				repository.listReadingChapters(learnerId)
			]);
			const byBook = new Map<string, ReadingChapterSummary[]>();
			for (const row of chapterRows) {
				const list = byBook.get(row.bookId) ?? [];
				list.push(mapChapterSummary(row));
				byBook.set(row.bookId, list);
			}
			return bookRows.map((row) => mapBook(row, byBook.get(row.id) ?? []));
		},

		getBook: async (learnerId, bookId) => {
			const row = await repository.getReadingBook(learnerId, bookId);
			if (!row) return null;
			const chapters = await repository.listReadingChaptersForBook(learnerId, bookId);
			return mapBook(row, chapters.map(mapChapterSummary));
		},

		createBook: async (learnerId, input: ReadingBookInput): Promise<ReadingBookResult> => {
			const validated = validateBookValues(input);
			if (!validated.ok) return { ok: false, error: validated.error };
			const row = await repository.createReadingBook({
				id: randomUUID(),
				learnerId,
				title: validated.value.title,
				author: validated.value.author,
				createdAt: clock.now()
			});
			return { ok: true, book: mapBook(row, []) };
		},

		updateBook: async (
			learnerId,
			bookId,
			input: ReadingBookInput
		): Promise<ReadingBookResult> => {
			const validated = validateBookValues(input);
			if (!validated.ok) return { ok: false, error: validated.error };
			const row = await repository.updateReadingBook(learnerId, bookId, {
				title: validated.value.title,
				author: validated.value.author
			});
			if (!row) return { ok: false, error: { code: 'book_not_found', field: 'bookId' } };
			const chapters = await repository.listReadingChaptersForBook(learnerId, bookId);
			return { ok: true, book: mapBook(row, chapters.map(mapChapterSummary)) };
		},

		createChapter: async (
			learnerId,
			input: ReadingChapterInput
		): Promise<ReadingChapterResult> => {
			const validated = validateChapterValues(input);
			if (!validated.ok) return { ok: false, error: validated.error };
			const bookId = typeof input.bookId === 'string' ? input.bookId.trim() : '';
			if (!bookId) return { ok: false, error: { code: 'book_not_found', field: 'bookId' } };
			const result = await repository.createReadingChapter({
				id: randomUUID(),
				bookId,
				learnerId,
				number: validated.value.number,
				title: validated.value.title,
				passage: validated.value.passage,
				createdAt: clock.now()
			});
			if (result.kind === 'duplicate') {
				return { ok: false, error: { code: 'chapter_number_duplicate', field: 'number' } };
			}
			if (result.kind === 'not_found') {
				return { ok: false, error: { code: 'book_not_found', field: 'bookId' } };
			}
			return {
				ok: true,
				chapter: mapChapterDetail({ ...result.chapter, passage: validated.value.passage })
			};
		},

		getChapter: async (learnerId, chapterId) => {
			const row = await repository.getReadingChapter(learnerId, chapterId);
			return row ? mapChapterDetail(row) : null;
		},

		updateChapterPassage: async (
			learnerId,
			chapterId,
			input: { passage: string }
		): Promise<ReadingChapterResult> => {
			const validated = validatePassageValue(input?.passage);
			if (!validated.ok) return { ok: false, error: validated.error };
			const row = await repository.updateReadingChapterPassage(
				learnerId,
				chapterId,
				validated.value
			);
			if (!row) return { ok: false, error: { code: 'chapter_not_found' } };
			return { ok: true, chapter: mapChapterDetail(row) };
		}
	};

	// H-306 / #231: textos legales versionados (privacidad.md §3; ADR-041/H-410/
	// H-306). `privacyNotice()` devuelve la versión VIGENTE (v2) estructurada
	// (sin markdown/HTML) para la UI y el gate de auth; `page()` sirve v2 y el
	// registro v1 como HTML en `/legal/...`. `documentVersion` es el valor que se
	// guarda en identity.consents (aceptar v2 revoca la fila v1 activa y crea v2).
	const legal: LegalDirectory = {
		privacyNotice: async (): Promise<PrivacyNotice> => {
			const docs = await legalSource.readPrivacyNotice(PRIVACY_NOTICE_DOCUMENT_VERSION);
			if (!docs) {
				throw new LegalDocumentError(
					`content:legal · aviso de privacidad no disponible (${PRIVACY_NOTICE_DOCUMENT_VERSION})`
				);
			}
			return {
				documentVersion: PRIVACY_NOTICE_DOCUMENT_VERSION,
				status: 'draft',
				language: 'en',
				title: docs.english.title,
				intro: docs.english.intro.join('\n\n'),
				sections: docs.english.sections.map((section) => ({
					heading: section.heading,
					paragraphs: [...section.paragraphs]
				})),
				draftNotice: docs.english.draftLine ?? PRIVACY_NOTICE_DRAFT_NOTICE,
				legalVersion: {
					language: 'es',
					title: docs.spanish.title,
					url: PRIVACY_NOTICE_LEGAL_ES_URL,
					format: 'html',
					status: 'draft'
				},
				pdfUrl: null
			};
		},

		page: async (documentId: string): Promise<LegalPage | null> => {
			if (!(LEGAL_PAGE_DOCUMENTS as readonly string[]).includes(documentId)) return null;
			const language: 'en' | 'es' = documentId.endsWith('.es') ? 'es' : 'en';
			const documentVersion = language === 'es' ? documentId.slice(0, -3) : documentId;
			const docs = await legalSource.readPrivacyNotice(documentVersion);
			if (!docs) return null;
			// #231 + H-306b: el id resuelve versión (v2 vigente o v1 registro) y
			// el render H-306b añade TOC/footer/legal.css con el documentId real.
			const document = language === 'es' ? docs.spanish : docs.english;
			return {
				documentId,
				language,
				title: document.title,
				html: renderLegalHtmlDocument(document, language, { documentId })
			};
		}
	};

	// H-302: capturas del lector (primer-encuentro.md §3–4/§9; C-11; ADR-010).
	// `sentence` es privada: solo se devuelve en `CaptureView` propia (pull/API
	// online); las consultas filtran por learnerId o (solo conflictos) comparan
	// sin devolver la fila ajena. Sin LLM; glosa/lemma/zipf con C-11.
	const mapCapture = (row: CaptureRow): CaptureView => ({
		id: row.id,
		chapterId: row.chapterId,
		selection: row.selection,
		sentence: row.sentence,
		channel: row.channel as CaptureChannel,
		lemma: row.lemma,
		zipf: row.zipf === null ? null : Number(row.zipf),
		triageSuggested: row.triageSuggested as CaptureTriage | null,
		triageFinal: row.triageFinal as CaptureTriage | null,
		triageRulesVersion: row.triageRulesVersion,
		proposedChunk: row.proposedChunk,
		chunkAccepted: row.chunkAccepted,
		senseId: row.senseId,
		learnerItemId: row.learnerItemId,
		gloss: row.gloss,
		status: row.status as CaptureStatus,
		createdAt: row.createdAt.toISOString(),
		serverSeq: row.serverSeq
	});
	const pgCode = (error: unknown): string | null => {
		let current: unknown = error;
		for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
			const code = (current as { code?: unknown }).code;
			if (typeof code === 'string') return code;
			current = (current as { cause?: unknown }).cause;
		}
		return null;
	};
	const computeGlossFor = async (selection: string): Promise<GlossResult> => {
		const [loaded, senses] = await Promise.all([
			referenceSource.load(),
			repository.listPhaveSenses()
		]);
		return computeGloss(
			selection,
			loaded.reference,
			senses.map((sense) => ({ verb: sense.lemma, definition: sense.definition }))
		);
	};
	const sameCreatedCapture = (
		existing: CaptureRow,
		learnerId: string,
		value: {
			captureId: string;
			chapterId: string;
			selection: string;
			sentence: string | null;
			channel: CaptureChannel;
		}
	): boolean =>
		existing.learnerId === learnerId &&
		existing.chapterId === value.chapterId &&
		existing.selection === value.selection &&
		(existing.sentence ?? null) === value.sentence &&
		existing.channel === value.channel;

	const captures: CaptureDirectory = {
		async gloss(selection) {
			const normalized = normalizeSelection(selection);
			if (!normalized.ok) return { lemma: null, zipf: null, gloss: null, source: 'none' };
			return computeGlossFor(normalized.value);
		},

		async readerChapter(learnerId, bookId, chapterId) {
			if (!isUuid(bookId) || !isUuid(chapterId)) return null;
			const chapter = await repository.getReadingChapter(learnerId, chapterId);
			if (!chapter || chapter.bookId !== bookId || chapter.passage === null) return null;
			const book = await repository.getReadingBook(learnerId, bookId);
			if (!book) return null;
			const [loaded, senses] = await Promise.all([
				referenceSource.load(),
				repository.listPhaveSenses()
			]);
			const phaveVerbs = [...new Set(senses.map((sense) => sense.lemma))];
			const chunks = findReaderChunks(chapter.passage, { phaveVerbs, frames: loaded.frames });
			return {
				chapter: {
					id: chapter.id,
					bookId: chapter.bookId,
					number: chapter.number,
					title: chapter.title,
					bookTitle: book.title,
					author: book.author
				},
				passage: chapter.passage,
				chunks
			};
		},

		async createCapture(learnerId, input) {
			const selection = normalizeSelection(input?.selection);
			if (!selection.ok) return { ok: false, error: { code: 'invalid_payload' } };
			const sentence = normalizeSentence(input?.sentence ?? null);
			if (!sentence.ok) return { ok: false, error: { code: 'invalid_payload' } };
			if (!isUuid(input?.chapterId) || !isCaptureChannel(input?.channel)) {
				return { ok: false, error: { code: 'invalid_payload' } };
			}
			const chapter = await repository.getReadingChapter(learnerId, input.chapterId);
			if (!chapter) return { ok: false, error: { code: 'chapter_not_found' } };
			const gloss = await computeGlossFor(selection.value);
			const createdAt = clock.now();
			try {
				const row = await repository.insertCapture({
					id: randomUUID(),
					learnerId,
					chapterId: input.chapterId,
					selection: selection.value,
					sentence: sentence.value,
					channel: input.channel,
					lemma: gloss.lemma,
					zipf: gloss.zipf,
					gloss: gloss.gloss,
					createdAt,
					fieldVersions: initialFieldVersions(createdAt)
				});
				return { ok: true, capture: mapCapture(row) };
			} catch (error) {
				if (pgCode(error) === '23503') {
					return { ok: false, error: { code: 'chapter_not_found' } };
				}
				throw error;
			}
		},

		async listCaptures(learnerId, options) {
			const rows = await repository.listCaptures(learnerId, options);
			return rows.map(mapCapture);
		},

		async getCapture(learnerId, captureId) {
			if (!isUuid(captureId)) return null;
			const row = await repository.getCapture(learnerId, captureId);
			return row ? mapCapture(row) : null;
		},

		async applyCaptureCreated(learnerId, input): Promise<CaptureOutcome> {
			const validated = validateCaptureCreate(input);
			if (!validated.ok) return { status: 'rejected', reason: 'invalid_payload' };
			const value = validated.value;
			const existing = await repository.findCaptureById(value.captureId);
			if (existing) {
				return sameCreatedCapture(existing, learnerId, value)
					? { status: 'duplicate' }
					: { status: 'rejected', reason: 'capture_conflict' };
			}
			const chapter = await repository.getReadingChapter(learnerId, value.chapterId);
			if (!chapter) return { status: 'rejected', reason: 'chapter_not_found' };
			const gloss = await computeGlossFor(value.selection);
			try {
				await repository.insertCapture({
					id: value.captureId,
					learnerId,
					chapterId: value.chapterId,
					selection: value.selection,
					sentence: value.sentence,
					channel: value.channel,
					lemma: gloss.lemma,
					zipf: gloss.zipf,
					gloss: gloss.gloss,
					createdAt: input.occurredAt,
					fieldVersions: initialFieldVersions(input.occurredAt)
				});
				return { status: 'accepted' };
			} catch (error) {
				const code = pgCode(error);
				if (code === '23505') {
					const again = await repository.findCaptureById(value.captureId);
					if (again) {
						return sameCreatedCapture(again, learnerId, value)
							? { status: 'duplicate' }
							: { status: 'rejected', reason: 'capture_conflict' };
					}
					return { status: 'rejected', reason: 'capture_conflict' };
				}
				if (code === '23503') return { status: 'rejected', reason: 'chapter_not_found' };
				return { status: 'rejected', reason: 'unknown' };
			}
		},

		async applyCaptureUpdated(learnerId, input): Promise<CaptureOutcome> {
			if (!input || !isUuid(input.captureId)) {
				return { status: 'rejected', reason: 'invalid_payload' };
			}
			const fields = validateCaptureFields(input.fields);
			if (!fields.ok) return { status: 'rejected', reason: 'invalid_payload' };
			const existing = await repository.getCapture(learnerId, input.captureId);
			if (!existing) return { status: 'rejected', reason: 'capture_not_found' };
			const currentVersions = existing.fieldVersions as FieldVersions;
			const lww = applyCaptureFieldLww({
				fields: fields.value,
				existing: {
					createdAt: existing.createdAt,
					fieldVersions:
						currentVersions && typeof currentVersions === 'object' ? currentVersions : {}
				},
				updatedAt: input.updatedAt,
				deviceId: input.deviceId
			});
			if (Object.keys(lww.applied).length === 0) return { status: 'accepted' };
			try {
				const updated = await repository.updateCaptureFields(
					learnerId,
					input.captureId,
					lww.applied,
					lww.fieldVersions
				);
				if (!updated) return { status: 'rejected', reason: 'capture_not_found' };
				return { status: 'accepted' };
			} catch {
				return { status: 'rejected', reason: 'unknown' };
			}
		},

		async listChangedCaptures(learnerId, options) {
			const limit = Math.min(500, Math.max(1, Math.floor(Number(options?.limit) || 1)));
			const cursor = Math.max(0, Math.floor(Number(options?.cursor) || 0));
			const rows = await repository.listChangedCaptures(learnerId, {
				cursor,
				limit: limit + 1
			});
			const hasMore = rows.length > limit;
			return { captures: rows.slice(0, limit).map(mapCapture), hasMore } satisfies CaptureDelta;
		}
	};

	return { releases, phave, encounters, notifications, reading, legal, captures };
}
