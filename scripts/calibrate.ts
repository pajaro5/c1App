/**
 * H-410 · `pnpm calibrate` — calibración de Writing (evaluacion.md §6, llm.md §5).
 *
 * Uso: pnpm calibrate [--now=<ISO>] [--force] [--external-dir=<carpeta>]
 *
 * - `AI_MODE=fake` (defecto local/CI): proveedor fake determinista
 *   (`LLM_FAKE_PROFILE=pass|fail`); modelo `fake`; no necesita clave.
 * - `AI_MODE=real`: exige `LLM_PROVIDER=deepseek`, `DEEPSEEK_API_KEY`,
 *   `DEEPSEEK_BASE_URL` y `LLM_MODEL`; con HTTP falso en tests se apunta
 *   `DEEPSEEK_BASE_URL` a `http://127.0.0.1:<puerto>`. Si falta una variable,
 *   **sale 2 sin abrir/tocar la BD** (misma regla que el arranque de la app).
 * - Auto-disparo: corre si no hay run, si cambió prompt/rúbrica/anclas/modelo
 *   o si pasaron ≥ 30 días desde el último `run_at`; si no, sale 0 sin
 *   escribir ("up to date"). `--force` corre igual (autoTrigger `manual`).
 * - `--external-dir`: carpeta local (gitignored) con `report.json` (solo
 *   resultado: predicted/reference) o `manifest.json` (textos locales + bands;
 *   se evalúan y no se guardan). Valida que el modelo/rúbrica/prompt/anclas
 *   sean los vigentes y calcula `currentPassing` (§6.4: ≥80 % ±1 y |sesgo|
 *   ≤0,5 en total y cada criterio). Sin carpeta se usa el check de content
 *   (hoy Claude/writing-v1 → `currentPassing=false`).
 * - Guarda `assessment.calibration_runs` con `passed` = §6.1 interno y
 *   `decision=pending`; Pablo/admin aprueba o rechaza en `/admin`.
 * - Salida: resumen JSON seguro (sin textos, bandas por ancla, claves ni
 *   PII). Exit: 0 ok/up-to-date/no pasa; 1 fallo de LLM/BD/calibración;
 *   2 configuración/argumentos/carpeta externa inválida.
 */
import 'dotenv/config';
import { loadAiConfig, AiConfigError } from '../src/lib/server/modules/ai/domain/config';
import { closeAi } from '../src/lib/server/ai';
import { closeContent } from '../src/lib/server/content';
import { closeCalibration, runCalibration, CalibrationError } from '../src/lib/server/calibration';
import type { RunCalibrationResult } from '../src/lib/server/modules/assessment/application/calibration';

const HELP = `pnpm calibrate [--now=<ISO>] [--force] [--external-dir=<carpeta>]

Calibra Writing (24 anclas C-04 + referencia externa) y guarda la corrida en
assessment.calibration_runs. La puerta se aprueba/rechaza en /admin.
Variables: AI_MODE=fake|real, LLM_PROVIDER=deepseek|fake, DEEPSEEK_API_KEY,
DEEPSEEK_BASE_URL, LLM_MODEL, AI_LLM_BUDGET_USD_PER_LEARNER, LLM_FAKE_PROFILE=pass|fail.
Con AI_MODE=real sin variables del proveedor: sale 2 sin tocar la BD.
`;

interface CliOptions {
	now?: Date;
	force: boolean;
	externalDir?: string;
	help: boolean;
}

function fail(code: number, message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(code);
}

