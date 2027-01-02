/**
 * Servicio de aplicación de content: releases, catálogo PHaVE y fichas de
 * práctica (H-202/H-203). No importa infrastructure (H-002): recibe el
 * repositorio y la fuente de fichas por inyección.
 */
import { randomUUID } from 'node:crypto';
import type {
	C07Catalog,
	C07DetectedFrame,
	C07Directory,
	C07FrameCatalogEntry,
	C07FrameRecord,
	C07RecognitionItem,
	C07StructureCatalogEntry,
	C07StructureRecord,
	C1StructureSource,
	CreativeContentSource,
	CreativeDirectory,
	UpgradeContentSource,
	UpgradeDirectory,
	WritingPlanDirectory,
	WritingPlanGenre,
	WritingPlanSource,
	ChallengeContentSource,
	ComprehensionContentSource,
	ComprehensionDirectory,
	SentenceFeedbackDirectory,
	SentenceFeedbackFakeProfile,
	SentenceFeedbackPromptContent,
	SentenceFeedbackRequestInput,
	SentenceFeedbackSource,
	ListeningReflectionDirectory,
	ListeningReflectionFakeProfile,
	ListeningReflectionPromptContent,
	ListeningReflectionRequestInput,
	ListeningReflectionSource,
	SpeakingPracticeDirectory,
	SpeakingPracticeFakeProfile,
	SpeakingPracticePromptContent,
	SpeakingPracticeRequestInput,
	SpeakingPracticeSource,
	CaptureChannel,
	CaptureCardContentSource,
	CaptureCardDirectory,
	CaptureCardView,
	CaptureChunkPromptContent,
	CaptureDelta,
	CaptureDirectory,
	MeaningDirectory,
	MeaningCheckContentSource,
	CaptureLearnerGateway,
	CaptureLevelGateway,
	CaptureOutcome,
	CaptureRow,
	CaptureSenseCandidate,
	CaptureStatePatch,
	CaptureStatus,
	CaptureSrsSummary,
	CaptureTriage,
	CaptureView,
	ChunkProposer,
	ContentReleaseDirectory,
	LlmTransferConsent,
	ContentRepository,
	EncounterAudioSetResult,
	EncounterCard,
	EncounterCardRow,
	EncounterDirectory,
	EncounterImageSetResult,
	EncounterReportResult,
	EncounterReportedSummary,
	EncounterStatusRecord,
	EvaluationCalibrationPack,
	EvaluationContentSource,
	EvaluationDirectory,
	EvaluationExternalReference,
	LegalDirectory,
	LegalDocumentSource,
	LegalPage,
	NotificationTemplateDirectory,
	NotificationTemplateSource,
	PrivacyNotice,
	PhaveSenseDirectory,
	PhaveSenseRecord,
	LearnabilityDirectory,
	PracticeCard,
	PracticeCardSource,
	ReferenceSource,
	ReadingBook,
	ReadingBookInput,
	ReadingBookResult,
	ReadingBookRow,
	ReadingBookWithPartsInput,
	ReadingBookWithPartsResult,
	ReadingPartSummary,
	ReadingChapterDetail,
	ReadingChapterDetailRow,
	ReadingChapterInput,
	ReadingChapterResult,
	ReadingChapterSummary,
	ReadingChapterSummaryRow,
	ReadingDirectory
} from '../../../ports/content';
import { formatPhaveDefinition } from '../../../../shared/phave-definition';
import {
	LEGAL_PAGE_DOCUMENTS,
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DRAFT_NOTICE,
	PRIVACY_NOTICE_LEGAL_ES_URL
} from '../../../../shared/legal';
import {
	detectFramesInPassage,
	deterministicC07Pick,
	functionLabelFor,
	functionPromptFor,
	stableC07Hash,
	c07OptionSlot,
	FRAME_FUNCTIONS,
	type FrameDetector
} from '../domain/c07';
import {
	CHUNK_PROPOSAL_TIMEOUT_MS,
	fakeChunkProposal,
	normalizeChunkText,
	validateChunkProposal
} from '../domain/capture-chunk';
import {
	MEANING_CHECK_LIMITS,
	buildMeaningCheckRequest,
	defaultMeaningReview,
	fakeMeaningCheckOutput,
	legacyMeaningReview,
	parseMeaningCheckFakeProfile,
	validateMeaningCheckOutput,
	type MeaningCandidate,
	type MeaningCheckPromptContent
} from '../domain/meaning-check';
import {
	OVERLOAD_HIGH_VALUE_PER_CHAPTER,
	computeTriage,
	type TriageContext,
	type TriageResult
} from '../domain/capture-triage';
import {
	applyCaptureFieldLww,
	computeGloss,
	findReaderChunks,
	glossCategoryFor,
	inferWordClass,
	initialFieldVersions,
	isCaptureChannel,
	isCaptureOrigin,
	isUuid,
	lemmatizeSelection,
	normalizeSelection,
	normalizeSentence,
	resolveSingleLemma,
	validateCaptureCreate,
	validateCaptureFields,
	type FieldVersions,
	type GlossMeaning,
	type GlossResult
} from '../domain/captures';
import { normalizeContentReleaseInput } from '../domain/content-release';
import { renderEvaluationPrompt } from '../domain/evaluation-render';
import {
	buildWritingFeedback as buildWritingFeedbackView,
	validateWritingOutput as validateWritingOutputForFeedback
} from '../domain/writing-feedback';
import {
	CAPTURE_CARD_CONTENT_VERSION,
	buildMinimalCaptureCard,
	captureCardCategory,
	validateCaptureCardOutput
} from '../domain/capture-card';
import { encounterAudioKey, encounterAudioPublicUrl } from '../domain/encounter-audio';
import {
	LegalDocumentError,
	renderLegalHtmlDocument
} from '../domain/legal';
import { detectC1Structures } from '../domain/c1-structures';
import {
	renderUpgradePrompt as renderUpgradeDomainPrompt,
	validateUpgradeExample,
	validateUpgradeExampleOutput,
	validateUpgradeSelectOutput,
	validateUpgradeOutput,
	validateUpgradeVerifyOutput
} from '../domain/upgrade';
import {
	renderChunkUsePrompt,
	renderCreativeTaskPrompt,
	validateChunkUseOutput,
	validateCreativeTask
} from '../domain/creative';
import {
	challengeAnchors as selectChallengeAnchors,
	renderChallengePrompt as renderChallengePromptForWriting,
	validateChallengeOutput as validateChallengeOutputForWriting,
	type ChallengeAnchor,
	type ChallengeCriterion,
	type ChallengeOutputValidationInput,
	type ChallengeRenderedPrompt,
	type ChallengeRenderPromptInput
} from '../domain/challenge';
import {
	isEvidenceLiteral,
	parseComprehensionOutput,
	renderCheckPrompt as renderComprehensionCheckPrompt,
	renderGeneratePrompt as renderComprehensionGeneratePrompt,
	validateCheckOutput as validateComprehensionCheckOutput,
	validateComprehensionQuestion,
	validateEvidenceSpans,
	validateGenerateOutput as validateComprehensionGenerateOutput
} from '../domain/comprehension';
import { validateSpeakingOutput } from '../domain/speaking-feedback';
import {
	buildSentenceFeedbackRequest,
	fakeSentenceFeedbackOutput,
	validateSentenceFeedbackOutput
} from '../domain/sentence-feedback';
import {
	buildListeningReflectionRequest,
	fakeListeningReflectionOutput,
	validateListeningReflectionOutput
} from '../domain/listening-reflection';
import {
	buildSpeakingPracticeRequest,
	fakeSpeakingPracticeOutput,
	validateSpeakingPracticeOutput
} from '../domain/speaking-practice';
import { phaveBand, phaveDisplayVerb } from '../domain/phave';
import { isLearnability } from '../domain/learnability';
import {
	READING_LIMITS,
	readingImportFingerprint,
	readingWordCount,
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
	/** H-402: estructuras C-07 (YAML) para `c07.detectStructures`. */
	c1Structures: C1StructureSource;
	/** H-502: géneros/plantillas de `content/writing/genres.yaml`. */
	writingPlanSource: WritingPlanSource;
	/** H-503: prompts `creative-task-v1` y `chunk-use-v1`. */
	creativeSource: CreativeContentSource;
	/** H-504: prompt `upgrade-v1` y catálogo de mejora. */
	upgradeSource: UpgradeContentSource;
	/** H-613: prompt `challenge-v1` para impugnación/panel Writing. */
	challengeSource: ChallengeContentSource;
	/** H-501: prompts `comprehension-v1` y `comprehension-check-v1`. */
	comprehensionSource: ComprehensionContentSource;
	/** H-307: prompt/validador/fake de `sentence-feedback-v1` (YAML/MD). */
	sentenceFeedbackSource: SentenceFeedbackSource;
	/** Nota DEV 42: prompt/validador/fake de `listening-reflection-v1` (H-321/CU-61). */
	listeningReflectionSource: ListeningReflectionSource;
	/** Nota DEV 44: prompt/validador/fake de `speaking-practice-v1` (H-807/CU-62). */
	speakingPracticeSource: SpeakingPracticeSource;
	/** Punto 51: prompt/validador de `meaning-check-v1`. */
	meaningCheckSource: MeaningCheckContentSource;
	/** H-410: C-04, rúbricas, prompts de evaluación, scoring y schema (YAML/JSON runtime). */
	evaluationSource: EvaluationContentSource;
	/** H-304: prompt/schema de la ficha de captura generada (`capture-card-v1`). */
	captureCardSource: CaptureCardContentSource;
	/** H-303: puerto de propuesta de chunk (H-410 lo cablea; fake/no-op antes). */
	chunkProposer?: ChunkProposer;
	/** H-303: `fake` con AI_MODE=fake (determinista, sin red); `noop` si no. */
	chunkProposerMode: 'fake' | 'noop';
	/** H-303: guard `llm_transfer` (auth); sin consentimiento no se propone chunk. */
	llmConsent: LlmTransferConsent;
	/** H-303: gateway content→learner (`applyCaptureTriage`; sin outbox). */
	captureLearner: CaptureLearnerGateway;
	/** H-303: C1+ de la evaluación inicial (regla 4: Reading ≥180; fallback global). */
	captureLevel: CaptureLevelGateway;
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
	/** H-304: ficha de primer encuentro generada para una captura sin ficha / mínima. */
	captureCards: CaptureCardDirectory;
	/** H-410: C-04/evaluación (pack de calibración, prompt renderizado, referencia externa, prompt de chunk). */
	evaluation: EvaluationDirectory;
	/** H-305: C-07 (catálogo, detección de marcos en el pasaje y turno de reconocimiento). */
	c07: C07Directory;
	/** H-502: géneros/plantillas/paragraphs de `content/writing/genres.yaml`. */
	writingPlan: WritingPlanDirectory;
	/** H-503: consigna creativa y uso de chunks (marcos C-07). */
	creative: CreativeDirectory;
	/** H-504: pasada de mejora (candidatas/ejemplo/verificación/RN-89). */
	upgrade: UpgradeDirectory;
	/** H-501: preguntas del capítulo (render + validadores por pregunta/global/check). */
	comprehension: ComprehensionDirectory;
	/** H-614: aprendibilidad (regla system + cambio manual del curador; solo content). */
	learnability: LearnabilityDirectory;
	/** H-307: corrección de la frase propia (`sentence-feedback-v1`). */
	sentenceFeedback: SentenceFeedbackDirectory;
	/** Nota DEV 42: feedback de la reflexión del Listening guiado (H-321/CU-61). */
	listeningReflection: ListeningReflectionDirectory;
	/** Nota DEV 44: feedback de contenido de Speaking P1 (H-807/CU-62). */
	speakingPractice: SpeakingPracticeDirectory;
	/** Punto 51: prompt/validador/fake de `meaning-check-v1`. */
	meaning: MeaningDirectory;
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

function placeC07Options(
	correct: string,
	distractors: readonly string[],
	correctIndex: number
): [string, string, string, string] {
	const options = [...distractors];
	options.splice(correctIndex, 0, correct);
	return [options[0], options[1], options[2], options[3]];
}

function chooseC07Example(
	examples: readonly string[],
	seed: string,
	avoid?: ReadonlySet<string>
): string | null {
	const usable = examples.filter((example) => example.trim().length > 0);
	if (usable.length === 0) return null;
	const start = stableC07Hash(seed) % usable.length;
	for (let offset = 0; offset < usable.length; offset += 1) {
		const candidate = usable[(start + offset) % usable.length];
		if (!avoid?.has(candidate)) return candidate;
	}
	return null;
}

/** frame_recognition: 4 marcos canónicos; 3 de otras funciones (distintas). */
function buildC07FrameRecognition(
	frames: readonly C07FrameRecord[],
	target: C07FrameRecord
): C07RecognitionItem | null {
	if (
		!target.frame.trim() ||
		!target.example.trim() ||
		target.use.length === 0 ||
		target.register.length === 0
	) {
		return null;
	}
	const others = frames.filter((frame) => frame.functionId !== target.functionId);
	const otherFunctions = FRAME_FUNCTIONS.filter((fn) =>
		others.some((frame) => frame.functionId === fn)
	);
	const pickedFunctions = deterministicC07Pick(otherFunctions, 3, `frame:${target.frameId}:functions`);
	if (pickedFunctions.length < 3) return null;
	const distractors: C07FrameRecord[] = [];
	for (const fn of pickedFunctions) {
		const list = others
			.filter((frame) => frame.functionId === fn)
			.sort((a, b) => a.seedOrder - b.seedOrder);
		const pick = list[stableC07Hash(`frame:${target.frameId}:distractor:${fn}`) % list.length] ?? null;
		if (!pick || !pick.frame.trim()) return null;
		distractors.push(pick);
	}
	const values = [target.frame, ...distractors.map((frame) => frame.frame)];
	if (new Set(values).size !== 4) return null;
	const correctIndex = c07OptionSlot(`frame:${target.frameId}:slot`) as 0 | 1 | 2 | 3;
	const prompt = functionPromptFor(target.functionId);
	return {
		itemType: 'frame',
		kind: 'frame_recognition',
		c07Id: target.frameId,
		cardId: null,
		senseId: target.senseId,
		structureId: null,
		itemId: target.itemId,
		prompt,
		options: placeC07Options(target.frame, distractors.map((frame) => frame.frame), correctIndex),
		correctIndex,
		correctOption: target.frame,
		example: target.example,
		explanation: target.note,
		frame: target.frame,
		name: null,
		pattern: null,
		functionId: target.functionId,
		functionLabel: prompt,
		note: target.note,
		commonError: null,
		use: target.use,
		register: target.register,
		examTarget: target.examTarget
	};
}

/** structure_recognition: 4 ejemplos de otro tema; 3 de otras estructuras. */
function buildC07StructureRecognition(
	structures: readonly C07StructureRecord[],
	target: C07StructureRecord
): C07RecognitionItem | null {
	if (
		!target.name.trim() ||
		!target.pattern.trim() ||
		target.examples.length === 0 ||
		target.register.length === 0
	) {
		return null;
	}
	const others = structures.filter((structure) => structure.structureId !== target.structureId);
	const picked = deterministicC07Pick(others, 3, `structure:${target.code}:structures`);
	if (picked.length < 3) return null;
	const correctExample = chooseC07Example(target.examples, `structure:${target.code}:correct`);
	if (!correctExample) return null;
	const used = new Set<string>([correctExample]);
	const distractorExamples: string[] = [];
	for (const other of picked) {
		const example = chooseC07Example(
			other.examples,
			`structure:${target.code}:distractor:${other.code}`,
			used
		);
		if (!example) return null;
		used.add(example);
		distractorExamples.push(example);
	}
	const correctIndex = c07OptionSlot(`structure:${target.code}:slot`) as 0 | 1 | 2 | 3;
	const prompt = `${target.name}: ${target.pattern}`;
	return {
		itemType: 'structure',
		kind: 'structure_recognition',
		c07Id: target.code,
		cardId: null,
		senseId: null,
		structureId: target.structureId,
		itemId: null,
		prompt,
		options: placeC07Options(correctExample, distractorExamples, correctIndex),
		correctIndex,
		correctOption: correctExample,
		example: correctExample,
		explanation: target.commonError,
		frame: null,
		name: target.name,
		pattern: target.pattern,
		functionId: null,
		functionLabel: null,
		note: target.note,
		commonError: target.commonError,
		use: [],
		register: target.register,
		examTarget: target.examTarget
	};
}

export function createContentService(deps: ContentServiceDeps): ContentService {
	const {
		repository,
		cardSource,
		notificationSource,
		legalSource,
		referenceSource,
		c1Structures,
		writingPlanSource,
		creativeSource,
		upgradeSource,
		challengeSource,
		comprehensionSource,
		sentenceFeedbackSource,
		listeningReflectionSource,
		speakingPracticeSource,
		meaningCheckSource,
		evaluationSource,
		captureCardSource,
		chunkProposer,
		chunkProposerMode,
		llmConsent,
		captureLearner,
		captureLevel,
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
					definition: formatPhaveDefinition(row.definition),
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
					return [
						{
							senseId: sense.senseId,
							...card,
							definition: formatPhaveDefinition(card.definition),
							definitionList: formatPhaveDefinition(card.definitionList)
						}
					];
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
			return card
				? {
						...card,
						senseId: sense.senseId,
						definition: formatPhaveDefinition(card.definition),
						definitionList: formatPhaveDefinition(card.definitionList)
					}
				: null;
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
			definition: formatPhaveDefinition(row.definition),
			definitionList: formatPhaveDefinition(sense.definition),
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

	const toCaptureCardView = (row: EncounterCardRow): CaptureCardView => ({
		senseId: row.senseId,
		form: row.form,
		ipa: null,
		definition: row.definition,
		exampleOtherRegister: row.exampleOtherRegister ?? '',
		partners: row.partners,
		family: row.family,
		metaphor: row.metaphor,
		nowYou: row.nowYou,
		source: row.source === 'author' ? 'author' : 'ai',
		status: row.status,
		contentVersion: row.contentVersion,
		minimal: false,
		cardSource: 'ai',
		cardStatus: row.status,
		cardId: null,
		usagePct: null,
		image: null,
		audioKey: null,
		audioUrl: null,
		learnability: 'none'
	});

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
		// H-503: capítulo más reciente con pasaje no vacío del dueño (sin H-301/status).
		latestChapterPassage: async (learnerId) => {
			const summaries = await repository.listReadingChapters(learnerId);
			const ordered = [...summaries].sort(
				(a, b) =>
					b.createdAt.getTime() - a.createdAt.getTime() ||
					b.number - a.number ||
					b.id.localeCompare(a.id)
			);
			for (const summary of ordered) {
				const chapter = await repository.getReadingChapter(learnerId, summary.id);
				const passage = chapter?.passage;
				if (typeof passage === 'string' && passage.trim().length > 0) return passage;
			}
			return null;
		},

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

		createBookWithParts: async (
			learnerId,
			input: ReadingBookWithPartsInput
		): Promise<ReadingBookWithPartsResult> => {
			const bookValidated = validateBookValues(input);
			if (!bookValidated.ok) return { ok: false, error: bookValidated.error };
			if (!Array.isArray(input.parts) || input.parts.length === 0) {
				return { ok: false, error: { code: 'invalid_parts', field: 'parts' } };
			}
			if (input.parts.length > READING_LIMITS.importMaxParts) {
				return { ok: false, error: { code: 'too_many_parts', field: 'parts' } };
			}
			const now = clock.now();
			const chapters: Array<{
				id: string;
				number: number;
				title: string | null;
				passage: string;
				createdAt: Date;
			}> = [];
			let totalWords = 0;
			for (let index = 0; index < input.parts.length; index += 1) {
				const part = input.parts[index] ?? {};
				const chapter = validateChapterValues({
					number: index + 1,
					title: part.title,
					passage: part.passage
				});
				if (!chapter.ok) return { ok: false, error: chapter.error };
				totalWords += readingWordCount(chapter.value.passage);
				if (totalWords > READING_LIMITS.importMaxTotalWords) {
					return { ok: false, error: { code: 'book_too_large', field: 'parts' } };
				}
				chapters.push({
					id: randomUUID(),
					number: index + 1,
					title: chapter.value.title,
					passage: chapter.value.passage,
					createdAt: now
				});
			}
			const fingerprint = readingImportFingerprint({
				title: bookValidated.value.title,
				author: bookValidated.value.author,
				chapters
			});
			const result = await repository.createReadingBookWithParts({
				id: randomUUID(),
				learnerId,
				title: bookValidated.value.title,
				author: bookValidated.value.author,
				createdAt: now,
				fingerprint,
				chapters
			});
			return {
				ok: true,
				book: mapBook(result.book, result.chapters.map(mapChapterSummary)),
				created: result.kind === 'created'
			};
		},

		getBookParts: async (learnerId, bookId): Promise<ReadingPartSummary[] | null> => {
			const book = await repository.getReadingBook(learnerId, bookId);
			if (!book) return null;
			const rows = await repository.listReadingChapterDetailsForBook(learnerId, bookId);
			return rows
				.map((row) => ({
					id: row.id,
					number: row.number,
					title: row.title,
					wordCount: readingWordCount(row.passage ?? '')
				}))
				.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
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

	// H-302/H-303: capturas del lector (primer-encuentro.md §3–4/§9; C-11;
	// ADR-010; docs-v0.8.47). `sentence` es privada: solo se devuelve en
	// `CaptureView` propia (pull/API online); nunca a otro learner/logs/audit.
	const mapCaptureView = (
		row: CaptureRow,
		extras: { candidates: CaptureSenseCandidate[]; count: number }
	): CaptureView => {
		const legacyReview = legacyMeaningReview(row.triageFinal);
		const reviewChoice = row.reviewChoice ?? legacyReview.choice;
		const reviewReason = row.reviewReason ?? legacyReview.reason;
		return {
		id: row.id,
		chapterId: row.chapterId,
		articleId: row.articleId ?? null,
		origin: row.origin,
		selection: row.selection,
		sentence: row.sentence,
		channel: row.channel as CaptureChannel,
		lemma: row.lemma,
		zipf: row.zipf === null ? null : Number(row.zipf),
		triageSuggested: row.triageSuggested as CaptureTriage | null,
		triageFinal: row.triageFinal as CaptureTriage | null,
		triageRulesVersion: row.triageRulesVersion,
		triageReason: row.triageReason,
		proposedChunk: row.proposedChunk,
		chunkAccepted: row.chunkAccepted,
		senseId: row.senseId,
		learnerItemId: row.learnerItemId,
		senseCandidates: extras.candidates.map((candidate) => ({
			...candidate,
			definition: formatPhaveDefinition(candidate.definition)
		})),
		overloadWarning:
			row.triageFinal === 'high_value' && extras.count > OVERLOAD_HIGH_VALUE_PER_CHAPTER,
		chapterHighValueCount: extras.count,
		// La glosa guardada es de presentación; expandir de nuevo es idempotente
		// y cubre capturas antiguas con STH/SB crudo.
		gloss: row.gloss === null ? null : formatPhaveDefinition(row.gloss),
		reviewChoice,
		reviewReason,
		meaningStatus: row.meaningStatus ?? 'unverified',
		meaningCheckedAt: row.meaningCheckedAt ? row.meaningCheckedAt.toISOString() : null,
		reportedAt: row.reportedAt ? row.reportedAt.toISOString() : null,
		reviewLegacyMapped: row.reviewChoice === null,
		status: row.status as CaptureStatus,
		createdAt: row.createdAt.toISOString(),
		serverSeq: row.serverSeq
		};
	};
	const viewExtras = async (
		learnerId: string,
		rows: readonly CaptureRow[]
	): Promise<Map<string, { candidates: CaptureSenseCandidate[]; count: number }>> => {
		const out = new Map<string, { candidates: CaptureSenseCandidate[]; count: number }>();
		if (rows.length === 0) return out;
		// H-314: las capturas listening no tienen capítulo (recuento 0; sin RN-14).
		const chapterIds = [
			...new Set(rows.map((row) => row.chapterId).filter((id): id is string => id !== null))
		];
		const counts = await repository.countHighValueByChapter(learnerId, chapterIds);
		const candidateCache = new Map<string, CaptureSenseCandidate[]>();
		for (const row of rows) {
			const lemma = row.lemma ?? '';
			let candidates = candidateCache.get(lemma);
			if (!candidates) {
				candidates = lemma ? await repository.listSenseCandidates(lemma) : [];
				candidateCache.set(lemma, candidates);
			}
			out.set(row.id, { candidates, count: row.chapterId ? (counts.get(row.chapterId) ?? 0) : 0 });
		}
		return out;
	};
	const viewMany = async (learnerId: string, rows: readonly CaptureRow[]): Promise<CaptureView[]> => {
		const extras = await viewExtras(learnerId, rows);
		return rows.map((row) =>
			mapCaptureView(row, extras.get(row.id) ?? { candidates: [], count: 0 })
		);
	};
	const viewOne = async (learnerId: string, row: CaptureRow): Promise<CaptureView> => {
		const [view] = await viewMany(learnerId, [row]);
		return view ?? mapCaptureView(row, { candidates: [], count: 0 });
	};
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
			senses
				.slice()
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense)
				.map((sense) => ({
					verb: sense.lemma,
					definition: sense.definition,
					senseId: sense.senseId
				}))
		);
	};

	/** Encargo tanda 2 · STH/SB solo se expande al mostrar; el dato crudo no cambia. */
	const formatGlossResult = (result: GlossResult): GlossResult => {
		const meanings: GlossMeaning[] = result.meanings.map((meaning) =>
			meaning.source === 'phave'
				? { ...meaning, gloss: formatPhaveDefinition(meaning.gloss) }
				: meaning
		);
		const first = meanings[0];
		return {
			...result,
			meanings,
			gloss: first?.gloss ?? null,
			source: first?.source ?? 'none'
		};
	};

	/**
	 * Encargo tanda 2 · traduce la elección del estudiante a una glosa/senseId
	 * reales de `meanings` (no inventa): por `senseId` PHaVE o por texto de la
	 * glosa (cruda o ya formateada). Si no hay elección válida, usa el primer
	 * candidato como hasta ahora y no atribuye senseId. La glosa que se guarda
	 * es la de presentación (STH/SB expandido); las fuentes PHaVE no se tocan.
	 */
	const selectCaptureGloss = (
		result: GlossResult,
		input: { gloss?: string | null; senseId?: string | null }
	): { gloss: string | null; senseId: string | null } => {
		const wantedSenseId =
			typeof input.senseId === 'string' && input.senseId.trim().length > 0
				? input.senseId.trim()
				: null;
		const wantedGloss =
			typeof input.gloss === 'string' && input.gloss.trim().length > 0
				? input.gloss.trim()
				: null;
		let chosen: GlossMeaning | undefined;
		if (wantedSenseId) {
			chosen = result.meanings.find((meaning) => meaning.senseId === wantedSenseId);
		}
		if (!chosen && wantedGloss) {
			chosen = result.meanings.find(
				(meaning) =>
					meaning.gloss === wantedGloss ||
					formatPhaveDefinition(meaning.gloss) === wantedGloss
			);
		}
		const fallback = result.meanings[0];
		const picked = chosen ?? fallback;
		if (!picked) return { gloss: null, senseId: null };
		return {
			gloss: picked.source === 'phave' ? formatPhaveDefinition(picked.gloss) : picked.gloss,
			senseId: chosen?.senseId ?? null
		};
	};
	const loadTriageContext = async (learnerId: string): Promise<TriageContext> => {
		const [loaded, senses, coreEntries, c1Plus] = await Promise.all([
			referenceSource.load(),
			repository.listPhaveSenses(),
			repository.listCaptureCoreEntries(),
			captureLevel.isC1Plus(learnerId).catch(() => false)
		]);
		const phaveVerbs = [...new Set(senses.map((sense) => sense.lemma))];
		return {
			reference: loaded.reference,
			phaveVerbs,
			coreEntries,
			frames: loaded.frames,
			c1Plus
		};
	};
	/** Propuesta de chunk: guard llm_transfer + timeout 2 s + sin reintento; fallo → null. */
	const proposeChunkFor = async (
		learnerId: string,
		selection: string,
		sentence: string | null,
		triageContext: TriageContext
	): Promise<string | null> => {
		if (!chunkProposer && chunkProposerMode === 'noop') return null;
		let allowed: boolean;
		try {
			allowed = await llmConsent.hasConsent(learnerId);
		} catch {
			allowed = false;
		}
		if (!allowed) return null;
		let raw: string | null;
		if (chunkProposer) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<null>((resolve) => {
				timer = setTimeout(() => resolve(null), CHUNK_PROPOSAL_TIMEOUT_MS);
			});
			try {
				raw = await Promise.race([
					chunkProposer.propose({ selection, sentence }).catch(() => null),
					timeout
				]);
			} catch {
				raw = null;
			} finally {
				if (timer) clearTimeout(timer);
			}
		} else {
			// AI_MODE=fake: fake determinista, sin red (multi-palabra → selección
			// normalizada; una palabra en chunk PHaVE/C-07 detectado → ese chunk).
			raw = fakeChunkProposal(selection, sentence, {
				phaveVerbs: triageContext.phaveVerbs,
				frames: triageContext.frames
			});
		}
		if (typeof raw !== 'string' || !raw.trim()) return null;
		const validated = validateChunkProposal({
			selection,
			sentence,
			proposal: raw,
			reference: triageContext.reference
		});
		return validated.ok ? validated.chunk : null;
	};
	const prepareCaptureCreate = async (
		learnerId: string,
		selection: string,
		sentence: string | null
	): Promise<{
		c11: GlossResult;
		triage: TriageResult;
		proposedChunk: string | null;
	}> => {
		const c11 = await computeGlossFor(selection);
		const triageContext = await loadTriageContext(learnerId);
		const proposedChunk = await proposeChunkFor(learnerId, selection, sentence, triageContext);
		const triage = computeTriage(
			{ selection, sentence, proposedChunk, chunkAccepted: false },
			triageContext
		);
		return { c11, triage, proposedChunk };
	};
	const sameCreatedCapture = (
		existing: CaptureRow,
		learnerId: string,
		value: {
			captureId: string;
			chapterId: string | null;
			articleId?: string | null;
			selection: string;
			sentence: string | null;
			channel: CaptureChannel;
		}
	): boolean =>
		existing.learnerId === learnerId &&
		existing.chapterId === value.chapterId &&
		(existing.articleId ?? null) === (value.articleId ?? null) &&
		existing.selection === value.selection &&
		(existing.sentence ?? null) === value.sentence &&
		existing.channel === value.channel;

	// -----------------------------------------------------------------------
	// Puntos 51/55 · significado, POS, Review/Don't review y cambio de SRS
	// -----------------------------------------------------------------------
	const POS_WARNING = "We couldn't tell the word class here. Choose the meaning that fits.";
	const normalizeForMatch = (value: string): string =>
		value.toLowerCase().replace(/[’]/g, "'").replace(/[.,;:!?]+$/g, '').replace(/\s+/g, ' ').trim();

	const captureReviewOf = (
		row: Pick<CaptureRow, 'reviewChoice' | 'reviewReason' | 'triageFinal'>
	): { choice: 'review' | 'skip'; reason: 'looked_up' | 'book_specific' | 'rare_word' | 'user' } => {
		const legacy = legacyMeaningReview(row.triageFinal);
		return {
			choice: row.reviewChoice ?? legacy.choice,
			reason: row.reviewReason ?? legacy.reason
		};
	};

	const phraseOfferFor = (
		selection: string,
		sentence: string | null,
		triageContext: TriageContext
	): { phrase: string; selection: string } | null => {
		if (!sentence) return null;
		const normalizedSelection = selection.replace(/\s+/g, ' ').trim().toLowerCase();
		if (!normalizedSelection) return null;
		const chunks = findReaderChunks(sentence, {
			phaveVerbs: triageContext.phaveVerbs,
			frames: triageContext.frames
		});
		const escaped = normalizedSelection.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const includesSelection = new RegExp(`(?:^|[^a-z'])${escaped}(?:[^a-z']|$)`, 'i');
		const longer = chunks
			.filter((chunk) => {
				const text = chunk.text.replace(/\s+/g, ' ').trim().toLowerCase();
				return text !== normalizedSelection && includesSelection.test(text);
			})
			.sort((a, b) => b.text.length - a.text.length);
		const first = longer[0];
		return first ? { phrase: first.text, selection } : null;
	};

	const prepareMeaningContext = async (
		learnerId: string,
		selection: string,
		sentence: string | null
	): Promise<{
		c11: GlossResult;
		triageContext: TriageContext;
		triage: TriageResult;
		pos: string | null;
		posAmbiguous: boolean;
		posWarning: string | null;
		candidates: MeaningCandidate[];
		phraseOffer: { phrase: string; selection: string } | null;
		review: { choice: 'review' | 'skip'; reason: 'looked_up' | 'book_specific' | 'rare_word' };
	}> => {
		const [c11, triageContext] = await Promise.all([
			computeGlossFor(selection),
			loadTriageContext(learnerId)
		]);
		const phaveVerbs = new Set(triageContext.phaveVerbs);
		const inferred = inferWordClass(
			selection,
			sentence,
			triageContext.reference,
			phaveVerbs,
			c11.lemma
		);
		const all: MeaningCandidate[] = c11.meanings.map((meaning, index) => ({
			senseId: meaning.senseId ?? null,
			gloss: meaning.gloss,
			pos: meaning.pos ?? null,
			source: meaning.source,
			canonical: index === 0
		}));
		let pos: string | null = inferred;
		let posAmbiguous = false;
		let candidates = all;
		if (inferred) {
			const filtered = all.filter((candidate) => candidate.pos === inferred);
			if (filtered.length > 0) {
				candidates = filtered;
			} else {
				// No hay candidato de la categoría inferida: fallback etiquetado.
				pos = null;
				posAmbiguous = true;
			}
		} else {
			posAmbiguous = true;
			candidates = all;
		}
		const phraseOffer = phraseOfferFor(selection, sentence, triageContext);
		const triage = computeTriage(
			{
				selection,
				sentence,
				proposedChunk: phraseOffer?.phrase ?? null,
				chunkAccepted: false
			},
			triageContext
		);
		const review = defaultMeaningReview({
			triageSuggested: triage.triageSuggested,
			triageReason: triage.reason
		});
		return {
			c11,
			triageContext,
			triage,
			pos,
			posAmbiguous,
			posWarning: posAmbiguous ? POS_WARNING : null,
			candidates,
			phraseOffer,
			review
		};
	};

	const resolveMeaningCandidate = async (
		learnerId: string,
		selection: string,
		sentence: string | null,
		input: { gloss?: string | null; senseId?: string | null; pos?: string | null }
	): Promise<
		| {
				ok: true;
				context: Awaited<ReturnType<typeof prepareMeaningContext>>;
				candidate: MeaningCandidate;
				resolvedSenseId: string;
		  }
		| { ok: false; code: 'invalid_meaning' }
	> => {
		const context = await prepareMeaningContext(learnerId, selection, sentence);
		const wantedSense =
			typeof input.senseId === 'string' && input.senseId.trim().length > 0
				? input.senseId.trim()
				: null;
		const wantedGloss =
			typeof input.gloss === 'string' && input.gloss.trim().length > 0
				? normalizeForMatch(input.gloss)
				: null;
		if (wantedSense && !isUuid(wantedSense)) return { ok: false, code: 'invalid_meaning' };
		let candidate: MeaningCandidate | null = null;
		if (wantedSense) {
			candidate = context.candidates.find((item) => item.senseId === wantedSense) ?? null;
		} else if (wantedGloss) {
			candidate =
				context.candidates.find((item) => normalizeForMatch(item.gloss) === wantedGloss) ?? null;
		}
		if (!candidate || !wantedGloss) {
			if (!candidate && wantedGloss) {
				candidate =
					context.candidates.find((item) => normalizeForMatch(item.gloss) === wantedGloss) ?? null;
			}
		}
		if (!candidate) return { ok: false, code: 'invalid_meaning' };
		if (input.pos !== undefined && input.pos !== null && String(input.pos).trim()) {
			const wantedPos = String(input.pos).trim().toLowerCase();
			if (candidate.pos !== wantedPos) return { ok: false, code: 'invalid_meaning' };
		}
		let resolvedSenseId = candidate.senseId;
		if (!resolvedSenseId) {
			const lemma = context.c11.lemma ?? lemmatizeSelection(selection);
			const kind: 'word' | 'chunk' = selection.trim().split(/\s+/).length > 1 ? 'chunk' : 'word';
			const created = await repository.createRuntimeLexicalSense({
				lemma,
				kind,
				pos: candidate.pos,
				definition: candidate.gloss
			});
			resolvedSenseId = created.senseId;
		}
		return { ok: true, context, candidate, resolvedSenseId };
	};

	const srsFromReview = (result: {
		learnerItemId: string | null;
		created: boolean;
		retiredItemId: string | null;
		shared: boolean;
		reset: boolean;
	}): CaptureSrsSummary => ({
		learnerItemId: result.learnerItemId,
		created: result.created,
		retiredItemId: result.retiredItemId,
		shared: result.shared,
		reset: result.reset,
		warning: null
	});

	const emptySrs = (learnerItemId: string | null = null): CaptureSrsSummary => ({
		learnerItemId,
		created: false,
		retiredItemId: null,
		shared: false,
		reset: false,
		warning: null
	});

	const validateMeaningStatusInput = (
		status: 'verified' | 'unverified' | undefined,
		checkedAt: Date | null | undefined
	): { ok: true; meaningStatus: 'verified' | 'unverified'; meaningCheckedAt: Date | null } | { ok: false } => {
		if (status === 'verified') {
			if (!checkedAt || Number.isNaN(checkedAt.getTime())) return { ok: false };
			return { ok: true, meaningStatus: 'verified', meaningCheckedAt: checkedAt };
		}
		return { ok: true, meaningStatus: 'unverified', meaningCheckedAt: null };
	};

	const captures: CaptureDirectory = {
		async gloss(selection) {
			const normalized = normalizeSelection(selection);
			if (!normalized.ok) {
				return { lemma: null, zipf: null, gloss: null, source: 'none', meanings: [] };
			}
			return formatGlossResult(await computeGlossFor(normalized.value));
		},

		async meanings(learnerId, input) {
			const selection = normalizeSelection(input?.selection);
			if (!selection.ok) return { ok: false, error: { code: 'invalid_payload' } };
			const sentence = normalizeSentence(input?.sentence ?? null);
			if (!sentence.ok) return { ok: false, error: { code: 'invalid_payload' } };
			const chapterId = input?.chapterId;
			if (chapterId !== undefined && chapterId !== null) {
				if (!isUuid(chapterId)) return { ok: false, error: { code: 'chapter_not_found' } };
				const chapter = await repository.getReadingChapter(learnerId, chapterId);
				if (!chapter) return { ok: false, error: { code: 'chapter_not_found' } };
			}
			const context = await prepareMeaningContext(learnerId, selection.value, sentence.value ?? null);
			return {
				ok: true,
				value: {
					selection: selection.value,
					lemma: context.c11.lemma,
					pos: context.pos,
					posAmbiguous: context.posAmbiguous,
					posWarning: context.posWarning,
					candidates: context.candidates,
					phraseOffer: context.phraseOffer,
					review: context.review
				}
			};
		},

		async createReaderCapture(learnerId, input) {
			const selection = normalizeSelection(input?.selection);
			if (!selection.ok) return { ok: false, error: { code: 'invalid_payload' } };
			const sentence = normalizeSentence(input?.sentence ?? null);
			if (!sentence.ok) return { ok: false, error: { code: 'invalid_payload' } };
			if (!isCaptureChannel(input?.channel)) {
				return { ok: false, error: { code: 'invalid_payload' } };
			}
			const rawArticleId = typeof input.articleId === 'string' ? input.articleId.trim() : '';
			const articleId = rawArticleId.length > 0 ? rawArticleId : null;
			const rawChapterId = typeof input.chapterId === 'string' ? input.chapterId.trim() : '';
			const chapterIdValue = rawChapterId.length > 0 ? rawChapterId : null;
			if (articleId) {
				if (!isUuid(articleId) || chapterIdValue !== null || input.channel !== 'manual') {
					return { ok: false, error: { code: 'invalid_payload' } };
				}
			} else if (!chapterIdValue || !isUuid(chapterIdValue)) {
				return { ok: false, error: { code: 'invalid_payload' } };
			}
			const captureId =
				input.captureId === undefined || input.captureId === null || input.captureId === ''
					? randomUUID()
					: input.captureId;
			if (!isUuid(captureId)) return { ok: false, error: { code: 'invalid_payload' } };
			if (articleId) {
				const article = await repository.getPracticeArticle(learnerId, articleId);
				if (!article) return { ok: false, error: { code: 'article_not_found' } };
			} else {
				const chapter = await repository.getReadingChapter(learnerId, chapterIdValue as string);
				if (!chapter) return { ok: false, error: { code: 'chapter_not_found' } };
			}
			// H-302/CU-07a · captura manual (canal manual, sin glosa/sentido/POS):
			// se guarda sin ítem y sin inventar significado. Cualquier captura con
			// significado (tap/meanings) sigue pasando por resolveMeaningCandidate
			// (candidato real de la misma POS). Los canales ocr/kindle no tienen
			// esta excepción.
			const rawGloss = typeof input.gloss === 'string' ? input.gloss.trim() : '';
			const rawSenseId = typeof input.senseId === 'string' ? input.senseId.trim() : '';
			const rawPos = typeof input.pos === 'string' ? input.pos.trim() : '';
			const hasMeaningInput = rawGloss.length > 0 || rawSenseId.length > 0 || rawPos.length > 0;
			const manualWithoutMeaning = input.channel === 'manual' && !hasMeaningInput;
			let context: Awaited<ReturnType<typeof prepareMeaningContext>>;
			let resolved: Awaited<ReturnType<typeof resolveMeaningCandidate>> | null = null;
			let meaning: { meaningStatus: 'verified' | 'unverified'; meaningCheckedAt: Date | null };
			if (manualWithoutMeaning) {
				if (input.meaningStatus === 'verified') {
					return { ok: false, error: { code: 'invalid_payload' } };
				}
				if (input.meaningCheckedAt !== null && input.meaningCheckedAt !== undefined) {
					return { ok: false, error: { code: 'invalid_payload' } };
				}
				context = await prepareMeaningContext(learnerId, selection.value, sentence.value ?? null);
				meaning = { meaningStatus: 'unverified', meaningCheckedAt: null };
			} else {
				const candidate = await resolveMeaningCandidate(
					learnerId,
					selection.value,
					sentence.value ?? null,
					{ gloss: input.gloss, senseId: input.senseId, pos: input.pos }
				);
				if (!candidate.ok) return { ok: false, error: { code: candidate.code } };
				resolved = candidate;
				context = candidate.context;
				const checked = validateMeaningStatusInput(input.meaningStatus, input.meaningCheckedAt);
				if (!checked.ok) return { ok: false, error: { code: 'invalid_payload' } };
				meaning = checked;
			}
			const reviewChoice = input.reviewChoice ?? context.review.choice;
			if (reviewChoice !== 'review' && reviewChoice !== 'skip') {
				return { ok: false, error: { code: 'invalid_choice' } };
			}
			const reviewReason =
				input.reviewReason ??
				(reviewChoice === context.review.choice ? context.review.reason : 'user');
			if (!['looked_up', 'book_specific', 'rare_word', 'user'].includes(reviewReason)) {
				return { ok: false, error: { code: 'invalid_choice' } };
			}
			const existing = await repository.findCaptureById(captureId);
			if (existing) {
				const same = sameCreatedCapture(existing, learnerId, {
					captureId,
					chapterId: chapterIdValue,
					articleId,
					selection: selection.value,
					sentence: sentence.value,
					channel: input.channel
				});
				if (!same) return { ok: false, error: { code: 'capture_conflict' } };
				const view = await viewOne(learnerId, existing);
				return {
					ok: true,
					duplicate: true,
					capture: view,
					review: captureReviewOf(existing),
					srs: emptySrs(existing.learnerItemId)
				};
			}
			const createdAt = input.occurredAt ?? clock.now();
			let row: CaptureRow;
			try {
				row = await repository.insertCapture({
					id: captureId,
					learnerId,
					chapterId: chapterIdValue,
					articleId,
					origin: articleId ? 'reading_p8' : 'reading',
					selection: selection.value,
					sentence: sentence.value,
					channel: input.channel,
					lemma: context.c11.lemma,
					zipf: context.c11.zipf,
					gloss: resolved ? resolved.candidate.gloss : null,
					senseId: resolved ? resolved.resolvedSenseId : null,
					createdAt,
					fieldVersions: initialFieldVersions(createdAt),
					triageSuggested: context.triage.triageSuggested,
					triageRulesVersion: context.triage.rulesVersion,
					triageReason: context.triage.reason,
					proposedChunk: context.phraseOffer?.phrase ?? null,
					reviewChoice,
					reviewReason,
					meaningStatus: meaning.meaningStatus,
					meaningCheckedAt: meaning.meaningCheckedAt,
					status: 'triaged'
				});
			} catch (error) {
				if (pgCode(error) === '23503') return { ok: false, error: { code: 'chapter_not_found' } };
				if (pgCode(error) === '23505') {
					const again = await repository.findCaptureById(captureId);
					if (again) return { ok: true, duplicate: true, capture: await viewOne(learnerId, again), review: captureReviewOf(again), srs: emptySrs(again.learnerItemId) };
					return { ok: false, error: { code: 'capture_conflict' } };
				}
				throw error;
			}
			let srs = emptySrs();
			let learnerItemId: string | null = null;
			let status: CaptureStatus;
			if (reviewChoice === 'review' && resolved) {
				try {
					if (!captureLearner.applyCaptureReview) {
						throw new Error('captureLearner.applyCaptureReview unavailable');
					}
					const reviewed = await captureLearner.applyCaptureReview(learnerId, {
						captureId,
						reviewChoice: 'review',
						senseId: resolved.resolvedSenseId,
						sentence: sentence.value,
						itemReferencedByOtherCapture: false,
						learnerItemId: null
					});
					srs = srsFromReview(reviewed);
					learnerItemId = reviewed.learnerItemId;
					status = reviewed.learnerItemId ? 'resolved' : 'triaged';
				} catch {
					return { ok: false, error: { code: 'unknown' } };
				}
			} else if (reviewChoice === 'review') {
				// Manual con Review sin significado: captura guardada, sin LearnerItem.
				status = 'triaged';
			} else {
				status = 'resolved';
			}
			const updated = await repository.updateCaptureState(
				learnerId,
				captureId,
				{ learnerItemId, status },
				undefined
			);
			const finalRow = updated ?? row;
			return {
				ok: true,
				capture: await viewOne(learnerId, finalRow),
				review: captureReviewOf(finalRow),
				srs
			};
		},

		async setCaptureReviewChoice(learnerId, captureId, reviewChoice) {
			if (!isUuid(captureId)) return { ok: false, error: { code: 'capture_not_found' } };
			if (reviewChoice !== 'review' && reviewChoice !== 'skip') {
				return { ok: false, error: { code: 'invalid_choice' } };
			}
			const capture = await repository.getCapture(learnerId, captureId);
			if (!capture) return { ok: false, error: { code: 'capture_not_found' } };
			const current = captureReviewOf(capture);
			if (capture.reviewChoice === reviewChoice) {
				return {
					ok: true,
					capture: await viewOne(learnerId, capture),
					review: current,
					srs: emptySrs(capture.learnerItemId)
				};
			}
			let senseId: string | null = capture.senseId;
			if (reviewChoice === 'review' && !senseId) {
				if (capture.gloss) {
					const resolved = await resolveMeaningCandidate(
						learnerId,
						capture.selection,
						capture.sentence,
						{ gloss: capture.gloss, senseId: null }
					);
					if (!resolved.ok) return { ok: false, error: { code: 'invalid_meaning' } };
					senseId = resolved.resolvedSenseId;
				} else {
					const context = await prepareMeaningContext(
						learnerId,
						capture.selection,
						capture.sentence
					);
					if (context.candidates.length !== 1 || !context.candidates[0]) {
						return { ok: false, error: { code: 'invalid_meaning' } };
					}
					const resolved = await resolveMeaningCandidate(
						learnerId,
						capture.selection,
						capture.sentence,
						{ gloss: context.candidates[0].gloss, senseId: context.candidates[0].senseId }
					);
					if (!resolved.ok) return { ok: false, error: { code: 'invalid_meaning' } };
					senseId = resolved.resolvedSenseId;
				}
			}
			const itemReferencedByOtherCapture = capture.learnerItemId
				? await repository.otherCapturesReferencingItem(
						learnerId,
						capture.learnerItemId,
						capture.id
					)
				: false;
			let result;
			try {
				if (!captureLearner.applyCaptureReview) {
					throw new Error('captureLearner.applyCaptureReview unavailable');
				}
				result = await captureLearner.applyCaptureReview(learnerId, {
					captureId: capture.id,
					reviewChoice,
					senseId,
					sentence: capture.sentence,
					itemReferencedByOtherCapture,
					learnerItemId: capture.learnerItemId
				});
			} catch {
				return { ok: false, error: { code: 'unknown' } };
			}
			const status: CaptureStatus =
				reviewChoice === 'review' && result.learnerItemId
					? 'resolved'
					: reviewChoice === 'skip'
						? 'resolved'
						: capture.status as CaptureStatus;
			const updated = await repository.updateCaptureState(
				learnerId,
				capture.id,
				{
					reviewChoice,
					reviewReason: 'user',
					learnerItemId: result.learnerItemId,
					senseId: result.senseId ?? senseId,
					status
				},
				undefined
			);
			if (!updated) return { ok: false, error: { code: 'capture_not_found' } };
			return {
				ok: true,
				capture: await viewOne(learnerId, updated),
				review: captureReviewOf(updated),
				srs: srsFromReview({ ...result, reset: false })
			};
		},

		async changeCaptureMeaning(learnerId, captureId, input) {
			if (!isUuid(captureId)) return { ok: false, error: { code: 'capture_not_found' } };
			const capture = await repository.getCapture(learnerId, captureId);
			if (!capture) return { ok: false, error: { code: 'capture_not_found' } };
			const meaning = validateMeaningStatusInput(input.meaningStatus, input.meaningCheckedAt);
			if (!meaning.ok) return { ok: false, error: { code: 'invalid_payload' } };
			const resolved = await resolveMeaningCandidate(
				learnerId,
				capture.selection,
				capture.sentence,
				{ gloss: input.gloss, senseId: input.senseId, pos: input.pos }
			);
			if (!resolved.ok) return { ok: false, error: { code: resolved.code } };
			const candidate = resolved.candidate;
			const same =
				capture.senseId && candidate.senseId
					? capture.senseId === candidate.senseId
					: normalizeForMatch(capture.gloss ?? '') === normalizeForMatch(candidate.gloss);
			if (same) {
				const updated = await repository.updateCaptureState(
					learnerId,
					capture.id,
					{
						meaningStatus: meaning.meaningStatus,
						meaningCheckedAt: meaning.meaningCheckedAt
					},
					undefined
				);
				if (!updated) return { ok: false, error: { code: 'capture_not_found' } };
				return {
					ok: true,
					capture: await viewOne(learnerId, updated),
					review: captureReviewOf(updated),
					srs: emptySrs(updated.learnerItemId),
					meaning: {
						changed: false,
						senseId: updated.senseId,
						gloss: updated.gloss ?? candidate.gloss,
						meaningStatus: meaning.meaningStatus
					}
				};
			}
			const effectiveReview = captureReviewOf(capture);
			let srs = emptySrs();
			let finalSenseId = resolved.resolvedSenseId;
			let learnerItemId: string | null;
			let retiredItemId: string | null = null;
			if (effectiveReview.choice === 'review') {
				const itemReferencedByOtherCapture = capture.learnerItemId
					? await repository.otherCapturesReferencingItem(
							learnerId,
							capture.learnerItemId,
							capture.id
						)
					: false;
				let result;
				try {
					if (!captureLearner.changeCaptureMeaning) {
						throw new Error('captureLearner.changeCaptureMeaning unavailable');
					}
					result = await captureLearner.changeCaptureMeaning(learnerId, {
						captureId: capture.id,
						senseId: resolved.resolvedSenseId,
						sentence: capture.sentence,
						previousSenseId: capture.senseId,
						previousLearnerItemId: capture.learnerItemId,
						itemReferencedByOtherCapture
					});
				} catch {
					return { ok: false, error: { code: 'unknown' } };
				}
				finalSenseId = result.senseId ?? resolved.resolvedSenseId;
				learnerItemId = result.learnerItemId;
				retiredItemId = result.retiredItemId;
				srs = {
					learnerItemId: result.learnerItemId,
					created: result.created,
					retiredItemId: result.retiredItemId,
					shared: result.shared,
					reset: result.reset,
					warning: result.shared ? 'review_restarted' : null
				};
			} else {
				learnerItemId = null;
			}
			const status: CaptureStatus =
				effectiveReview.choice === 'review' && learnerItemId
					? 'resolved'
					: effectiveReview.choice === 'skip'
						? 'resolved'
						: capture.status as CaptureStatus;
			const updated = await repository.updateCaptureState(
				learnerId,
				capture.id,
				{
					senseId: finalSenseId,
					gloss: candidate.gloss,
					learnerItemId,
					meaningStatus: meaning.meaningStatus,
					meaningCheckedAt: meaning.meaningCheckedAt,
					status
				},
				undefined
			);
			if (!updated) return { ok: false, error: { code: 'capture_not_found' } };
			return {
				ok: true,
				capture: await viewOne(learnerId, updated),
				review: captureReviewOf(updated),
				srs: { ...srs, retiredItemId },
				meaning: {
					changed: true,
					senseId: finalSenseId,
					gloss: candidate.gloss,
					meaningStatus: meaning.meaningStatus
				}
			};
		},

		async reportCapture(learnerId, captureId, input) {
			if (!isUuid(captureId)) return { ok: false, error: { code: 'capture_not_found' } };
			const reason = input?.reason;
			if (reason !== undefined && reason !== null) {
				if (typeof reason !== 'string' || reason.length > MEANING_CHECK_LIMITS.reportReasonMaxChars) {
					return { ok: false, error: { code: 'invalid_payload' } };
				}
			}
			const capture = await repository.getCapture(learnerId, captureId);
			if (!capture) return { ok: false, error: { code: 'capture_not_found' } };
			const reportedAt = capture.reportedAt ?? clock.now();
			const updated = await repository.updateCaptureState(
				learnerId,
				capture.id,
				{ meaningStatus: 'reported', reportedAt },
				undefined
			);
			if (!updated) return { ok: false, error: { code: 'capture_not_found' } };
			return {
				ok: true,
				capture: await viewOne(learnerId, updated),
				review: captureReviewOf(updated),
				srs: emptySrs(updated.learnerItemId),
				reportedAt: reportedAt.toISOString()
			};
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
			// H-314: lectura (capítulo obligatorio) o listening (sin capítulo).
			const origin = input?.origin ?? 'reading';
			if (!isCaptureOrigin(origin) || !isCaptureChannel(input?.channel)) {
				return { ok: false, error: { code: 'invalid_payload' } };
			}
			let chapterId: string | null = null;
			if (origin === 'reading') {
				if (!isUuid(input?.chapterId)) {
					return { ok: false, error: { code: 'invalid_payload' } };
				}
				chapterId = input.chapterId;
				const chapter = await repository.getReadingChapter(learnerId, chapterId);
				if (!chapter) return { ok: false, error: { code: 'chapter_not_found' } };
			} else if (input?.chapterId !== undefined && input.chapterId !== null) {
				return { ok: false, error: { code: 'invalid_payload' } };
			}
			const prepared = await prepareCaptureCreate(
				learnerId,
				selection.value,
				sentence.value
			);
			const chosen = selectCaptureGloss(prepared.c11, {
				gloss: input.gloss,
				senseId: input.senseId
			});
			const createdAt = clock.now();
			try {
				const row = await repository.insertCapture({
					id: randomUUID(),
					learnerId,
					chapterId,
					origin,
					selection: selection.value,
					sentence: sentence.value,
					channel: input.channel,
					lemma: prepared.c11.lemma,
					zipf: prepared.c11.zipf,
					gloss: chosen.gloss,
					senseId: chosen.senseId,
					createdAt,
					fieldVersions: initialFieldVersions(createdAt),
					triageSuggested: prepared.triage.triageSuggested,
					triageRulesVersion: prepared.triage.rulesVersion,
					triageReason: prepared.triage.reason,
					proposedChunk: prepared.proposedChunk,
					reviewChoice: null,
					reviewReason: null,
					meaningStatus: 'unverified',
					meaningCheckedAt: null,
					status: 'triaged'
				});
				return { ok: true, capture: await viewOne(learnerId, row) };
			} catch (error) {
				if (pgCode(error) === '23503') {
					return { ok: false, error: { code: 'chapter_not_found' } };
				}
				throw error;
			}
		},

		async listCaptures(learnerId, options) {
			const rows = await repository.listCaptures(learnerId, options);
			return viewMany(learnerId, rows);
		},

		async getCapture(learnerId, captureId) {
			if (!isUuid(captureId)) return null;
			const row = await repository.getCapture(learnerId, captureId);
			return row ? viewOne(learnerId, row) : null;
		},

		async applyCaptureCreated(learnerId, input): Promise<CaptureOutcome> {
			// Punto 51/55: si el evento trae campos nuevos, comparte reglas con la API
			// online (validación de significado/POS, default y Review/Don't review).
			if (
				(input.articleId !== undefined && input.articleId !== null) ||
				input.reviewChoice !== undefined ||
				input.reviewReason !== undefined ||
				input.meaningStatus !== undefined ||
				(input.meaningCheckedAt !== undefined && input.meaningCheckedAt !== null)
			) {
				const result = await captures.createReaderCapture(learnerId, {
					captureId: input.captureId,
					chapterId: input.chapterId || null,
					articleId: input.articleId ?? null,
					selection: input.selection,
					sentence: input.sentence,
					channel: input.channel,
					gloss: input.gloss,
					senseId: input.senseId,
					meaningStatus: input.meaningStatus,
					meaningCheckedAt: input.meaningCheckedAt,
					reviewChoice: input.reviewChoice ?? undefined,
					reviewReason: input.reviewReason ?? undefined,
					occurredAt: input.occurredAt
				});
				if (result.ok) return result.duplicate ? { status: 'duplicate' } : { status: 'accepted' };
				if (result.error.code === 'chapter_not_found' || result.error.code === 'article_not_found') {
					return { status: 'rejected', reason: 'chapter_not_found' };
				}
				if (result.error.code === 'capture_conflict') return { status: 'rejected', reason: 'capture_conflict' };
				if (result.error.code === 'capture_not_found') return { status: 'rejected', reason: 'capture_not_found' };
				if (
					result.error.code === 'invalid_payload' ||
					result.error.code === 'invalid_meaning' ||
					result.error.code === 'invalid_choice'
				) {
					return { status: 'rejected', reason: 'invalid_payload' };
				}
				return { status: 'rejected', reason: 'unknown' };
			}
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
			const prepared = await prepareCaptureCreate(learnerId, value.selection, value.sentence);
			const chosen = selectCaptureGloss(prepared.c11, {
				gloss: value.gloss,
				senseId: value.senseId
			});
			try {
				await repository.insertCapture({
					id: value.captureId,
					learnerId,
					chapterId: value.chapterId,
					origin: 'reading',
					selection: value.selection,
					sentence: value.sentence,
					channel: value.channel,
					lemma: prepared.c11.lemma,
					zipf: prepared.c11.zipf,
					gloss: chosen.gloss,
					senseId: chosen.senseId,
					createdAt: input.occurredAt,
					fieldVersions: initialFieldVersions(input.occurredAt),
					triageSuggested: prepared.triage.triageSuggested,
					triageRulesVersion: prepared.triage.rulesVersion,
					triageReason: prepared.triage.reason,
					proposedChunk: prepared.proposedChunk,
					reviewChoice: null,
					reviewReason: null,
					meaningStatus: 'unverified',
					meaningCheckedAt: null,
					status: 'triaged'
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
			const currentVersions = (existing.fieldVersions as FieldVersions) ?? {};
			const lww = applyCaptureFieldLww({
				fields: fields.value,
				existing: { createdAt: existing.createdAt, fieldVersions: currentVersions },
				updatedAt: input.updatedAt,
				deviceId: input.deviceId
			});
			const applied = lww.applied;
			const nextVersions: FieldVersions = { ...lww.fieldVersions };
			const stamp = { updatedAt: input.updatedAt.toISOString(), deviceId: input.deviceId };

			// Estado efectivo tras LWW + ajustes del servidor (chunk aceptado).
			let targetSelection = applied.selection !== undefined ? applied.selection : existing.selection;
			const targetSentence = applied.sentence !== undefined ? applied.sentence : existing.sentence;
			const targetProposed =
				applied.proposedChunk !== undefined ? applied.proposedChunk : existing.proposedChunk;
			const targetChunkAccepted =
				applied.chunkAccepted !== undefined ? applied.chunkAccepted : existing.chunkAccepted;
			const effectiveFinal: CaptureTriage | null =
				applied.triageFinal !== undefined
					? applied.triageFinal
					: (existing.triageFinal as CaptureTriage | null);
			let serverSelectionChanged = false;
			if (applied.chunkAccepted === true) {
				const chunk = targetProposed ? normalizeChunkText(targetProposed) : null;
				if (chunk && chunk.text !== targetSelection) {
					targetSelection = chunk.text;
					serverSelectionChanged = true;
				}
			}

			// C-11 + triage + candidatas con la selección/frase/propuesta efectivas.
			const c11 = await computeGlossFor(targetSelection);
			const defaultGloss = formatGlossResult(c11);
			const selectionChanged = targetSelection !== existing.selection;
			// El triage no pisa el significado elegido en el Reader si la selección
			// no cambia; si cambia (p. ej. chunk aceptado), se recalcula la glosa.
			const targetGloss = selectionChanged
				? defaultGloss.gloss
				: existing.gloss === null
					? defaultGloss.gloss
					: formatPhaveDefinition(existing.gloss);
			const triageContext = await loadTriageContext(learnerId);
			const triage = computeTriage(
				{
					selection: targetSelection,
					sentence: targetSentence,
					proposedChunk: targetProposed,
					chunkAccepted: targetChunkAccepted === true
				},
				triageContext
			);
			const lemmaForCandidates =
				c11.lemma ??
				(targetSelection.trim().split(/\s+/).length > 1
					? lemmatizeSelection(targetSelection)
					: resolveSingleLemma(targetSelection, triageContext.reference));
			const candidates = lemmaForCandidates
				? await repository.listSenseCandidates(lemmaForCandidates)
				: [];

			// Sentido pedido (explícito o el que ya tenía si sigue siendo candidato).
			let requestedSense: string | null;
			if (applied.senseId !== undefined) requestedSense = applied.senseId;
			else if (existing.senseId && candidates.some((c) => c.senseId === existing.senseId)) {
				requestedSense = existing.senseId;
			} else {
				requestedSense = null;
			}
			if (requestedSense !== null && !candidates.some((c) => c.senseId === requestedSense)) {
				return { status: 'rejected', reason: 'invalid_payload' };
			}

			// Resolución con learner (`applyCaptureTriage` idempotente; sin outbox).
			let targetSense: string | null;
			let targetItem: string | null = existing.learnerItemId;
			let targetStatus: CaptureStatus;
			let gatewayNeeded: boolean;
			let gatewaySenseInput: string | null;
			const normalizedLemma = lemmaForCandidates.toLowerCase().trim();
			const isCoreLemma =
				normalizedLemma.length > 0 &&
				(triageContext.phaveVerbs.some((verb) => verb.toLowerCase().trim() === normalizedLemma) ||
					triageContext.coreEntries.some(
						(entry) =>
							['phrasal_verb', 'word', 'chunk', 'frame'].includes(entry.kind) &&
							(entry.lemma.toLowerCase().trim() === normalizedLemma ||
								lemmatizeSelection(entry.lemma).toLowerCase().trim() === normalizedLemma)
					));
			if (effectiveFinal === 'high_value') {
				if (triage.frameCapture) {
					// Marco C-07: high confirmado queda `triaged` sin ítem/acepción hasta H-305.
					targetSense = null;
					gatewayNeeded = true;
					gatewaySenseInput = null;
				} else if (requestedSense) {
					targetSense = requestedSense;
					gatewayNeeded = true;
					gatewaySenseInput = requestedSense;
				} else if (candidates.length === 1) {
					targetSense = candidates[0].senseId;
					gatewayNeeded = true;
					gatewaySenseInput = targetSense;
				} else if (candidates.length > 1) {
					// Varias acepciones: el estudiante elige; aún no hay ítem.
					targetSense = null;
					gatewayNeeded = true;
					gatewaySenseInput = null;
				} else if (isCoreLemma || targetGloss === null) {
					// Núcleo sin candidatas (p. ej. todas reportadas) o sin glosa: no se crea runtime.
					targetSense = null;
					gatewayNeeded = true;
					gatewaySenseInput = null;
				} else {
					// No-PHaVE: acepción runtime `word|chunk` (definición = glosa C-11; sin frase).
					const kind: 'word' | 'chunk' =
						targetSelection.trim().split(/\s+/).length > 1 ? 'chunk' : 'word';
					const created = await repository.createRuntimeLexicalSense({
						lemma: lemmaForCandidates,
						kind,
						pos:
							kind === 'word'
								? glossCategoryFor(targetSelection, triageContext.reference)
								: null,
						definition: targetGloss ?? c11.gloss
					});
					targetSense = created.senseId;
					gatewayNeeded = true;
					gatewaySenseInput = created.senseId;
				}
			} else {
				// book_only / low_frequency: retiro; null (des-confirmar) con ítem: retiro también.
				targetSense = null;
				gatewaySenseInput = null;
				gatewayNeeded =
					effectiveFinal !== null ||
					existing.learnerItemId !== null ||
					existing.senseId !== null ||
					applied.triageFinal !== undefined;
			}

			if (gatewayNeeded) {
				// En ensure (high + sense) el flag es irrelevante y no hay que consultar
				// otras capturas; en retiro, conservador si no hay hint (p. ej. fallo
				// parcial previo: la captura aún no tiene learner_item_id pero el ítem/
				// contexto ya existe): no se borra de más; learner conserva y retira solo
				// el contexto de la captura.
				let referenced =
					effectiveFinal === 'high_value' && gatewaySenseInput !== null ? false : true;
				if (existing.learnerItemId) {
					try {
						referenced = await repository.otherCapturesReferencingItem(
							learnerId,
							existing.learnerItemId,
							input.captureId
						);
					} catch {
						referenced = true;
					}
				}
				let result: {
					learnerItemId: string | null;
					senseId: string | null;
					created: boolean;
					contextAdded: boolean;
					removedItem: boolean;
					removedContext: boolean;
				};
				try {
					result = await captureLearner.applyCaptureTriage(learnerId, {
						captureId: input.captureId,
						senseId: gatewaySenseInput,
						triageFinal: effectiveFinal,
						selection: targetSelection,
						sentence: targetSentence,
						gloss: targetGloss,
						itemReferencedByOtherCapture: referenced,
						learnerItemId: existing.learnerItemId
					});
				} catch {
					// Sync no marca la mutación como procesada y reintenta; la captura ya
					// guardada se reaplica (LWW) y el gateway es idempotente.
					return { status: 'rejected', reason: 'unknown' };
				}
				targetItem = result.learnerItemId;
				targetSense = result.senseId;
				if (effectiveFinal === 'high_value') {
					targetStatus = targetItem !== null ? 'resolved' : 'triaged';
				} else if (effectiveFinal === 'book_only' || effectiveFinal === 'low_frequency') {
					targetStatus = 'resolved';
				} else {
					targetStatus = targetItem !== null ? 'resolved' : 'triaged';
				}
			} else {
				targetStatus =
					effectiveFinal === 'high_value'
						? targetItem !== null
							? 'resolved'
							: 'triaged'
						: effectiveFinal === null
							? 'triaged'
							: 'resolved';
			}

			// Cambios a persistir (solo si difieren; un LWW no-op no bumpea server_seq).
			const patch: CaptureStatePatch = {};
			const setIfChanged = <K extends keyof CaptureStatePatch>(
				key: K,
				value: CaptureStatePatch[K],
				previous: unknown
			): void => {
				if (value !== previous) patch[key] = value;
			};
			setIfChanged('selection', targetSelection, existing.selection);
			setIfChanged('sentence', targetSentence, existing.sentence);
			setIfChanged('lemma', c11.lemma, existing.lemma);
			setIfChanged(
				'zipf',
				c11.zipf,
				existing.zipf === null ? null : Number(existing.zipf)
			);
			setIfChanged('gloss', targetGloss, existing.gloss);
			setIfChanged('triageSuggested', triage.triageSuggested, existing.triageSuggested);
			setIfChanged('triageFinal', effectiveFinal, existing.triageFinal);
			setIfChanged('triageRulesVersion', triage.rulesVersion, existing.triageRulesVersion);
			setIfChanged('triageReason', triage.reason, existing.triageReason);
			setIfChanged('proposedChunk', targetProposed, existing.proposedChunk);
			setIfChanged('chunkAccepted', targetChunkAccepted, existing.chunkAccepted);
			setIfChanged('senseId', targetSense, existing.senseId);
			setIfChanged('learnerItemId', targetItem, existing.learnerItemId);
			setIfChanged('status', targetStatus, existing.status);

			if (serverSelectionChanged) nextVersions.selection = stamp;
			if (applied.senseId !== undefined || targetSense !== existing.senseId) {
				nextVersions.senseId = stamp;
			}
			const versionsChanged =
				JSON.stringify(nextVersions) !== JSON.stringify(currentVersions);
			if (Object.keys(patch).length === 0 && !versionsChanged) return { status: 'accepted' };
			try {
				const updated = await repository.updateCaptureState(
					learnerId,
					input.captureId,
					patch,
					versionsChanged ? nextVersions : undefined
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
			const views = await viewMany(learnerId, rows.slice(0, limit));
			return { captures: views, hasMore } satisfies CaptureDelta;
		}
	};

	const c07: C07Directory = {
		async catalog(): Promise<C07Catalog> {
			const [frames, structures] = await Promise.all([
				repository.listC07Frames(),
				repository.listC07Structures()
			]);
			return {
				frames: frames.map(
					(frame): C07FrameCatalogEntry => ({
						frameId: frame.frameId,
						itemId: frame.itemId,
						senseId: frame.senseId,
						frame: frame.frame,
						lemma: frame.frame,
						functionId: frame.functionId,
						functionLabel: functionLabelFor(frame.functionId),
						functionOrder: frame.functionOrder,
						seedOrder: frame.seedOrder,
						wave: frame.wave,
						use: frame.use,
						register: frame.register,
						example: frame.example,
						note: frame.note,
						detect: frame.detect,
						structureCode: frame.structureCode,
						detectVia: frame.detectVia,
						alsoIn: frame.alsoIn,
						examTarget: frame.examTarget
					})
				),
				structures: structures.map(
					(structure): C07StructureCatalogEntry => ({
						structureId: structure.structureId,
						code: structure.code,
						name: structure.name,
						group: structure.group,
						seedOrder: structure.seedOrder,
						layer: structure.layer,
						checkMode: structure.checkMode,
						patternId: structure.detectPatternId,
						detect: structure.detect,
						pattern: structure.pattern,
						cefrLevel: structure.cefrLevel,
						egpRef: structure.egpRef,
						examples: structure.examples,
						status: structure.status,
						register: structure.register,
						frames: structure.frames,
						alsoIn: structure.alsoIn,
						examTarget: structure.examTarget,
						commonError: structure.commonError,
						note: structure.note
					})
				)
			};
		},

		async detectInChapter(learnerId, chapterId): Promise<C07DetectedFrame[] | null> {
			if (!isUuid(learnerId) || !isUuid(chapterId)) return null;
			// Solo el dueño: getReadingChapter filtra por learner_id y devuelve el
			// pasaje únicamente al dueño; si no, null (la ruta responde 404).
			const chapter = await repository.getReadingChapter(learnerId, chapterId);
			if (!chapter || chapter.passage === null) return null;
			const frames = await repository.listC07Frames();
			const detectors: FrameDetector[] = [];
			for (const frame of frames) {
				if (!frame.detect) continue;
				try {
					detectors.push({
						frameId: frame.frameId,
						functionId: frame.functionId,
						functionOrder: frame.functionOrder,
						seedOrder: frame.seedOrder,
						wave: frame.wave,
						pattern: new RegExp(frame.detect, 'gi')
					});
				} catch {
					// Un detect no compilable se omite (nunca rompe el capítulo).
				}
			}
			const byId = new Map(frames.map((frame) => [frame.frameId, frame]));
			const detections = detectFramesInPassage(chapter.passage, detectors);
			const detected: C07DetectedFrame[] = [];
			for (const detection of detections) {
				const frame = byId.get(detection.frameId);
				if (!frame) continue;
				detected.push({
					frameId: frame.frameId,
					itemId: frame.itemId,
					senseId: frame.senseId,
					functionId: frame.functionId,
					functionLabel: functionLabelFor(frame.functionId),
					functionOrder: frame.functionOrder,
					seedOrder: frame.seedOrder,
					wave: frame.wave,
					phrase: detection.phrase,
					match: detection.match,
					matchedText: detection.matchedText
				});
			}
			return detected;
		},

		async recognitionItem(input): Promise<C07RecognitionItem | null> {
			if (!input || typeof input !== 'object') return null;
			if (input.itemType === 'frame') {
				const senseId = typeof input.senseId === 'string' ? input.senseId.trim() : '';
				if (!isUuid(senseId)) return null;
				const frames = await repository.listC07Frames();
				const target = frames.find((frame) => frame.senseId === senseId) ?? null;
				if (!target) return null;
				return buildC07FrameRecognition(frames, target);
			}
			if (input.itemType === 'structure') {
				const structureId = typeof input.structureId === 'string' ? input.structureId.trim() : '';
				if (!isUuid(structureId)) return null;
				const structures = await repository.listC07Structures();
				const target = structures.find((structure) => structure.structureId === structureId) ?? null;
				if (!target) return null;
				return buildC07StructureRecognition(structures, target);
			}
			return null;
		},
		async detectStructures(text) {
			const definitions = await c1Structures.list();
			return detectC1Structures(typeof text === 'string' ? text : '', definitions);
		}
	};

	// H-304 · ficha de primer encuentro generada para capturas sin ficha.
	// La ficha compartida vive en content.encounter_cards con sense_id runtime,
	// status 'unreviewed' y source 'ai', SIN frase del libro; la mínima solo se
	// construye para el dueño (la frase privada la aporta auth/learner) y no se
	// persiste en content. El LLM recibe SOLO chunk, definition y category.
	const captureCards: CaptureCardDirectory = {
		prompt: () => captureCardSource.prompt(),

		input: async (senseId) => {
			const sense = await repository.getCaptureCardSense(senseId);
			if (!sense) return null;
			return {
				chunk: sense.lemma,
				definition: sense.definition,
				category: captureCardCategory(sense.pos, sense.kind)
			};
		},

		request: async (senseId) => {
			const prompt = await captureCardSource.prompt();
			const sense = await repository.getCaptureCardSense(senseId);
			if (!sense) return null;
			const input = {
				chunk: sense.lemma,
				definition: sense.definition,
				category: captureCardCategory(sense.pos, sense.kind)
			};
			return {
				systemPrompt: prompt.template,
				userPrompt: JSON.stringify(input),
				input,
				promptVersion: prompt.promptVersion,
				contentVersion: prompt.contentVersion,
				outputSchema: prompt.outputSchema
			};
		},

		validateGenerated: async ({ senseId, output, bookTitle }) => {
			const sense = await repository.getCaptureCardSense(senseId);
			if (!sense) return { ok: false, reasons: ['not_capturable'] };
			return validateCaptureCardOutput({
				output,
				input: {
					chunk: sense.lemma,
					definition: sense.definition,
					category: captureCardCategory(sense.pos, sense.kind)
				},
				bookTitle: bookTitle ?? null
			});
		},

		saveGenerated: async ({ senseId, output, bookTitle }) => {
			const sense = await repository.getCaptureCardSense(senseId);
			if (!sense) return { ok: false, reasons: ['not_capturable'] };
			const existing = (await repository.listEncounterCards()).find(
				(candidate) => candidate.senseId === senseId
			);
			if (existing) return { ok: true, card: toCaptureCardView(existing), created: false };
			const validation = validateCaptureCardOutput({
				output,
				input: {
					chunk: sense.lemma,
					definition: sense.definition,
					category: captureCardCategory(sense.pos, sense.kind)
				},
				bookTitle: bookTitle ?? null
			});
			if (!validation.ok) return { ok: false, reasons: validation.reasons };
			const inserted = await repository.insertGeneratedCaptureCard({
				senseId,
				card: validation.card,
				contentVersion: CAPTURE_CARD_CONTENT_VERSION
			});
			return { ok: true, card: toCaptureCardView(inserted.row), created: inserted.created };
		},

		pending: () => repository.listPendingCaptureCardSenses(),

		get: async (senseId) => {
			const sense = await repository.getCaptureCardSense(senseId);
			if (!sense) return null;
			const row = (await repository.listEncounterCards()).find(
				(candidate) => candidate.senseId === senseId
			);
			return row ? toCaptureCardView(row) : null;
		},

		buildMinimal: async ({ senseId, captureId, minimalReason, sentence, selection }) => {
			const sense = await repository.getCaptureCardSense(senseId);
			if (!sense) return { ok: false, reason: 'not_capturable' };
			const normalizedCaptureId =
				typeof captureId === 'string' && captureId.trim().length > 0 ? captureId : null;
			const seed = buildMinimalCaptureCard({
				form: sense.lemma,
				definition: sense.definition,
				minimalReason,
				sentence: sentence ?? null,
				selection: selection ?? null
			});
			return { ok: true, card: { ...seed, senseId, captureId: normalizedCaptureId } };
		},

		report: async (senseId) => {
			const result = await repository.reportEncounterCard(senseId);
			return { status: result.found ? 'reported' : 'not_found' };
		}
	};

	// H-410 · C-04/evaluación: el pack se lee/valida en la fuente (YAML/JSON
	// versionado); aquí solo se orquesta y se renderiza el prompt.
	const evaluation: EvaluationDirectory = {
		calibrationPack: async (): Promise<EvaluationCalibrationPack> =>
			evaluationSource.calibrationPack(),
		externalReference: async (): Promise<EvaluationExternalReference> =>
			evaluationSource.externalReference(),
		renderPrompt: async (input) => {
			const pack = await evaluationSource.calibrationPack();
			return renderEvaluationPrompt(pack, input);
		},
		capturePrompt: async (): Promise<CaptureChunkPromptContent> =>
			evaluationSource.capturePrompt(),
		captureChunkPrompt: async (): Promise<CaptureChunkPromptContent> =>
			evaluationSource.capturePrompt(),
		renderChallengePrompt: async (
			input: ChallengeRenderPromptInput
		): Promise<ChallengeRenderedPrompt | null> => {
			const [pack, prompt] = await Promise.all([
				evaluationSource.calibrationPack(),
				challengeSource.prompt()
			]);
			return renderChallengePromptForWriting(pack, prompt, input);
		},
		challengeAnchors: async (input: {
			criterion: ChallengeCriterion;
			originalBand: number;
			requestedBand: number;
		}): Promise<ChallengeAnchor[]> => {
			const pack = await evaluationSource.calibrationPack();
			return selectChallengeAnchors(pack, input);
		},
		validateChallengeOutput: (input: ChallengeOutputValidationInput) =>
			validateChallengeOutputForWriting(input),
		validateSpeakingOutput: (input) => validateSpeakingOutput(input),
		validateWritingOutput: async (input) => {
			const pack = await evaluationSource.calibrationPack();
			return validateWritingOutputForFeedback({
				...input,
				rubricCriteria: pack.writing.rubric.criteria,
				rubricZero: pack.writing.rubric.zero,
				defaults: {
					promptVersion: pack.writing.promptVersion,
					rubricVersion: pack.writing.rubricVersion,
					anchorSetVersion: pack.writing.anchorSetVersion
				}
			});
		},
		writingFeedback: async (input) => {
			const pack = await evaluationSource.calibrationPack();
			return buildWritingFeedbackView({
				...input,
				rubricCriteria: pack.writing.rubric.criteria,
				rubricZero: pack.writing.rubric.zero,
				defaults: {
					promptVersion: pack.writing.promptVersion,
					rubricVersion: pack.writing.rubricVersion,
					anchorSetVersion: pack.writing.anchorSetVersion
				}
			});
		}
	};

	const writingPlan: WritingPlanDirectory = {
		genres: (): Promise<WritingPlanGenre[]> => writingPlanSource.genres()
	};
	const upgrade: UpgradeDirectory = {
		catalog: () => upgradeSource.catalog(),
		renderUpgradePrompt: async (input) =>
			renderUpgradeDomainPrompt(await upgradeSource.prompt(), await upgradeSource.catalog(), input),
		renderUpgradeSelectPrompt: async (input) =>
			renderUpgradeDomainPrompt(await upgradeSource.prompt(), await upgradeSource.catalog(), {
				...input,
				mode: 'select'
			}),
		renderUpgradeExamplePrompt: async (input) =>
			renderUpgradeDomainPrompt(await upgradeSource.prompt(), await upgradeSource.catalog(), {
				...input,
				mode: 'example'
			}),
		renderUpgradeVerifyPrompt: async (input) =>
			renderUpgradeDomainPrompt(await upgradeSource.prompt(), await upgradeSource.catalog(), {
				...input,
				mode: 'verify'
			}),
		validateUpgradeOutput: (input) => validateUpgradeOutput(input),
		validateUpgradeSelectOutput: (input) => validateUpgradeSelectOutput(input),
		validateUpgradeVerifyOutput: (input) => validateUpgradeVerifyOutput(input),
		validateUpgradeExample: (input) => validateUpgradeExample(input),
		validateUpgradeExampleOutput: (input) => validateUpgradeExampleOutput(input)
	};
	const creative: CreativeDirectory = {
		renderTaskPrompt: async (input) => {
			const [prompt, genres] = await Promise.all([
				creativeSource.taskPrompt(),
				writingPlanSource.genres()
			]);
			return renderCreativeTaskPrompt(prompt, genres, input);
		},
		validateTaskOutput: (input) => validateCreativeTask(input),
		renderChunkUsePrompt: async (input) =>
			renderChunkUsePrompt(await creativeSource.chunkUsePrompt(), input),
		validateChunkUseOutput: (input) => validateChunkUseOutput(input)
	};

	const learnability: LearnabilityDirectory = {
		listSenses: async () => {
			const rows = await repository.listPhaveLearnability();
			return rows
				.slice()
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense)
				.map((row) => ({
					senseId: row.senseId,
					rank: row.rank,
					sense: row.sense,
					band: phaveBand(row.rank),
					verb: row.lemma,
					definition: row.definition,
					learnability: row.learnability,
					authorKind: row.authorKind,
					authorId: row.authorId,
					setAt: row.setAt,
					reason: row.reason
				}));
		},
		forSense: async (senseId) => {
			if (typeof senseId !== 'string' || senseId.length === 0) return null;
			return repository.getSenseLearnability(senseId);
		},
		setManual: async (input) => {
			const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
			const actorId = typeof input?.actorId === 'string' ? input.actorId.trim() : '';
			if (
				!isLearnability(input?.learnability) ||
				reason.length === 0 ||
				reason.length > 500 ||
				actorId.length === 0
			) {
				return null;
			}
			const now = input.now ?? clock.now();
			const { updated } = await repository.setPhaveLearnability({
				senseId: input.senseId,
				learnability: input.learnability,
				authorKind: 'admin',
				authorId: actorId,
				reason,
				now,
				onlyIfSystemOrUnset: false
			});
			if (!updated) return null;
			const rows = await repository.listPhaveLearnability();
			const row = rows.find((candidate) => candidate.senseId === input.senseId);
			if (!row) return null;
			return {
				senseId: row.senseId,
				rank: row.rank,
				sense: row.sense,
				band: phaveBand(row.rank),
				verb: row.lemma,
				definition: row.definition,
				learnability: row.learnability,
				authorKind: row.authorKind,
				authorId: row.authorId,
				setAt: row.setAt,
				reason: row.reason
			};
		},
		applyRule: async (input) => {
			const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
			if (!isLearnability(input?.learnability) || reason.length === 0) {
				return { changed: false, outcome: 'unchanged' };
			}
			const current = (await learnability.listSenses()).find(
				(candidate) => candidate.senseId === input.senseId
			);
			if (!current) return { changed: false, outcome: 'not_found' };
			if (current.learnability !== null && current.authorKind !== 'system') {
				return { changed: false, outcome: 'admin_locked' };
			}
			if (current.learnability === input.learnability && current.authorKind === 'system') {
				return { changed: false, outcome: 'unchanged' };
			}
			const now = input.now ?? clock.now();
			const { updated } = await repository.setPhaveLearnability({
				senseId: input.senseId,
				learnability: input.learnability,
				authorKind: 'system',
				authorId: null,
				reason,
				now,
				onlyIfSystemOrUnset: true
			});
			return updated
				? { changed: true, outcome: 'applied' }
				: { changed: false, outcome: 'admin_locked' };
		}
	};

	const comprehension: ComprehensionDirectory = {
		renderGeneratePrompt: async (input) => {
			const [prompt, defaultSubskills] = await Promise.all([
				comprehensionSource.generatePrompt(),
				comprehensionSource.defaultSubskills()
			]);
			return renderComprehensionGeneratePrompt(prompt, defaultSubskills, input);
		},
		renderCheckPrompt: async (input) =>
			renderComprehensionCheckPrompt(await comprehensionSource.checkPrompt(), input),
		validateGenerateOutput: (input) => validateComprehensionGenerateOutput(input),
		validateComprehensionQuestion: (input) => validateComprehensionQuestion(input),
		parseComprehensionOutput: (input) => parseComprehensionOutput(input),
		validateCheckOutput: (input) => validateComprehensionCheckOutput(input),
		isEvidenceLiteral: (span, passage) => isEvidenceLiteral(span, passage),
		validateEvidenceSpans: (input) => validateEvidenceSpans(input)
	};

	const sentenceFeedback: SentenceFeedbackDirectory = {
		prompt: (): Promise<SentenceFeedbackPromptContent> => sentenceFeedbackSource.prompt(),
		request: async (input: SentenceFeedbackRequestInput) =>
			buildSentenceFeedbackRequest(input, await sentenceFeedbackSource.prompt()),
		validateOutput: (input) => validateSentenceFeedbackOutput(input),
		fakeOutput: (input: { chunk: string; sentence: string; profile?: SentenceFeedbackFakeProfile }) =>
			fakeSentenceFeedbackOutput(input)
	};

	const meaning: MeaningDirectory = {
		prompt: (): Promise<MeaningCheckPromptContent> => meaningCheckSource.prompt(),
		request: async (input) => buildMeaningCheckRequest(input, await meaningCheckSource.prompt()),
		validateOutput: (input) => validateMeaningCheckOutput(input.raw, input),
		fakeOutput: (input) =>
			fakeMeaningCheckOutput(input, parseMeaningCheckFakeProfile(input.profile))
	};

	const listeningReflection: ListeningReflectionDirectory = {
		prompt: (): Promise<ListeningReflectionPromptContent> => listeningReflectionSource.prompt(),
		request: async (input: ListeningReflectionRequestInput) =>
			buildListeningReflectionRequest(input, await listeningReflectionSource.prompt()),
		validateOutput: (input) => validateListeningReflectionOutput(input),
		fakeOutput: (input: {
			reflection: string;
			previousReflection?: string | null;
			round: 1 | 2;
			profile?: ListeningReflectionFakeProfile;
		}) => fakeListeningReflectionOutput(input)
	};

	const speakingPractice: SpeakingPracticeDirectory = {
		prompt: (): Promise<SpeakingPracticePromptContent> => speakingPracticeSource.prompt(),
		request: async (input: SpeakingPracticeRequestInput) =>
			buildSpeakingPracticeRequest(input, await speakingPracticeSource.prompt()),
		validateOutput: (input) => validateSpeakingPracticeOutput(input),
		fakeOutput: (input: { profile?: SpeakingPracticeFakeProfile }) =>
			fakeSpeakingPracticeOutput(input)
	};

	return {
		releases,
		phave,
		encounters,
		notifications,
		reading,
		legal,
		captures,
		captureCards,
		c07,
		evaluation,
		writingPlan,
		creative,
		upgrade,
		comprehension,
		learnability,
		sentenceFeedback,
		listeningReflection,
		speakingPractice,
		meaning
	};

}
