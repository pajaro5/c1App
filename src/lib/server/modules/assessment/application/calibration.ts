/**
 * H-410 · Servicio de calibración de Writing (evaluacion.md §6, llm.md §5).
 *
 * - `runCalibration`: dispara (o no) según auto-disparo: sin run, cambio de
 *   prompt/rúbrica/anclas/modelo, o ≥ 30 días; `force` corre con `manual`.
 *   Evalúa las 24 anclas de calibración de Writing, calcula métricas §6.1
 *   (`passed`), resuelve la referencia externa §6.4 (`currentPassing`) y
 *   guarda `assessment.calibration_runs` con decisión `pending`.
 * - Referencia externa: los textos de Cambridge NO viven en el repo. Sin
 *   carpeta local se usa lo que expone content (hoy Claude/writing-v1 →
 *   `current=false`, `currentPassing=false`). Con `externalDir`:
 *   - `report.json` {rubricVersion, model, promptVersion?, anchorSetVersion?,
 *     samples:[{ref, predicted:[4], reference:[4]}]} → solo resultado;
 *   - o `manifest.json` {…, samples:[{ref, genre, taskRef, text, bands:[4]}]}
 *     → se evalúan los textos (nunca se guardan) y se comparan con `bands`.
 *   Ambos exigen que la combinación (modelo/prompt/rúbrica/anclas) sea la
 *   vigente; `currentPassing` = pasa §6.4 (≥80 % ±1 y |sesgo| ≤0,5 total y por
 *   criterio).
 * - `getAdminCalibration`: estado de puerta actual (run vigente o último),
 *   `lowConfidence = state!=='approved' || !run.passes || !currentPassing`;
 *   nunca expone textos, bandas por ancla, claves ni emails.
 * - `decideCalibration`: aprobar/rechazar el run vigente `pending`; rechazar
 *   exige motivo; 409 (`already_decided`) / `stale` si el combo cambió; un run
 *   nuevo vuelve a `pending`. La auditoría la escribe la ruta admin
 *   (identidad, sin PII).
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type {
	EvaluationContentGateway,
	EvaluationExternalReference,
	EvaluationGenrePack,
	WritingEvaluator
} from '../../../ports/ai';
import {
	computeScoreMetrics,
	internalMetricsPass,
	sameCombo,
	summarizeExternalPairs,
	type CalibrationPair,
	type CalibrationScoreMetrics
} from '../domain/calibration';
import type {
	CalibrationExternalRecord,
	CalibrationRepository,
	CalibrationRunRecord,
	CalibrationTargetMetrics
} from '../../../ports/assessment-calibration';

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_DAYS = 30;
const MAX_REASON_LENGTH = 500;
/** Criterios de Writing en el orden de la rúbrica `writing-v2` (H-002: sin importar otro módulo). */
const WRITING_CRITERIA = [
	'content',
	'communicative_achievement',
	'organisation',
	'language'
] as const;
type WritingCriterion = (typeof WRITING_CRITERIA)[number];

export type CalibrationErrorCode =
	| 'invalid_input'
	| 'no_run'
	| 'already_decided'
	| 'stale'
	| 'llm_failed'
	| 'external_invalid'
	| 'content_unavailable';

export class CalibrationError extends Error {
	readonly code: CalibrationErrorCode;
	constructor(code: CalibrationErrorCode, message?: string) {
		super(message ?? `Calibration error: ${code}`);
		this.name = 'CalibrationError';
		this.code = code;
	}
}

export interface CalibrationCombo {
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	model: string;
}

export interface CalibrationServiceDeps {
	repository: CalibrationRepository;
	content: EvaluationContentGateway;
	evaluator: WritingEvaluator;
	/** Modelo vigente (`fake` o LLM_MODEL). */
	model: string;
	clock?: { now(): Date };
	ids?: { next(): string };
}