function parseArgs(argv: string[]): CliOptions {
	const options: CliOptions = { force: false, help: false };
	for (const arg of argv) {
		if (arg === '--help' || arg === '-h') {
			options.help = true;
			continue;
		}
		if (arg === '--force') {
			options.force = true;
			continue;
		}
		if (arg.startsWith('--now=')) {
			const raw = arg.slice('--now='.length);
			const date = new Date(raw);
			if (!raw || Number.isNaN(date.getTime())) {
				fail(2, 'calibrate: --now debe ser una fecha ISO válida (p. ej. 2026-03-01T00:00:00Z)');
			}
			options.now = date;
			continue;
		}
		if (arg.startsWith('--external-dir=')) {
			const dir = arg.slice('--external-dir='.length);
			if (!dir) fail(2, 'calibrate: --external-dir necesita una carpeta');
			options.externalDir = dir;
			continue;
		}
		fail(2, `calibrate: argumento desconocido: ${arg}`);
	}
	return options;
}

function summarizeRun(result: RunCalibrationResult): Record<string, unknown> {
	if (result.status === 'up_to_date') {
		return {
			status: 'up_to_date',
			runId: result.latest.id,
			runAt: result.latest.runAt.toISOString(),
			promptVersion: result.latest.promptVersion,
			rubricVersion: result.latest.rubricVersion,
			anchorSetVersion: result.latest.anchorSetVersion,
			model: result.latest.model,
			message: 'calibración al día (sin cambios ni mes vencido); no se escribió nada'
		};
	}
	const run = result.run;
	return {
		status: 'ran',
		runId: run.id,
		runAt: run.runAt.toISOString(),
		promptVersion: run.promptVersion,
		rubricVersion: run.rubricVersion,
		anchorSetVersion: run.anchorSetVersion,
		model: run.model,
		passed: run.passed,
		extPassed: run.externalReference.currentPassing,
		externalReference: {
			present: run.externalReference.present,
			current: run.externalReference.current,
			currentPassing: run.externalReference.currentPassing,
			referenceRubric: run.externalReference.referenceRubric,
			note: run.externalReference.note,
			// H-410 bis: recuentos/registro (sin textos ni consignas).
			skipped: run.externalReference.skipped ?? 0,
			legacyTaskRef: run.externalReference.legacyTaskRef ?? null,
			anchorGenre: run.externalReference.anchorGenre ?? null
		},
		total: {
			within1Pct: run.metrics.total.within1Pct,
			exactPct: run.metrics.total.exactPct,
			meanBias: run.metrics.total.meanBias,
			kappa: run.metrics.total.kappa,
			n: run.metrics.total.n
		},
		criteria: run.metrics.criteria,
		autoTrigger: run.autoTrigger,
		decision: run.decision,
		lowConfidence: !(run.passed && run.externalReference.currentPassing),
		message: 'corrida guardada; la puerta queda pendiente de aprobación en /admin'
	};
}

async function main(): Promise<void> {
	const options = parseArgs(process.argv.slice(2));
	if (options.help) {
		process.stdout.write(HELP);
		return;
	}
	// Fail-fast de configuración: con AI_MODE=real y variables ausentes no se
	// abre la BD ni se toca nada (misma regla que el arranque de la app).
	try {
		loadAiConfig();
	} catch (caught) {
		if (caught instanceof AiConfigError) {
			fail(2, `calibrate: ${caught.message}`);
		}
		throw caught;
	}
	try {
		const result = await runCalibration({
			...(options.now ? { now: options.now } : {}),
			force: options.force,
			...(options.externalDir ? { externalDir: options.externalDir } : {})
		});
		process.stdout.write(`${JSON.stringify(summarizeRun(result), null, 2)}\n`);
	} catch (caught) {
		if (caught instanceof CalibrationError) {
			const configError = caught.code === 'invalid_input' || caught.code === 'external_invalid';
			process.stderr.write(`calibrate: ${caught.code}: ${caught.message}\n`);
			process.exitCode = configError ? 2 : 1;
			return;
		}
		// Sin detalles de contenido/PII: solo mensaje genérico del error.
		const message = caught instanceof Error ? caught.message : 'error desconocido';
		process.stderr.write(`calibrate: error: ${message}\n`);
		process.exitCode = 1;
	} finally {
		await Promise.allSettled([closeCalibration(), closeContent(), closeAi()]);
	}
}

await main();
