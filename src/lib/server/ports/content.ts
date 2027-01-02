/**
 * Puertos del módulo content. Son interfaces: no implementan nada ni importan
 * infrastructure, adapters, db ni rutas.
 *
 * `ContentReleaseDirectory` y `PhaveSenseDirectory` son la API que otros
 * módulos (p. ej. assessment en H-104/H-106, learning/planning en H-202 y
 * activities en H-203) consumen a través del composition root de la app
 * (`src/lib/server/content.ts` → `getContent()`). Así ningún módulo importa la
 * infrastructure de content (H-002).
 *
 * IMPORTANTE (respuestas): `PracticeCard` incluye material de corrección
 * (`form`, `nowYou.acceptedLemmas`, `acceptedVerbs`, `practice.answer`) y es
 * SOLO para uso en servidor. Las rutas/loads que se envían al cliente deben
 * exponer solo contexto/definición/pista, nunca la respuesta.
 */
import type {
	ContentRelease,
	ContentReleaseInput,
	ContentSummary
} from '../modules/content/domain/content-release';
import type {
	CaptureChannel,
	CaptureEditableFields,
	CaptureStatus,
	CaptureTriage,
	FieldVersions,
	GlossResult,
	ReaderChunk,
	ReferenceData,
	ReferenceFrameDetector
} from '../modules/content/domain/captures';
import type {
	MeaningCandidate,
	MeaningCheckPromptContent,
	MeaningCheckRequestInput,
	MeaningCheckRequestResult,
	MeaningCheckValidationResult,
	MeaningReviewDefault,
	ReviewChoice,
	ReviewReason
} from '../modules/content/domain/meaning-check';
import type { ParsedLegalDocument } from '../modules/content/domain/legal';
import type { ReadingError } from '../modules/content/domain/reading';
import type { FrameFunction, StructureGroup } from '../modules/content/domain/c07';
import type {
	ChunkUseChunk,
	ChunkUseRenderedPrompt,
	ChunkUseRenderInput,
	ChunkUseValidationResult,
	CreativePromptContent,
	CreativeTaskRenderedPrompt,
	CreativeTaskRenderInput,
	CreativeTaskValidationResult
} from '../modules/content/domain/creative';
import type {
	UpgradeCatalog,
	UpgradeExampleValidationResult,
	UpgradeMode,
	UpgradePromptContent,
	UpgradeRenderedPrompt,
	UpgradeRenderInput,
	UpgradeValidationResult
} from '../modules/content/domain/upgrade';
import type { WritingPlanGenre } from '../modules/content/domain/writing-plan';
import type {
	Learnability,
	LearnabilityAuthorKind
} from '../modules/content/domain/learnability';
import type {
	ComprehensionCheckMode,
	ComprehensionCheckPromptInput,
	ComprehensionCheckRenderedPrompt,
	ComprehensionCheckValidationResult,
	ComprehensionEvidenceValidationResult,
	ComprehensionGeneratePromptInput,
	ComprehensionGenerateValidationResult,
	ComprehensionParseResult,
	ComprehensionPromptContent,
	ComprehensionQuestionValidationResult,
	ComprehensionRenderedPrompt
} from '../modules/content/domain/comprehension';
import type {
	ChallengeAnchor,
	ChallengeCriterion,
	ChallengeOutputValidationInput,
	ChallengeOutputValidationResult,
	ChallengePromptContent,
	ChallengeRenderedPrompt,
	ChallengeRenderPromptInput
} from '../modules/content/domain/challenge';
import type {
	SpeakingOutputValidationInput,
	SpeakingOutputValidationResult
} from '../modules/content/domain/speaking-feedback';
import type {
	ListeningReflectionFakeProfile,
	ListeningReflectionPromptContent,
	ListeningReflectionRequestInput,
	ListeningReflectionRequestResult,
	ListeningReflectionValidationResult
} from '../modules/content/domain/listening-reflection';
import type {
	SpeakingPracticeFakeProfile,
	SpeakingPracticePromptContent,
	SpeakingPracticeRequestInput,
	SpeakingPracticeRequestResult,
	SpeakingPracticeValidationResult
} from '../modules/content/domain/speaking-practice';
import type {
	C1StructureDefinition,
	C1StructuresResult
} from '../modules/content/domain/c1-structures';
import type {
	SentenceFeedbackFakeProfile,
	SentenceFeedbackPromptContent,
	SentenceFeedbackRequestInput,
	SentenceFeedbackRequestResult,
	SentenceFeedbackValidationResult
} from '../modules/content/domain/sentence-feedback';
import type {
	WritingFeedbackPublicInput,
	WritingFeedbackResult,
	WritingOutputValidationResult
} from '../modules/content/domain/writing-feedback';

import type {
	CaptureCardLlmInput,
	CaptureCardValidationResult,
	GeneratedCaptureCard,
	MinimalCaptureCardSeed,
	MinimalCardReason
} from '../modules/content/domain/capture-card';

export type { Learnability, LearnabilityAuthorKind } from '../modules/content/domain/learnability';
export type {
	WritingPlanDirectory,
	WritingPlanGenre,
	WritingPlanParagraph,
	WritingPlanRegister,
	WritingPlanTemplate
} from '../modules/content/domain/writing-plan';
export type {
	ComprehensionCheckMode,
	ComprehensionCheckOutput,
	ComprehensionCheckPromptInput,
	ComprehensionCheckRenderedPrompt,
	ComprehensionCheckResult,
	ComprehensionCheckValidationResult,
	ComprehensionCheckVerdict,
	ComprehensionChoice,
	ComprehensionCriticalQuestion,
	ComprehensionEvidenceValidationResult,
	ComprehensionGeneratePromptInput,
	ComprehensionGenerateValidationResult,
	ComprehensionInferenceQuestion,
	ComprehensionInvalidQuestion,
	ComprehensionLiteralQuestion,
	ComprehensionOutput,
	ComprehensionParseResult,
	ComprehensionPromptContent,
	ComprehensionQuestion,
	ComprehensionQuestionType,
	ComprehensionQuestionValidationResult,
	ComprehensionRenderedPrompt
} from '../modules/content/domain/comprehension';
export type {
	ChallengeAnchor,
	ChallengeCriterion,
	ChallengeMode,
	ChallengeOutputValidationInput,
	ChallengeOutputValidationResult,
	ChallengePromptContent,
	ChallengeRenderedPrompt,
	ChallengeRenderPromptInput
} from '../modules/content/domain/challenge';
export type {
	SpeakingOutputDropped,
	SpeakingOutputData,
	SpeakingOutputValidation,
	SpeakingOutputValidationInput,
	SpeakingOutputValidationResult,
	SpeakingFeedbackCriterion
} from '../modules/content/domain/speaking-feedback';
export type {
	ListeningReflectionFakeProfile,
	ListeningReflectionOutput,
	ListeningReflectionPromptContent,
	ListeningReflectionRequestInput,
	ListeningReflectionRequestResult,
	ListeningReflectionValidationReason,
	ListeningReflectionValidationResult
} from '../modules/content/domain/listening-reflection';
export type {
	SpeakingPracticeFakeProfile,
	SpeakingPracticeOutput,
	SpeakingPracticePromptContent,
	SpeakingPracticeRequestInput,
	SpeakingPracticeRequestResult,
	SpeakingPracticeValidationResult
} from '../modules/content/domain/speaking-practice';
export type {
	SentenceFeedbackFakeProfile,
	SentenceFeedbackOutput,
	SentenceFeedbackPromptContent,
	SentenceFeedbackRequestInput,
	SentenceFeedbackRequestResult,
	SentenceFeedbackValidationReason,
	SentenceFeedbackValidationResult
} from '../modules/content/domain/sentence-feedback';
export type {
	UpgradeCatalog,
	UpgradeExampleValidationResult,
	UpgradeFrameCatalogEntry,
	UpgradeMode,
	UpgradeOutput,
	UpgradePatternCatalogEntry,
	UpgradePromptContent,
	UpgradeRenderedPrompt,
	UpgradeRenderInput,
	UpgradeSelectCandidate,
	UpgradeSelectOutput,
	UpgradeStructureCatalogEntry,
	UpgradeValidationResult,
	UpgradeExampleOutput,
	UpgradeVerifyOutput
} from '../modules/content/domain/upgrade';

export type {
	ChunkUseChunk,
	ChunkUseOutput,
	ChunkUseRenderedPrompt,
	ChunkUseRenderInput,
	ChunkUseResult,
	ChunkUseValidationResult,
	CreativePromptContent,
	CreativeTaskOutput,
	CreativeTaskRenderedPrompt,
	CreativeTaskRenderInput,
	CreativeTaskValidationResult
} from '../modules/content/domain/creative';

export type {
	LowConfidenceSource,
	WritingDroppedReport,
	WritingFeedbackCriterionView,
	WritingFeedbackEvidence,
	WritingFeedbackImprovement,
	WritingFeedbackPublicInput,
	WritingFeedbackResult,
	WritingFeedbackSelfAssessment,
	WritingFeedbackStrength,
	WritingFeedbackVersions,
	WritingFeedbackView,
	WritingOutputData,
	WritingOutputValidation,
	WritingOutputValidationResult,
	WritingWhyBand
} from '../modules/content/domain/writing-feedback';

export type {
	C1StructureDefinition,
	C1StructureMatch,
	C1StructuresResult
} from '../modules/content/domain/c1-structures';

export type {
	CaptureChannel,
	CaptureEditableFields,
	CaptureStatus,
	CaptureTriage
} from '../modules/content/domain/captures';

/** Qué versión de `content/` está cargada (tabla `content.content_releases`). */
export interface ContentReleaseDirectory {
	/** Release más reciente por `imported_at` (la que está cargada), o null si no hay ninguna. */
	current(): Promise<ContentRelease | null>;
	get(id: string): Promise<ContentRelease | null>;
	/**
	 * Upsert idempotente por `id`. Sin argumentos usa la release determinista
	 * del repo (tag `docs-v*`; ver `infrastructure/release-ref.ts`) y el summary
	 * de conteos reales de content. Devuelve la release guardada.
	 */
	ensure(input?: ContentReleaseInput): Promise<ContentRelease>;
}

export interface PhaveSenseRef {
	/** `rank` del verbo en la PHaVE List (1–150). */
	rank: number;
	/** Número de acepción dentro del verbo (1–4). */
	sense: number;
}

/** Resultado en el mismo orden que `refs`; `null` si esa acepción no está importada. */
export interface ResolvedPhaveSense extends PhaveSenseRef {
	senseId: string | null;
	lexicalItemId: string | null;
	lemma: string | null;
}

export type PhaveLearnability = 'directional' | 'aspectual' | 'idiomatic';

/**
 * Acepción PHaVE importada (H-202 cola/siembra; H-203 definición/ejemplo/forma).
 * `band` = ceil(rank/25); `displayVerb` = verbo base + partícula marcada "(+ X)".
 */
export interface PhaveCatalogSense {
	senseId: string;
	lexicalItemId: string;
	/** Verbo PHaVE base (lemma), 2 palabras. */
	verb: string;
	/** Alias de `verb` (mismo valor) para consumidores que usan `lemma`. */
	lemma: string;
	/** Forma mostrada: `verb` o `verb` + partícula de la acepción. */
	displayVerb: string;
	sense: number;
	rank: number;
	/** Banda PHaVE 1–6 (`ceil(rank/25)`). */
	band: number;
	/** Definición de la PHaVE List (literal; incluye "(+ X)" si la acepción lo marca). */
	definition: string;
	example: string | null;
	usagePct: number | null;
	learnability: PhaveLearnability | null;
}

