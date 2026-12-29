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
import {
	CAPTURE_CARD_QUEUE,
	CAPTURE_CARD_SCAN_CRON,
	CAPTURE_CARD_SCAN_QUEUE,
	enqueuePendingCaptureCards,
	processCaptureCardJob,
	runCaptureCardsOnce
} from './lib/server/capture-cards-worker';
import { closeContent } from './lib/server/content';
import { closeIdentity } from './lib/server/auth/identity';
import { closeAi } from './lib/server/ai';
import {
	WRITING_EVALUATION_QUEUE,
	closeEvaluations,
	processWritingEvaluationJob,
	runWritingEvaluationsOnce
} from './lib/server/evaluations';
import {
	SPEECH_ASSESS_QUEUE,
	claimSpeechAssessmentJob,
	closeSpeech,
	runSpeechAssessOnce,
	runSpeechRetentionOnce
} from './lib/server/speech';
import { runChallengesOnce } from './lib/server/challenges';
import { runSpeakingEvaluationsOnce } from './lib/server/placement-speaking';
import {
	WEEKLY_REVIEW_CRON,
	WEEKLY_REVIEW_QUEUE,
	closeCoaching,
	createWeeklyReviewJobFor,
	runWeeklyReviewsOnce
} from './lib/server/weekly-review-job';
import {
	PRIVACY_EXPORT_CRON,
	PRIVACY_EXPORT_QUEUE,
	PRIVACY_RETENTION_CRON,
	PRIVACY_RETENTION_QUEUE,
	createPrivacyFor
} from './lib/server/privacy';

export const DEFAULT_VAPID_SUBJECT = 'mailto:admin@c1app.test';

export const USAGE = `Uso:
  pnpm worker                               arranca el worker (pg-boss; recordatorio N-L1 cada 15 min y job capture-card)
  pnpm worker -- --once [--now <ISO>]       ejecuta un escaneo N-L1 y sale (QA/operación)
  pnpm worker -- --capture-cards --once     scan + generación de fichas de captura y sale (QA/operación)
  pnpm worker -- --writing-evaluations --once  procesa evaluaciones Writing en cola y sale (QA/operación)
  pnpm worker -- --weekly-reviews --once [--now <ISO>]  revision semanal H-611 (genera 00:30 y avisa 08:00 locales) y sale
  pnpm worker -- --privacy --once [--now <ISO>] exportaciones pendientes + borrados vencidos/inactividad y sale
  pnpm worker -- --help

Opciones:
  --once          un solo escaneo, sin pg-boss; imprime el resumen JSON
  --capture-cards con --once: escanea acepciones runtime sin ficha y genera la ficha (máx. 2 intentos);
                  solo sentidos con algún learner con llm_transfer; sin LLM en la carga
  --writing-evaluations con --once: evalúa producciones Writing en cola (2 corridas, 3.ª si dispersión;
                  JSON inválido/proveedor caído → pending); imprime {processed,completed,partial,pending,notAuthorized,failed}
  --weekly-reviews con --once: tick H-611; el lunes local >=00:30 genera la revision de la semana revisada y desde 08:00 manda N-L11; idempotente; recuentos sin PII
  --privacy       con --once: genera exportaciones pendientes (ZIP privado, caduca 24 h),
                  procesa borrados con gracia vencida y learners inactivos (3 meses),
                  limpia payloads caducados; imprime {exports,retention} (recuentos, sin PII)
  --now <ISO>     hora a usar con --once de recordatorios (p. ej. 2026-12-23T23:00:00Z); requiere --once
  --help, -h      esta ayuda

Entorno: DATABASE_URL (obligatoria); VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY /
VAPID_SUBJECT (opcionales; sin VAPID no se envía push, el aviso in-app sí).
Para capture-card: AI_MODE=fake|real, LLM_PROVIDER, DEEPSEEK_API_KEY/BASE_URL,
LLM_MODEL, LLM_FAKE_PROFILE (pass|fail); nunca se imprimen claves ni frases.
`;

export interface VapidConfig {
	publicKey: string;
	privateKey: string;
	subject: string;
}

export type WorkerArgs =
	| { mode: 'run'; captureCards?: true }
	| { mode: 'once'; now?: Date; captureCards?: true }
	| { mode: 'writing' }
	| { mode: 'speechAssess' }
	| { mode: 'speechRetention' }
	| { mode: 'challenges' }
	| { mode: 'speakingEvaluations' }
	| { mode: 'weeklyReviews'; now?: Date }
	| { mode: 'privacy'; now?: Date }
	| { mode: 'help' }
	| { mode: 'error'; message: string };

