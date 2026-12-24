/**
 * `pnpm learner:reset <correo> [--yes]` · #190 (fase 2, rama feat/phase2-fixes).
 *
 * Borra el PROGRESO de aprendizaje (evaluación inicial, práctica y plan) de un
 * aprendiz de prueba, conservando su cuenta, invitación, sesión y el contenido.
 * Reutiliza el orquestador de auth-dev: este script no consulta ni borra tablas
 * de módulos por su cuenta ni escribe su propia auditoría.
 *
 * Solo se permite en desarrollo y en el ensayo local, con
 * `ALLOW_LEARNER_RESET=true`. NUNCA debe activarse en producción real: el
 * orquestador y la acción de `/account` comprueban el mismo flag.
 *
 * Uso:
 *   pnpm learner:reset <correo>            pide confirmación por stdin ("yes")
 *   pnpm learner:reset <correo> --yes      sin prompt (scripts/CI)
 *   pnpm learner:reset --help
 *
 * Códigos de salida:
 *   0  OK (o --help)
 *   1  error inesperado (BD/orquestador)
 *   2  uso o configuración incorrectos, o flag ALLOW_LEARNER_RESET apagado
 *   3  no existe una cuenta con ese correo
 *   4  la cuenta existe pero no tiene rol de aprendiz
 *   5  cancelado en el prompt
 *
 * stdout: solo el resumen de éxito (y --help). stderr: prompt, avisos y errores.
 * Nunca se imprime el correo ni datos personales; la auditoría la hace el
 * orquestador con ids internos/evento, sin PII.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import pg from 'pg';
import {
	createLearnerResetFor,
	isLearnerResetAllowed
} from '../src/lib/server/learner-reset';

export const EXIT_CODES = {
	OK: 0,
	ERROR: 1,
	USAGE: 2,
	NOT_FOUND: 3,
	NOT_LEARNER: 4,
	CANCELLED: 5
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

/**
 * Resultado normalizado que el CLI sabe interpretar. `deletedByTable` usa
 * claves "schema.tabla" (p. ej. "learner.learner_items"), sin PII.
 */
export interface LearnerResetSuccess {
	status: 'reset';
	/** Id interno del aprendiz (no es PII); opcional. */
	learnerId?: string;
	/** Filas borradas por tabla, con clave "schema.tabla". */
	deletedByTable: Record<string, number>;
	/** Total opcional; si falta se calcula sumando deletedByTable. */
	total?: number;
	/** Evento de auditoría escrito por el orquestador (p. ej. "learner.progress_reset"). */
	auditAction?: string;
}

export type LearnerResetOutcome =
	| LearnerResetSuccess
	| { status: 'not_found' }
	| { status: 'not_learner' }
	| { status: 'disabled' };

/** Claves que devuelve el orquestador (tabla sin esquema) → "schema.tabla". */
const SCHEMA_BY_TABLE: Record<string, string> = {
	placement_sessions: 'assessment',
	estimates: 'assessment',
	score_observations: 'assessment',
	learner_items: 'learner',
	profiles: 'learner',
	plan_snapshots: 'planning',
	plan_adjustments: 'planning',
	slot_completions: 'planning'
};

/**
 * Normaliza los recuentos del orquestador a "schema.tabla". Acepta ya claves
 * con esquema; ignora valores no numéricos (nunca inventa filas).
 */
export function normalizeDeletedByTable(deleted: unknown): Record<string, number> {
	const out: Record<string, number> = {};
	if (!deleted || typeof deleted !== 'object') return out;
	for (const [rawKey, rawValue] of Object.entries(deleted as Record<string, unknown>)) {
		if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) continue;
		const schema = SCHEMA_BY_TABLE[rawKey];
		const key = rawKey.includes('.') || !schema ? rawKey : `${schema}.${rawKey}`;
		out[key] = (out[key] ?? 0) + rawValue;
	}
	return out;
}

export type ResetByEmail = (email: string) => Promise<LearnerResetOutcome>;

export interface CliRuntime {
	/** Crea (perezosamente) el orquestador ya conectado a la base. */
	createReset(): Promise<ResetByEmail>;
	close?(): Promise<void>;
}

export interface CliIo {
	argv: string[];
	env: NodeJS.ProcessEnv;
	stdin: NodeJS.ReadableStream;
	stdout: { write(chunk: string): unknown };
	stderr: { write(chunk: string): unknown };
}

export const USAGE = `Uso: pnpm learner:reset <correo> [--yes|-y]

Borra el progreso de aprendizaje (evaluación inicial, práctica y plan) de un
aprendiz de prueba; conserva su cuenta, invitación, sesión y el contenido.

Solo funciona con ALLOW_LEARNER_RESET=true (desarrollo y ensayo local; NUNCA
en producción real).

Opciones:
  --yes, -y   no pedir confirmación (para scripts)
  --help, -h  mostrar esta ayuda

Sin --yes se pide confirmación por stdin: escribe "yes" para continuar.

Códigos de salida:
  0 OK · 1 error inesperado · 2 uso/config o flag apagado
  3 correo inexistente · 4 la cuenta no es de aprendiz · 5 cancelado
`;

