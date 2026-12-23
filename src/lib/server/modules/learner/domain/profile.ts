/**
 * Perfil y metas del aprendiz (H-105, CU-02b/CU-03, RN-48).
 *
 * Intereses: el doc de producto pide "intereses para el input / selección de
 * textos" pero no fija vocabulario; para R1 se usa esta lista cerrada de 10
 * temas (decisión documentada en el informe de H-105), validada siempre en
 * servidor. `horizon_months` por defecto 12 (configurable, RN-48); si el
 * aprendiz no tiene fecha de examen, el horizonte del plan es hoy + N meses.
 * Los minutos diarios van de 5 a 60 (error "Choose between 5 and 60 minutes a
 * day").
 */
import { isValidTimezone } from './dates';

export const LEARNER_INTERESTS = [
	{ value: 'work', label: 'Work and careers' },
	{ value: 'travel', label: 'Travel and places' },
	{ value: 'science', label: 'Science and technology' },
	{ value: 'environment', label: 'Environment and nature' },
	{ value: 'health', label: 'Health and wellbeing' },
	{ value: 'education', label: 'Education and study' },
	{ value: 'culture', label: 'Arts, film and music' },
	{ value: 'literature', label: 'Books and reading' },
	{ value: 'society', label: 'Society and current issues' },
	{ value: 'sport', label: 'Sport and leisure' }
] as const;

export type LearnerInterest = (typeof LEARNER_INTERESTS)[number]['value'];

export const INTEREST_VALUES: readonly LearnerInterest[] = LEARNER_INTERESTS.map(
	(interest) => interest.value
);

export const DEFAULT_TIMEZONE = 'America/Bogota';
export const DEFAULT_SESSION_TARGET_MINUTES = 18;
export const MIN_SESSION_MINUTES = 5;
export const MAX_SESSION_MINUTES = 60;
export const DEFAULT_NEW_ITEMS_PER_DAY = 10;
export const DEFAULT_CORE_PACE_PER_DAY = 4;
export const DEFAULT_SPEECH_LOCALE = 'en-US' as const;
export const SPEECH_LOCALES = ['en-US', 'en-GB'] as const;
export type SpeechLocale = (typeof SPEECH_LOCALES)[number];
export const DEFAULT_SESSIONS_PER_WEEK = 6;
export const DEFAULT_SESSION_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6];
export const DEFAULT_HORIZON_MONTHS = 12;

export function isLearnerInterest(value: unknown): value is LearnerInterest {
	return typeof value === 'string' && (INTEREST_VALUES as readonly string[]).includes(value);
}

export function isValidSpeechLocale(value: unknown): value is SpeechLocale {
	return typeof value === 'string' && (SPEECH_LOCALES as readonly string[]).includes(value);
}

export function isValidSessionTargetMinutes(value: unknown): boolean {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= MIN_SESSION_MINUTES &&
		value <= MAX_SESSION_MINUTES
	);
}

/** Valida y deduplica intereses; devuelve null si alguno no está en la lista cerrada. */
export function normalizeInterests(values: readonly string[]): LearnerInterest[] | null {
	const result: LearnerInterest[] = [];
	for (const value of values) {
		if (!isLearnerInterest(value)) return null;
		if (!result.includes(value)) result.push(value);
	}
	return result;
}

export function isValidTimeZone(value: string): boolean {
	return isValidTimezone(value);
}