export interface PracticeNowYou {
	sentence: string;
	gap: 'full' | 'verb_only';
	acceptedLemmas: string[];
}

/**
 * Contexto de práctica con hueco para Drag the Words / Fill in the Blanks
 * (`content/practice/phave-practice.yaml`, H-203). `answer` es la forma
 * superficial que cabe en el hueco; `lemmas` el lema base aceptado.
 */
export interface PracticeGap {
	sentence: string;
	answer: string;
	gap: 'full' | 'verb_only';
	lemmas: string[];
	source: 'phave_example' | 'now_you';
}

/**
 * Ficha C-08 (`PHV-<rank3>-<sense>`) unida a `content.lexical_senses` por
 * `(rank, sense, verb)`. `acceptedVerbs` = respuestas válidas de "Write it from
 * the definition" (base, con partícula marcada y sinónimos de definición
 * compartida). Material de servidor: no enviar al cliente tal cual.
 */
export interface PracticeCard {
	senseId: string;
	cardId: string;
	rank: number;
	sense: number;
	band: number;
	/** Verbo PHaVE base de 2 palabras (respuesta de "Write it from the definition"). */
	form: string;
	/** Definición sencilla de la ficha (≤ 15 palabras; puede llevar "(+ X)"). */
	definition: string;
	/** Definición literal de la PHaVE List. */
	definitionList: string;
	usagePct: number | null;
	/** Frase de contexto con el verbo en contexto (Multiple Choice). */
	exampleContext: string;
	exampleOtherRegister: string;
	nowYou: PracticeNowYou;
	acceptedVerbs: string[];
	/** Contexto con hueco y forma superficial para Drag the Words / Fill in the Blanks. */
	practice: PracticeGap;
}

/** Ficha C-08 ya cargada de `content/phave/encounters` + `content/practice`. */
export type PracticeCardData = Omit<PracticeCard, 'senseId'>;

/** Fuente de fichas de práctica (infrastructure/practice-cards.ts). */
export interface PracticeCardSource {
	listCards(): Promise<PracticeCardData[]>;
}

/** Resolución de acepciones PHaVE por `(rank, sense)` para H-106. */
export interface PhaveSenseDirectory {
	resolveSenses(refs: readonly PhaveSenseRef[]): Promise<ResolvedPhaveSense[]>;
	/**
	 * Todas las acepciones PHaVE importadas, ordenadas por rank y sense
	 * (H-202: cola/siembra; H-203: definición/ejemplo/forma).
	 */
	list(): Promise<PhaveCatalogSense[]>;
	/** Fichas C-08 de todas las acepciones PHaVE importadas (288 tras `content:import phave`). */
	listPracticeCards(): Promise<PracticeCard[]>;
	/** Ficha de una acepción por `senseId` (`content.lexical_senses.id`), o null si no existe. */
	findCardBySenseId(senseId: string): Promise<PracticeCard | null>;
}

/** Fila ya resuelta de una acepción PHaVE (la usa el servicio, no otros módulos). */
export interface PhaveSenseRecord {
	rank: number;
	sense: number;
	senseId: string;
	lexicalItemId: string;
	lemma: string;
	definition: string;
	example: string | null;
	usagePct: number | null;
	learnability: PhaveLearnability | null;
}

/** --- H-207 · fichas del primer encuentro (C-08, `content.encounter_cards`) --- */

export type EncounterCardStatus = 'unreviewed' | 'validated' | 'reported';
export type EncounterImageStatus = 'pending' | 'generated' | 'reported';

export interface EncounterNowYou {
	sentence: string;
	gap: 'full' | 'verb_only';
	acceptedLemmas: string[];
}

/**
 * Ficha del primer encuentro lista para la UI (servidor). Es C-08 (no hay
 * claves de examen): `nowYou.acceptedLemmas` es la respuesta de "Now you" y la
 * UI la recibe para comparar en cliente, sin mostrarla antes de los intentos.
 * `image` no se pinta si `key`/`alt` son null o si `status === 'reported'`.
 */
export interface EncounterCard {
	senseId: string;
	/** `PHV-<rank3>-<sense>` (clave estable de la ficha C-08). */
	cardId: string;
	rank: number;
	sense: number;
	/** Banda PHaVE 1–6 (`ceil(rank/25)`). */
	band: number;
	form: string;
	/** IPA opcional; null mientras el contenido no lo traiga. */
	ipa: string | null;
	/** Definición sencilla de la ficha (≤ 15 palabras). */
	definition: string;
	/** Definición literal de la PHaVE List (de `lexical_senses`). */
	definitionList: string;
	usagePct: number | null;
	/** Frase de contexto: para PHaVE, el ejemplo de la lista. */
	exampleContext: string | null;
	exampleOtherRegister: string | null;
	/** Compañeros frecuentes: en C-08, strings (3). */
	partners: string[];
	/** Familia de palabras: en C-08, strings (0–2). */
	family: string[];
	metaphor: string | null;
	/** Aprendibilidad derivada/curada (`lexical_senses.learnability`); null si no hay. */
	learnability: PhaveLearnability | null;
	nowYou: EncounterNowYou;
	image: {
		key: string | null;
		alt: string | null;
		status: EncounterImageStatus;
	};
	audioKey: string | null;
	/**
	 * H-210 · URL reproducible del MP3 (`/media/phave/{cardId}.mp3` si hay
	 * `audioKey` y la ficha no está reportada; null si no hay audio).
	 */
	audioUrl: string | null;
	status: EncounterCardStatus;
	source: 'author' | 'ai';
	/** Versión del YAML de la ficha (p. ej. 0.1.0). */
	contentVersion: string;
}

/** Estado de ficha por acepción para la cola/siembra (H-202/H-207). */
export interface EncounterStatusRecord {
	senseId: string;
	cardId: string;
	rank: number;
	sense: number;
	status: EncounterCardStatus;
}

export interface EncounterReportResult {
	status: 'reported' | 'not_found';
}

/**
 * H-207 bis · Resumen SEGURO de una ficha reportada para `/admin`.
 *
 * Solo datos de identificación y contexto; NUNCA `nowYou`, `acceptedLemmas`,
 * respuestas, ejemplo, metáfora ni el resto de campos de la ficha. La consola
 * admin no necesita el contenido completo para listar lo reportado.
 */
export interface EncounterReportedSummary {
	cardId: string;
	senseId: string;
	form: string;
	band: number;
	definition: string;
	status: 'reported';
}

/**
 * H-207 bis · Resultado de fijar la imagen de una ficha (`content:images`).
 * - `updated`: se llenó `image.key` y `image_status='generated'`.
 * - `unchanged`: ya tenía esa misma clave generada (idempotente).
 * - `reported`: ficha o imagen reportada; no se revive.
 * - `missing_alt`: la ficha no tiene `image.alt`; la imagen no se mostraría.
 * - `not_found`: no existe ficha para ese `cardId`.
 */
export type EncounterImageSetResult =
	| 'updated'
	| 'unchanged'
	| 'reported'
	| 'missing_alt'
	| 'not_found';

/**
 * H-210 · Resultado de fijar el audio de una ficha (`content:audio`).
 * - `updated`: se guardó `audio_key`.
 * - `unchanged`: ya tenía esa misma clave (idempotente).
 * - `reported`: ficha reportada; no se revive.
 * - `invalid_key`: la clave no es `phave/{cardId}.mp3` de esa ficha.
 * - `not_found`: no existe ficha para ese `cardId`.
 */
export type EncounterAudioSetResult =
	| 'updated'
	| 'unchanged'
	| 'reported'
	| 'invalid_key'
	| 'not_found';

/**
 * H-207 bis · Puerto de almacenamiento de imágenes (dev: adaptador local;
 * Spaces queda para H-003). `key` es la clave lógica (`phave/{id}.webp`).
 * El adaptador local no conoce URL pública: devuelve `url: null`; H-207 deberá
 * servir el archivo (p. ej. `/media/{key}`) cuando conecte la UI de imagen.
 */
export interface ImageStoragePutInput {
	key: string;
	body: Uint8Array;
	contentType: string;
}

export interface ImageStoragePutResult {
	key: string;
	/** URL pública si el backend la conoce; el almacenamiento local devuelve null. */
	url: string | null;
	/** true si el objeto ya existía con el mismo contenido (no se reescribió). */
	skipped: boolean;
}

export interface ImageStorage {
	put(input: ImageStoragePutInput): Promise<ImageStoragePutResult>;
}

/**
 * H-210 · Puerto de almacenamiento de audio (dev: adaptador local en
 * `.data/content-audio/`; Spaces queda para H-003). `key` es la clave lógica
 * `phave/{cardId}.mp3`. El adaptador local devuelve `url: null`; la app sirve
 * el MP3 en `GET /media/{key}`.
 */
export interface AudioStoragePutInput {
	key: string;
	body: Uint8Array;
	contentType: string;
}

export interface AudioStoragePutResult {
	key: string;
	/** URL pública si el backend la conoce; el almacenamiento local devuelve null. */
	url: string | null;
	/** true si el objeto ya existía con el mismo contenido (no se reescribió). */
	skipped: boolean;
}

export interface AudioStorage {
	put(input: AudioStoragePutInput): Promise<AudioStoragePutResult>;
	/** true si el objeto existe (para no dar por bueno un manifest huérfano). */
	has?(key: string): Promise<boolean>;
}

/** H-210 · Puerto de síntesis de voz para `content:audio` (Azure TTS REST). */
export interface ContentAudioSynthesisRequest {
	text: string;
	voice: string;
	locale: string;
}

export interface ContentAudioSynthesisResult {
	audio: Uint8Array;
	contentType: string;
	provider: 'azure' | 'fake';
	voice: string;
	chars: number;
}

export interface ContentAudioSynthesizer {
	synthesize(input: ContentAudioSynthesisRequest): Promise<ContentAudioSynthesisResult>;
}

/**
 * Fichas del primer encuentro (H-207). `report` NO escribe auditoría: la
 * escribe la ruta de practice (identity) con `action = 'content.encounter_reported'`;
 * content solo conserva la ficha marcada para el admin y para que no se siembre.
 */
export interface EncounterDirectory {
	/** Fichas de acepciones importadas, ordenadas por rank y sense (288 tras importar). */
	list(): Promise<EncounterCard[]>;
	/** `senseId → status` (y cardId/rank/sense) para que cola/siembra salten `reported`. */
	listStatuses(): Promise<EncounterStatusRecord[]>;
	/** Ficha por `senseId` (`content.lexical_senses.id`), o null si no hay. */
	getBySenseId(senseId: string): Promise<EncounterCard | null>;
	/**
	 * Marca la ficha `reported` (e `image_status='reported'`) sin borrarla.
	 * Idempotente: repetir devuelve `reported`. `options.actorId` se acepta para
	 * que la ruta lo pase; esta API no lo persiste ni audita.
	 */
	report(
		senseId: string,
		options?: { actorId?: string | null }
	): Promise<EncounterReportResult>;
	/**
	 * H-207 bis · Resúmenes seguros de las fichas `reported`, ordenados por
	 * rank/sense. Sin `nowYou`, `acceptedLemmas` ni respuestas: es lo que lee
	 * `/admin`. No expone el resto de campos de la ficha.
	 */
	listReportedSummaries(): Promise<EncounterReportedSummary[]>;
	/**
	 * H-207 bis · Fija la imagen subida (`key` lógica `phave/{id}.webp`) en una
	 * ficha. Idempotente; nunca revive ficha/imagen `reported`; exige `image.alt`.
	 * La conversión y subida las hace `content:images` con `ImageStorage`.
	 */
	setImage(cardId: string, input: { key: string }): Promise<EncounterImageSetResult>;
	/**
	 * H-210 · Fija el audio generado (`key` lógica `phave/{cardId}.mp3`) en una
	 * ficha. Idempotente; nunca revive una ficha `reported`; rechaza claves que
	 * no sean `phave/{cardId}.mp3` (`invalid_key`). La síntesis y el guardado
	 * los hace `content:audio` con `ContentAudioSynthesizer` + `AudioStorage`.
	 */
	setAudio(cardId: string, input: { key: string }): Promise<EncounterAudioSetResult>;
}

