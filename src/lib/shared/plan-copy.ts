/**
 * Copy del plan que se guarda en `planning.plan_snapshots.explanations`.
 *
 * H-321/H-801 añadieron práctica de Listening dentro de la app: la frase
 * antigua agrupaba Listening con las tareas guiadas "outside the app". Los
 * snapshots ya guardados conservan esa frase; se reescribe solo al mostrarla
 * (sin tocar los datos guardados) y los snapshots nuevos ya se generan con la
 * separación "aquí con un extracto / fuera con tres".
 */
const LEGACY_GUIDED_OUTSIDE =
	/: guided tasks outside the app\. Mark them Done in Today and add a one-line reflection\.$/;

const LISTENING_PRACTICE_SENTENCE =
	'Listening: practise here with one extract, and optionally expand outside with three short extracts. Mark the task Done in Today and add a one-line reflection.';

const GUIDED_OUTSIDE_SENTENCE =
	'guided tasks outside the app. Mark them Done in Today and add a one-line reflection.';

/**
 * Devuelve la explicación lista para mostrar. Las frases nuevas se devuelven
 * tal cual; la frase antigua que incluía Listening se separa en dos.
 */
export function planExplanationForDisplay(explanation: string): string {
	if (!LEGACY_GUIDED_OUTSIDE.test(explanation)) return explanation;
	const match = explanation.match(/^(.*?): guided tasks outside the app\. Mark them Done in Today and add a one-line reflection\.$/);
	if (!match) return explanation;
	const skills = match[1]
		.split(/,|\band\b/)
		.map((skill) => skill.trim())
		.filter(Boolean);
	if (!skills.includes('Listening')) return explanation;
	const outside = skills.filter((skill) => skill !== 'Listening');
	const parts = [LISTENING_PRACTICE_SENTENCE];
	if (outside.length > 0) parts.push(`${outside.join(', ')}: ${GUIDED_OUTSIDE_SENTENCE}`);
	return parts.join(' ');
}
