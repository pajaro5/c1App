/**
 * Composition root de contenido para la app (rutas y composition roots de otros
 * módulos, p. ej. assessment en H-104/H-106). Los scripts y tests usan
 * `createContentFor` (infrastructure/composition). Análogo a `auth/identity.ts`.
 *
 * Ningún módulo importa `modules/content/infrastructure` (H-002): para obtener
 * releases o resolver acepciones PHaVE se usa `getContent()`.
 */
import 'dotenv/config';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './modules/content/infrastructure/schema';
import type { ContentDb } from './modules/content/infrastructure/db';
import type { ContentService } from './modules/content/application/content-service';
import { createContentFor } from './modules/content/infrastructure/composition';
import { createContentTriageAdapters } from './content-triage';
import { createRealChunkProposer } from './ai-chunk-proposer';

let pool: pg.Pool | null = null;
let database: ContentDb | null = null;
let service: ContentService | null = null;

/** Pool propio de content (se crea al primer uso; los builds no leen el entorno). */
function getContentDb(): ContentDb {
	if (!database) {
		const databaseUrl = process.env.DATABASE_URL?.trim();
		if (!databaseUrl) {
			throw new Error('DATABASE_URL no está definido. Copia .env.example a .env.');
		}
		pool = new pg.Pool({ connectionString: databaseUrl });
		database = drizzle(pool, { schema });
	}
	return database;
}

export function getContent(): ContentService {
	// H-303: en la app se inyectan guard llm_transfer, gateway content→learner y
	// C1+ (estimaciones); en scripts/tests, `createContentFor` usa no-op/fake.
	if (!service) {
		const adapters = createContentTriageAdapters();
		// H-410: ChunkProposer real solo con AI_MODE=real (DeepSeek); en fake
		// se mantiene el fake/noop determinista de content (H-303).
		const realChunk =
			process.env.AI_MODE?.trim() === 'real'
				? { chunkProposer: createRealChunkProposer() }
				: {};
		service = createContentFor(getContentDb(), { ...adapters, ...realChunk });
	}
	return service;
}

/** Cierra el pool (tests y apagado ordenado). */
export async function closeContent(): Promise<void> {
	const currentPool = pool;
	pool = null;
	database = null;
	service = null;
	if (currentPool) await currentPool.end();
}

export { createContentFor } from './modules/content/infrastructure/composition';
export type { ContentService } from './modules/content/application/content-service';
export type {
	ContentRelease,
	ContentReleaseInput,
	ContentSummary
} from './modules/content/domain/content-release';
export type {
	CaptureCardDirectory,
	CaptureCardLlmInput,
	CaptureCardLlmRequest,
	CaptureCardMinimalResult,
	CaptureCardNowYou,
	CaptureCardPendingSense,
	CaptureCardPromptContent,
	CaptureCardSaveResult,
	CaptureCardSenseRecord,
	CaptureCardView,
	CaptureChunkPromptContent,
	C07Catalog,
	C07DetectedFrame,
	C07Directory,
	C07FrameCatalogEntry,
	C07RecognitionItem,
	C07StructureCatalogEntry,
	ContentReleaseDirectory,
	CaptureCardGap,
	EvaluationAnchor,
	EvaluationCalibrationPack,
	EvaluationDirectory,
	EvaluationExternalReference,
	EvaluationGenrePack,
	EvaluationRenderedPrompt,
	EvaluationRenderPromptInput,
	SpeakingOutputData,
	SpeakingOutputDropped,
	SpeakingOutputValidation,
	SpeakingOutputValidationInput,
	SpeakingOutputValidationResult,
	SpeakingFeedbackCriterion,
	WritingFeedbackCriterionView,
	WritingFeedbackEvidence,
	WritingFeedbackImprovement,
	WritingFeedbackResult,
	WritingFeedbackSelfAssessment,
	WritingFeedbackStrength,
	C1StructureMatch,
	C1StructuresResult,
	UpgradeCatalog,
	UpgradeExampleOutput,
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
	UpgradeVerifyOutput,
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
	CreativeTaskValidationResult,
	WritingPlanDirectory,
	WritingPlanGenre,
	WritingPlanParagraph,
	WritingPlanRegister,
	WritingPlanTemplate,
	ChallengeAnchor,
	ChallengeCriterion,
	ChallengeMode,
	ChallengeOutputValidationInput,
	ChallengeOutputValidationResult,
	ChallengeRenderedPrompt,
	ChallengeRenderPromptInput,
	SentenceFeedbackDirectory,
	SentenceFeedbackFakeProfile,
	SentenceFeedbackOutput,
	SentenceFeedbackPromptContent,
	SentenceFeedbackRequestInput,
	SentenceFeedbackRequestResult,
	SentenceFeedbackValidationReason,
	SentenceFeedbackValidationResult,	LowConfidenceSource,
	WritingDroppedReport,
	WritingFeedbackVersions,
	WritingFeedbackView,
	WritingOutputData,
	WritingOutputValidation,
	WritingOutputValidationResult,
	WritingWhyBand,
	GeneratedCaptureCard,
	LegalPage,
	MinimalCaptureCard,
	MinimalCaptureCardSeed,
	PhaveSenseDirectory,
	PhaveSenseRef,
	PrivacyNotice,
	PrivacyNoticeLegalVersion,
	PrivacyNoticeSection,
	ResolvedPhaveSense
} from './ports/content';