/** Fila de `content.encounter_cards` tal cual (la usa el servicio, no otros módulos). */
export interface EncounterCardRow {
	senseId: string;
	form: string;
	ipa: string | null;
	definition: string;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	nowYou: EncounterNowYou;
	imageKey: string | null;
	imageAlt: string | null;
	imageStatus: EncounterImageStatus;
	audioKey: string | null;
	status: EncounterCardStatus;
	source: 'author' | 'ai';
	contentVersion: string;
}

/** --- H-208 · plantillas de aviso (`content/notifications/*.yaml`) --- */

export type NotificationChannel = 'app' | 'push' | 'email';

/**
 * Plantilla de aviso lista para notifications (H-208): N-L1. `title`/`body`/
 * `action` se usan tal cual en in-app y en el push (`{ title, body, url:
 * action.href }`); N-L1 no tiene variables (solo textos de plantilla, sin
 * datos del aprendiz ni contenido de aprendizaje). Las plantillas de mensaje
 * (`weekly-review.yaml`) no son avisos y no salen por esta API.
 */
export interface NotificationTemplate {
	template: string;
	version: string;
	status: 'draft' | 'validated';
	source: 'ai' | 'author';
	channels: NotificationChannel[];
	variables: Record<string, string>;
	title: string;
	body: string;
	action: { label: string; href: string };
}

/** Fuente de plantillas (infrastructure/notification-templates.ts). */
export interface NotificationTemplateSource {
	listTemplates(): Promise<NotificationTemplate[]>;
}

export interface NotificationTemplateDirectory {
	/** Plantilla de aviso por id (`N-L1`), o null si no existe. */
	get(template: string): Promise<NotificationTemplate | null>;
	/** Plantillas de aviso disponibles (ordenadas por id). */
	list(): Promise<NotificationTemplate[]>;
}

/* -------------------------------------------------------------------------- */
/* H-301 · Lectura privada del estudiante (books/chapters; ADR-010, RN-87)    */
/* -------------------------------------------------------------------------- */

/** Fila de `content.books` (solo la usa el servicio; no otros módulos). */
export interface ReadingBookRow {
	id: string;
	learnerId: string;
	title: string;
	author: string | null;
	createdAt: Date;
	serverSeq: number;
}

/** Fila de `content.chapters` SIN `passage` (listados). */
export interface ReadingChapterSummaryRow {
	id: string;
	bookId: string;
	learnerId: string;
	number: number;
	title: string | null;
	createdAt: Date;
	serverSeq: number;
}

/** Fila de `content.chapters` con `passage` (solo dueño; getChapter/update). */
export interface ReadingChapterDetailRow extends ReadingChapterSummaryRow {
	passage: string | null;
}

/** Capítulo tal como lo ve su dueño en un listado: sin `passage`. */
export interface ReadingChapterSummary {
	id: string;
	bookId: string;
	number: number;
	title: string | null;
	createdAt: string;
	serverSeq: number;
}

/** Libro con capítulos (sin `passage`): lo que devuelve `listBooks`/`getBook`. */
export interface ReadingBook {
	id: string;
	title: string;
	author: string | null;
	createdAt: string;
	serverSeq: number;
	chapters: ReadingChapterSummary[];
}

/** Capítulo con `passage`: solo se devuelve al dueño (`getChapter`/create/update). */
export interface ReadingChapterDetail extends ReadingChapterSummary {
	passage: string;
}

export interface ReadingBookInput {
	title: string;
	author?: string | null;
}

export interface ReadingChapterInput {
	bookId: string;
	number: number;
	title?: string | null;
	passage: string;
}

export type ReadingBookResult = { ok: true; book: ReadingBook } | { ok: false; error: ReadingError };

export type ReadingChapterResult =
	| { ok: true; chapter: ReadingChapterDetail }
	| { ok: false; error: ReadingError };

/** Nota DEV 50 · parte de un libro para el panel `Parts` (sin pasaje). */
export interface ReadingPartSummary {
	id: string;
	number: number;
	title: string | null;
	wordCount: number;
}

/** Nota DEV 50 · import de un PDF entero: libro + todas las partes (capítulos). */
export interface ReadingBookWithPartsInput {
	title: string;
	author?: string | null;
	parts: Array<{ title?: string | null; passage: string }>;
}

export type ReadingBookWithPartsResult =
	| { ok: true; book: ReadingBook; created: boolean }
	| { ok: false; error: ReadingError };

/**
 * H-301 · API de aplicación de la lectura privada. TODAS las operaciones se
 * filtran por `learnerId` (el dueño autenticado): un libro/capítulo ajeno o
 * inexistente se comporta igual (`null`/`*_not_found`; nunca `forbidden`).
 * Los listados (`listBooks`/`getBook`) nunca seleccionan ni devuelven
 * `passage`; el texto solo sale en `getChapter`, `createChapter` y
 * `updateChapterPassage` del propio dueño. Ningún error incluye el pasaje.
 */
export interface ReadingDirectory {
	/** Libros del learner (`createdAt DESC, id ASC`) con capítulos (`number ASC`); sin pasaje. */
	listBooks(learnerId: string): Promise<ReadingBook[]>;
	/** Libro propio con capítulos sin pasaje; null si no existe o es de otro learner. */
	getBook(learnerId: string, bookId: string): Promise<ReadingBook | null>;
	/** Crea un libro del learner (title obligatorio, author opcional). */
	createBook(learnerId: string, input: ReadingBookInput): Promise<ReadingBookResult>;
	/**
	 * Nota DEV 50: crea libro + todas las partes (capítulos) en una transacción.
	 * Idempotente por fingerprint canónico (mismo libro ya guardado → created:false);
	 * mismo título con otro contenido → libro nuevo. Valida 150–3000/parte,
	 * 1–200 partes, ≤300.000 palabras totales y títulos sin controles.
	 */
	createBookWithParts(
		learnerId: string,
		input: ReadingBookWithPartsInput
	): Promise<ReadingBookWithPartsResult>;
	/** Partes del libro (id, número, título, palabras), sin pasaje; null si no es del learner. */
	getBookParts(learnerId: string, bookId: string): Promise<ReadingPartSummary[] | null>;
	/** Actualiza title/author de un libro propio; `book_not_found` si es ajeno/inexistente. */
	updateBook(
		learnerId: string,
		bookId: string,
		input: ReadingBookInput
	): Promise<ReadingBookResult>;
	/** Crea un capítulo con pasaje 150–3000 palabras en un libro propio. */
	createChapter(learnerId: string, input: ReadingChapterInput): Promise<ReadingChapterResult>;
	/** Capítulo propio con su pasaje; null si no existe o es de otro learner. */
	getChapter(learnerId: string, chapterId: string): Promise<ReadingChapterDetail | null>;
	/**
	 * H-503: pasaje del capítulo más reciente del dueño no vacío (cualquier
	 * libro; `createdAt DESC`, `number DESC`, id). Solo el dueño; el pasaje no
	 * se registra en logs ni se expone a otros módulos (content sigue siendo el
	 * único que consulta `content.books`/`chapters`).
	 */
	latestChapterPassage(learnerId: string): Promise<string | null>;
	/** Actualiza el pasaje de un capítulo propio; `chapter_not_found` si es ajeno/inexistente. */
	updateChapterPassage(
		learnerId: string,
		chapterId: string,
		input: { passage: string }
	): Promise<ReadingChapterResult>;
}

/* -------------------------------------------------------------------------- */
/* H-306 · textos legales versionados (aviso de privacidad; privacidad.md §3) */
/* -------------------------------------------------------------------------- */

/**
 * Fuente de los textos legales (infrastructure/legal.ts): lee y parsea
 * `content/legal/<versión>.md` (EN sencillo) y `.es.md` (legal ES). La versión
 * por defecto es la vigente (`PRIVACY_NOTICE_DOCUMENT_VERSION` = v2); se pueden
 * pedir versiones históricas registradas (`privacy-notice-v1`) para servirlas
 * como registro. Devuelve `null` si falta/no se puede leer o la versión no está
 * registrada (el servicio decide: `privacyNotice()` lanza; `page()` → 404).
 */
export interface LegalDocumentSource {
	readPrivacyNotice(documentVersion?: string): Promise<{
		english: ParsedLegalDocument;
		spanish: ParsedLegalDocument;
	} | null>;
}

export interface PrivacyNoticeSection {
	heading: string;
	paragraphs: string[];
}

export interface PrivacyNoticeLegalVersion {
	language: 'es';
	title: string;
	/** URL pública que sirve la versión legal en español (HTML). */
	url: string;
	format: 'html';
	status: 'draft';
}

/**
 * H-306 · Aviso de privacidad vigente para la UI y el gate de auth. Texto EN
 * sencillo ya estructurado (sin markdown ni HTML: `intro` + `sections`), con
 * enlace a la versión legal ES. **Borrador para revisión de Pablo**: `status`
 * es `draft` y `draftNotice` lo dice; no afirma aprobación legal. `pdfUrl` es
 * null: la versión legal ES se sirve como HTML (no hay PDF sin herramientas
 * nuevas). `documentVersion` es el valor que se guarda en
 * `identity.consents.document_version` al aceptar `privacy_notice`.
 */
export interface PrivacyNotice {
	documentVersion: string;
	status: 'draft';
	language: 'en';
	title: string;
	intro: string;
	sections: PrivacyNoticeSection[];
	draftNotice: string;
	legalVersion: PrivacyNoticeLegalVersion;
	pdfUrl: string | null;
}

/**
 * Página HTML de un documento legal servible: v2 vigente y v1 como registro
 * histórico (`/legal/privacy-notice-v1[.es]` y `/legal/privacy-notice-v2[.es]`).
 */
export interface LegalPage {
	documentId: string;
	language: 'en' | 'es';
	title: string;
	html: string;
}

export interface LegalDirectory {
	/**
	 * Aviso **vigente** (v2: EN + enlace ES). Lanza `LegalDocumentError` si los
	 * textos no están disponibles; el contenido va en la imagen y
	 * `content:validate` los valida. Auth puede usar
	 * `PRIVACY_NOTICE_DOCUMENT_VERSION` como fallback de versión si esto fallara.
	 * El registro histórico v1 solo se sirve con `page()`.
	 */
	privacyNotice(): Promise<PrivacyNotice>;
	/**
	 * Página HTML de la versión legal ES o del aviso EN: ids de
	 * `LEGAL_PAGE_DOCUMENTS` (v2 vigente + v1 registro); null para cualquier
	 * otro id (404). Público, sin scripts ni inline.
	 */
	page(documentId: string): Promise<LegalPage | null>;
}

/* -------------------------------------------------------------------------- */
/* H-302 · capturas del lector y Reader (C-11; primer-encuentro.md §3–4/§9)   */
/* -------------------------------------------------------------------------- */

/** Datos C-11 ya cargados (zipf/glosses) + detectores de marcos C-07. */
export interface ReaderReference {
	reference: ReferenceData;
	frames: ReferenceFrameDetector[];
}

/** Fuente de datos C-11 y marcos C-07 (infrastructure/reference-source.ts). */
export interface ReferenceSource {
	load(): Promise<ReaderReference>;
}

