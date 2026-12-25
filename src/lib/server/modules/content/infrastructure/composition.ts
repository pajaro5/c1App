/**
 * Composition root del módulo content para scripts y tests: construye el
 * servicio de aplicación sobre Drizzle. La app usa `$lib/server/content`.
 */
import type { ContentService, ContentReleaseRef } from '../application/content-service';
import { createContentService } from '../application/content-service';
import type { ContentDb } from './db';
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
}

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
		releaseRef: options.releaseRef ?? resolveContentReleaseRef(),
		clock: options.clock ?? { now: () => new Date() }
	});
}
