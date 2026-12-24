/**
 * Worker de trabajos en segundo plano (H-208) — punto de entrada.
 *
 * Arranca pg-boss sobre PostgreSQL y programa el trabajo de recordatorio
 * diario N-L1 cada 15 minutos. La lógica (ventana de hora local, silencio,
 * sesión terminada, dedupe, in-app + Web Push, reintentos y 410) vive en
 * `src/lib/server/notifications-worker.ts` (auth-dev); este archivo solo
 * cablea el proceso, pg-boss y la parada limpia. No ejecuta migraciones de
 * Drizzle (las aplica el deploy con `migrate`): pg-boss gestiona su propio
 * esquema `pgboss`.
 *
 * Uso:
 *   pnpm worker                                  worker en primer plano (deploy/Compose)
 *   pnpm worker -- --once [--now <ISO>]          un escaneo N-L1 y sale (QA/operación)
 *   pnpm worker -- --help
 *
 * `--once` imprime el resumen (JSON, solo recuentos; sin PII) por stdout y no
 * arranca pg-boss; es la vía para probar el recordatorio sin esperar 15 min.
 *
 * Entorno: `DATABASE_URL` (obligatoria); `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
 * y `VAPID_SUBJECT` (opcionales: sin el par público/privado el escaneo sigue
 * creando el aviso in-app y no falla). Nunca se imprimen claves ni datos
 * personales.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PgBoss, type Job } from 'pg-boss';
import {
	REMINDER_CRON,
	REMINDER_QUEUE,
	createReminderJobFor
} from './lib/server/reminder-job';

export const DEFAULT_VAPID_SUBJECT = 'mailto:admin@c1app.test';

export const USAGE = `Uso:
  pnpm worker                               arranca el worker (pg-boss; recordatorio N-L1 cada 15 min)
  pnpm worker -- --once [--now <ISO>]       ejecuta un escaneo N-L1 y sale (QA/operación)
  pnpm worker -- --help

Opciones:
  --once          un solo escaneo de recordatorios, sin pg-boss; imprime el resumen JSON
  --now <ISO>     hora a usar con --once (p. ej. 2026-12-23T23:00:00Z); requiere --once
  --help, -h      esta ayuda

Entorno: DATABASE_URL (obligatoria); VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY /
VAPID_SUBJECT (opcionales; sin VAPID no se envía push, el aviso in-app sí).
`;

export interface VapidConfig {
	publicKey: string;
	privateKey: string;
	subject: string;
}

export type WorkerArgs =
	| { mode: 'run' }
	| { mode: 'once'; now?: Date }
	| { mode: 'help' }
	| { mode: 'error'; message: string };

/** Argumentos del worker: sin argumentos (bucle) o `--once [--now ISO]` / `--help`. */
export function parseWorkerArgs(argv: string[]): WorkerArgs {
	let once = false;
	let help = false;
	let nowRaw: string | undefined;
	const extra: string[] = [];
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') help = true;
		else if (arg === '--once') once = true;
		else if (arg === '--now') {
			const value = argv[i + 1];
			if (value === undefined || value.startsWith('-')) {
				return { mode: 'error', message: '--now requiere una fecha ISO 8601' };
			}
			nowRaw = value;
			i += 1;
		} else if (arg.startsWith('--now=')) nowRaw = arg.slice('--now='.length);
		else extra.push(arg);
	}
	if (help) return { mode: 'help' };
	if (extra.length > 0) return { mode: 'error', message: `argumento desconocido: ${extra[0]}` };
	if (!once) {
		if (nowRaw !== undefined) return { mode: 'error', message: '--now solo se usa con --once' };
		return { mode: 'run' };
	}
	if (nowRaw === undefined) return { mode: 'once' };
	const parsed = new Date(nowRaw);
	if (Number.isNaN(parsed.getTime())) {
		return { mode: 'error', message: '--now no es una fecha ISO 8601 válida' };
	}
	return { mode: 'once', now: parsed };
}

/** Lee VAPID del entorno; sin público o privado devuelve null (push desactivado). */
export function vapidFromEnv(env: NodeJS.ProcessEnv = process.env): VapidConfig | null {
	const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '';
	const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
	if (!publicKey || !privateKey) return null;
	return {
		publicKey,
		privateKey,
		subject: env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT
	};
}

function log(level: 'info' | 'error', message: string, data?: Record<string, unknown>): void {
	const line = data ? `${message} ${JSON.stringify(data)}` : message;
	const text = `[worker] ${new Date().toISOString()} ${level} ${line}`;
	if (level === 'error') process.stderr.write(`${text}\n`);
	else process.stdout.write(`${text}\n`);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? `${error.name}: ${error.message}` : 'error desconocido';
}

/**
 * Un escaneo N-L1 sin pg-boss (QA/operación). Imprime SOLO el resumen JSON en
 * stdout; los errores van a stderr. Devuelve el código de salida.
 */
