/**
 * Composition root del módulo content para scripts y tests: construye el
 * servicio de aplicación sobre Drizzle. La app usa `$lib/server/content`.
 */
import type { ContentService, ContentReleaseRef } from '../application/content-service';
import { createContentService } from '../application/content-service';
import type {
	CaptureLearnerGateway,
	CaptureLevelGateway,
	ChunkProposer,
	LlmTransferConsent
} from '../../../ports/content';
import type { ContentDb } from './db';
import { createCaptureCardContentSource } from './capture-card-content';
import { createC1StructureSource } from './c1-structure-content';
import { createWritingPlanContentSource } from './writing-plan-content';
import { createCreativeContentSource } from './creative-content';
import { createUpgradeContentSource } from './upgrade-content';
import { createChallengeContentSource } from './challenge-content';
import { createComprehensionContentSource } from './comprehension-content';
import { createSentenceFeedbackContentSource } from './sentence-feedback-content';
import { createMeaningCheckContentSource } from './meaning-check-content';
import { createListeningReflectionContentSource } from './listening-reflection-content';
import { createSpeakingPracticeContentSource } from './speaking-practice-content';
import { createEvaluationSource } from './evaluation-content';
import { createLegalDocumentSource } from './legal';
import { createNotificationTemplateSource } from './notification-templates';
import { createPracticeCardSource } from './practice-cards';
import { createReferenceSource } from './reference-source';
import { createDrizzleContentRepository } from './releases';
import { resolveContentReleaseRef } from './release-ref';

export interface CreateContentOptions {
	/** Release por defecto si `ensure()` se llama sin argumentos. */
	releaseRef?: ContentReleaseRef;
	clock?: { now(): Date };
	/** Directorio de fichas C-08 (por defecto `content/phave/encounters`). */
	encountersDir?: string;
	/** YAML de contextos con hueco (por defecto `content/practice/phave-practice.yaml`). */
	practiceFile?: string;
	/** Directorio de plantillas de aviso (por defecto `content/notifications`). */
	notificationsDir?: string;
	/** Directorio de textos legales (por defecto `content/legal`, H-306). */
	legalDir?: string;
	/** Directorio de datos C-11 (por defecto `content/reference`, H-302). */
	referenceDir?: string;
	/** Directorio raíz de content/ para marcos C-07 (por defecto `content`). */
	readerContentDir?: string;
	/** H-410: directorio raíz de content/ para C-04/rúbricas/prompts/schema (por defecto `content`). */
	evaluationContentDir?: string;
	/** H-303: puerto de propuesta de chunk (tests/H-410; si falta, fake/no-op). */
	chunkProposer?: ChunkProposer;
	/** H-303: `fake` con AI_MODE=fake; `noop` si no (default según entorno). */
	chunkProposerMode?: 'fake' | 'noop';
	/** H-303: guard llm_transfer (app root lo inyecta; tests pueden simularlo). */
	llmConsent?: LlmTransferConsent;
	/** H-303: gateway content→learner (app root; tests inyectan fake). */
	captureLearner?: CaptureLearnerGateway;
	/** H-303: C1+ (app root desde estimaciones; tests inyectan). */
	captureLevel?: CaptureLevelGateway;
}

const NOOP_CAPTURE_LEARNER: CaptureLearnerGateway = {
	async applyCaptureTriage() {
		return {
			learnerItemId: null,
			senseId: null,
			created: false,
			contextAdded: false,
			removedItem: false,
			removedContext: false
		};
	},
	async applyCaptureReview() {
		return {
			learnerItemId: null,
			senseId: null,
			created: false,
			contextAdded: false,
			retiredItemId: null,
			shared: false,
			reset: false
		};
	},
	async changeCaptureMeaning() {
		return {
			learnerItemId: null,
			senseId: null,
			created: false,
			reset: false,
			retiredItemId: null,
			shared: false,
			contextMoved: false
		};
	}
};

const NO_CONSENT: LlmTransferConsent = { hasConsent: async () => false };
const NO_LEVEL: CaptureLevelGateway = { isC1Plus: async () => false };

export function createContentFor(db: ContentDb, options: CreateContentOptions = {}): ContentService {
	return createContentService({
		repository: createDrizzleContentRepository(db),
		cardSource: createPracticeCardSource({
			encountersDir: options.encountersDir,
			practiceFile: options.practiceFile
		}),
		notificationSource: createNotificationTemplateSource({
			notificationsDir: options.notificationsDir
		}),
		legalSource: createLegalDocumentSource({ legalDir: options.legalDir }),
		referenceSource: createReferenceSource({
			referenceDir: options.referenceDir,
			contentDir: options.readerContentDir
		}),
		c1Structures: createC1StructureSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		writingPlanSource: createWritingPlanContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		creativeSource: createCreativeContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		upgradeSource: createUpgradeContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		challengeSource: createChallengeContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		comprehensionSource: createComprehensionContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		sentenceFeedbackSource: createSentenceFeedbackContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		meaningCheckSource: createMeaningCheckContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		listeningReflectionSource: createListeningReflectionContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		speakingPracticeSource: createSpeakingPracticeContentSource({
			contentDir: options.readerContentDir ?? options.evaluationContentDir
		}),
		evaluationSource: createEvaluationSource({ contentDir: options.evaluationContentDir }),

		captureCardSource: createCaptureCardContentSource({ contentDir: options.evaluationContentDir }),
		chunkProposerMode:
			options.chunkProposerMode ?? (process.env.AI_MODE === 'fake' ? 'fake' : 'noop'),
		...(options.chunkProposer ? { chunkProposer: options.chunkProposer } : {}),
		llmConsent: options.llmConsent ?? NO_CONSENT,
		captureLearner: options.captureLearner ?? NOOP_CAPTURE_LEARNER,
		captureLevel: options.captureLevel ?? NO_LEVEL,
		releaseRef: options.releaseRef ?? resolveContentReleaseRef(),
		clock: options.clock ?? { now: () => new Date() }
	});
}
