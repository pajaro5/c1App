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
