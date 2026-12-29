/**
 * H-608 · CLI de privacidad (operación/QA/local): exportaciones pendientes y
 * retención (borrados con gracia vencida, learners inactivos 3 meses y
 * limpieza de payloads/intenciones). Usa el MISMO orquestador que el worker
 * (`src/lib/server/privacy.ts`); sin worker no se ejecuta solo en producción.
 *
 * Uso:
 *   pnpm privacy:scan -- --once [--now <ISO>]
 *   pnpm privacy:scan -- --help
 *
 * Imprime SOLO el resumen JSON (recuentos, sin PII) por stdout; errores por
 * stderr. Requiere `DATABASE_URL`. No toca datos de otros learners.
 */
import 'dotenv/config';
import pg from 'pg';
import { createPrivacyFor } from '../src/lib/server/privacy';

const USAGE = `Uso:
  pnpm privacy:scan -- --once [--now <ISO>]   ejecuta un ciclo de exportaciones + retención y sale
  pnpm privacy:scan -- --help

Opciones:
  --once          obligatorio; ejecuta un ciclo y sale (sin pg-boss)
  --now <ISO>     hora a usar (p. ej. 2026-12-28T04:00:00Z); por defecto, ahora
  --help, -h      esta ayuda

Entorno: DATABASE_URL (obligatoria; en local/c1_test para no tocar datos reales).
El worker programado ejecuta lo mismo: exportaciones cada 5 min
(privacy.data-export) y retención diaria (privacy.retention, 04:00 UTC).
`;

function parseArgs(argv: string[]): { once: boolean; now?: Date; help: boolean } | string {
	let once = false;
	let help = false;
	let now: Date | undefined;
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') help = true;
		else if (arg === '--') continue;
		else if (arg === '--once') once = true;
		else if (arg === '--now' || arg.startsWith('--now=')) {
			const raw = arg === '--now' ? argv[i + 1] : arg.slice('--now='.length);
			if (arg === '--now') i += 1;
			if (!raw || raw.startsWith('-')) return '--now requiere una fecha ISO 8601';
			const parsed = new Date(raw);
			if (Number.isNaN(parsed.getTime())) return '--now no es una fecha ISO 8601 válida';
			now = parsed;
		} else return `argumento desconocido: ${arg}`;
	}
	return { once, now, help };
}

async function main(): Promise<number> {
	const parsed = parseArgs(process.argv.slice(2));
	if (typeof parsed === 'string') {
		process.stderr.write(`privacy:scan: ${parsed}.\n\n${USAGE}`);
		return 2;
	}
	if (parsed.help) {
		process.stdout.write(USAGE);
		return 0;
	}
	if (!parsed.once) {
		process.stderr.write(`privacy:scan: usa --once para ejecutar un ciclo.\n\n${USAGE}`);
		return 2;
	}
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		process.stderr.write('privacy:scan: falta DATABASE_URL en el entorno.\n');
		return 2;
	}
	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const privacy = createPrivacyFor(pool);
		const exports = await privacy.runExports(parsed.now);
		const retention = await privacy.runRetention(parsed.now);
		process.stdout.write(`${JSON.stringify({ exports, retention })}\n`);
		return 0;
	} catch (error) {
		// Sin PII en el error: solo el nombre del error.
		process.stderr.write(
			`privacy:scan: falló (${error instanceof Error ? error.name : 'error'}).\n`
		);
		return 1;
	} finally {
		await pool.end().catch(() => undefined);
	}
}

main()
	.then((code) => {
		process.exitCode = code;
	})
	.catch(() => {
		process.stderr.write('privacy:scan: error inesperado.\n');
		process.exitCode = 1;
	});