/** H-314 · origen de una captura: lector (H-302) o transcripción de Listening (H-314). */
export type CaptureOrigin = 'reading' | 'listening' | 'reading_p8';

/** Fila de `content.captures` (solo la usa el servicio; no otros módulos). */
export interface CaptureRow {
	id: string;
	learnerId: string;
	/** Lector: capítulo; listening: null. */
	chapterId: string | null;
	/** H-808: artículo privado de práctica (solo origin reading_p8). */
	articleId: string | null;
	origin: CaptureOrigin;
	selection: string;
	sentence: string | null;
	channel: string;
	lemma: string | null;
	zipf: string | null;
	triageSuggested: string | null;
	triageFinal: string | null;
	triageRulesVersion: string | null;
	triageReason: string | null;
	proposedChunk: string | null;
	chunkAccepted: boolean | null;
	senseId: string | null;
	learnerItemId: string | null;
	gloss: string | null;
	reviewChoice: ReviewChoice | null;
	reviewReason: ReviewReason | null;
	meaningStatus: 'verified' | 'unverified' | 'reported';
	meaningCheckedAt: Date | null;
	reportedAt: Date | null;
	status: string;
	createdAt: Date;
	fieldVersions: unknown;
	serverSeq: number;
}

/** H-303 · candidata a acepción para la captura (solo definición; sin claves). */
export interface CaptureSenseCandidate {
	senseId: string;
	definition: string;
}

/**
 * Captura tal como la ve su dueño (pull de sync y API online): camelCase, con
 * `sentence` (privada) y `serverSeq`. **Nunca** se devuelve la de otro learner.
 */
export interface CaptureView {
	id: string;
	/** Lector: capítulo; listening: null. */
	chapterId: string | null;
	/** H-808: artículo privado de práctica (solo origin reading_p8). */
	articleId: string | null;
	origin: CaptureOrigin;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
	lemma: string | null;
	zipf: number | null;
	triageSuggested: CaptureTriage | null;
	triageFinal: CaptureTriage | null;
	triageRulesVersion: string | null;
	/** H-303: código de la regla que ganó (`triage-v1`); la UI lo traduce. */
	triageReason: string | null;
	proposedChunk: string | null;
	chunkAccepted: boolean | null;
	senseId: string | null;
	learnerItemId: string | null;
	/** H-303: `{senseId, definition}` de PHaVE + runtime; sin marcar ni claves. */
	senseCandidates: CaptureSenseCandidate[];
	/** H-303/RN-14: la captura high_value confirmada en capítulo con >15 confirmadas. */
	overloadWarning: boolean;
	chapterHighValueCount: number;
	gloss: string | null;
	reviewChoice: ReviewChoice;
	reviewReason: ReviewReason;
	meaningStatus: 'verified' | 'unverified' | 'reported';
	meaningCheckedAt: string | null;
	reportedAt: string | null;
	reviewLegacyMapped: boolean;
	status: CaptureStatus;
	createdAt: string;
	serverSeq: number;
}

/** `capture.created` normalizado por sync (auth) o por la API online. */
export interface CaptureCreatedInput {
	captureId: string;
	chapterId: string;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
	/** Encargo tanda 2 · glosa elegida (null/ausente si no se eligió; retrocompatible). */
	gloss?: string | null;
	/** Encargo tanda 2 · acepción PHaVE elegida (null/ausente si no). */
	senseId?: string | null;
	/** H-808: captura de artículo privado (`reading_p8`). */
	articleId?: string | null;
	/** Punto 51/55: campos nuevos opcionales (retrocompatibles con sync antiguo). */
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: Date | null;
	reviewChoice?: ReviewChoice | null;
	reviewReason?: ReviewReason | null;
	occurredAt: Date;
	receivedAt: Date;
	clockSkew: boolean;
}

/** `capture.updated` normalizado por sync (LWW por campo en content). */
export interface CaptureUpdatedInput {
	captureId: string;
	fields: CaptureEditInput;
	updatedAt: Date;
	deviceId: string | null;
	receivedAt: Date;
	clockSkew: boolean;
}

/** Campos editables en camelCase (como los manda sync). */
export interface CaptureEditInput {
	selection?: string;
	sentence?: string | null;
	triageFinal?: CaptureTriage | null;
	chunkAccepted?: boolean | null;
	proposedChunk?: string | null;
	/** H-303: acepción elegida (UUID) o null. */
	senseId?: string | null;
}

/* -------------------------------------------------------------------------- */
/* H-303 · triage, propuesta de chunk (puerto) y gateway content→learner      */
/* -------------------------------------------------------------------------- */

/** H-303 · puerto `ChunkProposer` (CU-30a). Hasta H-410: fake/no-op. */
export interface ChunkProposer {
	propose(input: { selection: string; sentence: string | null }): Promise<string | null>;
}

/** H-303 · consentimiento `llm_transfer` (guard de auth inyectado en app root). */
export interface LlmTransferConsent {
	hasConsent(learnerId: string): Promise<boolean>;
}

/** H-303 · C1+ para la regla 4 (estimaciones de la evaluación inicial). */
export interface CaptureLevelGateway {
	isC1Plus(learnerId: string): Promise<boolean>;
}

/**
 * H-303 · gateway content→learner (`applyCaptureTriage` en learner; sin
 * outbox; idempotente). `itemReferencedByOtherCapture` = otra captura apunta
 * al ítem objetivo (content lo comprueba; learner nunca borra si es true).
 */
export interface CaptureLearnerGatewayInput {
	captureId: string;
	senseId: string | null;
	triageFinal: CaptureTriage | null;
	selection: string;
	sentence: string | null;
	gloss?: string | null;
	itemReferencedByOtherCapture?: boolean;
	/**
	 * Hint de idempotencia: `captures.learner_item_id` actual antes del update
	 * (para que un retiro/reintento con ítem conservado preexistente devuelva
	 * el ítem/su sense en vez de null). En ensure se ignora.
	 */
	learnerItemId?: string | null;
}

export interface CaptureLearnerGatewayResult {
	learnerItemId: string | null;
	/** `sense_id` real del ítem resuelto/conservado; null si no hay ítem. */
	senseId: string | null;
	created: boolean;
	contextAdded: boolean;
	removedItem: boolean;
	removedContext: boolean;
}

export interface CaptureReviewGatewayInput {
	captureId: string;
	reviewChoice: ReviewChoice;
	senseId: string | null;
	sentence: string | null;
	/** Otra captura referencia el ítem que se retiraría (se conserva). */
	itemReferencedByOtherCapture?: boolean;
	learnerItemId?: string | null;
}

export interface CaptureReviewGatewayResult {
	learnerItemId: string | null;
	senseId: string | null;
	created: boolean;
	contextAdded: boolean;
	retiredItemId: string | null;
	shared: boolean;
	reset: boolean;
}

export interface CaptureMeaningChangeGatewayInput {
	captureId: string;
	senseId: string | null;
	sentence: string | null;
	previousSenseId: string | null;
	previousLearnerItemId: string | null;
	/** Otra captura referencia el ítem anterior (se conserva). */
	itemReferencedByOtherCapture?: boolean;
}

export interface CaptureMeaningChangeGatewayResult {
	learnerItemId: string | null;
	senseId: string | null;
	created: boolean;
	reset: boolean;
	retiredItemId: string | null;
	shared: boolean;
	contextMoved: boolean;
}

export interface CaptureLearnerGateway {
	applyCaptureTriage(
		learnerId: string,
		input: CaptureLearnerGatewayInput
	): Promise<CaptureLearnerGatewayResult>;
	/** Punto 55: Review (ensure/reutiliza) o Don't review (retira solo lo propio). */
	applyCaptureReview?(
		learnerId: string,
		input: CaptureReviewGatewayInput
	): Promise<CaptureReviewGatewayResult>;
	/** Punto 51: cambiar significado y reiniciar SRS del nuevo sentido. */
	changeCaptureMeaning?(
		learnerId: string,
		input: CaptureMeaningChangeGatewayInput
	): Promise<CaptureMeaningChangeGatewayResult>;
}

/** H-303 · entrada de núcleo para el triage (`origin='list'`). */
export interface CaptureCoreEntry {
	lemma: string;
	kind: string;
}

/** H-303 · patch de estado de la captura (servidor/LWW ya resuelto). */
export interface CaptureStatePatch {
	selection?: string;
	sentence?: string | null;
	lemma?: string | null;
	zipf?: number | null;
	gloss?: string | null;
	triageSuggested?: CaptureTriage | null;
	triageFinal?: CaptureTriage | null;
	triageRulesVersion?: string | null;
	triageReason?: string | null;
	proposedChunk?: string | null;
	chunkAccepted?: boolean | null;
	senseId?: string | null;
	learnerItemId?: string | null;
	reviewChoice?: ReviewChoice | null;
	reviewReason?: ReviewReason | null;
	meaningStatus?: 'verified' | 'unverified' | 'reported';
	meaningCheckedAt?: Date | null;
	reportedAt?: Date | null;
	status?: CaptureStatus;
}

export type CaptureOutcome =
	| { status: 'accepted' }
	| { status: 'duplicate' }
	| {
			status: 'rejected';
			reason:
				| 'invalid_payload'
				| 'chapter_not_found'
				| 'capture_conflict'
				| 'capture_not_found'
				| 'unknown';
	  };

export interface CaptureDelta {
	captures: CaptureView[];
	hasMore: boolean;
}

export interface CaptureMeaningsResult {
	selection: string;
	lemma: string | null;
	pos: string | null;
	posAmbiguous: boolean;
	posWarning: string | null;
	candidates: MeaningCandidate[];
	phraseOffer: { phrase: string; selection: string } | null;
	review: MeaningReviewDefault;
}

export interface CaptureSrsSummary {
	learnerItemId: string | null;
	created: boolean;
	retiredItemId: string | null;
	shared: boolean;
	reset: boolean;
	warning: 'review_restarted' | null;
}

export interface CaptureMeaningChangeSummary {
	changed: boolean;
	senseId: string | null;
	gloss: string;
	meaningStatus: 'verified' | 'unverified' | 'reported';
}

export type CaptureMutationErrorCode =
	| 'invalid_payload'
	| 'invalid_meaning'
	| 'invalid_choice'
	| 'capture_not_found'
	| 'capture_conflict'
	| 'chapter_not_found'
	| 'article_not_found'
	| 'unknown';

export type CaptureMutationResult =
	| {
			ok: true;
			duplicate?: boolean;
			capture: CaptureView;
			review: { choice: ReviewChoice; reason: ReviewReason };
			srs: CaptureSrsSummary;
			meaning?: CaptureMeaningChangeSummary;
			reportedAt?: string | null;
	  }
	| { ok: false; error: { code: CaptureMutationErrorCode } };

export interface CaptureReviewInput {
	captureId?: string | null;
	chapterId?: string | null;
	/** H-808: artículo privado de práctica; excluye chapterId. */
	articleId?: string | null;
	selection: string;
	sentence?: string | null;
	channel: CaptureChannel;
	gloss?: string | null;
	senseId?: string | null;
	pos?: string | null;
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: Date | null;
	reviewChoice?: ReviewChoice;
	reviewReason?: ReviewReason;
	/** Sync: `occurred_at` clampado (si falta, now del servidor). */
	occurredAt?: Date;
}

export interface CaptureChangeMeaningInput {
	senseId?: string | null;
	gloss: string;
	pos?: string | null;
	meaningStatus: 'verified' | 'unverified';
	meaningCheckedAt?: Date | null;
}

