/**
 * H-410 · Minimización de texto del aprendiz antes del LLM (llm.md §3).
 *
 * El gateway reemplaza cualquier correo o teléfono que aparezca en el texto
 * del estudiante por `[redacted]`. Nada más se añade: no se envían nombre,
 * correo, id de cuenta, título del libro ni audio (ADR-010). El texto es dato,
 * no instrucción; el prompt lo marca entre `<learner_text>`.
 */
export const REDACTED = '[redacted]';

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Secuencias con pinta de teléfono (con +, paréntesis, espacios, guiones o
// puntos); se exige ≥ 7 dígitos para no tocar años, notas ni números sueltos.
const PHONE_CANDIDATE = /(?<![\w])(?:\+?\d[\d().\s-]{5,}\d)(?![\w])/g;

function redactPhones(text: string): string {
	return text.replace(PHONE_CANDIDATE, (candidate) => {
		const digits = candidate.replace(/\D/g, '');
		if (digits.length < 7) return candidate;
		return REDACTED;
	});
}

/** Reemplaza correos y teléfonos por `[redacted]` (sin tocar el resto). */
export function redactPii(text: string): string {
	if (typeof text !== 'string' || text.length === 0) return text;
	return redactPhones(text.replace(EMAIL_PATTERN, REDACTED));
}
