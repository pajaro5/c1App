/**
 * H-302 · adaptador de capturas de content para sync (`getContent().captures`).
 *
 * `src/lib/server/sync.ts` es composition root (puede importar content), pero
 * el módulo sync no: habla con `SyncCaptureGateway` (puertos). Este adaptador
 * resuelve `getContent().captures` de forma estructural para que:
 * - hasta que content-dev entregue la migración `0013_captures` + el servicio,
 *   el sync siga compilando y `capture.*` se rechace `unsupported_type`
 *   (gateway `null`);
 * - en cuanto `getContent().captures` exista con el contrato acordado
 *   (`applyCaptureCreated`/`applyCaptureUpdated`/`listChangedCaptures`),
 *   `getSync()` las use sin más cambios.
 *
 * No toca tablas de content: solo llama a su API de aplicación.
 */
import { getContent } from './content';
import type { SyncCaptureGateway } from './ports/sync';
import { recordNotebookReadingVerified } from './notebook';

/**
 * Devuelve el gateway de capturas de content o `null` si content aún no expone
 * `captures` (feature no cableada → sync rechaza `capture.*` como
 * `unsupported_type`). Las firmas son las pactadas con content-dev (H-302):
 * `applyCaptureCreated(learnerId, input)`, `applyCaptureUpdated(learnerId,
 * input)` y `listChangedCaptures(learnerId, {cursor, limit})`.
 */
export function getContentCaptureGateway(): SyncCaptureGateway | null {
	let captures: Partial<SyncCaptureGateway> | undefined;
	try {
		const content = getContent() as unknown as {
			captures?: Partial<SyncCaptureGateway>;
		};
		captures = content.captures;
	} catch {
		// Content no disponible (p. ej. build sin DATABASE_URL): capacidad ausente.
		return null;
	}
	if (
		!captures ||
		typeof captures.applyCaptureCreated !== 'function' ||
		typeof captures.applyCaptureUpdated !== 'function' ||
		typeof captures.listChangedCaptures !== 'function'
	) {
		return null;
	}
	const gateway = captures as SyncCaptureGateway;
	return {
		// H-811 · hook fail-open: tras persistir una captura, proyecta las
		// verificadas (significado verificado + glosa) a la Libreta; si falla,
		// sync sigue y el backfill recupera.
		applyCaptureCreated: async (learnerId, input) => {
			const result = await gateway.applyCaptureCreated(learnerId, input);
			await recordNotebookReadingVerified(learnerId).catch(() => undefined);
			return result;
		},
		applyCaptureUpdated: async (learnerId, input) => {
			const result = await gateway.applyCaptureUpdated(learnerId, input);
			await recordNotebookReadingVerified(learnerId).catch(() => undefined);
			return result;
		},
		listChangedCaptures: (learnerId, options) => gateway.listChangedCaptures(learnerId, options)
	};
}
