/**
 * Composition root del módulo content para scripts y tests: construye el
 * servicio de aplicación sobre Drizzle. La app usa `$lib/server/content`.
 */
import type { ContentService, ContentReleaseRef } from '../application/content-service';
import { createContentService } from '../application/content-service';
import type { ContentDb } from './db';
import { createDrizzleContentRepository } from './releases';
import { resolveContentReleaseRef } from './release-ref';

export interface CreateContentOptions {
	/** Release por defecto si `ensure()` se llama sin argumentos. */
	releaseRef?: ContentReleaseRef;
	clock?: { now(): Date };
}

export function createContentFor(db: ContentDb, options: CreateContentOptions = {}): ContentService {
	return createContentService({
		repository: createDrizzleContentRepository(db),
		releaseRef: options.releaseRef ?? resolveContentReleaseRef(),
		clock: options.clock ?? { now: () => new Date() }
	});
}