export async function runOnce(args: { now?: Date }): Promise<number> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		process.stderr.write('worker: falta DATABASE_URL en el entorno.\n');
		return 2;
	}
	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const reminderJob = createReminderJobFor(pool, { vapid: vapidFromEnv() });
		const summary = await reminderJob.run(args.now);
		process.stdout.write(`${JSON.stringify(summary)}\n`);
		return 0;
	} catch (error) {
		process.stderr.write(`worker: no se pudo ejecutar el escaneo de recordatorios (${errorMessage(error)}).\n`);
		return 1;
	} finally {
		await pool.end().catch(() => undefined);
	}
}

/** Bucle del worker: pg-boss + cola/cron/handler + parada limpia. */
async function runWorker(): Promise<number> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		process.stderr.write('worker: falta DATABASE_URL en el entorno.\n');
		return 2;
	}
	const vapid = vapidFromEnv();
	const pool = new pg.Pool({ connectionString: databaseUrl });
	const reminderJob = createReminderJobFor(pool, { vapid });
	// pg-boss usa su propio esquema (`pgboss`), separado de los de la app.
	// El deploy aplica las migraciones de Drizzle antes de arrancar el worker;
	// pg-boss crea/actualiza su esquema al hacer `start()`.
	const boss = new PgBoss({ connectionString: databaseUrl, schema: 'pgboss' });
	let stopping = false;

	const shutdown = async (signal: string): Promise<void> => {
		if (stopping) return;
		stopping = true;
		log('info', 'parando worker', { signal });
		try {
			await boss.stop({ graceful: true, timeout: 15_000 });
		} catch (error) {
			log('error', 'al parar pg-boss', { error: errorMessage(error) });
		}
		await pool.end().catch(() => undefined);
		log('info', 'worker parado');
		process.exit(0);
	};
	process.once('SIGTERM', () => void shutdown('SIGTERM'));
	process.once('SIGINT', () => void shutdown('SIGINT'));

	boss.on('error', (error) => {
		log('error', 'pg-boss', { error: errorMessage(error) });
	});

	try {
		await boss.start();
		await boss.createQueue(REMINDER_QUEUE, {
			retryLimit: 1,
			retryDelay: 60,
			expireInSeconds: 300
		});
		await boss.schedule(REMINDER_QUEUE, REMINDER_CRON);
		await boss.work<{ at?: string }>(REMINDER_QUEUE, async (jobs: Job<{ at?: string }>[]) => {
			// Cada ejecución programada escanea a quién le toca el recordatorio en
			// su ventana de 15 min; `job.data.at` solo se usa si alguien encola el
			// trabajo con una hora explícita (pruebas/operación).
			for (const bossJob of jobs) {
				const at = typeof bossJob.data?.at === 'string' ? new Date(bossJob.data.at) : undefined;
				const now = at && !Number.isNaN(at.getTime()) ? at : undefined;
				try {
					const summary = await reminderJob.run(now);
					log('info', 'escaneo N-L1', { jobId: bossJob.id, ...summary });
				} catch (error) {
					// El handler propaga para que pg-boss aplique su reintento (1);
					// el detalle técnico no lleva PII.
					log('error', 'escaneo N-L1 falló', {
						jobId: bossJob.id,
						error: errorMessage(error)
					});
					throw error;
				}
			}
		});
		log('info', 'worker arrancado', {
			queue: REMINDER_QUEUE,
			cron: REMINDER_CRON,
			push: vapid ? 'on' : 'off',
			schema: 'pgboss'
		});
		// `work()` mantiene vivo el proceso con su polling; esperamos a las señales.
		await new Promise<void>(() => undefined);
		return 0;
	} catch (error) {
		log('error', 'no se pudo arrancar el worker', { error: errorMessage(error) });
		try {
			await boss.stop({ graceful: false });
		} catch {
			/* ignore */
		}
		await pool.end().catch(() => undefined);
		return 1;
	}
}

async function main(): Promise<void> {
	const parsed = parseWorkerArgs(process.argv.slice(2));
	if (parsed.mode === 'help') {
		process.stdout.write(USAGE);
		process.exitCode = 0;
		return;
	}
	if (parsed.mode === 'error') {
		process.stderr.write(`worker: ${parsed.message}.\n\n${USAGE}`);
		process.exitCode = 2;
		return;
	}
	if (parsed.mode === 'once') {
		process.exitCode = await runOnce(parsed.now ? { now: parsed.now } : {});
		return;
	}
	process.exitCode = await runWorker();
}

/** Como en server.js: solo ejecuta main si este archivo es el entry point. */
function isEntryPoint(): boolean {
	if (!process.argv[1]) return false;
	try {
		const entry = fs.realpathSync(path.resolve(process.argv[1]));
		const self = fs.realpathSync(fileURLToPath(import.meta.url));
		return process.platform === 'win32' ? entry.toLowerCase() === self.toLowerCase() : entry === self;
	} catch {
		return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
	}
}

if (isEntryPoint()) {
	main().catch((error) => {
		process.stderr.write(`worker: error inesperado (${errorMessage(error)}).\n`);
		process.exitCode = 1;
	});
}