export interface CaptureCreateInput {
	/** Lector: obligatorio. Listening (H-314): ausente/null. */
	chapterId?: string | null;
	/** H-314: `reading` por defecto; `listening` para transcripción de review. */
	origin?: CaptureOrigin;
	selection: string;
	sentence?: string | null;
	channel: CaptureChannel;
	/** Encargo tanda 2 · glosa/significado elegido (presentación); se guarda si es un candidato real. */
	gloss?: string | null;
	/** Encargo tanda 2 · acepción PHaVE elegida; null si el significado no es PHaVE. */
	senseId?: string | null;
	/** Punto 51/55 (opcionales; API/UI nuevas). */
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: Date | null;
	reviewChoice?: ReviewChoice;
	reviewReason?: ReviewReason;
	pos?: string | null;
	/** Sync: `occurred_at` clampado (si falta, now del servidor). */
	occurredAt?: Date;
}

export type CaptureCreateResult =
	| { ok: true; capture: CaptureView }
	| { ok: false; error: { code: 'invalid_payload' | 'chapter_not_found' } };

/** Capítulo del Reader (solo dueño): pasaje privado + chunks server-side. */
export interface ReaderChapterView {
	chapter: {
		id: string;
		bookId: string;
		number: number;
		title: string | null;
		bookTitle: string | null;
		author: string | null;
	};
	passage: string;
	chunks: ReaderChunk[];
}

/**
 * H-302 · API de capturas del lector (`getContent().captures`).
 *
 * - Sync (`applyCaptureCreated`/`applyCaptureUpdated`/`listChangedCaptures`):
 *   contrato con `SyncCaptureGateway`; todas filtran por `learnerId`; un id de
 *   otro learner se comporta como inexistente/conflicto sin revelar datos.
 * - Online (`createCapture`/`listCaptures`/`getCapture`): alternativa a sync
 *   para tests/API; UI usa Dexie+outbox.
 * - Reader (`readerChapter`): solo el dueño; 404 en la ruta si null; chunks
 *   PHaVE/C-07 sin LLM; `sentence` no viaja en el load.
 * - `gloss`: C-11 puro (lematiza y consulta el lema; sin LLM; sin datos del
 *   learner); `source` wordnet|phave|none. Atribución visible en la UI.
 */
export interface MeaningCheckContentSource {
	prompt(): Promise<MeaningCheckPromptContent>;
}

export interface MeaningDirectory {
	prompt(): Promise<MeaningCheckPromptContent>;
	request(input: MeaningCheckRequestInput): Promise<MeaningCheckRequestResult>;
	validateOutput(input: {
		raw: unknown;
		candidates: readonly MeaningCandidate[];
		selected: { senseId?: string | null; gloss: string };
		sentence: string;
	}): MeaningCheckValidationResult;
	fakeOutput(input: MeaningCheckRequestInput & { profile?: string }): unknown;
}

