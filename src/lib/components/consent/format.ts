/**
 * Fecha corta en inglés para consentimientos (p. ej. "24 Dec 2026").
 * Se muestra en la zona del navegador; los datos guardados siguen en ISO.
 */
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});

export function formatConsentDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return DATE_FORMAT.format(date);
}