export interface AdminCalibrationRunView {
	id: string;
	createdAt: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	model: string;
	externalReference: {
		present: boolean;
		current: boolean;
		currentPassing: boolean;
		referenceRubric: string | null;
		note: string | null;
	};
	total: {
		within1Pct: number;
		exactPct: number;
		meanBias: number;
		kappa: number | null;
		reliabilityPct: number | null;
		n: number;
	};
	criteria: Array<{
		code: string;
		within1Pct: number;
		exactPct: number;
		meanBias: number;
		n: number;
	}>;
	passes: boolean;
	lowConfidence: boolean;
	autoTrigger: { reason: string; at: string } | null;
}

export interface AdminCalibrationView {
	state: 'empty' | 'pending' | 'approved' | 'rejected';
	current: boolean;
	lowConfidence: boolean;
	run: AdminCalibrationRunView | null;
	decision: {
		decision: 'approved' | 'rejected';
		decidedAt: string | null;
		decidedBy: string | null;
		reason: string | null;
	} | null;
}

export type RunCalibrationResult =
	| { status: 'ran'; run: CalibrationRunRecord }
	| { status: 'up_to_date'; latest: CalibrationRunRecord };

export interface RunCalibrationInput {
	now?: Date;
	force?: boolean;
	/** Carpeta local gitignored con report.json o manifest.json (tests/§6.4). */
	externalDir?: string | null;
}

export interface CalibrationService {
	runCalibration(input?: RunCalibrationInput): Promise<RunCalibrationResult>;
	getAdminCalibration(): Promise<AdminCalibrationView>;
	decideCalibration(input: {
		decision: 'approved' | 'rejected';
		reason?: string | null;
		now?: Date;
		decidedBy?: string | null;
	}): Promise<AdminCalibrationView>;
	currentCombo(): Promise<CalibrationCombo>;
}

function toTargetMetrics(metrics: CalibrationScoreMetrics): CalibrationTargetMetrics {
	return {
		total: { ...metrics.total },
		criteria: metrics.criteria.map((criterion) => ({ ...criterion }))
	};
}