/** Argumentos del worker: bucle, `--once [--now ISO]`, `--capture-cards/--writing-evaluations --once` o `--help`. */
export function parseWorkerArgs(argv: string[]): WorkerArgs {
	let once = false;
	let captureCards = false;
	let writing = false;
	let speechAssess = false;
	let speechRetention = false;
	let challenges = false;
	let speakingEvaluations = false;
	let weeklyReviews = false;
	let privacy = false;
	let help = false;
	let nowRaw: string | undefined;
	const extra: string[] = [];
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') help = true;
		else if (arg === '--') {
			// Separador que algunos shells/pnpm dejan pasar a tsx (`pnpm worker -- --capture-cards --once`).
			continue;
		} else if (arg === '--once') once = true;
		else if (arg === '--capture-cards') captureCards = true;
		else if (arg === '--writing-evaluations') writing = true;
		else if (arg === '--speech-assess') speechAssess = true;
		else if (arg === '--speech-retention') speechRetention = true;
		else if (arg === '--challenges') challenges = true;
		else if (arg === '--speaking-evaluations') speakingEvaluations = true;
		else if (arg === '--weekly-reviews') weeklyReviews = true;
		else if (arg === '--privacy') privacy = true;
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
		if (writing) {
			return { mode: 'error', message: '--writing-evaluations se usa con --once' };
		}
		if (speechAssess || speechRetention || challenges || speakingEvaluations || weeklyReviews) {
			return {
				mode: 'error',
				message:
					'--speech-assess/--speech-retention/--challenges/--speaking-evaluations/--weekly-reviews se usan con --once'
			};
		}
		if (privacy) return { mode: 'error', message: '--privacy se usa con --once' };
		if (nowRaw !== undefined) return { mode: 'error', message: '--now solo se usa con --once' };
		return captureCards ? { mode: 'run', captureCards: true } : { mode: 'run' };
	}
	if (writing) {
		if (nowRaw !== undefined) {
			return { mode: 'error', message: '--writing-evaluations no admite --now' };
		}
		return { mode: 'writing' };
	}
	if (speechAssess) return { mode: 'speechAssess' };
	if (speechRetention) return { mode: 'speechRetention' };
	if (challenges) return { mode: 'challenges' };
	if (speakingEvaluations) return { mode: 'speakingEvaluations' };
	if (weeklyReviews) {
		if (nowRaw !== undefined) {
			const parsed = new Date(nowRaw);
			if (Number.isNaN(parsed.getTime())) {
				return { mode: 'error', message: '--now no es una fecha ISO 8601 vÃ¡lida' };
			}
			return { mode: 'weeklyReviews', now: parsed };
		}
		return { mode: 'weeklyReviews' };
	}
	if (privacy) {
		if (nowRaw !== undefined) {
			const parsed = new Date(nowRaw);
			if (Number.isNaN(parsed.getTime())) {
				return { mode: 'error', message: '--now no es una fecha ISO 8601 válida' };
			}
			return { mode: 'privacy', now: parsed };
		}
		return { mode: 'privacy' };
	}
	if (nowRaw !== undefined) {
		const parsed = new Date(nowRaw);
		if (Number.isNaN(parsed.getTime())) {
			return { mode: 'error', message: '--now no es una fecha ISO 8601 válida' };
		}
		return captureCards ? { mode: 'once', now: parsed, captureCards: true } : { mode: 'once', now: parsed };
	}
	return captureCards ? { mode: 'once', captureCards: true } : { mode: 'once' };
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

/**
 * `--capture-cards --once`: scan + generación de fichas de captura, sin
 * pg-boss. Imprime SOLO el resumen JSON (recuentos, sin PII); los errores van
 * a stderr. Cierra content/identity/ai para que el proceso termine limpio.
 */
async function runCaptureCardsOnceCli(): Promise<number> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		process.stderr.write('worker: falta DATABASE_URL en el entorno.\n');
		return 2;
	}
	try {
		const summary = await runCaptureCardsOnce();
		process.stdout.write(`${JSON.stringify(summary)}\n`);
		return 0;
	} catch (error) {
		process.stderr.write(`worker: no se pudo ejecutar capture-cards (${errorMessage(error)}).\n`);
		return 1;
	} finally {
		await Promise.allSettled([closeContent(), closeIdentity(), closeAi()]);
	}
}

/**
 * `--writing-evaluations --once`: procesa las evaluaciones `queued` y sale.
 * Imprime solo el resumen JSON (recuentos; sin PII).
 */
