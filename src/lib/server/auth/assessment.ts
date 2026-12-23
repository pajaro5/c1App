/**
 * Composition root de assessment para la app (rutas /app, /app/placement/vocab
 * y /api/v1/placement/session).
 *
 * H-002: las rutas no importan infrastructure; este archivo (capa auth, como
 * `auth/identity.ts`) cablea el módulo assessment con:
 * - Drizzle sobre el pool de la app (`$lib/server/db/client`).
 * - YAML de content/placement leídos en runtime (decisión del lead).
 * - Las APIs de application de content (`getContent().releases/phave`) y
 *   learner (`getLearner().getPlacementProfileStatus/seedRecognizedFromPlacement`),
 *   sin importar sus schemas ni consultar sus tablas.
 *
 * Los tests y scripts usan `createAssessmentFor` (infrastructure/composition).
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { pool } from '$lib/server/db/client';
import { getContent } from '$lib/server/content';
import { getLearner } from '$lib/server/learner';
import * as schema from '$lib/server/modules/assessment/infrastructure/schema';
import { createAssessmentFor } from '$lib/server/modules/assessment/infrastructure/composition';
import { createYamlPlacementContentGateway } from '$lib/server/modules/assessment/infrastructure/placement-content-loader';
import {
	createContentDirectoryAdapter,
	createLearnerGateway
} from '$lib/server/modules/assessment/infrastructure/adapters';
import type { AssessmentService } from '$lib/server/modules/assessment/application/service';

let service: AssessmentService | null = null;

export function getAssessment(): AssessmentService {
	if (!service) {
		service = createAssessmentFor({
			db: drizzle(pool, { schema }),
			content: createYamlPlacementContentGateway(),
			contentDirectory: createContentDirectoryAdapter(getContent()),
			learner: createLearnerGateway(getLearner()),
			// Solo mensajes genéricos: nunca contenido de ítems ni datos personales.
			log: (message) => console.error(message)
		});
	}
	return service;
}

/** Reinicia la instancia cacheada (tests que inyectan otra base no la usan). */
export function resetAssessment(): void {
	service = null;
}

export type { AssessmentService } from '$lib/server/modules/assessment/application/service';
export type {
	PlacementState,
	PlacementNextStep,
	PlacementBlockState,
	StoredPlacementResult
} from '$lib/server/modules/assessment/domain/placement';
