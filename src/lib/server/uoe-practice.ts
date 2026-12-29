/**
 * H-702 · Composition root de la práctica de Use of English Parts 2–4.
 *
 * Carga C-05/C-06 del disco y usa `getLearner()` para leer/registrar intentos
 * (Attempts sin FSRS/ReviewLog; el módulo exam-practice nunca toca tablas).
 * Part 1 no está en C-05: no se ofrece.
 */
import { getLearner } from './learner';
import { createUoePracticeService, type UoePracticeService } from './modules/exam-practice/application/service';
import { loadUoeBank } from './modules/exam-practice/infrastructure/content-loader';

let service: UoePracticeService | null = null;
let cachedBank: ReturnType<typeof loadUoeBank> | null = null;

export function getUoePractice(): UoePracticeService {
	if (!service) {
		cachedBank = loadUoeBank();
		service = createUoePracticeService({
			bank: cachedBank,
			learner: {
				listAttempts: async (learnerId, filter) => getLearner().listAttempts(learnerId, filter),
				recordUoePracticeAttempt: async (learnerId, input) =>
					getLearner().recordUoePracticeAttempt(learnerId, input)
			}
		});
	}
	return service;
}

/** Solo para composición/tests manuales; no llamar desde rutas. */
export function resetUoePractice(): void {
	service = null;
	cachedBank = null;
}

export type { UoePracticeService, UoePracticeLoad, UoeSubmitFeedback } from './modules/exam-practice/application/service';
export { isUoePart } from './modules/exam-practice/domain/uoe';
export type { UoeMode, UoePart } from './modules/exam-practice/domain/uoe';