function pairsFromBands(
	expectedBands: Record<string, unknown>,
	actualBands: Record<string, number>
): CalibrationPair[] {
	const pairs: CalibrationPair[] = [];
	for (const criterion of WRITING_CRITERIA) {
		const expected = Number(expectedBands[criterion]);
		const actual = Number(actualBands[criterion]);
		if (!Number.isFinite(expected) || !Number.isFinite(actual)) continue;
		pairs.push({ criterion, expected, actual });
	}
	return pairs;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bandArray(value: unknown, length: number): number[] | null {
	if (!Array.isArray(value) || value.length !== length) return null;
	const numbers = value.map((entry) => Number(entry));
	if (numbers.some((entry) => !Number.isFinite(entry) || entry < 0 || entry > 5)) return null;
	return numbers;
}

function arrayToBands(values: number[]): Record<WritingCriterion, number> {
	const result = {} as Record<WritingCriterion, number>;
	WRITING_CRITERIA.forEach((criterion, index) => {
		result[criterion] = values[index] ?? 0;
	});
	return result;
}

async function readJsonFile(path: string): Promise<unknown> {
	try {
		const raw = await readFile(path, 'utf8');
		// Tolerar BOM (editores/Windows) sin tocar el contenido.
		const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
		return JSON.parse(text) as unknown;
	} catch {
		return null;
	}
}

function assertComboMatches(
	input: { rubricVersion?: unknown; model?: unknown; promptVersion?: unknown; anchorSetVersion?: unknown },
	combo: CalibrationCombo,
	genre: EvaluationGenrePack
): void {
	if (typeof input.rubricVersion === 'string' && input.rubricVersion !== genre.rubricVersion) {
		throw new CalibrationError('external_invalid', 'external rubricVersion no es la vigente');
	}
	if (typeof input.model === 'string' && input.model !== combo.model) {
		throw new CalibrationError('external_invalid', 'external model no es el vigente');
	}
	if (typeof input.promptVersion === 'string' && input.promptVersion !== combo.promptVersion) {
		throw new CalibrationError('external_invalid', 'external promptVersion no es la vigente');
	}
	if (
		typeof input.anchorSetVersion === 'string' &&
		input.anchorSetVersion !== combo.anchorSetVersion
	) {
		throw new CalibrationError('external_invalid', 'external anchorSetVersion no es la vigente');
	}
	if (input.rubricVersion !== genre.rubricVersion) {
		throw new CalibrationError('external_invalid', 'external rubricVersion es obligatoria y debe ser la vigente');
	}
}

export function createCalibrationService(deps: CalibrationServiceDeps): CalibrationService {
	const { repository, content, evaluator } = deps;
	const clock = deps.clock ?? { now: () => new Date() };
	const ids = deps.ids ?? { next: () => randomUUID() };

	async function loadWriting(): Promise<EvaluationGenrePack> {
		try {
			const pack = await content.calibrationPack();
			const writing = pack.writing;
			if (!writing || !Array.isArray(writing.calibrationAnchors)) {
				throw new Error('sin writing');
			}
			return writing;
		} catch {
			throw new CalibrationError('content_unavailable', 'C-04/rúbrica no disponible');
		}
	}

	async function currentCombo(): Promise<CalibrationCombo> {
		const writing = await loadWriting();
		return {
			promptVersion: writing.promptVersion,
			rubricVersion: writing.rubricVersion,
			anchorSetVersion: writing.anchorSetVersion,
			model: deps.model
		};
	}

	function triggerFor(input: {
		latest: CalibrationRunRecord | null;
		combo: CalibrationCombo;
		now: Date;
		force: boolean;
	}): { run: true; reason: string; at: string } | { run: false } {
		const { latest, combo, now, force } = input;
		const at = now.toISOString();
		if (force || !latest) return { run: true, reason: 'manual', at };
		if (latest.model !== combo.model) return { run: true, reason: 'model_changed', at };
		if (latest.anchorSetVersion !== combo.anchorSetVersion) {
			return { run: true, reason: 'anchors_changed', at };
		}
		if (latest.rubricVersion !== combo.rubricVersion) {
			return { run: true, reason: 'rubric_changed', at };
		}
		if (latest.promptVersion !== combo.promptVersion) {
			return { run: true, reason: 'prompt_changed', at };
		}
		if (now.getTime() - latest.runAt.getTime() >= MONTH_DAYS * DAY_MS) {
			return { run: true, reason: 'monthly', at };
		}
		return { run: false };
	}

	/**
	 * H-410 bis · validación pura (sin LLM/BD) de `externalDir` ANTES de las 24
	 * anclas internas: fail-fast si report/manifest/combo/campos/bands/genre/
	 * taskText son inválidos o si no queda ninguna muestra evaluable. Devuelve
	 * el plan de muestras externas (sin textos en logs/registro).
	 */
	type PreparedManifestSample = {
		text: string;
		bands: number[];
		genre: string;
		taskRef: string;
		taskText?: string;
	};
	type PreparedExternal =
		| { kind: 'none' }
		| { kind: 'report'; record: CalibrationExternalRecord }
		| {
				kind: 'manifest';
				samples: PreparedManifestSample[];
				skipped: number;
				legacyTaskRefs: string[];
				anchorFallback: 'essay' | null;
		  };

	const CANONICAL_GENRES = ['essay', 'email_letter', 'report', 'review', 'proposal'] as const;

	async function prepareExternalReference(input: {
		externalDir: string | null | undefined;
		writing: EvaluationGenrePack;
		combo: CalibrationCombo;
	}): Promise<PreparedExternal> {
		const { externalDir, writing, combo } = input;
		if (!externalDir) return { kind: 'none' };
		const dir = resolve(externalDir);
		const report = await readJsonFile(join(dir, 'report.json'));
		if (report !== null) {
			if (!isRecord(report) || !Array.isArray(report.samples)) {
				throw new CalibrationError('external_invalid', 'report.json inválido');
			}
			assertComboMatches(report, combo, writing);
			const pairs: CalibrationPair[] = [];
			for (const sample of report.samples) {
				if (!isRecord(sample)) continue;
				const predicted = bandArray(sample.predicted, WRITING_CRITERIA.length);
				const reference = bandArray(sample.reference, WRITING_CRITERIA.length);
				if (!predicted || !reference) {
					throw new CalibrationError('external_invalid', 'bandas de muestra inválidas');
				}
				WRITING_CRITERIA.forEach((criterion, index) => {
					pairs.push({ criterion, expected: reference[index], actual: predicted[index] });
				});
			}
			if (pairs.length === 0) {
				throw new CalibrationError('external_invalid', 'report.json sin muestras');
			}
			const summary = summarizeExternalPairs(pairs, WRITING_CRITERIA);
			const record: CalibrationExternalRecord = {
				present: true,
				current: true,
				currentPassing: summary.passed,
				referenceRubric: writing.rubricVersion,
				note: 'local external reference report (Cambridge texts not in repo)',
				source: 'local-dir',
				model: combo.model,
				summary,
				skipped: 0,
				legacyTaskRef: null,
				anchorGenre: null
			};
			return { kind: 'report', record };
		}
		const manifest = await readJsonFile(join(dir, 'manifest.json'));
		if (manifest === null) {
			throw new CalibrationError(
				'external_invalid',
				'externalDir debe contener report.json o manifest.json'
			);
		}
		if (!isRecord(manifest) || !Array.isArray(manifest.samples)) {
			throw new CalibrationError('external_invalid', 'manifest.json inválido');
		}
		assertComboMatches(manifest, combo, writing);
		const samples: PreparedManifestSample[] = [];
		let skipped = 0;
		const legacyTaskRefs: string[] = [];
		let anchorFallback: 'essay' | null = null;
		for (const sample of manifest.samples) {
			if (!isRecord(sample)) continue;
			if (typeof sample.genre !== 'string' || sample.genre.trim().length === 0) {
				throw new CalibrationError('external_invalid', 'muestra externa sin genre');
			}
			const rawGenre = sample.genre.trim().toLowerCase().replace(/\s+/g, '_');
			const genre = rawGenre === 'email/letter' ? 'email_letter' : rawGenre;
			if (!(CANONICAL_GENRES as readonly string[]).includes(genre)) {
				throw new CalibrationError('external_invalid', 'muestra externa con genre inválido');
			}
			if (sample.taskText !== undefined && sample.taskText !== null && typeof sample.taskText !== 'string') {
				throw new CalibrationError('external_invalid', 'muestra externa con taskText inválido');
			}
			const taskText = typeof sample.taskText === 'string' ? sample.taskText.trim() : '';
			if (taskText.length > 2000) {
				throw new CalibrationError('external_invalid', 'muestra externa con taskText > 2000');
			}
			if (sample.taskRef !== undefined && sample.taskRef !== null && typeof sample.taskRef !== 'string') {
				throw new CalibrationError('external_invalid', 'muestra externa con taskRef inválido');
			}
			const explicitTaskRef =
				typeof sample.taskRef === 'string' && sample.taskRef.trim().length > 0
					? sample.taskRef.trim()
					: null;
			const text = typeof sample.text === 'string' ? sample.text : '';
			const bands = bandArray(sample.bands, WRITING_CRITERIA.length);
			if (!text || !bands) {
				throw new CalibrationError('external_invalid', 'muestra externa sin text/bands');
			}
			if (taskText.length > 0) {
				samples.push({
					text,
					bands,
					genre,
					taskRef: explicitTaskRef ?? 'external',
					taskText
				});
				if (genre === 'report' || genre === 'review' || genre === 'proposal') {
					anchorFallback = 'essay';
				}
			} else if (explicitTaskRef && (genre === 'essay' || genre === 'email_letter')) {
				samples.push({ text, bands, genre, taskRef: explicitTaskRef });
				legacyTaskRefs.push(explicitTaskRef);
			} else {
				// Sin consigna (6 handbook) o report/review/proposal sin taskText: skip.
				skipped += 1;
			}
		}
		if (samples.length === 0) {
			throw new CalibrationError('external_invalid', 'manifest.json sin muestras evaluables');
		}
		return { kind: 'manifest', samples, skipped, legacyTaskRefs, anchorFallback };
	}

	/** Evalúa SOLO las muestras externas ya validadas (después de §6.1). */
	async function evaluatePreparedManifest(
		prepared: Extract<PreparedExternal, { kind: 'manifest' }>,
		writing: EvaluationGenrePack,
		combo: CalibrationCombo
	): Promise<CalibrationExternalRecord> {
		const pairs: CalibrationPair[] = [];
		for (const sample of prepared.samples) {
			const result = await evaluator.evaluateWriting({
				text: sample.text,
				genre: sample.genre,
				taskRef: sample.taskRef,
				...(sample.taskText !== undefined ? { taskText: sample.taskText } : {}),
				purpose: 'external_reference',
				calibration: { expectedBands: arrayToBands(sample.bands) }
			});
			if (result.status !== 'ok') {
				throw new CalibrationError(
					'llm_failed',
					result.status === 'error' ? `evaluador: ${result.code}` : 'evaluador: not_authorized'
				);
			}
			pairs.push(...pairsFromBands(arrayToBands(sample.bands), result.bands));
		}
		const summary = summarizeExternalPairs(pairs, WRITING_CRITERIA);
		const noteParts = ['local external reference run (Cambridge texts not stored)'];
		if (prepared.skipped > 0) noteParts.push(`skipped ${prepared.skipped} without taskText`);
		if (prepared.legacyTaskRefs.length > 0) {
			noteParts.push(`legacy taskRef used: ${prepared.legacyTaskRefs.join(', ')}`);
		}
		if (prepared.anchorFallback === 'essay') noteParts.push('essay prompt anchors fallback');
		return {
			present: true,
			current: true,
			currentPassing: prepared.skipped === 0 && summary.passed,
			referenceRubric: writing.rubricVersion,
			note: noteParts.join('; '),
			source: 'local-dir',
			model: combo.model,
			summary,
			skipped: prepared.skipped,
			legacyTaskRef: prepared.legacyTaskRefs.length > 0 ? prepared.legacyTaskRefs : null,
			anchorGenre: prepared.anchorFallback
		};
	}

	async function resolveExternalReference(input: {
		externalDir: string | null | undefined;
		packExternal: EvaluationExternalReference;
		writing: EvaluationGenrePack;
		combo: CalibrationCombo;
	}): Promise<CalibrationExternalRecord> {
		const { externalDir, writing, combo } = input;
		if (externalDir) {
			const dir = resolve(externalDir);
			const report = await readJsonFile(join(dir, 'report.json'));
			if (report !== null) {
				if (!isRecord(report) || !Array.isArray(report.samples)) {
					throw new CalibrationError('external_invalid', 'report.json inválido');
				}
				assertComboMatches(report, combo, writing);
				const pairs: CalibrationPair[] = [];
				for (const sample of report.samples) {
					if (!isRecord(sample)) continue;
					const predicted = bandArray(sample.predicted, WRITING_CRITERIA.length);
					const reference = bandArray(sample.reference, WRITING_CRITERIA.length);
					if (!predicted || !reference) {
						throw new CalibrationError('external_invalid', 'bandas de muestra inválidas');
					}
					WRITING_CRITERIA.forEach((criterion, index) => {
						pairs.push({
							criterion,
							expected: reference[index],
							actual: predicted[index]
						});
					});
				}
				if (pairs.length === 0) {
					throw new CalibrationError('external_invalid', 'report.json sin muestras');
				}
				const summary = summarizeExternalPairs(pairs, WRITING_CRITERIA);
				return {
					present: true,
					current: true,
					currentPassing: summary.passed,
					referenceRubric: writing.rubricVersion,
					note: 'local external reference report (Cambridge texts not in repo)',
					source: 'local-dir',
					model: combo.model,
					summary,
					skipped: 0,
					legacyTaskRef: null,
					anchorGenre: null
				};
			}
			const manifest = await readJsonFile(join(dir, 'manifest.json'));
			if (manifest === null) {
				throw new CalibrationError(
					'external_invalid',
					'externalDir debe contener report.json o manifest.json'
				);
			}
			if (!isRecord(manifest) || !Array.isArray(manifest.samples)) {
				throw new CalibrationError('external_invalid', 'manifest.json inválido');
			}
			assertComboMatches(manifest, combo, writing);
			// H-410 bis · consigna y género reales por muestra:
			// - `taskText` trim 1–2000; vacío/espacios = ausente; >2000 → external_invalid.
			// - `genre` real canónico (essay|email_letter|report|review|proposal;
			//   alias email/letter→email_letter); ausente/desconocido/long_turn → invalid.
			// - sin `taskText`: legacy SOLO con taskRef explícito + essay/email_letter;
			//   report/review/proposal sin consigna o sin taskRef → skip (sin AT-E2).
			const pairs: CalibrationPair[] = [];
			let skipped = 0;
			const legacyTaskRefs: string[] = [];
			let anchorFallback: 'essay' | 'email_letter' | null = null;
			for (const sample of manifest.samples) {
				if (!isRecord(sample)) continue;
				if (typeof sample.genre !== 'string' || sample.genre.trim().length === 0) {
					throw new CalibrationError('external_invalid', 'muestra externa sin genre');
				}
				const rawGenre = sample.genre.trim().toLowerCase().replace(/\s+/g, '_');
				const genre = rawGenre === 'email/letter' ? 'email_letter' : rawGenre;
				if (!['essay', 'email_letter', 'report', 'review', 'proposal'].includes(genre)) {
					throw new CalibrationError('external_invalid', 'muestra externa con genre inválido');
				}
				if (sample.taskText !== undefined && sample.taskText !== null && typeof sample.taskText !== 'string') {
					throw new CalibrationError('external_invalid', 'muestra externa con taskText inválido');
				}
				const taskText = typeof sample.taskText === 'string' ? sample.taskText.trim() : '';
				if (taskText.length > 2000) {
					throw new CalibrationError('external_invalid', 'muestra externa con taskText > 2000');
				}
				const explicitTaskRef =
					typeof sample.taskRef === 'string' && sample.taskRef.trim().length > 0
						? sample.taskRef.trim()
						: null;
				let taskRef: string;
				let promptTaskText: string | undefined;
				if (taskText.length > 0) {
					taskRef = explicitTaskRef ?? 'external';
					promptTaskText = taskText;
					if (genre === 'report' || genre === 'review' || genre === 'proposal') {
						anchorFallback = 'essay';
					}
				} else if (explicitTaskRef && (genre === 'essay' || genre === 'email_letter')) {
					// Compatibilidad H-410: sin taskText, taskRef explícito de content.
					taskRef = explicitTaskRef;
					promptTaskText = undefined;
					legacyTaskRefs.push(explicitTaskRef);
				} else {
					// Sin consigna (p. ej. 6 del handbook) o report/review/proposal sin
					// taskText: se omite; nunca fallback a AT-E2 ni llamada al LLM.
					skipped += 1;
					continue;
				}
				const text = typeof sample.text === 'string' ? sample.text : '';
				const bands = bandArray(sample.bands, WRITING_CRITERIA.length);
				if (!text || !bands) {
					throw new CalibrationError('external_invalid', 'muestra externa sin text/bands');
				}
				const result = await evaluator.evaluateWriting({
					text,
					genre,
					taskRef,
					...(promptTaskText !== undefined ? { taskText: promptTaskText } : {}),
					purpose: 'external_reference',
					calibration: { expectedBands: arrayToBands(bands) }
				});
				if (result.status !== 'ok') {
					throw new CalibrationError(
						'llm_failed',
						result.status === 'error' ? `evaluador: ${result.code}` : 'evaluador: not_authorized'
					);
				}
				pairs.push(...pairsFromBands(arrayToBands(bands), result.bands));
			}
			if (pairs.length === 0) {
				throw new CalibrationError('external_invalid', 'manifest.json sin muestras evaluables');
			}
			const summary = summarizeExternalPairs(pairs, WRITING_CRITERIA);
			const noteParts = ['local external reference run (Cambridge texts not stored)'];
			if (skipped > 0) noteParts.push(`skipped ${skipped} without taskText`);
			if (legacyTaskRefs.length > 0) noteParts.push(`legacy taskRef used: ${legacyTaskRefs.join(', ')}`);
			if (anchorFallback === 'essay') noteParts.push('essay prompt anchors fallback');
			return {
				present: true,
				current: true,
				// Check incompleto si se omitió alguna muestra; solo pasa con skipped=0.
				currentPassing: skipped === 0 && summary.passed,
				referenceRubric: writing.rubricVersion,
				note: noteParts.join('; '),
				source: 'local-dir',
				model: combo.model,
				summary,
				skipped,
				legacyTaskRef: legacyTaskRefs.length > 0 ? legacyTaskRefs : null,
				anchorGenre: anchorFallback
			};
		}
		const base = input.packExternal;
		const present = base?.present === true;
		const current = present && base?.current === true;
		const currentPassing = current && base?.currentPassing === true;
		const checkRubric =
			base?.check && typeof base.check.rubric === 'string' ? base.check.rubric : null;
		return {
			present,
			current,
			currentPassing,
			referenceRubric: base?.referenceRubric ?? checkRubric,
			note:
				base?.note ??
				(currentPassing
					? null
					: 'External reference (Cambridge samples) with the current combination is pending'),
			source: present ? 'content' : 'none',
			model: null,
			...(base?.check ? { summary: base.check.summary ?? null, externalCheckRubric: checkRubric } : {})
		};
	}

	async function runCalibration(input: RunCalibrationInput = {}): Promise<RunCalibrationResult> {
		const now = input.now ?? clock.now();
		const writing = await loadWriting();
		const combo: CalibrationCombo = {
			promptVersion: writing.promptVersion,
			rubricVersion: writing.rubricVersion,
			anchorSetVersion: writing.anchorSetVersion,
			model: deps.model
		};
		// H-410 bis · fail-fast: validar externalDir ANTES de §6.1 (sin LLM, sin
		// ledger, sin calibration_runs ni escrituras). Un externalDir inválido
		// aborta aunque las anclas internas pudieran evaluarse.
		const preparedExternal = await prepareExternalReference({
			externalDir: input.externalDir,
			writing,
			combo
		});
		const latest = await repository.latest();
		const trigger = triggerFor({
			latest,
			combo,
			now,
			force: input.force === true
		});
		if (!trigger.run) {
			if (!latest) throw new CalibrationError('no_run');
			return { status: 'up_to_date', latest };
		}

		// 1) §6.1: 24 anclas de calibración de Writing (nunca las de prompt).
		const pairs: CalibrationPair[] = [];
		for (const anchor of writing.calibrationAnchors) {
			const text = typeof anchor.text === 'string' ? anchor.text : '';
			const genre = anchor.genre === 'email_letter' ? 'email_letter' : 'essay';
			if (!text) throw new CalibrationError('content_unavailable', 'ancla sin texto');
			const result = await evaluator.evaluateWriting({
				text,
				genre,
				taskRef: anchor.taskRef,
				purpose: 'calibration',
				calibration: { expectedBands: anchor.bands }
			});
			if (result.status !== 'ok') {
				throw new CalibrationError(
					'llm_failed',
					result.status === 'error' ? `evaluador: ${result.code}` : 'evaluador: not_authorized'
				);
			}
			pairs.push(...pairsFromBands(anchor.bands, result.bands));
		}
		const metrics = computeScoreMetrics(pairs, WRITING_CRITERIA);
		const internalPassed = internalMetricsPass(metrics);

		// 2) §6.4: referencia externa (content o carpeta local).
		let packExternal: EvaluationExternalReference;
		try {
			packExternal = await content.externalReference();
		} catch {
			packExternal = {
				present: false,
				current: false,
				currentPassing: false,
				referenceRubric: null,
				note: null
			};
		}
		const externalReference =
			preparedExternal.kind === 'report'
				? preparedExternal.record
				: preparedExternal.kind === 'manifest'
					? await evaluatePreparedManifest(preparedExternal, writing, combo)
					: await resolveExternalReference({
							externalDir: null,
							packExternal,
							writing,
							combo
						});

		const run = await repository.insert({
			id: ids.next(),
			promptVersion: combo.promptVersion,
			rubricVersion: combo.rubricVersion,
			anchorSetVersion: combo.anchorSetVersion,
			model: combo.model,
			metrics: toTargetMetrics(metrics),
			passed: internalPassed,
			runAt: now,
			autoTrigger: { reason: trigger.reason, at: trigger.at },
			externalReference
		});
		return { status: 'ran', run };
	}

	async function getAdminCalibration(): Promise<AdminCalibrationView> {
		const combo = await currentCombo();
		const latest = await repository.latest();
		if (!latest) {
			return {
				state: 'empty',
				current: true,
				lowConfidence: true,
				run: null,
				decision: null
			};
		}
		const current = sameCombo(latest, combo);
		const state = current ? latest.decision : 'pending';
		const externalPassing = latest.externalReference.currentPassing === true;
		const lowConfidence = state !== 'approved' || !latest.passed || !externalPassing;
		const run: AdminCalibrationRunView = {
			id: latest.id,
			createdAt: latest.runAt.toISOString(),
			promptVersion: latest.promptVersion,
			rubricVersion: latest.rubricVersion,
			anchorSetVersion: latest.anchorSetVersion,
			model: latest.model,
			externalReference: {
				present: latest.externalReference.present,
				current: latest.externalReference.current,
				currentPassing: externalPassing,
				referenceRubric: latest.externalReference.referenceRubric,
				note: latest.externalReference.note
			},
			total: { ...latest.metrics.total },
			criteria: latest.metrics.criteria.map((criterion) => ({
				code: criterion.code,
				within1Pct: criterion.within1Pct,
				exactPct: criterion.exactPct,
				meanBias: criterion.meanBias,
				n: criterion.n
			})),
			passes: latest.passed,
			lowConfidence,
			autoTrigger: latest.autoTrigger
		};
		let decision: AdminCalibrationView['decision'] = null;
		if (current && latest.decision !== 'pending') {
			decision = {
				decision: latest.decision,
				decidedAt: latest.decidedAt ? latest.decidedAt.toISOString() : null,
				decidedBy: latest.decidedBy,
				reason: latest.decisionReason
			};
		}
		return { state, current, lowConfidence, run, decision };
	}

	async function decideCalibration(input: {
		decision: 'approved' | 'rejected';
		reason?: string | null;
		now?: Date;
		decidedBy?: string | null;
	}): Promise<AdminCalibrationView> {
		const now = input.now ?? clock.now();
		const decision = input.decision;
		if (decision !== 'approved' && decision !== 'rejected') {
			throw new CalibrationError('invalid_input', 'decisión inválida');
		}
		const reasonRaw = typeof input.reason === 'string' ? input.reason.trim() : '';
		if (decision === 'rejected' && reasonRaw.length === 0) {
			throw new CalibrationError('invalid_input', 'reject requiere motivo');
		}
		if (reasonRaw.length > MAX_REASON_LENGTH) {
			throw new CalibrationError('invalid_input', 'motivo demasiado largo');
		}
		const latest = await repository.latest();
		if (!latest) throw new CalibrationError('no_run', 'no hay corrida de calibración');
		const combo = await currentCombo();
		if (!sameCombo(latest, combo)) {
			throw new CalibrationError('stale', 'la corrida no corresponde a la combinación vigente');
		}
		if (latest.decision !== 'pending') {
			throw new CalibrationError('already_decided', 'la puerta ya fue decidida');
		}
		const updated = await repository.decide(latest.id, decision, {
			reason: reasonRaw.length > 0 ? reasonRaw : null,
			decidedAt: now,
			decidedBy: input.decidedBy ?? 'admin'
		});
		if (!updated) throw new CalibrationError('already_decided', 'la puerta ya fue decidida');
		return getAdminCalibration();
	}

	return { runCalibration, getAdminCalibration, decideCalibration, currentCombo };
}