export interface CaptureDirectory {
	applyCaptureCreated(learnerId: string, input: CaptureCreatedInput): Promise<CaptureOutcome>;
	applyCaptureUpdated(learnerId: string, input: CaptureUpdatedInput): Promise<CaptureOutcome>;
	listChangedCaptures(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<CaptureDelta>;
	createCapture(learnerId: string, input: CaptureCreateInput): Promise<CaptureCreateResult>;
	listCaptures(
		learnerId: string,
		options?: { chapterId?: string; origin?: CaptureOrigin }
	): Promise<CaptureView[]>;
	getCapture(learnerId: string, captureId: string): Promise<CaptureView | null>;
	readerChapter(
		learnerId: string,
		bookId: string,
		chapterId: string
	): Promise<ReaderChapterView | null>;
	gloss(selection: string): Promise<GlossResult>;
	meanings(
		learnerId: string,
		input: { selection: string; sentence?: string | null; chapterId?: string | null }
	): Promise<{ ok: true; value: CaptureMeaningsResult } | { ok: false; error: { code: 'invalid_payload' | 'chapter_not_found' } }>;
	createReaderCapture(learnerId: string, input: CaptureReviewInput): Promise<CaptureMutationResult>;
	changeCaptureMeaning(
		learnerId: string,
		captureId: string,
		input: CaptureChangeMeaningInput
	): Promise<CaptureMutationResult>;
	setCaptureReviewChoice(
		learnerId: string,
		captureId: string,
		reviewChoice: ReviewChoice
	): Promise<CaptureMutationResult>;
	reportCapture(
		learnerId: string,
		captureId: string,
		input: { reason?: string | null }
	): Promise<CaptureMutationResult>;
}

/* H-305 · C-07: catálogo, detección determinista de marcos y turno de
 * reconocimiento. Sin PII; el pasaje solo se usa en servidor y nunca se
 * devuelve. `frameId` es el id C-07 (`fr-…`); `senseId` la acepción del
 * `LexicalItem` kind frame; `structureId` el id de `grammar_structures`. */
export interface C07ExamTarget {
	part: string;
	subskills: string[];
}

export interface C07FrameRecord {
	frameId: string;
	itemId: string;
	senseId: string;
	/** Texto canónico del marco (`frame`, con elipsis). */
	frame: string;
	functionId: FrameFunction;
	functionOrder: number;
	seedOrder: number;
	wave: 1 | 2;
	use: string[];
	register: string[];
	example: string;
	note: string | null;
	/** Regex determinista resuelta (sin flags; se compila `gi`) o null. */
	detect: string | null;
	structureCode: string | null;
	detectVia: string | null;
	alsoIn: string[];
	examTarget: C07ExamTarget | null;
}

export interface C07StructureRecord {
	structureId: string;
	code: string;
	name: string;
	pattern: string;
	status: string;
	group: StructureGroup;
	seedOrder: number;
	layer: string | null;
	detect: string | null;
	detectPatternId: string | null;
	checkMode: string | null;
	register: string[];
	frames: string[];
	alsoIn: string[];
	examTarget: C07ExamTarget | null;
	commonError: string | null;
	note: string | null;
	cefrLevel: string | null;
	egpRef: string | null;
	examples: string[];
}

/** Catálogo C-07 para auth/planning/activities (ordenado por `seedOrder`). */
export interface C07FrameCatalogEntry {
	frameId: string;
	itemId: string;
	senseId: string;
	frame: string;
	lemma: string;
	functionId: FrameFunction;
	/** Copy “Spot it”: “this writer ….” (la UI antepone “Spot it: ”). */
	functionLabel: string;
	functionOrder: number;
	seedOrder: number;
	wave: 1 | 2;
	use: string[];
	register: string[];
	example: string;
	note: string | null;
	detect: string | null;
	structureCode: string | null;
	detectVia: string | null;
	alsoIn: string[];
	examTarget: C07ExamTarget | null;
}

export interface C07StructureCatalogEntry {
	structureId: string;
	code: string;
	name: string;
	group: StructureGroup;
	seedOrder: number;
	layer: string | null;
	checkMode: string | null;
	patternId: string | null;
	detect: string | null;
	pattern: string;
	cefrLevel: string | null;
	egpRef: string | null;
	examples: string[];
	status: string;
	register: string[];
	frames: string[];
	alsoIn: string[];
	examTarget: C07ExamTarget | null;
	commonError: string | null;
	note: string | null;
}

export interface C07Catalog {
	frames: C07FrameCatalogEntry[];
	structures: C07StructureCatalogEntry[];
}

/** Marco detectado en el pasaje (solo dueño; `phrase` es la frase del pasaje). */
export interface C07DetectedFrame {
	frameId: string;
	itemId: string;
	senseId: string;
	functionId: FrameFunction;
	/** Copy “Spot it”: “this writer ….” (la UI antepone “Spot it: ”). */
	functionLabel: string;
	functionOrder: number;
	seedOrder: number;
	wave: 1 | 2;
	phrase: string;
	match: { start: number; end: number };
	matchedText: string;
}

/**
 * Turno nuevo C-07 (`funciones-estructuras.md` §7): ítem de reconocimiento MC
 * ya armado por content (4 opciones fijas y correcta/índice en servidor).
 * `options` y `correctIndex` son SOLO servidor: la vista que se envía al
 * cliente no incluye `correctIndex`/`correctOption` ni marca la correcta antes
 * de responder. `cardId` es null (no hay C-08).
 */
export interface C07RecognitionItem {
	itemType: 'frame' | 'structure';
	kind: 'frame_recognition' | 'structure_recognition';
	c07Id: string;
	cardId: null;
	senseId: string | null;
	structureId: string | null;
	itemId: string | null;
	/** Marco: etiqueta de función (“Concede a point before arguing”); estructura: `name: pattern`. */
	prompt: string;
	options: [string, string, string, string];
	correctIndex: 0 | 1 | 2 | 3;
	correctOption: string;
	/** Ejemplo de otro tema: el del marco o el ejemplo correcto de la estructura. */
	example: string;
	/** Explicación breve: `note` (marco) o `commonError` (estructura); puede ser null. */
	explanation: string | null;
	frame: string | null;
	name: string | null;
	pattern: string | null;
	functionId: FrameFunction | null;
	/** Etiqueta de función del turno (“Concede a point before arguing”), no la de Spot it. */
	functionLabel: string | null;
	note: string | null;
	commonError: string | null;
	use: string[];
	register: string[];
	examTarget: C07ExamTarget | null;
}

/** H-402: fuente YAML de C-07 para la detección determinista de estructuras. */
export interface C1StructureSource {
	list(): Promise<C1StructureDefinition[]>;
}

/** H-502: fuente de géneros/plantillas de Writing (`content/writing/genres.yaml`). */
export interface WritingPlanSource {
	genres(): Promise<WritingPlanGenre[]>;
}

/** H-307: fuente del prompt `sentence-feedback-v1` (content/prompts). */
export interface SentenceFeedbackSource {
	prompt(): Promise<SentenceFeedbackPromptContent>;
}

/** H-307: API de corrección de la frase propia para auth (sin LLM/BD aquí). */
export interface SentenceFeedbackDirectory {
	prompt(): Promise<SentenceFeedbackPromptContent>;
	/**
	 * Renderiza system/user con `{{chunk}}/{{sense}}/{{definition}}` y la frase
	 * redactada (emails/teléfonos) dentro de `<learner_sentence>`. No llama al LLM.
	 */
	request(input: SentenceFeedbackRequestInput): Promise<SentenceFeedbackRequestResult>;
	/** Valida Zod + límites + inicio por chunk + 5+ palabras/cita + PII. Sync. */
	validateOutput(input: {
		output: unknown;
		sentence: string;
		chunk: string;
	}): SentenceFeedbackValidationResult;
	/** Salida determinista para `AI_MODE=fake`/tests; no es calidad real. */
	fakeOutput(input: {
		chunk: string;
		sentence: string;
		profile?: SentenceFeedbackFakeProfile;
	}): unknown;}

/**
 * Nota DEV 42: feedback de la reflexión del Listening guiado (`listening-reflection-v1`).
 * Content renderiza el prompt y valida la salida; el permiso `llm_transfer`,
 * la llamada H-410 y el ledger son de auth.
 */
export interface SpeakingPracticeSource {
	prompt(): Promise<SpeakingPracticePromptContent>;
}

/** Nota DEV 44 · feedback de Speaking P1 (`speaking-practice-v1`, H-807). */
export interface SpeakingPracticeDirectory {
	prompt(): Promise<SpeakingPracticePromptContent>;
	request(input: SpeakingPracticeRequestInput): Promise<SpeakingPracticeRequestResult>;
	validateOutput(input: {
		output: unknown;
		transcript: string;
	}): SpeakingPracticeValidationResult;
	fakeOutput(input: { profile?: SpeakingPracticeFakeProfile }): unknown;
}

export interface ListeningReflectionSource {
	prompt(): Promise<ListeningReflectionPromptContent>;
}

export interface ListeningReflectionDirectory {
	prompt(): Promise<ListeningReflectionPromptContent>;
	/** Renderiza system/user con pregunta, transcript y respuesta(s) redactadas. */
	request(input: ListeningReflectionRequestInput): Promise<ListeningReflectionRequestResult>;
	/** Valida Zod + límites + no reescritura + no voz + PII. Sync. */
	validateOutput(input: {
		output: unknown;
		reflection: string;
		previousReflection?: string | null;
	}): ListeningReflectionValidationResult;
	/** Salida determinista para `AI_MODE=fake`/tests; no es calidad real. */
	fakeOutput(input: {
		reflection: string;
		previousReflection?: string | null;
		round: 1 | 2;
		profile?: ListeningReflectionFakeProfile;
	}): unknown;
}

/** API C-07 de content para la app (auth/planning/activities). */
export interface C07Directory {
	catalog(): Promise<C07Catalog>;
	/**
	 * H-402 · detección determinista de estructuras C1 en el texto del alumno
	 * (13 con regex `detect` + `exclude`; 6 sin regex fuera; sin LLM).
	 * `used` = detectadas; `avoided` = de las 13 orientadas a W1
	 * (`exam_target.part` o `also_in`), no detectadas; ambas por `seedOrder`.
	 * Salida sin regex/evidencia/claves: `{code,name,group,seedOrder}`.
	 */
	detectStructures(text: string): Promise<C1StructuresResult>;
	/**
	 * Detección determinista de marcos en el capítulo (solo dueño; sin LLM;
	 * el pasaje no sale). `null` si el capítulo no existe o no es del learner.
	 * Devuelve todos los marcos detectados (la elegibilidad es de auth).
	 */
	detectInChapter(learnerId: string, chapterId: string): Promise<C07DetectedFrame[] | null>;
	/**
	 * Ítem de reconocimiento por `senseId` (marco) o `structureId` (estructura);
	 * `null` = no practicable (no existe o faltan datos C-07 para 4 opciones).
	 */
	recognitionItem(input: {
		itemType: 'frame' | 'structure';
		senseId?: string | null;
		structureId?: string | null;
	}): Promise<C07RecognitionItem | null>;
}

/* H-410 · C-04 / evaluación con rúbrica y calibración (`evaluacion.md` §3–§6).
 * El contenido se lee de los YAML/JSON versionados en runtime (sin BD ni
 * migración en H-410); `evaluation` es la API que consumen el runner
 * `pnpm calibrate` y el evaluador. Nada de textos de Cambridge: `external*`
 * solo expone enlaces/notas/bandas. */
export type EvaluationKind = 'writing' | 'speaking';
export type EvaluationAnchorGenre = 'essay' | 'email_letter' | 'long_turn';
export type EvaluationAnchorSet = 'prompt' | 'calibration';

export interface EvaluationTask {
	id: string;
	part: number;
	genre: EvaluationAnchorGenre;
	instructions: string;
	notes?: unknown;
	words?: { min: number; max: number };
}

export interface EvaluationRegrade {
	criterion: string;
	rubric: string;
	band: number;
	previousRubric: string;
	previousBand: number;
	previousJustification: string;
}

export interface EvaluationAnchor {
	id: string;
	genre: EvaluationAnchorGenre;
	part: number;
	set: EvaluationAnchorSet;
	taskRef: string;
	rubric: string | null;
	/** Texto del aprendiz (Writing). */
	text?: string;
	/** Transcripción (Speaking long turn). */
	transcript?: string;
	words: number;
	durationSeconds?: number;
	longPauses?: number;
	wordsPerMinute?: number;
	origin: string;
	/** Bandas finales por criterio (Writing: Content con regrade y resto media; Speaking: media). */
	bands: Record<string, number>;
	/** Las dos pasadas de calificación (bandas por criterio). */
	gradingRuns: Array<Record<string, number>>;
	regrades?: EvaluationRegrade[];
	justification: Record<string, string>;
	gradedBy: string;
	graderType: 'ai' | 'human_expert';
	gradedAt: string;
	status: 'draft' | 'validated' | 'retired';
}

export interface EvaluationPromptContent {
	version: string;
	rubricVersion: string;
	anchorSetVersion: string;
	outputSchema: string;
	temperature: number;
	runs: number;
	status: string;
	/** Cuerpo del prompt sin la cabecera YAML; placeholders `{{...}}`. */
	template: string;
	/** Archivo completo tal cual (para hashes/auditoría). */
	raw: string;
	digest: string;
	/** `nombre@versión+sha256[:8]` (evaluacion.md §4). */
	promptVersion: string;
}

export interface EvaluationRubricContent {
	version: string;
	status: string;
	/** Texto legible de la rúbrica para `{{rubric}}`. */
	text: string;
	criteria: Record<string, unknown>;
	/** `scale.zero` (descriptor de banda 0; H-411 Why this band?). */
	zero: string | null;
	raw: string;
	digest: string;
}

export interface EvaluationOutputSchemaContent {
	version: string;
	jsonSchema: Record<string, unknown>;
	/** JSON pretty para `{{schema}}`. */
	text: string;
	digest: string;
}

export interface EvaluationGenrePack {
	kind: EvaluationKind;
	anchorSetVersion: string;
	rubricVersion: string;
	promptVersion: string;
	promptDigest: string;
	rubricDigest: string;
	anchorsDigest: string;
	outputSchemaDigest: string;
	prompt: EvaluationPromptContent;
	rubric: EvaluationRubricContent;
	outputSchema: EvaluationOutputSchemaContent;
	/** Anclas del prompt: Writing 8 (4 essay + 4 email_letter); Speaking 4 long_turn. */
	promptAnchors: EvaluationAnchor[];
	/** Anclas de calibración: Writing 24 (12 + 12); Speaking 4; nunca entran al prompt. */
	calibrationAnchors: EvaluationAnchor[];
	tasks: Record<string, EvaluationTask>;
	/** Texto de cada consigna ya formateado para `{{task}}`. */
	taskTexts: Record<string, string>;
}

export interface EvaluationCalibrationPack {
	writing: EvaluationGenrePack;
	speaking: EvaluationGenrePack;
	outputSchemaVersion: string;
}

export interface EvaluationMetric {
	exact: number;
	within1: number;
	n: number;
	bias: number;
	exactPct: number;
	within1Pct: number;
	meanBias: number;
}

export interface EvaluationExternalCheck {
	grader: string;
	graderType: 'ai' | 'human_expert';
	gradedAt: string;
	rubric: string;
	samples: Array<{ ref: string; pass1: number[]; pass2: number[] }>;
	summary: {
		perCriterion: Record<string, EvaluationMetric>;
		total: EvaluationMetric;
	};
	/** ¿Cumple §6.4 para SU rúbrica? (≥80 % a ±1 y |sesgo|≤0,5 en total y por criterio). */
	passed: boolean;
}

export interface EvaluationExternalReference {
	present: boolean;
	referencesVersion: string | null;
	referencesStatus: string | null;
	terms: string | null;
	referenceRubric: string | null;
	/** Enlaces y notas de Cambridge (nunca sus textos). */
	references: {
		writingSources: Array<{
			source: string;
			samples: Array<{ ref: string; genre: string; bands: number[] }>;
		}>;
		speakingSources: Array<{
			source: string;
			samples: Array<{ ref: string; bands: number[] }>;
		}>;
		writingSamples: number;
		speakingSamples: number;
		notUsed: Array<{ source: string; reason: string }>;
	} | null;
	check: EvaluationExternalCheck | null;
	/** `check.rubric ===` rúbrica vigente de Writing (`writing-v2`). */
	current: boolean;
	/** `current && check.passed`; hoy false (check writing-v1/Claude) → Low confidence. */
	currentPassing: boolean;
	note: string | null;
}

export interface EvaluationRenderPromptInput {
	kind: EvaluationKind;
	/** Género real (essay/email_letter/report/review/…); solo external_reference admite no-essay/email. */
	genre?: string;
	taskRef: string;
	/** H-410 bis · solo external_reference: consigna real de la muestra (sustituye a AT-E2); H-503 · weekly_writing: consigna custom. */
	taskText?: string;
	/** H-410 bis · solo external_reference: género real de la muestra. */
	taskGenre?: string;
	/** H-410 bis: external_reference; H-503: weekly_writing (taskText custom). */
	purpose?: string;
	/** Texto del estudiante ya minimizado/redactado por el gateway; no se loguea. */
	learnerText: string;
	mode?: 'monologue' | 'conversation';
	timing?: { durationSeconds: number; longPauses: number; wordsPerMinute: number };
}

export interface EvaluationRenderedPrompt {
	prompt: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	outputSchemaVersion: string;
	kind: EvaluationKind;
	/** Para external_reference es el `anchorGenre`; interno = género. */
	genre: string;
	anchorGenre: 'essay' | 'email_letter' | 'long_turn';
	taskGenre: string;
	taskRef: string;
}

/** Prompt `capture-chunk-v1` (H-303/H-410) para el adaptador real del ChunkProposer. */
export interface CaptureChunkPromptContent {
	version: string;
	promptVersion: string;
	outputSchema: string;
	/** Cuerpo sin cabecera YAML; placeholders `{{selection}}` y `{{sentence}}`. */
	template: string;
	raw: string;
	digest: string;
}

/** H-503: fuente de los prompts `creative-task-v1` y `chunk-use-v1`. */
export interface CreativeContentSource {
	taskPrompt(): Promise<CreativePromptContent>;
	chunkUsePrompt(): Promise<CreativePromptContent>;
}

/** H-613: fuente del prompt `challenge-v1` (content/prompts). */
export interface ChallengeContentSource {
	prompt(): Promise<ChallengePromptContent>;
}

/** H-503: API de consigna creativa y confirmación de uso de chunks. */
export interface CreativeDirectory {
	/** Renderiza `creative-task-v1` (pasaje como dato; género/reader/purpose/puntos/chunks; 180–220). */
	renderTaskPrompt(input: CreativeTaskRenderInput): Promise<CreativeTaskRenderedPrompt | null>;
	/** Valida `creative-task-v1` (schema, 180–220, 9-gramas contra pasaje, PII). Sync. */
	validateTaskOutput(input: { output: unknown; passage: string }): CreativeTaskValidationResult;
	/** Renderiza `chunk-use-v1` (texto como dato; género; chunks con frame/lemma). */
	renderChunkUsePrompt(input: ChunkUseRenderInput): Promise<ChunkUseRenderedPrompt | null>;
	/** Valida `chunk-use-v1` (todos los chunks, ratings, feedback/ejemplo, no reescritura). Sync. */
	validateChunkUseOutput(input: { output: unknown; learnerText: string; chunks: readonly ChunkUseChunk[] }): ChunkUseValidationResult;
}

/** H-614 · acepción con su aprendibilidad y autoría (solo lectura/admin; sin PII de alumnos). */
export interface LearnabilitySenseRecord {
	senseId: string;
	rank: number;
	sense: number;
	band: number;
	verb: string;
	definition: string;
	learnability: Learnability | null;
	authorKind: LearnabilityAuthorKind | null;
	authorId: string | null;
	setAt: Date | null;
	reason: string | null;
}

/** H-614 · resultado de aplicar la regla a una acepción. */
export interface LearnabilityApplyResult {
	changed: boolean;
	outcome: 'applied' | 'unchanged' | 'admin_locked' | 'not_found';
}

/** H-614 · API de aprendibilidad (regla automática + cambio manual del curador). */
export interface LearnabilityDirectory {
	/** Acepciones PHaVE con etiqueta, autor, fecha y motivo (sin datos de alumnos). */
	listSenses(): Promise<LearnabilitySenseRecord[]>;
	/** Etiqueta vigente de una acepción (para siembras futuras); null si no hay. */
	forSense(senseId: string): Promise<Learnability | null>;
	/** Cambio manual del curador: guarda autor admin, fecha y motivo; nunca toca LearnerItems. */
	setManual(input: {
		senseId: string;
		learnability: Learnability;
		reason: string;
		actorId: string;
		now?: Date;
	}): Promise<LearnabilitySenseRecord | null>;
	/** Asignación de la regla (autor system): no pisa una etiqueta de admin; idempotente. */
	applyRule(input: {
		senseId: string;
		learnability: Learnability;
		reason: string;
		now?: Date;
	}): Promise<LearnabilityApplyResult>;
}

/** H-614 · fila de aprendibilidad PHaVE leída de BD (la usa el servicio). */
export interface PhaveLearnabilityRecord {
	senseId: string;
	rank: number;
	sense: number;
	lemma: string;
	definition: string;
	learnability: Learnability | null;
	authorKind: LearnabilityAuthorKind | null;
	authorId: string | null;
	setAt: Date | null;
	reason: string | null;
}

/** H-501: fuente de los prompts `comprehension-v1` y `comprehension-check-v1`. */
export interface ComprehensionContentSource {
	generatePrompt(): Promise<ComprehensionPromptContent>;
	checkPrompt(): Promise<ComprehensionPromptContent>;
	defaultSubskills(): Promise<string[]>;
}

/** H-501: API de preguntas del capítulo (render + validación por pregunta/global/check). */
export interface ComprehensionDirectory {
	/** Renderiza `comprehension-v1`; `subskills` opcional (por defecto C-03 lectura/escritura). */
	renderGeneratePrompt(input: ComprehensionGeneratePromptInput): Promise<ComprehensionRenderedPrompt | null>;
	/** Renderiza `comprehension-check-v1` (preguntas ya renderizadas; blind sin claves lo garantiza el llamador). */
	renderCheckPrompt(input: ComprehensionCheckPromptInput): Promise<ComprehensionCheckRenderedPrompt | null>;
	/** Valida `comprehension-v1` global (schema, 5–6 y tipos, evidencia literal, RN-17). Sync. */
	validateGenerateOutput(input: { output: unknown; passage: string }): ComprehensionGenerateValidationResult;
	/** Valida UNA pregunta (schema + evidencia literal + RN-17); sin exigir conteos. Sync. */
	validateComprehensionQuestion(input: { question: unknown; passage: string }): ComprehensionQuestionValidationResult;
	/** Parser tolerante por pregunta: devuelve válidas + `invalid` (para regenerar solo faltantes). Sync. */
	parseComprehensionOutput(input: { output: unknown; passage: string }): ComprehensionParseResult;
	/** Valida `comprehension-check-v1` (results parciales; choice en blind, verdict en grade). Sync. */
	validateCheckOutput(input: { output: unknown; mode: ComprehensionCheckMode }): ComprehensionCheckValidationResult;
	/** Evidencia literal en el pasaje (span 3–300). */
	isEvidenceLiteral(span: string, passage: string): boolean;
	/** Valida 1–3 spans de evidencia contra el pasaje. */
	validateEvidenceSpans(input: { evidence: readonly string[]; passage: string }): ComprehensionEvidenceValidationResult;
}

/** H-504: fuente del prompt `upgrade-v1` y catálogo de mejora. */
export interface UpgradeContentSource {
	prompt(): Promise<UpgradePromptContent>;
	catalog(): Promise<UpgradeCatalog>;
}

/** H-504: API de pasada de mejora (candidatas/ejemplo/verificación/RN-89). */
export interface UpgradeDirectory {
	/** Catálogo C-07 + `upgradesFrom` derivado de functions + patterns; sin cambiar C-07. */
	catalog(): Promise<UpgradeCatalog>;
	renderUpgradePrompt(input: UpgradeRenderInput): Promise<UpgradeRenderedPrompt | null>;
	renderUpgradeSelectPrompt(input: Omit<UpgradeRenderInput, 'mode'>): Promise<UpgradeRenderedPrompt | null>;
	renderUpgradeExamplePrompt(input: Omit<UpgradeRenderInput, 'mode'>): Promise<UpgradeRenderedPrompt | null>;
	renderUpgradeVerifyPrompt(input: Omit<UpgradeRenderInput, 'mode'>): Promise<UpgradeRenderedPrompt | null>;
	validateUpgradeOutput(input: {
		mode: UpgradeMode;
		output: unknown;
		learnerText?: string;
		sentence?: string;
	}): UpgradeValidationResult;
	validateUpgradeSelectOutput(input: { output: unknown; learnerText: string }): UpgradeValidationResult;
	validateUpgradeVerifyOutput(input: { output: unknown; learnerText: string }): UpgradeValidationResult;
	/** RN-89: lemas de contenido conservadores + no reescritura (sync). */
	validateUpgradeExample(input: { example: string; sentence: string }): UpgradeExampleValidationResult;
	validateUpgradeExampleOutput(input: { output: unknown; sentence: string }): UpgradeValidationResult;
}

/** API de evaluación/calibración de content (auth/activities; sin PII). */
export interface EvaluationDirectory {
	/** Set C-04 + rúbricas + prompts + schema de salida (Writing 32 / Speaking 8). */
	calibrationPack(): Promise<EvaluationCalibrationPack>;
	externalReference(): Promise<EvaluationExternalReference>;
	/** Renderiza el prompt completo (reglas→rúbrica→anclas de prompt→schema→tarea→texto). */
	renderPrompt(input: EvaluationRenderPromptInput): Promise<EvaluationRenderedPrompt | null>;
	/** Prompt `capture-chunk-v1` para el ChunkProposer real (H-410). */
	capturePrompt(): Promise<CaptureChunkPromptContent>;
	/** Alias de `capturePrompt` para el adaptador de chunks. */
	captureChunkPrompt(): Promise<CaptureChunkPromptContent>;
	/**
	 * H-411 · valida la salida `eval-output-v1` de Writing contra el texto del
	 * alumno: `ok:false` solo por schema/criterios (auth reintenta); las citas
	 * inventadas se descartan (RN-10 → banda no visible) y las mejoras que
	 * copian 6+ palabras se descartan (ADR-016).
	 */
	validateWritingOutput(input: WritingFeedbackPublicInput): Promise<WritingOutputValidationResult>;
	/**
	 * H-613 · renderiza `challenge-v1` (mismo prompt para rerun/panel; panel = 3
	 * corridas en auth). Anclas C-04 Writing de banda dada + pedida; `taskRef`
	 * obligatorio (sin default AT-E2). `null` si entrada/task inválidos.
	 */
	renderChallengePrompt(input: ChallengeRenderPromptInput): Promise<ChallengeRenderedPrompt | null>;
	/** H-613 · anclas C-04 Writing de banda dada/pedida (metadatos; 32, sin añadir). */
	challengeAnchors(input: {
		criterion: ChallengeCriterion;
		originalBand: number;
		requestedBand: number;
	}): Promise<ChallengeAnchor[]>;
	/**
	 * H-613 · valida `challenge-v1` (schema/versión, criterion, band 0–5,
	 * evidence 1–3 citas literales, learner quote, explanation ≤400, sin
	 * reescritura). Sync.
	 */
	validateChallengeOutput(input: ChallengeOutputValidationInput): ChallengeOutputValidationResult;
	/**
	 * H-403 · valida la salida `eval-output-v1` de Speaking (monologue): solo
	 * GR/LR/DM 0–5, sin IC/GA/PRON; `transcript` = transcripción combinada.
	 * Rechaza schema/criterios/bandas; descarta citas no verificables y mejoras
	 * >2 sin ocultar las bandas (como H-411). Sync.
	 */
	validateSpeakingOutput(input: SpeakingOutputValidationInput): SpeakingOutputValidationResult;
	/** H-411 · vista de feedback `writing-feedback-v1` (strength, ≤2 mejoras, Why this band?, citas con offsets, labels/σ/versiones). */
	writingFeedback(input: WritingFeedbackPublicInput): Promise<WritingFeedbackResult>;
}

/** Fuente de evaluación inyectada al servicio (infrastructure/evaluation-content.ts). */
export interface EvaluationContentSource {
	calibrationPack(): Promise<EvaluationCalibrationPack>;
	externalReference(): Promise<EvaluationExternalReference>;
	capturePrompt(): Promise<CaptureChunkPromptContent>;
}

/* H-304 · Ficha de primer encuentro generada para una captura sin ficha
 * (`primer-encuentro.md` §6). La ficha compartida vive en `content.encounter_cards`
 * con `sense_id` runtime, `status='unreviewed'`, `source='ai'` y SIN la frase
 * del libro; la mínima solo se construye para el dueño y no se persiste aquí. */
export interface CaptureCardPromptContent {
	version: 'capture-card-v1';
	promptVersion: string;
	contentVersion: 'capture-card-v1';
	outputSchema: 'capture-card-v1';
	/** Cuerpo del prompt sin la cabecera YAML; el input va como JSON de usuario. */
	template: string;
	raw: string;
	digest: string;
	/** JSON Schema `capture-card-v1` y su texto pretty. */
	outputSchemaJson: Record<string, unknown>;
	outputSchemaText: string;
}

export interface CaptureCardLlmRequest {
	/** Prompt de sistema (cuerpo del archivo). */
	systemPrompt: string;
	/** Mensaje de usuario: JSON con SOLO chunk, definition y category. */
	userPrompt: string;
	input: CaptureCardLlmInput;
	promptVersion: string;
	contentVersion: 'capture-card-v1';
	outputSchema: 'capture-card-v1';
}

export interface CaptureCardView extends GeneratedCaptureCard {
	senseId: string;
	source: 'ai' | 'author';
	status: 'unreviewed' | 'validated' | 'reported';
	contentVersion: string;
	minimal: false;
	/** Alias para FirstEncounter (ficha generada de captura = `ai`; PHaVE va por H-207). */
	cardSource: 'ai';
	cardStatus: 'unreviewed' | 'validated' | 'reported';
	cardId: null;
	usagePct: null;
	image: null;
	audioKey: null;
	audioUrl: null;
	learnability: 'none';
}

export interface MinimalCaptureCard extends MinimalCaptureCardSeed {
	senseId: string;
	captureId: string | null;
}

export type CaptureCardSaveResult =
	| { ok: true; card: CaptureCardView; created: boolean }
	| { ok: false; reasons: string[] };

export type CaptureCardMinimalResult =
	| { ok: true; card: MinimalCaptureCard }
	| { ok: false; reason: 'not_capturable' };

export interface CaptureCardPendingSense {
	senseId: string;
	/** Learners con captura de esa acepción (solo para comprobar consentimiento; no va a la ficha). */
	learnerIds: string[];
}

/** Ficha generada compartida o mínima para una acepción runtime de H-303. */
export interface CaptureCardDirectory {
	/** Prompt `capture-card-v1` y schema JSON (sin datos del learner). */
	prompt(): Promise<CaptureCardPromptContent>;
	/** Entrada del LLM para una acepción runtime: SOLO chunk, definition, category. */
	input(senseId: string): Promise<CaptureCardLlmInput | null>;
	/** systemPrompt + userPrompt ya compuestos (input = solo 3 campos) o null. */
	request(senseId: string): Promise<CaptureCardLlmRequest | null>;
	/** Valida la salida del LLM (§6) sin guardar; motivos estables sin texto privado. */
	validateGenerated(input: {
		senseId: string;
		output: unknown;
		bookTitle?: string | null;
	}): Promise<CaptureCardValidationResult>;
	/**
	 * Valida y guarda la ficha compartida (`unreviewed`, `source='ai'`, sin frase
	 * del libro). Idempotente: si ya existe, devuelve la existente (`created:false`).
	 */
	saveGenerated(input: {
		senseId: string;
		output: unknown;
		bookTitle?: string | null;
	}): Promise<CaptureCardSaveResult>;
	/** Ficha compartida de la acepción runtime (incluye `reported` para que UI oculte); PHaVE → null. */
	get(senseId: string): Promise<CaptureCardView | null>;
	/**
	 * Acepciones runtime `origin='capture'` sin ficha compartida y learners con
	 * captura de cada una (para el scan del worker y el consentimiento; sin PII
	 * en la ficha). No incluye acepciones con ficha `reported` (sí tienen fila).
	 */
	pending(): Promise<CaptureCardPendingSense[]>;
	/**
	 * Ficha mínima (§6): definición + frase del libro (privada, solo dueño) +
	 * `now_you` con hueco y lema. No se guarda en `content.encounter_cards`.
	 */
	buildMinimal(input: {
		senseId: string;
		/** Captura privada del dueño (solo se usa para la mínima; no se comparte). */
		captureId?: string | null;
		minimalReason: MinimalCardReason;
		/** Frase del libro del dueño; null/ausente → frase genérica de §6.2. */
		sentence?: string | null;
		selection?: string | null;
	}): Promise<CaptureCardMinimalResult>;
	/** Report a problem de la ficha compartida: `reported` (idempotente); la auditoría es de auth. */
	report(senseId: string): Promise<{ status: 'reported' | 'not_found' }>;
}

/** Fuente del prompt/schema `capture-card-v1` (infrastructure/capture-card-content.ts). */
export interface CaptureCardContentSource {
	prompt(): Promise<CaptureCardPromptContent>;
}

/** Acepción runtime `origin='capture'` de H-303 tal como la ve la ficha de captura. */
export interface CaptureCardSenseRecord {
	senseId: string;
	lemma: string;
	kind: 'word' | 'chunk';
	pos: string | null;
	definition: string;
}

export type {
	CaptureCardGap,
	CaptureCardLlmInput,
	CaptureCardNowYou,
	CaptureCardValidationResult,
	GeneratedCaptureCard,
	MinimalCaptureCardSeed,
	MinimalCardReason
} from '../modules/content/domain/capture-card';

/** Persistencia que implementa el módulo content (infrastructure/releases.ts). */
export interface ContentRepository {
	/** H-304 · acepciones runtime sin ficha de captura y learners con captura (scan/consentimiento). */
	listPendingCaptureCardSenses(): Promise<CaptureCardPendingSense[]>;
	/** H-305 · catálogo C-07 leído de BD (ordenado por seedOrder). */
	listC07Frames(): Promise<C07FrameRecord[]>;
	listC07Structures(): Promise<C07StructureRecord[]>;
	currentRelease(): Promise<ContentRelease | null>;
	getRelease(id: string): Promise<ContentRelease | null>;
	upsertRelease(release: ContentRelease): Promise<ContentRelease>;
	/** Conteos reales de las tablas de content para `summary` de la release. */
	countContentSummary(): Promise<ContentSummary>;
	listPhaveSenses(): Promise<PhaveSenseRecord[]>;
	/** H-614 · acepciones PHaVE con learnability, autor, fecha y motivo. */
	listPhaveLearnability(): Promise<PhaveLearnabilityRecord[]>;
	/** H-614 · etiqueta de una acepción (siembras futuras); null si no hay. */
	getSenseLearnability(senseId: string): Promise<Learnability | null>;
	/**
	 * H-614 · escribe learnability/author_kind/set_by/set_at/reason en content.
	 * `onlyIfSystemOrUnset` protege una etiqueta del curador (`admin`).
	 */
	setPhaveLearnability(input: {
		senseId: string;
		learnability: Learnability;
		authorKind: LearnabilityAuthorKind;
		authorId: string | null;
		reason: string;
		now: Date;
		onlyIfSystemOrUnset: boolean;
	}): Promise<{ updated: boolean }>;
	listEncounterCards(): Promise<EncounterCardRow[]>;
	/**
	 * H-304 · acepción runtime `origin='capture'` (no PHaVE, sin `source_list_id`)
	 * con su definición; null si no existe o no es capturable.
	 */
	getCaptureCardSense(senseId: string): Promise<CaptureCardSenseRecord | null>;
	/**
	 * H-304 · inserta la ficha generada compartida si no existe (`on conflict do
	 * nothing`); devuelve la fila y si la creó. Sin frase del libro.
	 */
	insertGeneratedCaptureCard(input: {
		senseId: string;
		card: GeneratedCaptureCard;
		contentVersion: string;
	}): Promise<{ row: EncounterCardRow; created: boolean }>;
	/** Marca `reported` (e imagen `reported`); `alreadyReported` = ya lo estaba. */
	reportEncounterCard(senseId: string): Promise<{ found: boolean; alreadyReported: boolean }>;
	/**
	 * H-207 bis · Guarda `image_key` y `image_status='generated'` solo si la
	 * ficha y la imagen no están `reported` y hay `image_alt`; devuelve si
	 * actualizó la fila. No toca `status` de la ficha ni revive `reported`.
	 */
	setEncounterImage(input: {
		senseId: string;
		imageKey: string;
	}): Promise<{ updated: boolean }>;
	/** H-210 · Fija `audio_key` si la ficha no está `reported`; `updated` = fila cambiada. */
	setEncounterAudio(input: { senseId: string; audioKey: string }): Promise<{ updated: boolean }>;

