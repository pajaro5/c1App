import en from './en.json';

/**
 * Todas las cadenas visibles de la interfaz viven en `en.json`
 * (docs/ux/estados-y-copy.md §4, regla 5). La interfaz está en inglés (D4).
 */
export const copy = en;

/** Sustituye `{clave}` por su valor. Sin dependencias ni HTML. */
export function formatMessage(
  template: string,
  values: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}

/**
 * Códigos de error estables que el servidor devuelve en `data.error` o
 * `form.error`. La UI traduce el código a texto; nunca muestra un código
 * técnico ni un mensaje del servidor en otro idioma.
 */
export type AuthErrorCode =
  | 'expired'
  | 'invalid_code'
  | 'code_expired'
  | 'rate_limited'
  | 'google_no_invite'
  | 'invalid_email'
  | 'unknown';

/** Códigos de aviso (no error) que el servidor puede devolver en `data.notice`. */
export type AuthNoticeCode = 'session_expired';

/** Texto del error de código según los intentos que quedan (RN-57: 5 intentos). */
export function invalidCodeText(attemptsLeft?: number): string {
  if (attemptsLeft === undefined || Number.isNaN(attemptsLeft)) {
    return copy.auth.errors.invalidCodeUnknown;
  }
  if (attemptsLeft <= 0) {
    return copy.auth.errors.codeExpired;
  }
  if (attemptsLeft === 1) {
    return copy.auth.errors.invalidCodeOne;
  }
  return formatMessage(copy.auth.errors.invalidCode, { count: attemptsLeft });
}

/** Códigos estables de los errores de perfil/metas (H-105, CU-03). */
export type PlacementErrorCode =
  | 'minutes_out_of_range'
  | 'missing_assessment'
  | 'invalid_exam_date'
  | 'exam_date_in_past'
  | 'invalid_interests'
  | 'unknown';

/** Traduce un código de error de perfil/metas al texto en inglés de la UI. */
export function placementErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'minutes_out_of_range':
      return copy.placement.errors.minutes;
    case 'missing_assessment':
      return copy.placement.errors.missingAssessment;
    case 'invalid_exam_date':
      return copy.placement.errors.examDate;
    case 'exam_date_in_past':
      return copy.placement.errors.examDatePast;
    case 'invalid_interests':
      return copy.placement.errors.interests;
    default:
      return copy.placement.errors.generic;
  }
}

/** Errores estables de la prueba de vocabulario/PHaVE (H-106). */
export type VocabErrorCode = 'invalid_answer' | 'stale_item' | 'unknown';

/** Traduce un código de error de la prueba de vocabulario/PHaVE. */
export function vocabErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'invalid_answer':
      return copy.placement.errors.answer;
    case 'stale_item':
      return copy.placement.errors.stale;
    default:
      return copy.placement.errors.generic;
  }
}

/** Errores estables de la etapa 1 de UoE y Reading (H-107). */
export type Stage1ErrorCode = 'invalid_answer' | 'stale_item' | 'unknown';

/** Traduce un código de error de la etapa 1 al texto en inglés de la UI. */
export function stage1ErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'invalid_answer':
      return copy.placement.stage1.errors.invalid;
    case 'stale_item':
      return copy.placement.stage1.errors.stale;
    default:
      return copy.placement.stage1.errors.generic;
  }
}

/** Errores estables de las tareas guiadas de Today (H-108). */
export type TodayErrorCode =
  | 'reflection_required'
  | 'reflection_too_long'
  | 'invalid_task'
  | 'unknown';

/** Traduce un código de error de Today al texto en inglés de la UI. */
export function todayErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'reflection_required':
      return copy.today.errors.reflectionRequired;
    case 'reflection_too_long':
      return copy.today.errors.reflectionTooLong;
    case 'invalid_task':
      return copy.today.errors.invalidTask;
    default:
      return copy.today.errors.generic;
  }
}

/** Errores estables de las actividades de práctica (H-203). */
export type PracticeErrorCode = 'invalid_answer' | 'stale_item' | 'unknown';

/** Traduce un código de error de una actividad de práctica al texto en inglés. */
export function practiceErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'invalid_answer':
      return copy.practice.errors.invalid;
    case 'stale_item':
      return copy.practice.errors.stale;
    default:
      return copy.practice.errors.generic;
  }
}

/** Errores estables del cierre de sesión (H-204). */
export type CloseErrorCode = 'chunk_required' | 'invalid_chunk' | 'unknown';

/** Traduce un código de error del cierre de sesión al texto en inglés. */
export function closeErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'chunk_required':
      return copy.practice.close.errors.chunkRequired;
    case 'invalid_chunk':
      return copy.practice.close.errors.invalidChunk;
    default:
      return copy.practice.close.errors.generic;
  }
}

/** Errores estables del reset de progreso de prueba (#190). */
export type ResetErrorCode =
  | 'forbidden'
  | 'disabled'
  | 'flag_disabled'
  | 'reset_disabled'
  | 'unknown';

/** Traduce un código de error del reset de progreso al texto en inglés de la UI. */
export function resetErrorText(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'forbidden':
    case 'disabled':
    case 'flag_disabled':
    case 'reset_disabled':
      return copy.account.reset.errors.unavailable;
    default:
      return copy.account.reset.errors.generic;
  }
}

/**
 * Temas de interés (H-105, opcionales). El servidor manda su propia lista en
 * `interestsOptions`; esta es la de respaldo, con los mismos values.
 */
export const INTEREST_OPTIONS: { value: string; label: string }[] = Object.entries(
  copy.placement.profile.interests.options
).map(([value, label]) => ({ value, label }));

/** Traduce un código de error de autenticación al texto en inglés de la UI. */
export function authErrorText(
  code: string | null | undefined,
  options: { attemptsLeft?: number } = {}
): string | undefined {
  if (!code) return undefined;
  switch (code) {
    case 'expired':
      return copy.auth.errors.expired;
    case 'invalid_email':
      return copy.auth.errors.invalidEmail;
    case 'rate_limited':
      return copy.auth.errors.rateLimited;
    case 'google_no_invite':
      return copy.auth.errors.googleNoInvite;
    case 'invalid_code':
      return invalidCodeText(options.attemptsLeft);
    case 'code_expired':
      return copy.auth.errors.codeExpired;
    default:
      return copy.auth.errors.generic;
  }
}