export const FLAG_OFF_MESSAGE =
	'learner:reset: ALLOW_LEARNER_RESET no está activado; solo se permite en desarrollo/ensayo local con ALLOW_LEARNER_RESET=true (nunca en producción real).';
export const NOT_FOUND_MESSAGE = 'learner:reset: no existe una cuenta con ese correo.';
export const NOT_LEARNER_MESSAGE =
	'learner:reset: la cuenta existe pero no tiene rol de aprendiz; no se ha borrado nada.';
export const CANCELLED_MESSAGE = 'learner:reset: cancelado; no se ha borrado nada.';
export const INTERNAL_ERROR_MESSAGE =
	'learner:reset: no se pudo completar el reset; no se ha borrado nada (error interno).';

export const CONFIRM_PROMPT =
	'learner:reset: vas a borrar el progreso de aprendizaje (evaluación inicial, práctica y plan) de la cuenta indicada. La cuenta, la invitación, la sesión y el contenido se conservan. Escribe "yes" para continuar: ';

/**
 * Flag: mismo criterio que el orquestador (`isLearnerResetAllowed`): solo
 * `ALLOW_LEARNER_RESET=true` (trim + minúsculas) lo activa; `1`, `yes` o vacío
 * lo dejan apagado. La CLI lo comprueba antes de conectar a la base.
 */
export function isLearnerResetEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return isLearnerResetAllowed(env);
}

export type ParsedArgs =
	| { kind: 'help' }
	| { kind: 'run'; email: string; yes: boolean }
	| { kind: 'error'; message: string };

/** Argumentos: exactamente un correo; --yes/-y y --help/-h; nada más. */
export function parseArgs(argv: string[]): ParsedArgs {
	let yes = false;
	let help = false;
	const positionals: string[] = [];
	for (const arg of argv) {
		if (arg === '--yes' || arg === '-y') yes = true;
		else if (arg === '--help' || arg === '-h') help = true;
		else if (arg.startsWith('-')) return { kind: 'error', message: `opción desconocida: ${arg}` };
		else positionals.push(arg);
	}
	if (help) return { kind: 'help' };
	if (positionals.length === 0) return { kind: 'error', message: 'falta el correo del aprendiz' };
	if (positionals.length > 1) return { kind: 'error', message: 'solo se admite un correo' };
	const email = positionals[0].trim();
	if (!email) return { kind: 'error', message: 'falta el correo del aprendiz' };
	return { kind: 'run', email, yes };
}

/**
 * Pregunta por stdin (funciona con TTY y con pipe). Acepta `yes` o `y`
 * (trim, sin distinguir mayúsculas). Cualquier otra respuesta o EOF cancela.
 * El prompt se escribe en stderr para no contaminar stdout.
 */
export function askConfirmation(
	input: NodeJS.ReadableStream,
	output: { write(chunk: string): unknown }
): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const rl = createInterface({ input, terminal: false });
		const finish = (value: boolean) => {
			if (settled) return;
			settled = true;
			try {
				rl.close();
			} catch {
				/* ignore */
			}
			resolve(value);
		};
		output.write(CONFIRM_PROMPT);
		rl.once('line', (line) => {
			const answer = String(line).trim().toLowerCase();
			finish(answer === 'yes' || answer === 'y');
		});
		rl.once('close', () => finish(false));
	});
}

/** Resumen legible de éxito: filas por tabla + total + auditoría (sin PII). */
export function formatSummary(outcome: LearnerResetSuccess): string {
	const rows = Object.entries(outcome.deletedByTable ?? {})
		.filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
		.sort(([a], [b]) => a.localeCompare(b));
	const sum = rows.reduce((total, [, count]) => total + count, 0);
	const total = typeof outcome.total === 'number' && Number.isFinite(outcome.total) ? outcome.total : sum;
	const lines = ['learner:reset: OK'];
	for (const [table, count] of rows) {
		lines.push(`  ${table}: ${count} ${count === 1 ? 'fila' : 'filas'}`);
	}
	lines.push(`  total: ${total} ${total === 1 ? 'fila borrada' : 'filas borradas'}`);
	lines.push(
		outcome.auditAction
			? `  auditoría: registrada (${outcome.auditAction})`
			: '  auditoría: registrada'
	);
	return `${lines.join('\n')}\n`;
}

class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigError';
	}
}

/**
 * Ejecuta la CLI con IO y runtime inyectables (tests sin procesos ni BD).
 * Devuelve el código de salida; no llama a process.exit.
 */
