/**
 * `pnpm reminder:scan --once [--now <ISO>]` — H-208 (recordatorio diario N-L1).
 *
 * Ejecuta **un** escaneo de recordatorios sin pg-boss ni worker: crea el pool
 * con `DATABASE_URL`, llama a `createReminderJobFor(pool).run(now)` (mismo
 * handler que el worker) e imprime el resumen JSON por stdout (solo recuentos,
 * sin PII). Es la vía de QA/operación para probar el escaneo real sin esperar
 * los 15 min del cron; el worker (`pnpm worker`) usa exactamente el mismo job.
 *
 * No ejecuta migraciones de Drizzle ni crea el esquema de pg-boss; la
 * migración `0009_notifications` la aplica `pnpm db:migrate` / el deploy.
 * Sin VAPID, el escaneo crea el aviso in-app y no falla (push desactivado).
 *
 * Códigos de salida: 0 OK (resumen JSON en stdout) · 1 error del escaneo ·
 * 2 uso/config (args inválidos o falta DATABASE_URL).
 */
import 'dotenv/config';
import pg from 'pg';
import { createReminderJobFor } from '../src/lib/server/reminder-job';

const USAGE = `Uso: pnpm reminder:scan --once [--now <ISO>]

Ejecuta un escaneo N-L1 (recordatorio diario) y sale; imprime el resumen JSON
(solo recuentos) por stdout. Mismo job que el worker, sin pg-boss.

Opciones:
  --once          ejecuta un solo escaneo (la única modalidad del script)
  --now <ISO>     hora a usar (p. ej. 2026-12-23T23:00:00Z); por defecto, ahora
  --help, -h      esta ayuda

Requiere DATABASE_URL. VAPID_* es opcional: sin él no se envía push.
`;

type Parsed = { help: true } | { help: false; now?: Date } | { error: string };

function parseArgs(argv: string[]): Parsed {
	let help = false;
	let nowRaw: string | undefined;
	const extra: string[] = [];
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') help = true;
		else if (arg === '--once') continue;
		else if (arg === '--now') {
			const value = argv[i + 1];
			if (value === undefined || value.startsWith('-')) {
				return { error: '--now requiere una fecha ISO 8601' };
			}
			nowRaw = value;
			i += 1;
		} else if (arg.startsWith('--now=')) nowRaw = arg.slice('--now='.length);
		else extra.push(arg);
	}
	if (help) return { help: true };
	if (extra.length > 0) return { error: `argumento desconocido: ${extra[0]}` };
	if (nowRaw === undefined) return { help: false };
	const parsed = new Date(nowRaw);
	if (Number.isNaN(parsed.getTime())) return { error: '--now no es una fecha ISO 8601 válida' };
	return { help: false, now: parsed };
}

async function main(): Promise<void> {
	const parsed = parseArgs(process.argv.slice(2));
	if ('error' in parsed) {
		process.stderr.write(`reminder:scan: ${parsed.error}.\n\n${USAGE}`);
		process.exitCode = 2;
		return;
	}
	if (parsed.help) {
		process.stdout.write(USAGE);
		process.exitCode = 0;
		return;
	}
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		process.stderr.write('reminder:scan: falta DATABASE_URL en el entorno.\n');
		process.exitCode = 2;
		return;
	}
	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const reminderJob = createReminderJobFor(pool);
		const summary = await reminderJob.run(parsed.now);
		process.stdout.write(`${JSON.stringify(summary)}\n`);
		process.exitCode = 0;
	} catch (error) {
		const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'error desconocido';
		process.stderr.write(`reminder:scan: no se pudo ejecutar el escaneo (${detail}).\n`);
		process.exitCode = 1;
	} finally {
		await pool.end().catch(() => undefined);
	}
}

main().catch((error) => {
	const detail = error instanceof Error ? error.name : 'error desconocido';
	process.stderr.write(`reminder:scan: error inesperado (${detail}).\n`);
	process.exitCode = 1;
});
