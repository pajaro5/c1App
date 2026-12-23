/**
 * Normalización canónica de respuestas abiertas (H-107; C-01/C-02).
 *
 * Gherkin H-107: "Wish I'd  studied" (mayúscula y doble espacio) debe aceptarse
 * contra una lista de aceptadas. Regla canónica (la misma que usa
 * `content:validate` para detectar aceptadas ambiguas y que H-107 debe aplicar
 * al comparar la respuesta del estudiante):
 * 1. normalización Unicode NFKC (formas compatibles → canónicas);
 * 2. apóstrofos tipográficos (`’`, `‘`, `ʼ`, backtick) → apóstrofo recto `'`;
 * 3. cualquier secuencia de espacios → un espacio;
 * 4. recortar extremos;
 * 5. minúsculas.
 *
 * No hay corrección parcial: la respuesta normalizada debe coincidir
 * exactamente con una aceptada normalizada.
 *
 * Dominio puro: no importa nada externo (H-002).
 */
export function normalizeAnswerForComparison(value: string): string {
	return value
		.normalize('NFKC')
		.replace(/[\u2018\u2019\u02BC`]/g, "'")
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}