export async function runLearnerResetCli(io: CliIo, runtime: CliRuntime): Promise<ExitCode> {
	const parsed = parseArgs(io.argv);
	if (parsed.kind === 'help') {
		io.stdout.write(USAGE);
		return EXIT_CODES.OK;
	}
	if (parsed.kind === 'error') {
		io.stderr.write(`learner:reset: ${parsed.message}.\n\n${USAGE}`);
		return EXIT_CODES.USAGE;
	}
	if (!isLearnerResetEnabled(io.env)) {
		io.stderr.write(`${FLAG_OFF_MESSAGE}\n`);
		return EXIT_CODES.USAGE;
	}
	// Primero confirmar; si se cancela no se conecta ni se toca la BD.
	if (!parsed.yes) {
		const confirmed = await askConfirmation(io.stdin, io.stderr);
		if (!confirmed) {
			io.stderr.write(`${CANCELLED_MESSAGE}\n`);
			return EXIT_CODES.CANCELLED;
		}
	}
	let reset: ResetByEmail;
	try {
		reset = await runtime.createReset();
	} catch (error) {
		if (error instanceof ConfigError) {
			io.stderr.write(`learner:reset: ${error.message}\n`);
			return EXIT_CODES.USAGE;
		}
		io.stderr.write(`${INTERNAL_ERROR_MESSAGE}\n`);
		return EXIT_CODES.ERROR;
	}
	try {
		const outcome = await reset(parsed.email);
		switch (outcome.status) {
			case 'reset':
				io.stdout.write(formatSummary(outcome));
				return EXIT_CODES.OK;
			case 'not_found':
				io.stderr.write(`${NOT_FOUND_MESSAGE}\n`);
				return EXIT_CODES.NOT_FOUND;
			case 'not_learner':
				io.stderr.write(`${NOT_LEARNER_MESSAGE}\n`);
				return EXIT_CODES.NOT_LEARNER;
			case 'disabled':
				io.stderr.write(`${FLAG_OFF_MESSAGE}\n`);
				return EXIT_CODES.USAGE;
			default:
				io.stderr.write(`${INTERNAL_ERROR_MESSAGE}\n`);
				return EXIT_CODES.ERROR;
		}
	} catch (error) {
		// El orquestador también exige el flag: si lo rechaza por eso, salida 2.
		if (
			error instanceof Error &&
			(error.name === 'LearnerResetUnavailableError' ||
				error.name === 'LearnerResetDisabledError' ||
				/ALLOW_LEARNER_RESET/.test(error.message))
		) {
			io.stderr.write(`${FLAG_OFF_MESSAGE}\n`);
			return EXIT_CODES.USAGE;
		}
		io.stderr.write(`${INTERNAL_ERROR_MESSAGE}\n`);
		return EXIT_CODES.ERROR;
	}
}

/* -------------------------------------------------------------------------- */
/* Runtime real: pool de PostgreSQL + orquestador de auth-dev                 */
/* -------------------------------------------------------------------------- */

/** Adapta el resultado del orquestador al contrato del CLI (sin PII). */
export function adaptOrchestratorOutcome(raw: unknown): LearnerResetOutcome {
	if (!raw || typeof raw !== 'object') {
		throw new Error('Resultado inesperado del orquestador.');
	}
	const record = raw as Record<string, unknown>;
	const status = record.status;
	if (status === 'reset') {
		return {
			status: 'reset',
			...(typeof record.learnerId === 'string' ? { learnerId: record.learnerId } : {}),
			deletedByTable: normalizeDeletedByTable(record.deleted),
			...(typeof record.total === 'number' && Number.isFinite(record.total)
				? { total: record.total }
				: {}),
			...(typeof record.auditAction === 'string' ? { auditAction: record.auditAction } : {})
		};
	}
	if (status === 'not_found' || status === 'not_learner' || status === 'disabled') {
		return { status };
	}
	throw new Error('Estado inesperado del orquestador.');
}

function createRuntime(): CliRuntime {
	let pool: pg.Pool | null = null;
	return {
		async createReset() {
			const databaseUrl = process.env.DATABASE_URL?.trim();
			if (!databaseUrl) {
				throw new ConfigError('falta DATABASE_URL en el entorno.');
			}
			const created = new pg.Pool({ connectionString: databaseUrl });
			pool = created;
			// Orquestador de auth-dev: mismo que usa la acción de /account y la
			// misma auditoría (learner.progress_reset), sin PII.
			const orchestrator = createLearnerResetFor(created);
			return async (email: string) =>
				adaptOrchestratorOutcome(
					await orchestrator.resetByEmail(email, { source: 'cli', actorId: null })
				);
		},
		async close() {
			const current = pool;
			pool = null;
			if (current) await current.end();
		}
	};
}

async function main(): Promise<void> {
	const runtime = createRuntime();
	let code: ExitCode;
	try {
		code = await runLearnerResetCli(
			{
				argv: process.argv.slice(2),
				env: process.env,
				stdin: process.stdin,
				stdout: process.stdout,
				stderr: process.stderr
			},
			runtime
		);
	} catch {
		code = EXIT_CODES.ERROR;
	} finally {
		await runtime.close?.().catch(() => undefined);
	}
	process.exitCode = code;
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
	main().catch(() => {
		process.stderr.write(`${INTERNAL_ERROR_MESSAGE}\n`);
		process.exitCode = EXIT_CODES.ERROR;
	});
}
