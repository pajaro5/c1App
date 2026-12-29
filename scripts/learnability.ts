/**
 * H-614 · `pnpm learnability:recalc [--now <ISO>]` — asigna la aprendibilidad
 * automática (tutor-ia.md §6, reparto-papeles.md §6, RN-55).
 *
 * - Lee la evidencia agregada de `learner.review_logs` (solo cifras; sin PII)
 *   y evalúa la regla sobre las acepciones PHaVE:
 *   20+ intentos productivos y primer acierto <45 % y >4 repasos hasta With cue
 *   → idiomatic; primer acierto >70 % → directional.
 * - Escribe solo `content.lexical_senses` (learnability, author_kind='system',
 *   set_at, reason). No pisa etiquetas del curador (`admin`); es idempotente
 *   (repetir sin datos nuevos no cambia nada). No toca `learner.learner_items`:
 *   las siembras futuras leen la etiqueta vigente y los ítems existentes
 *   conservan su FSRS.
 * - Salida: resumen JSON con recuentos (sin textos, sin emails, sin ids de
 *   alumnos). Exit: 0 OK · 1 error de BD/ejecución · 2 uso/config sin
 *   `DATABASE_URL`.
 *
 * También se puede lanzar desde `/admin/content` ("Apply rule now").
 */
import 'dotenv/config';

const HELP = `pnpm learnability:recalc [--now <ISO>]

Ejecuta la regla de aprendibilidad sobre todas las acepciones PHaVE con
evidencia agregada y asigna la etiqueta con autor system (fecha y motivo).
No pisa etiquetas puestas por el curador; idempotente; solo escribe
content.lexical_senses (nunca LearnerItems). Imprime un resumen JSON.

Opciones:
  --now <ISO>   hora a usar para set_at (p. ej. 2026-12-28T12:00:00Z)
  --help, -h    esta ayuda

Requiere DATABASE_URL.
`;

function parseArgs(argv: string[]): { help: true } | { help: false; now?: Date } | { error: string } {
	let help = false;
	let nowRaw: string | undefined;
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') help = true;
		else if (arg === '--now') {
			nowRaw = argv[i + 1];
			i += 1;
			if (!nowRaw) return { error: '--now necesita una fecha ISO' };
		} else if (arg.startsWith('--now=')) nowRaw = arg.slice('--now='.length);
		else return { error: `argumento desconocido: ${arg}` };
	}
	if (help) return { help: true };
	if (nowRaw !== undefined) {
		const now = new Date(nowRaw);
		if (Number.isNaN(now.getTime())) return { error: '--now no es una fecha ISO válida' };
		return { help: false, now };
	}
	return { help: false };
}

async function main(): Promise<number> {
	const parsed = parseArgs(process.argv.slice(2));
	if ('error' in parsed) {
		process.stderr.write(`learnability:recalc: ${parsed.error}\n`);
		return 2;
	}
	if (parsed.help) {
		process.stdout.write(HELP);
		return 0;
	}
	if (!process.env.DATABASE_URL?.trim()) {
		process.stderr.write('learnability:recalc: DATABASE_URL no está definido.\n');
		return 2;
	}
	const [
		{ recalculateLearnability },
		{ closeContent },
		{ createDrizzleLearnerRepository },
		{ default: pg },
		{ drizzle },
		learnerSchema
	] = await Promise.all([
		import('../src/lib/server/learnability'),
		import('../src/lib/server/content'),
		import('../src/lib/server/modules/learner/infrastructure/repository'),
		import('pg'),
		import('drizzle-orm/node-postgres'),
		import('../src/lib/server/modules/learner/infrastructure/schema')
	]);
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	try {
		// La evidencia se lee aquí con el repositorio de learner (solo sus tablas)
		// y se inyecta en el orquestador: así el CLI no carga el grafo de la app
		// (con imports YAML ?raw que tsx no resuelve). El orquestador solo escribe
		// content.lexical_senses a través de getContent().learnability.
		const repository = createDrizzleLearnerRepository(drizzle(pool, { schema: learnerSchema }));
		const evidence = await repository.learnabilityEvidence();
		const summary = await recalculateLearnability({
			...(parsed.now ? { now: parsed.now } : {}),
			evidence
		});
		process.stdout.write(`${JSON.stringify(summary)}\n`);
		return 0;
	} catch (caught) {
		process.stderr.write(
			`learnability:recalc: ${caught instanceof Error ? caught.message : 'error inesperado'}\n`
		);
		return 1;
	} finally {
		await closeContent().catch(() => undefined);
		await pool.end().catch(() => undefined);
	}
}

process.exitCode = await main();
