/**
 * Vectores de prueba de H-201 (srs.md §7): secuencias de intentos con el
 * resultado esperado (estado, `advance_days`, rachas, nota de `map-v1` y
 * efecto en tarjetas). Fechas locales fijas; sin ítems ni claves.
 *
 * Los consumen los tests de dominio de `tests/integration/learner/attempts.test.ts`
 * y pueden reutilizarse desde fuera (QA/otro cliente) para comprobar que la
 * misma secuencia da el mismo resultado con fuzz desactivado.
 */
import type { AttemptFacts } from '../mapping';

export type VectorFamily = 'recognition' | 'cued_recall' | 'production' | 'free_production';
export type VectorGrade = 'again' | 'hard' | 'good' | 'easy';
export type VectorState =
	| 'captured'
	| 'noticed'
	| 'recognized'
	| 'produced_cued'
	| 'produced_free'
	| 'transferred';

export interface AttemptVectorStep {
	label: string;
	family: VectorFamily;
	localDay: string;
	facts: AttemptFacts;
	expected: {
		grade: VectorGrade;
		masteryState: VectorState;
		advanceDays: string[];
		consecutiveAgain: { receptive: number; productive: number };
		stateChanged: boolean;
		createProductiveCard: boolean;
		clearProductiveCard: boolean;
	};
}

export interface AttemptVector {
	name: string;
	initial: {
		masteryState: VectorState;
		advanceDays: string[];
		consecutiveAgain: { receptive: number; productive: number };
	};
	steps: AttemptVectorStep[];
}

export const ATTEMPT_VECTORS: AttemptVector[] = [
	{
		name: 'RN-61: dos éxitos en días distintos (mismo día local no suma) → recognized + productiva nueva',
		initial: {
			masteryState: 'noticed',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'lunes 08:00 recognition good',
				family: 'recognition',
				localDay: '2026-12-21',
				facts: { correct: true, latencyMs: 5_000 },
				expected: {
					grade: 'good',
					masteryState: 'noticed',
					advanceDays: ['2026-12-21'],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'lunes 21:00 (mismo día local, otro UTC)',
				family: 'recognition',
				localDay: '2026-12-21',
				facts: { correct: true, latencyMs: 5_000 },
				expected: {
					grade: 'good',
					masteryState: 'noticed',
					advanceDays: ['2026-12-21'],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'martes recognition good → recognized',
				family: 'recognition',
				localDay: '2026-12-22',
				facts: { correct: true, latencyMs: 5_000 },
				expected: {
					grade: 'good',
					masteryState: 'recognized',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: true,
					clearProductiveCard: false
				}
			}
		]
	},
	{
		name: 'RN-04: recognition en recognized no pasa de recognized ni toca la productiva',
		initial: {
			masteryState: 'recognized',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			['2026-12-21', 'good'],
			['2026-12-22', 'good'],
			['2026-12-23', 'good']
		].map(([localDay, grade]) => ({
			label: `recognition good ${localDay}`,
			family: 'recognition' as const,
			localDay,
			facts: { correct: true, latencyMs: 5_000 },
			expected: {
				grade: grade as VectorGrade,
				masteryState: 'recognized',
				advanceDays: [],
				consecutiveAgain: { receptive: 0, productive: 0 },
				stateChanged: false,
				createProductiveCard: false,
				clearProductiveCard: false
			}
		}))
	},
	{
		name: 'Hard no suma ni reinicia el avance (cued_recall)',
		initial: {
			masteryState: 'recognized',
			advanceDays: ['2026-12-21'],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'cued_recall hard (2.º intento) al día siguiente',
				family: 'cued_recall',
				localDay: '2026-12-22',
				facts: { correct: true, secondAttempt: true },
				expected: {
					grade: 'hard',
					masteryState: 'recognized',
					advanceDays: ['2026-12-21'],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'cued_recall good el mismo día del hard: añade su día local y completa los 2 días → produced_cued',
				family: 'cued_recall',
				localDay: '2026-12-22',
				facts: { correct: true, latencyMs: 4_000 },
				expected: {
					grade: 'good',
					masteryState: 'produced_cued',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			}
		]
	},
	{
		name: 'RN-62: produced_free + dos again productivos seguidos baja a produced_cued (un nivel) y vacía avance',
		initial: {
			masteryState: 'produced_free',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'primer again: no baja, racha productiva 1',
				family: 'production',
				localDay: '2026-12-21',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'produced_free',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 1 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'segundo again: baja exactamente un nivel y consume la racha',
				family: 'production',
				localDay: '2026-12-22',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'produced_cued',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			}
		]
	},
	{
		name: 'Un solo fallo no baja: produced_cued + again y luego good sigue en produced_cued',
		initial: {
			masteryState: 'produced_cued',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'again en production (familia que avanza): racha 1 y avance vacío',
				family: 'production',
				localDay: '2026-12-21',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'produced_cued',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 1 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'good al día siguiente: limpia la racha y suma un día de avance',
				family: 'production',
				localDay: '2026-12-22',
				facts: { correct: true, latencyMs: 12_000 },
				expected: {
					grade: 'good',
					masteryState: 'produced_cued',
					advanceDays: ['2026-12-22'],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			}
		]
	},
	{
		name: 'RN-63: transferred no es terminal; dos again productivos lo devuelven a produced_free',
		initial: {
			masteryState: 'transferred',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'primer again en production',
				family: 'production',
				localDay: '2026-12-21',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'transferred',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 1 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'segundo again: transferred → produced_free',
				family: 'production',
				localDay: '2026-12-22',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'produced_free',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			}
		]
	},
	{
		name: 'Detección no pedida: produced_free → transferred (revisión productiva good)',
		initial: {
			masteryState: 'produced_free',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 1 }
		},
		steps: [
			{
				label: 'free_production detected=true',
				family: 'free_production',
				localDay: '2026-12-21',
				facts: { correct: true, detected: true },
				expected: {
					grade: 'good',
					masteryState: 'transferred',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			}
		]
	},
	{
		name: 'Reconocimiento repetido en recognized baja a noticed y retira la productiva (2 again receptivos)',
		initial: {
			masteryState: 'recognized',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'primer again receptivo: racha 1, sigue recognized',
				family: 'recognition',
				localDay: '2026-12-21',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'recognized',
					advanceDays: [],
					consecutiveAgain: { receptive: 1, productive: 0 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'segundo again receptivo: recognized → noticed',
				family: 'recognition',
				localDay: '2026-12-22',
				facts: { correct: false },
				expected: {
					grade: 'again',
					masteryState: 'noticed',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: false,
					clearProductiveCard: true
				}
			}
		]
	},
	{
		name: 'Producción: good dos días distintos → produced_free; easy rápido no salta de noticed',
		initial: {
			masteryState: 'produced_cued',
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 }
		},
		steps: [
			{
				label: 'producción easy rápido (3 s): suma el día',
				family: 'production',
				localDay: '2026-12-21',
				facts: { correct: true, latencyMs: 3_000 },
				expected: {
					grade: 'easy',
					masteryState: 'produced_cued',
					advanceDays: ['2026-12-21'],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: false,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			},
			{
				label: 'producción good lenta (12 s) al día siguiente → produced_free',
				family: 'production',
				localDay: '2026-12-22',
				facts: { correct: true, latencyMs: 12_000 },
				expected: {
					grade: 'good',
					masteryState: 'produced_free',
					advanceDays: [],
					consecutiveAgain: { receptive: 0, productive: 0 },
					stateChanged: true,
					createProductiveCard: false,
					clearProductiveCard: false
				}
			}
		]
	}
];