	/* H-301 · lectura privada: todas las consultas filtran por `learner_id`; los
	 * listados no seleccionan `passage`. */
	listReadingBooks(learnerId: string): Promise<ReadingBookRow[]>;
	listReadingChapters(learnerId: string): Promise<ReadingChapterSummaryRow[]>;
	getReadingBook(learnerId: string, bookId: string): Promise<ReadingBookRow | null>;
	listReadingChaptersForBook(
		learnerId: string,
		bookId: string
	): Promise<ReadingChapterSummaryRow[]>;
	/** Nota DEV 50 · una sola consulta con pasajes para `getBookParts` (sin N+1). */
	listReadingChapterDetailsForBook(
		learnerId: string,
		bookId: string
	): Promise<ReadingChapterDetailRow[]>;
	/**
	 * Nota DEV 50 · transacción atómica libro + todas las partes. Dentro de la
	 * transacción toma `pg_advisory_xact_lock` por aprendiz+fingerprint; si ya
	 * existe un libro del aprendiz con el mismo fingerprint canónico devuelve
	 * `{kind:'existing'}` sin insertar; si no, inserta libro y capítulos.
	 */
	createReadingBookWithParts(input: {
		id: string;
		learnerId: string;
		title: string;
		author: string | null;
		createdAt: Date;
		fingerprint: string;
		chapters: Array<{
			id: string;
			number: number;
			title: string | null;
			passage: string;
			createdAt: Date;
		}>;
	}): Promise<{
		kind: 'created' | 'existing';
		book: ReadingBookRow;
		chapters: ReadingChapterSummaryRow[];
	}>;
	createReadingBook(row: {
		id: string;
		learnerId: string;
		title: string;
		author: string | null;
		createdAt: Date;
	}): Promise<ReadingBookRow>;
	updateReadingBook(
		learnerId: string,
		bookId: string,
		input: { title: string; author: string | null }
	): Promise<ReadingBookRow | null>;
	createReadingChapter(input: {
		id: string;
		bookId: string;
		learnerId: string;
		number: number;
		title: string | null;
		passage: string;
		createdAt: Date;
	}): Promise<
		| { kind: 'created'; chapter: ReadingChapterSummaryRow }
		| { kind: 'duplicate' }
		| { kind: 'not_found' }
	>;
	getReadingChapter(learnerId: string, chapterId: string): Promise<ReadingChapterDetailRow | null>;
	/** H-808: artículo privado de práctica del dueño (solo content). */
	getPracticeArticle(learnerId: string, articleId: string): Promise<{ id: string; learnerId: string; title: string; sourceUrl: string | null; sections: Array<{ key: string; text: string }>; wordCount: number } | null>;
	updateReadingChapterPassage(
		learnerId: string,
		chapterId: string,
		passage: string
	): Promise<ReadingChapterDetailRow | null>;

