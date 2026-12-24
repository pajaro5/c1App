/**
 * Evaluador falso determinista de intentos pending (H-205 PR3; R1 con
 * `AI_MODE=fake`; el evaluador LLM real es R4, `docs/specs/llm.md`).
 *
 * Categorías (srs.md §4.4): `blocking_error` → `again`, `minor_error` →
 * `hard`, `correct` → `good`, `correct_with_variation` → `easy`.
 * Reglas deterministas sobre el texto de la respuesta (para que offline y
 * tests sean reproducibles; no usa claves del banco ni el contenido):
 * - `production` (producción abierta, p. ej. Write it from the definition):
 *   vacío → `blocking_error`; 1 palabra → `minor_error`; ≥2 palabras →
 *   `correct`.
 * - `free_production`: ≥3 palabras → `detected:true` + `correct` (transferencia);
 *   si no → `detected:false` + `blocking_error` (fallo productivo, sin
 *   transferir).
 *
 * El evaluador real (R4) sustituirá este adapter detrás del mismo puerto
 * `PendingEvaluator`; mientras `AI_MODE=real` no haya evaluador, `getSync()`
 * no cablea ninguno y los pending se conservan hasta evaluar.
 */
import type { PendingEvaluator } from '../../../ports/sync';

export const FAKE_EVALUATOR = 'fake';
export const FAKE_EVALUATOR_VERSION = 'eval-fake-v1';

function responseText(response: unknown): string {
	if (typeof response === 'string') return response.trim();
	if (response === null || response === undefined) return '';
	try {
		return JSON.stringify(response).trim();
	} catch {
		return '';
	}
}

export function createFakePendingEvaluator(): PendingEvaluator {
	return {
		async evaluate(input) {
			const text = responseText(input.response);
			const words = text.length === 0 ? [] : text.split(/\s+/).filter((w) => w.length > 0);
			if (input.family === 'free_production') {
				const detected = words.length >= 3;
				return {
					category: detected ? 'correct' : 'blocking_error',
					detected,
					evaluator: FAKE_EVALUATOR,
					version: FAKE_EVALUATOR_VERSION
				};
			}
			const category = words.length === 0 ? 'blocking_error' : words.length === 1 ? 'minor_error' : 'correct';
			return {
				category,
				evaluator: FAKE_EVALUATOR,
				version: FAKE_EVALUATOR_VERSION
			};
		}
	};
}
