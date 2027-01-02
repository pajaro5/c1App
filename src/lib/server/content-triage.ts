/**
 * H-303 · Adaptadores de composición (app root) para content:
 * - `llmConsent`: guard `llm_transfer` de auth (`getLlmTransferGuard`); sin
 *   consentimiento no se llama al `ChunkProposer` ni se propone chunk.
 * - `captureLearner`: gateway content→learner (`getLearner().applyCaptureTriage`);
 *   llamada de aplicación idempotente, sin outbox; learner es el único que
 *   escribe `learner_items`/`contexts`.
 * - `captureLevel`: C1+ para la regla 4 a partir de `getPlanning()` /
 *   `getEstimatesForSync` (Reading media ≥180; si no hay Reading, media global
 *   de las destrezas con estimación ≥180; sin estimaciones → false).
 *
 * Los módulos content/learner/planning no se importan entre sí: este archivo
 * vive en el composition root de la app (patrón `content-captures.ts`). El
 * import de `consents` es diferido para no cerrar un ciclo content↔consents.
 */
import type {
	CaptureLearnerGateway,
	CaptureLevelGateway,
	LlmTransferConsent
} from './ports/content';
// H-410: learner/planning (con contenido YAML `?raw`) se importan de forma
// diferida para que `scripts/calibrate.ts` (tsx) pueda cargar content sin
// arrastrar el grafo de Vite; en la app el import diferido es equivalente.

export interface ContentTriageAdapters {
	llmConsent: LlmTransferConsent;
	captureLearner: CaptureLearnerGateway;
	captureLevel: CaptureLevelGateway;
}

const ESTIMATE_SKILLS = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const;

/** Regla 4 (H-303): Reading media ≥180; si no hay Reading, global (media) ≥180. */
export function isC1PlusFromEstimates(
	estimates: Record<string, { mean?: number } | undefined> | null
): boolean {
	if (!estimates) return false;
	const reading = estimates.reading;
	if (reading && typeof reading.mean === 'number' && Number.isFinite(reading.mean)) {
		return reading.mean >= 180;
	}
	const means = ESTIMATE_SKILLS.map((skill) => estimates[skill]?.mean).filter(
		(value): value is number => typeof value === 'number' && Number.isFinite(value)
	);
	if (means.length === 0) return false;
	const average = means.reduce((sum, value) => sum + value, 0) / means.length;
	return average >= 180;
}

export function createContentTriageAdapters(): ContentTriageAdapters {
	return {
		llmConsent: {
			hasConsent: async (learnerId) => {
				const { getLlmTransferGuard } = await import('./consents');
				return getLlmTransferGuard().hasConsent(learnerId);
			}
		},
		captureLearner: {
			applyCaptureTriage: async (learnerId, input) => {
				// `applyCaptureTriage` la expone learner (H-303, auth); se accede de
				// forma estructural para que content compile mientras se integra.
				const { getLearner } = await import('./learner');
				const learner = getLearner() as unknown as {
					applyCaptureTriage?: CaptureLearnerGateway['applyCaptureTriage'];
				};
				if (typeof learner.applyCaptureTriage !== 'function') {
					throw new Error('H-303 · learner.applyCaptureTriage no está disponible');
				}
				return learner.applyCaptureTriage(learnerId, input);
			},
			applyCaptureReview: async (learnerId, input) => {
				const { getLearner } = await import('./learner');
				const learner = getLearner() as unknown as {
					applyCaptureReview?: CaptureLearnerGateway['applyCaptureReview'];
				};
				if (typeof learner.applyCaptureReview !== 'function') {
					throw new Error('Punto 55 · learner.applyCaptureReview no está disponible');
				}
				return learner.applyCaptureReview(learnerId, input);
			},
			changeCaptureMeaning: async (learnerId, input) => {
				const { getLearner } = await import('./learner');
				const learner = getLearner() as unknown as {
					changeCaptureMeaning?: CaptureLearnerGateway['changeCaptureMeaning'];
				};
				if (typeof learner.changeCaptureMeaning !== 'function') {
					throw new Error('Punto 51 · learner.changeCaptureMeaning no está disponible');
				}
				return learner.changeCaptureMeaning(learnerId, input);
			}
		},
		captureLevel: {
			isC1Plus: async (learnerId) => {
				const { getPlanning } = await import('./planning');
				const estimates = await getPlanning().getEstimatesForSync(learnerId);
				return isC1PlusFromEstimates(estimates);
			}
		}
	};
}