export async function runWritingOnce(): Promise<number> {
	if (!process.env.DATABASE_URL?.trim()) {
		process.stderr.write('worker: falta DATABASE_URL en el entorno.\n');
		return 2;
	}
	try {
		const summary = await runWritingEvaluationsOnce();
		process.stdout.write(`${JSON.stringify(summary)}\n`);
		return 0;
	} catch (error) {
		process.stderr.write(
			`worker: no se pudo procesar writing-evaluation (${errorMessage(error)}).\n`
		);
		return 1;
	} finally {
		await closeEvaluations().catch(() => undefined);
	}
}

/**
 * `--weekly-reviews --once`: un tick H-611 (genera revisiÃ³n 00:30 y avisa
 * 08:00 locales) y sale. Imprime solo el resumen JSON (recuentos; sin PII).
 */
export async function runWeeklyReviewsOnceCli(now?: Date): Promise<number> {
	if (!process.env.DATABASE_URL?.trim()) {
		process.stderr.write('worker: falta DATABASE_URL en el entorno.\n');
		return 2;
	}
	try {
		const summary = await runWeeklyReviewsOnce(now ? { now } : {});
		process.stdout.write(`${JSON.stringify(summary)}\n`);
		return 0;
	} catch (error) {
		process.stderr.write(`worker: no se pudo ejecutar weekly-reviews (${errorMessage(error)}).\n`);
		return 1;
	} finally {
		await Promise.allSettled([closeCoaching(), closeAi()]);
	}
}

/**
 * `--privacy --once [--now ISO]`: exportaciones pendientes + retención
 * (borrados con gracia vencida, inactividad y limpieza). Sin pg-boss; solo
 * recuentos por stdout (sin PII).
 */