	/* H-302 · capturas del lector (todas filtran por `learner_id` salvo
	 * `findCaptureById`, que solo usa el servicio para detectar conflictos sin
	 * revelar la fila ajena). */
	findCaptureById(captureId: string): Promise<CaptureRow | null>;
	getCapture(learnerId: string, captureId: string): Promise<CaptureRow | null>;
	listCaptures(
		learnerId: string,
		options?: { chapterId?: string; origin?: CaptureOrigin }
	): Promise<CaptureRow[]>;
	listChangedCaptures(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<CaptureRow[]>;
	insertCapture(row: {
		id: string;
		learnerId: string;
		/** Lector: capítulo; listening: null; reading_p8: null. */
		chapterId: string | null;
		/** H-808: artículo privado (solo reading_p8). */
		articleId?: string | null;
		origin: CaptureOrigin;
		selection: string;
		sentence: string | null;
		channel: CaptureChannel;
		lemma: string | null;
		zipf: number | null;
		gloss: string | null;
		/** Encargo tanda 2 · acepción PHaVE elegida en la glosa (si la hay). */
		senseId?: string | null;
		/** Puntos 51/55 · campos opcionales nuevos. */
		reviewChoice?: ReviewChoice | null;
		reviewReason?: ReviewReason | null;
		meaningStatus?: 'verified' | 'unverified' | 'reported';
		meaningCheckedAt?: Date | null;
		reportedAt?: Date | null;
		createdAt: Date;
		fieldVersions: FieldVersions;
		/** H-303: triage y propuesta calculados al crear (defaults: null/new). */
		triageSuggested?: CaptureTriage | null;
		triageRulesVersion?: string | null;
		triageReason?: string | null;
		proposedChunk?: string | null;
		status?: CaptureStatus;
	}): Promise<CaptureRow>;
	updateCaptureFields(
		learnerId: string,
		captureId: string,
		patch: CaptureEditableFields,
		fieldVersions: FieldVersions
	): Promise<CaptureRow | null>;
	/** H-303: actualiza estado de la captura (LWW + campos derivados del servidor). */
	updateCaptureState(
		learnerId: string,
		captureId: string,
		patch: CaptureStatePatch,
		fieldVersions?: FieldVersions
	): Promise<CaptureRow | null>;

	/* H-303 · núcleo/acepciones runtime y RN-14 (solo content). */
	listCaptureCoreEntries(): Promise<CaptureCoreEntry[]>;
	listSenseCandidates(lemma: string): Promise<CaptureSenseCandidate[]>;
	/**
	 * Crea o reutiliza `(lemma, kind)` y una acepción runtime con `definition`
	 * (sin ejemplo/frase; `origin='capture'` si crea el ítem; reutiliza si
	 * existe). Devuelve el `senseId` a usar.
	 */
	createRuntimeLexicalSense(input: {
		lemma: string;
		kind: 'word' | 'chunk';
		pos: string | null;
		definition: string;
	}): Promise<{ senseId: string }>;
	countHighValueCaptures(learnerId: string, chapterId: string): Promise<number>;
	countHighValueByChapter(learnerId: string, chapterIds: readonly string[]): Promise<Map<string, number>>;
	otherCapturesReferencingItem(
		learnerId: string,
		itemId: string,
		excludeCaptureId: string
	): Promise<boolean>;
}