async function runPrivacyOnceCli(now?: Date): Promise<{
	exports: { expired: number; ready: number; failed: number };
	retention: {
		exportsExpired: number;
		inactivityClaims: number;
		deletions: number;
		deletionFailures: number;
		intentsCleaned: number;
	};
}> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) throw new Error('falta DATABASE_URL en el entorno');
	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const privacy = createPrivacyFor(pool);
		const exports = await privacy.runExports(now);
		const retention = await privacy.runRetention(now);
		return { exports, retention };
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
	const weeklyReviewJob = createWeeklyReviewJobFor(pool);
	const privacy = createPrivacyFor(pool);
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
		await Promise.allSettled([
			closeContent(),
			closeIdentity(),
			closeAi(),
			closeEvaluations(),
			closeCoaching()
		]);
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
		// H-304 · worker-first de fichas de captura: cola `capture-card` (on-demand),
		// scan `capture-card-scan` (cron + arranque) y generación con 2 intentos.
		await boss.createQueue(CAPTURE_CARD_QUEUE, { retryLimit: 0, expireInSeconds: 180 });
		await boss.createQueue(CAPTURE_CARD_SCAN_QUEUE, { retryLimit: 0, expireInSeconds: 120 });
		await boss.schedule(CAPTURE_CARD_SCAN_QUEUE, CAPTURE_CARD_SCAN_CRON);
		await boss.work(CAPTURE_CARD_SCAN_QUEUE, async (jobs: Job<Record<string, never>>[]) => {
			for (const bossJob of jobs) {
				try {
					const summary = await enqueuePendingCaptureCards(boss);
					log('info', 'scan capture-card', { jobId: bossJob.id, ...summary });
				} catch (error) {
					log('error', 'scan capture-card falló', {
						jobId: bossJob.id,
						error: errorMessage(error)
					});
					throw error;
				}
			}
		});
		await boss.work<{ senseId?: string }>(CAPTURE_CARD_QUEUE, async (jobs: Job<{ senseId?: string }>[]) => {
			for (const bossJob of jobs) {
				const senseId = typeof bossJob.data?.senseId === 'string' ? bossJob.data.senseId : null;
				if (!senseId) continue;
				try {
					const outcome = await processCaptureCardJob(senseId);
					log('info', 'capture-card', { jobId: bossJob.id, senseId, ...outcome });
				} catch (error) {
					// Fallo inesperado (BD/config); el job no se reintenta solo: el
					// siguiente scan/on-demand verá si hay ficha y no duplicará. Sin PII.
					log('error', 'capture-card falló', { jobId: bossJob.id, error: errorMessage(error) });
				}
			}
		});
		try {
			const initial = await enqueuePendingCaptureCards(boss);
			log('info', 'scan capture-card inicial', { ...initial });
		} catch (error) {
			log('error', 'scan capture-card inicial falló', { error: errorMessage(error) });
		}
		// H-411 · cola `writing-evaluation` (job `{evaluationId}`) + barrido cada
		// 5 min por si un encolado best-effort se perdió; nunca llama al LLM en
		// la petición del alumno.
		await boss.createQueue(WRITING_EVALUATION_QUEUE, { retryLimit: 0, expireInSeconds: 300 });
		await boss.schedule(WRITING_EVALUATION_QUEUE, '*/5 * * * *');
		await boss.work<{ evaluationId?: string }>(
			WRITING_EVALUATION_QUEUE,
			async (jobs: Job<{ evaluationId?: string }>[]) => {
				for (const bossJob of jobs) {
					const evaluationId =
						typeof bossJob.data?.evaluationId === 'string' ? bossJob.data.evaluationId : null;
					try {
						if (evaluationId) {
							const status = await processWritingEvaluationJob(evaluationId);
							log('info', 'writing-evaluation', { jobId: bossJob.id, evaluationId, status });
						} else {
							const summary = await runWritingEvaluationsOnce();
							log('info', 'writing-evaluations scan', { jobId: bossJob.id, ...summary });
						}
					} catch (error) {
						log('error', 'writing-evaluation falló', {
							jobId: bossJob.id,
							error: errorMessage(error)
						});
						throw error;
					}
				}
			}
		);
		// H-611 Â· revisiÃ³n semanal del tutor IA: cola/cron cada 15 min; la hora
		// local del aprendiz decide si toca generar (lunes >=00:30) o avisar N-L11
		// (lunes >=08:00). Idempotente por learner/semana y dedupe de aviso.
		await boss.createQueue(WEEKLY_REVIEW_QUEUE, {
			retryLimit: 1,
			retryDelay: 60,
			expireInSeconds: 300
		});
		await boss.schedule(WEEKLY_REVIEW_QUEUE, WEEKLY_REVIEW_CRON);
		await boss.work<{ at?: string }>(WEEKLY_REVIEW_QUEUE, async (jobs: Job<{ at?: string }>[]) => {
			for (const bossJob of jobs) {
				const at = typeof bossJob.data?.at === 'string' ? new Date(bossJob.data.at) : undefined;
				const now = at && !Number.isNaN(at.getTime()) ? at : undefined;
				try {
					const summary = await weeklyReviewJob.run(now);
					log('info', 'weekly-reviews', { jobId: bossJob.id, ...summary });
				} catch (error) {
					log('error', 'weekly-reviews fallÃ³', {
						jobId: bossJob.id,
						error: errorMessage(error)
					});
					throw error;
				}
			}
		});
		// H-412 · voz: cola `speech.assess` (assess sin fallback; on-demand o
		// barrido cada 2 min) y `speech.retention` (cada hora; 90 d/revocación).
		await boss.createQueue(SPEECH_ASSESS_QUEUE, { retryLimit: 0, expireInSeconds: 120 });
		await boss.schedule(SPEECH_ASSESS_QUEUE, '*/2 * * * *');
		await boss.work<{ assessmentId?: string }>(
			SPEECH_ASSESS_QUEUE,
			async (jobs: Job<{ assessmentId?: string }>[]) => {
				for (const bossJob of jobs) {
					const assessmentId =
						typeof bossJob.data?.assessmentId === 'string' ? bossJob.data.assessmentId : null;
					try {
						if (assessmentId) await claimSpeechAssessmentJob(assessmentId);
						else await runSpeechAssessOnce();
					} catch (error) {
						log('error', 'speech.assess falló', {
							jobId: bossJob.id,
							error: errorMessage(error)
						});
					}
				}
			}
		);
		const SPEECH_RETENTION_QUEUE = 'speech.retention';
		await boss.createQueue(SPEECH_RETENTION_QUEUE, { retryLimit: 0, expireInSeconds: 120 });
		await boss.schedule(SPEECH_RETENTION_QUEUE, '0 * * * *');
		await boss.work(SPEECH_RETENTION_QUEUE, async (jobs: Job<Record<string, never>>[]) => {
			for (const bossJob of jobs) {
				try {
					const summary = await runSpeechRetentionOnce();
					log('info', 'speech-retention', { jobId: bossJob.id, ...summary });
				} catch (error) {
					log('error', 'speech-retention falló', {
						jobId: bossJob.id,
						error: errorMessage(error)
					});
				}
			}
		});
		// H-608 · privacidad: exportaciones (cada 5 min, ZIP privado; caduca 24 h)
		// y retención (diaria: gracia vencida, inactividad de 3 meses y limpieza).
		await boss.createQueue(PRIVACY_EXPORT_QUEUE, {
			retryLimit: 1,
			retryDelay: 60,
			expireInSeconds: 300
		});
		await boss.schedule(PRIVACY_EXPORT_QUEUE, PRIVACY_EXPORT_CRON);
		await boss.work(PRIVACY_EXPORT_QUEUE, async (jobs: Job<Record<string, never>>[]) => {
			for (const bossJob of jobs) {
				try {
					const summary = await privacy.runExports();
					log('info', 'privacy-exports', { jobId: bossJob.id, ...summary });
				} catch (error) {
					log('error', 'privacy-exports falló', {
						jobId: bossJob.id,
						error: errorMessage(error)
					});
					throw error;
				}
			}
		});
		await boss.createQueue(PRIVACY_RETENTION_QUEUE, {
			retryLimit: 1,
			retryDelay: 60,
			expireInSeconds: 900
		});
		await boss.schedule(PRIVACY_RETENTION_QUEUE, PRIVACY_RETENTION_CRON);
		await boss.work(PRIVACY_RETENTION_QUEUE, async (jobs: Job<Record<string, never>>[]) => {
			for (const bossJob of jobs) {
				try {
					const summary = await privacy.runRetention();
					log('info', 'privacy-retention', { jobId: bossJob.id, ...summary });
				} catch (error) {
					log('error', 'privacy-retention falló', {
						jobId: bossJob.id,
						error: errorMessage(error)
					});
					throw error;
				}
			}
		});
		log('info', 'worker arrancado', {
			queues: [
				REMINDER_QUEUE,
				CAPTURE_CARD_QUEUE,
				CAPTURE_CARD_SCAN_QUEUE,
				WRITING_EVALUATION_QUEUE,
				SPEECH_ASSESS_QUEUE,
				SPEECH_RETENTION_QUEUE,
				WEEKLY_REVIEW_QUEUE,
				PRIVACY_EXPORT_QUEUE,
				PRIVACY_RETENTION_QUEUE
			],
			cron: REMINDER_CRON,
			captureCardCron: CAPTURE_CARD_SCAN_CRON,
			weeklyReviewCron: WEEKLY_REVIEW_CRON,
			privacyExportCron: PRIVACY_EXPORT_CRON,
			privacyRetentionCron: PRIVACY_RETENTION_CRON,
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
		process.exitCode = parsed.captureCards
			? await runCaptureCardsOnceCli()
			: await runOnce(parsed.now ? { now: parsed.now } : {});
		return;
	}
	if (parsed.mode === 'writing') {
		process.exitCode = await runWritingOnce();
		return;
	}
	if (parsed.mode === 'challenges') {
		try {
			const summary = await runChallengesOnce();
			process.stdout.write(`${JSON.stringify(summary)}\n`);
			process.exitCode = 0;
		} catch (error) {
			process.stderr.write(`worker: challenges falló (${errorMessage(error)}).\n`);
			process.exitCode = 1;
		}
		return;
	}
	if (parsed.mode === 'weeklyReviews') {
		process.exitCode = await runWeeklyReviewsOnceCli(parsed.now);
		return;
	}
	if (parsed.mode === 'privacy') {
		try {
			const summary = await runPrivacyOnceCli(parsed.now);
			process.stdout.write(`${JSON.stringify(summary)}\n`);
			process.exitCode = 0;
		} catch (error) {
			process.stderr.write(`worker: privacy falló (${errorMessage(error)}).\n`);
			process.exitCode = 1;
		}
		return;
	}
	if (parsed.mode === 'speakingEvaluations') {
		try {
			const summary = await runSpeakingEvaluationsOnce();
			process.stdout.write(`${JSON.stringify(summary)}\n`);
			process.exitCode = 0;
		} catch (error) {
			process.stderr.write(`worker: speaking-evaluations falló (${errorMessage(error)}).\n`);
			process.exitCode = 1;
		}
		return;
	}
	if (parsed.mode === 'speechAssess') {
		try {
			const summary = await runSpeechAssessOnce();
			process.stdout.write(`${JSON.stringify(summary)}\n`);
			process.exitCode = 0;
		} catch (error) {
			process.stderr.write(`worker: speech-assess falló (${errorMessage(error)}).\n`);
			process.exitCode = 1;
		} finally {
			await closeSpeech().catch(() => undefined);
		}
		return;
	}
	if (parsed.mode === 'speechRetention') {
		try {
			const summary = await runSpeechRetentionOnce();
			process.stdout.write(`${JSON.stringify(summary)}\n`);
			process.exitCode = 0;
		} catch (error) {
			process.stderr.write(`worker: speech-retention falló (${errorMessage(error)}).\n`);
			process.exitCode = 1;
		} finally {
			await closeSpeech().catch(() => undefined);
		}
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
