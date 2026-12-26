/**
 * H-410 · C-04 / evaluación: carga y validación de `content/anchors`,
 * `content/rubrics`, `content/prompts/{writing,speaking}-eval-v1.md`,
 * `content/scoring/conversion-v1.yaml` y `content/schemas/eval-output-v1.json`.
 *
 * Lo comparten `content:validate` (errores con archivo + id, sin volcar textos)
 * y `getContent().evaluation` (runner `pnpm calibrate` y evaluador). No hay BD
 * ni migración: el contenido es YAML/JSON versionado y se lee en runtime.
 *
 * Reglas verificadas:
 * - 40 anclas: Writing 32 (essay 16 = 4 prompt + 12 calibration; email_letter
 *   16 = 4+12) y Speaking 8 long_turn (4+4); todas `draft`, `grader_type: ai`,
 *   2 `grading_runs`; Writing `rubric: writing-v2` con `regrades` (Content
 *   final = regrade; resto = floor(media de 2 pasadas)); Speaking GR/LR/DM =
 *   floor(media); `justification` por criterio; `words` = palabras reales;
 *   Speaking con timing; ids de archivo = id; `task_ref` resoluble.
 * - Prompt set (12) ≠ calibration set (28): un ancla `calibration` nunca
 *   aparece en un prompt (ni en el archivo ni en `renderPrompt`).
 * - Prompts de evaluación: cabecera, rúbrica/set/schema existentes,
 *   temperatura 0.2, 2 corridas, placeholders y orden reglas→rúbrica→anclas→
 *   schema→tarea; `prompt_version = nombre@versión+sha8` del archivo.
 * - Rúbricas: criterios/subdestrezas/bandas 5,3,1; `writing-v2` supersede a
 *   `writing-v1`; `speaking-v1` con sus criterios.
 * - Schema JSON de salida `eval-output-v1` (evaluacion.md §3).
 * - Referencia externa: SOLO enlaces/notas/bandas (whitelist de claves; sin
 *   textos Cambridge); 13 muestras Writing + 7 notas Speaking; check
 *   2026-12-23 de 13 Writing con writing-v1/Claude, resumen calculado.
 * - Scoring `conversion-v1` con secciones y puntos monótonos.
 *
 * Los grupos se omiten si su directorio/archivo no existe (fixtures de otros
 * tests que copian solo una parte de content/); el content/ real valida los 50
 * archivos H-410 además de los anteriores.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import {
	EVALUATION_OUTPUT_SCHEMA_VERSION,
	EVALUATION_PROMPT_FILES,
	SPEAKING_LONG_TURN_CRITERIA,
	WRITING_CRITERIA,
	floorMean,
	round2
} from '../domain/evaluation';
import type {
	CaptureChunkPromptContent,
	EvaluationAnchor,
	EvaluationAnchorGenre,
	EvaluationAnchorSet,
	EvaluationCalibrationPack,
	EvaluationContentSource,
	EvaluationExternalCheck,
	EvaluationExternalReference,
	EvaluationGenrePack,
	EvaluationKind,
	EvaluationMetric,
	EvaluationOutputSchemaContent,
	EvaluationPromptContent,
	EvaluationRegrade,
	EvaluationRenderPromptInput,
	EvaluationRenderedPrompt,
	EvaluationRubricContent,
	EvaluationTask
} from '../../../ports/content';

export interface EvaluationValidationError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface EvaluationValidationResult {
	errors: EvaluationValidationError[];
	filesChecked: string[];
}

export class EvaluationContentError extends Error {
	readonly issues: EvaluationValidationError[];
	constructor(issues: EvaluationValidationError[]) {
		super(
			issues
				.map((issue) => `${issue.file} · ${issue.itemId ?? '-'} · ${issue.message}`)
				.join('\n')
		);
		this.name = 'EvaluationContentError';
		this.issues = issues;
	}
}

interface LoadOptions {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
	/** Comprobación de subdestrezas de rúbrica contra C-03 (content:validate). */
	checkSubskills?: (file: string, itemId: string, codes: string[]) => void;
}

interface InternalState {
	errors: EvaluationValidationError[];
	filesChecked: string[];
	root: string;
	displayFile: (absolutePath: string) => string;
	checkSubskills?: (file: string, itemId: string, codes: string[]) => void;
	writing: EvaluationAnchor[];
	speaking: EvaluationAnchor[];
	writingTasks: Record<string, EvaluationTask>;
	speakingTasks: Record<string, EvaluationTask>;
	writingTaskTexts: Record<string, string>;
	speakingTaskTexts: Record<string, string>;
	rubrics: Map<string, { content: EvaluationRubricContent; parsed: Record<string, unknown> }>;
	outputSchema: EvaluationOutputSchemaContent | null;
	prompts: Map<EvaluationKind, EvaluationPromptContent>;
	external: EvaluationExternalReference | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const nonEmpty = (value: unknown): string | null =>
	typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
const isInt = (value: unknown, min: number, max: number): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
function asString(value: unknown): string {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return '';
}

function sha256Hex(value: string): string {
	return createHash('sha256').update(value).digest('hex');
}

function promptVersionFor(fileVersion: string, raw: string): string {
	const hash = sha256Hex(raw).slice(0, 8);
	const match = /^(.*)-v(\d+)$/.exec(fileVersion);
	if (!match) return `${fileVersion}+${hash}`;
	return `${match[1]}@v${match[2]}+${hash}`;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function push(
	state: InternalState,
	file: string,
	itemId: string | null,
	message: string
): void {
	state.errors.push({ file, itemId, message });
}

function readText(
	state: InternalState,
	relativePath: string,
	options: { count?: boolean } = {}
): { file: string; absolute: string; text: string } | null {
	const absolute = path.join(state.root, relativePath);
	const file = state.displayFile(absolute);
	if (!fs.existsSync(absolute)) {
		push(state, file, null, 'file is missing');
		return null;
	}
	let text: string;
	try {
		text = fs.readFileSync(absolute, 'utf8');
	} catch {
		push(state, file, null, 'file cannot be read');
		return null;
	}
	if (options.count !== false) state.filesChecked.push(file);
	return { file, absolute, text };
}

function readYaml(
	state: InternalState,
	relativePath: string,
	options: { count?: boolean } = {}
): { file: string; data: unknown } | null {
	const loaded = readText(state, relativePath, options);
	if (!loaded) return null;
	try {
		return { file: loaded.file, data: YAML.parse(loaded.text) };
	} catch (error) {
		push(state, loaded.file, null, `invalid YAML: ${(error as Error).message}`);
		return null;
	}
}

/** Separa cabecera YAML (`---`) del cuerpo; `raw` conserva el archivo completo. */
function parseFrontmatter(
	state: InternalState,
	file: string,
	raw: string
): { header: Record<string, unknown>; body: string } | null {
	const normalized = raw.replace(/\r\n/g, '\n');
	if (!normalized.startsWith('---\n')) {
		push(state, file, null, 'frontmatter: file must start with ---');
		return null;
	}
	const end = normalized.indexOf('\n---\n', 4);
	if (end < 0) {
		push(state, file, null, 'frontmatter: closing --- not found');
		return null;
	}
	let header: unknown;
	try {
		header = YAML.parse(normalized.slice(4, end));
	} catch (error) {
		push(state, file, null, `frontmatter: invalid YAML: ${(error as Error).message}`);
		return null;
	}
	if (!isRecord(header)) {
		push(state, file, null, 'frontmatter: must be a YAML mapping');
		return null;
	}
	const body = normalized.slice(end + 5);
	return { header, body };
}

// ---------------------------------------------------------------------------
// Tareas de Writing/Speaking (consignas)
// ---------------------------------------------------------------------------
function formatNotes(notes: unknown): string[] {
	if (!isRecord(notes)) return [];
	const lines: string[] = [];
	for (const [key, value] of Object.entries(notes)) {
		if (Array.isArray(value)) {
			lines.push(`${key}:`);
			for (const entry of value) lines.push(`- ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`);
		} else if (isRecord(value)) {
			lines.push(`${key}:`);
			for (const [subKey, subValue] of Object.entries(value)) {
				if (Array.isArray(subValue)) {
					lines.push(`${subKey}:`);
					for (const entry of subValue) {
						lines.push(`- ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`);
					}
				} else {
					lines.push(`${subKey}: ${asString(subValue)}`);
				}
			}
		} else if (value !== null && value !== undefined && asString(value).trim().length > 0) {
			lines.push(`${key}: ${asString(value)}`);
		}
	}
	return lines;
}

function formatTaskText(task: EvaluationTask): string {
	const lines = [`Instructions: ${task.instructions}`];
	const notes = formatNotes(task.notes);
	if (notes.length > 0) lines.push('Notes:', ...notes);
	return lines.join('\n');
}

function parseProductionTask(
	state: InternalState,
	section: 'writing' | 'speaking',
	expectedId: string,
	taskFile: string
): EvaluationTask | null {
	const production = readYaml(state, path.join('placement', 'production-prompts.yaml'), {
		count: false
	});
	if (!production) return null;
	const sourceFile = production.file;
	const raw = production.data;
	const candidate =
		section === 'writing'
			? isRecord(raw) && isRecord(raw.writing)
				? raw.writing
				: null
			: isRecord(raw) && isRecord(raw.speaking) && isRecord(raw.speaking.long_turn)
				? raw.speaking.long_turn
				: null;
	if (!candidate) {
		push(state, taskFile, expectedId, `task ${expectedId} not found in production-prompts.yaml`);
		return null;
	}
	const id = nonEmpty(candidate.id) ?? '';
	if (id !== expectedId) {
		push(state, taskFile, expectedId, `task ${expectedId} does not match production-prompts (${id || 'no id'})`);
		return null;
	}
	const instructions = nonEmpty(candidate.instructions);
	if (!instructions) {
		push(state, taskFile, expectedId, 'instructions: is required in production-prompts');
		return null;
	}
	const part = isInt(candidate.part, 1, 4) ? candidate.part : section === 'writing' ? 1 : 2;
	const wordsRaw = isRecord(candidate.words) ? candidate.words : null;
	const words =
		wordsRaw && isInt(wordsRaw.min, 1, 1000) && isInt(wordsRaw.max, 1, 1000)
			? { min: wordsRaw.min, max: wordsRaw.max }
			: undefined;
	const notes = isRecord(candidate.notes)
		? candidate.notes
		: section === 'speaking'
			? {
					...(isInt(candidate.time_seconds, 1, 600) ? { timeSeconds: candidate.time_seconds } : {}),
					...(Array.isArray(candidate.pictures) ? { pictures: candidate.pictures } : {})
				}
			: undefined;
	void sourceFile;
	return {
		id,
		part,
		genre: section === 'writing' ? 'essay' : 'long_turn',
		instructions,
		...(notes && Object.keys(notes).length > 0 ? { notes } : {}),
		...(words ? { words } : {})
	};
}

function loadTasks(state: InternalState): void {
	const tasksFile = readYaml(state, path.join('anchors', 'writing', 'tasks.yaml'));
	if (!tasksFile) return;
	const doc = tasksFile.data;
	if (!isRecord(doc)) {
		push(state, tasksFile.file, null, 'file must be a YAML mapping');
		return;
	}
	if (nonEmpty(doc.version) === null) push(state, tasksFile.file, null, 'version: is required');
	if (!['draft', 'validated', 'retired'].includes(String(doc.status))) {
		push(state, tasksFile.file, null, 'status: must be draft, validated or retired');
	}
	const tasks = Array.isArray(doc.tasks) ? doc.tasks : null;
	if (!tasks) {
		push(state, tasksFile.file, null, 'tasks: must be an array');
		return;
	}
	const expectedIds = ['PW-1', 'AT-E2', 'AT-L1', 'AT-L2'];
	const seen = new Set<string>();
	for (const raw of tasks) {
		if (!isRecord(raw)) {
			push(state, tasksFile.file, null, 'tasks: each entry must be a mapping');
			continue;
		}
		const id = nonEmpty(raw.id);
		const itemId = id ?? null;
		if (!id) {
			push(state, tasksFile.file, null, 'tasks: id is required');
			continue;
		}
		if (seen.has(id)) {
			push(state, tasksFile.file, itemId, 'id: duplicate task id');
			continue;
		}
		seen.add(id);
		const part = raw.part;
		const genre = raw.genre;
		const wordsRaw = raw.words;
		const words =
			isRecord(wordsRaw) &&
			isInt(wordsRaw.min, 1, 1000) &&
			isInt(wordsRaw.max, 1, 1000) &&
			wordsRaw.min <= wordsRaw.max
				? { min: wordsRaw.min, max: wordsRaw.max }
				: null;
		if (!words) push(state, tasksFile.file, itemId, 'words: must be {min, max} with min <= max');
		if (!isInt(part, 1, 2)) push(state, tasksFile.file, itemId, 'part: must be 1 or 2');
		if (genre !== 'essay' && genre !== 'email_letter') {
			push(state, tasksFile.file, itemId, 'genre: must be essay or email_letter');
		}
		const instructions = nonEmpty(raw.instructions);
		const source = nonEmpty(raw.source);
		if (instructions) {
			if (!words || !isInt(part, 1, 2) || (genre !== 'essay' && genre !== 'email_letter')) continue;
			if (id === 'PW-1') {
				push(state, tasksFile.file, itemId, 'PW-1 comes from production-prompts.yaml; do not duplicate instructions');
				continue;
			}
			state.writingTasks[id] = {
				id,
				part,
				genre,
				instructions,
				...(isRecord(raw.notes) ? { notes: raw.notes } : {}),
				words
			};
			state.writingTaskTexts[id] = formatTaskText(state.writingTasks[id]);
		} else if (id === 'PW-1' && source) {
			const production = parseProductionTask(state, 'writing', 'PW-1', tasksFile.file);
			if (production && words) {
				state.writingTasks['PW-1'] = { ...production, words };
				state.writingTaskTexts['PW-1'] = formatTaskText(state.writingTasks['PW-1']);
			}
		} else {
			push(state, tasksFile.file, itemId, 'instructions: is required (or source for PW-1)');
		}
	}
	for (const expected of expectedIds) {
		if (!seen.has(expected)) {
			push(state, tasksFile.file, expected, 'task is missing');
		}
	}
	const speakingTask = parseProductionTask(state, 'speaking', 'PS-2', tasksFile.file);
	if (speakingTask) {
		state.speakingTasks['PS-2'] = speakingTask;
		state.speakingTaskTexts['PS-2'] = formatTaskText(speakingTask);
	}
}

// ---------------------------------------------------------------------------
// Rúbricas
// ---------------------------------------------------------------------------
const WRITING_CRITERIA_SET = new Set<string>(WRITING_CRITERIA);
const SPEAKING_CRITERIA_SET = new Set<string>([
	...SPEAKING_LONG_TURN_CRITERIA,
	'pronunciation',
	'interactive_communication',
	'global_achievement'
]);

function renderRubricText(parsed: Record<string, unknown>): string {
	const lines: string[] = [];
	const scale = isRecord(parsed.scale) ? parsed.scale : {};
	const described = Array.isArray(scale.described)
		? scale.described.filter((value): value is number => typeof value === 'number')
		: [5, 3, 1];
	lines.push(`Scale: ${asString(scale.min ?? 0)}–${asString(scale.max ?? 5)}.`);
	if (nonEmpty(scale.zero)) lines.push(`Band 0: ${nonEmpty(scale.zero)}`);
	const criteria = isRecord(parsed.criteria) ? parsed.criteria : {};
	for (const [criterion, raw] of Object.entries(criteria)) {
		if (!isRecord(raw)) continue;
		lines.push('', `Criterion: ${criterion}`);
		const question = nonEmpty(raw.question);
		if (question) lines.push(`Question: ${question}`);
		const guidance = nonEmpty(raw.guidance);
		if (guidance) lines.push(`Guidance: ${guidance}`);
		const bands = isRecord(raw.bands) ? raw.bands : {};
		const bandNumbers = [...described].sort((a, b) => b - a);
		for (const band of bandNumbers) {
			const entry = bands[String(band)];
			if (!isRecord(entry)) continue;
			const descriptor = nonEmpty(entry.descriptor);
			if (descriptor) lines.push(`Band ${band}: ${descriptor}`);
			const nextStep = nonEmpty(entry.next_step);
			if (nextStep) lines.push(`  Next step: ${nextStep}`);
		}
	}
	return lines.join('\n');
}

function loadRubrics(state: InternalState): void {
	const dir = path.join(state.root, 'rubrics');
	if (!fs.existsSync(dir)) return;
	const expected = ['writing-v1', 'writing-v2', 'speaking-v1'];
	for (const version of expected) {
		const loaded = readText(state, path.join('rubrics', `${version}.yaml`));
		if (!loaded) continue;
		let data: unknown;
		try {
			data = YAML.parse(loaded.text);
		} catch (error) {
			push(state, loaded.file, null, `invalid YAML: ${(error as Error).message}`);
			continue;
		}
		if (!isRecord(data)) {
			push(state, loaded.file, null, 'file must be a YAML mapping');
			continue;
		}
		const file = loaded.file;
		if (data.version !== version) {
			push(state, file, null, `version: must be "${version}"`);
		}
		const status = String(data.status);
		if (!['draft', 'validated', 'retired'].includes(status)) {
			push(state, file, null, 'status: must be draft, validated or retired');
		}
		if (status === 'validated') {
			if (!nonEmpty(data.validated_by)) push(state, file, null, 'validated_by: is required when validated');
			if (!nonEmpty(data.validated_at) && !(data.validated_at instanceof Date)) {
				push(state, file, null, 'validated_at: is required when validated');
			}
		}
		const scale = data.scale;
		if (!isRecord(scale) || scale.min !== 0 || scale.max !== 5) {
			push(state, file, null, 'scale: must be {min: 0, max: 5}');
		}
		const criteria = isRecord(data.criteria) ? data.criteria : null;
		if (!criteria) {
			push(state, file, null, 'criteria: must be a mapping');
			continue;
		}
		const allowed = version.startsWith('writing') ? WRITING_CRITERIA_SET : SPEAKING_CRITERIA_SET;
		if (version.startsWith('writing')) {
			for (const criterion of WRITING_CRITERIA) {
				if (!(criterion in criteria)) {
					push(state, file, null, `criteria.${criterion}: is missing`);
				}
			}
		} else {
			for (const criterion of SPEAKING_LONG_TURN_CRITERIA) {
				if (!(criterion in criteria)) {
					push(state, file, null, `criteria.${criterion}: is missing`);
				}
			}
		}
		for (const [criterion, raw] of Object.entries(criteria)) {
			if (!allowed.has(criterion)) {
				push(state, file, criterion, 'criterion: unknown for this rubric');
				continue;
			}
			if (!isRecord(raw)) {
				push(state, file, criterion, 'criterion: must be a mapping');
				continue;
			}
			const isWritingCriterion = version.startsWith('writing');
			const isCoreCriterion =
				isWritingCriterion ||
				(SPEAKING_LONG_TURN_CRITERIA as readonly string[]).includes(criterion);
			const evaluator = typeof raw.evaluator === 'string' ? raw.evaluator : null;
			const subskills = raw.subskills;
			if (Array.isArray(subskills) && subskills.length > 0 && subskills.every((entry) => typeof entry === 'string')) {
				state.checkSubskills?.(file, criterion, subskills);
			} else if (isCoreCriterion) {
				push(state, file, criterion, 'subskills: must be a non-empty array of codes');
			}
			if (evaluator === 'azure') {
				// Pronunciación: la evalúa Azure (evaluacion.md §2.3); no tiene bandas del LLM.
				// `from_azure` es la tabla [[PronScore, banda], …] (p. ej. [[90,5],…]).
				const fromAzure = raw.from_azure;
				if (
					!Array.isArray(fromAzure) ||
					fromAzure.length === 0 ||
					!fromAzure.every(
						(pair) =>
							Array.isArray(pair) &&
							pair.length === 2 &&
							typeof pair[0] === 'number' &&
							typeof pair[1] === 'number' &&
							pair[1] >= 0 &&
							pair[1] <= 5
					)
				) {
					push(state, file, criterion, 'from_azure: must be a non-empty table of [PronScore, band] pairs');
				}
				continue;
			}
			const bands = isRecord(raw.bands) ? raw.bands : null;
			if (!bands) {
				push(state, file, criterion, 'bands: must be a mapping');
				continue;
			}
			for (const band of [5, 3, 1]) {
				const entry = bands[String(band)];
				if (!isRecord(entry)) {
					push(state, file, criterion, `bands.${band}: is required (5, 3, 1)`);
					continue;
				}
				if (!nonEmpty(entry.descriptor)) {
					push(state, file, criterion, `bands.${band}.descriptor: is required`);
				}
				if (
					entry.next_step !== null &&
					entry.next_step !== undefined &&
					!nonEmpty(entry.next_step)
				) {
					push(state, file, criterion, `bands.${band}.next_step: must be a string or null`);
				}
			}
			for (const key of Object.keys(bands)) {
				if (!['5', '3', '1'].includes(key)) {
					push(state, file, criterion, `bands.${key}: only 5, 3 and 1 are described`);
				}
			}
		}
		if (version === 'writing-v2') {
			if (data.supersedes !== 'writing-v1') {
				push(state, file, null, 'supersedes: must be "writing-v1"');
			}
		}
		state.rubrics.set(version, {
			content: {
				version,
				status,
				text: renderRubricText(data),
				criteria: criteria,
				zero: nonEmpty(isRecord(data.scale) ? data.scale.zero : null),
				raw: loaded.text,
				digest: sha256Hex(loaded.text)
			},
			parsed: data
		});
	}
}

// ---------------------------------------------------------------------------
// Schema JSON de salida
// ---------------------------------------------------------------------------
function validateOutputSchema(
	state: InternalState,
	file: string,
	schema: unknown
): schema is Record<string, unknown> {
	if (!isRecord(schema)) {
		push(state, file, null, 'schema must be a JSON object');
		return false;
	}
	const before = state.errors.length;
	const schemaUrl = nonEmpty(schema.$schema);
	if (!schemaUrl || !schemaUrl.includes('json-schema.org')) {
		push(state, file, null, '$schema: must be a JSON Schema URL');
	}
	if (schema.type !== 'object') push(state, file, null, 'type: must be object');
	if (!nonEmpty(schema.title)) push(state, file, null, 'title: is required');
	const required = Array.isArray(schema.required) ? schema.required : [];
	for (const field of [
		'schema_version',
		'task_fulfilled',
		'off_topic',
		'criteria',
		'strength',
		'improvements'
	]) {
		if (!required.includes(field)) push(state, file, null, `required: must include ${field}`);
	}
	const properties = isRecord(schema.properties) ? schema.properties : {};
	const schemaVersion = isRecord(properties.schema_version) ? properties.schema_version : null;
	if (!schemaVersion || schemaVersion.const !== EVALUATION_OUTPUT_SCHEMA_VERSION) {
		push(state, file, null, `properties.schema_version.const: must be "${EVALUATION_OUTPUT_SCHEMA_VERSION}"`);
	}
	const criteria = isRecord(properties.criteria) ? properties.criteria : null;
	if (!criteria || criteria.type !== 'array') {
		push(state, file, null, 'properties.criteria: must be an array schema');
	} else {
		const itemsRef = isRecord(criteria.items) ? criteria.items.$ref : null;
		if (typeof itemsRef !== 'string') {
			push(state, file, null, 'properties.criteria.items: must reference $defs');
		}
		const improvements = isRecord(properties.improvements) ? properties.improvements : null;
		if (
			!improvements ||
			improvements.type !== 'array' ||
			improvements.minItems !== 1 ||
			improvements.maxItems !== 2
		) {
			push(state, file, null, 'properties.improvements: must be an array of 1–2 improvements (RN-12)');
		}
	}
	const defs = isRecord(schema.$defs) ? schema.$defs : null;
	if (!defs) {
		push(state, file, null, '$defs: is required');
	} else {
		const criterionResult = isRecord(defs.criterion_result) ? defs.criterion_result : null;
		if (!criterionResult) {
			push(state, file, null, '$defs.criterion_result: is required');
		} else {
			const props = isRecord(criterionResult.properties) ? criterionResult.properties : {};
			const band = isRecord(props.band) ? props.band : null;
			if (!band || band.type !== 'integer' || band.minimum !== 0 || band.maximum !== 5) {
				push(state, file, null, '$defs.criterion_result.properties.band: must be integer 0–5');
			}
			const criterionEnum = isRecord(props.criterion) ? props.criterion.enum : null;
			const expected = [...WRITING_CRITERIA, ...SPEAKING_LONG_TURN_CRITERIA];
			if (
				!Array.isArray(criterionEnum) ||
				expected.some((criterion) => !criterionEnum.includes(criterion))
			) {
				push(state, file, null, '$defs.criterion_result.properties.criterion.enum: must include all 7 criteria');
			}
			const evidence = isRecord(props.evidence) ? props.evidence : null;
			if (
				!evidence ||
				evidence.minItems !== 1 ||
				evidence.maxItems !== 3 ||
				!isRecord(evidence.items) ||
				typeof evidence.items.$ref !== 'string'
			) {
				push(state, file, null, '$defs.criterion_result.properties.evidence: must be 1–3 quotes');
			}
		}
		const evidenceDef = isRecord(defs.evidence) ? defs.evidence : null;
		if (!evidenceDef) {
			push(state, file, null, '$defs.evidence: is required');
		} else {
			const props = isRecord(evidenceDef.properties) ? evidenceDef.properties : {};
			const quote = isRecord(props.quote) ? props.quote : null;
			if (!quote || quote.minLength !== 3 || quote.maxLength !== 200) {
				push(state, file, null, '$defs.evidence.properties.quote: must be 3–200 chars');
			}
			const note = isRecord(props.note) ? props.note : null;
			if (!note || note.maxLength !== 200) {
				push(state, file, null, '$defs.evidence.properties.note: max 200 chars');
			}
		}
	}
	return state.errors.length === before;
}

function loadOutputSchema(state: InternalState): void {
	const dir = path.join(state.root, 'schemas');
	if (!fs.existsSync(dir)) return;
	const loaded = readText(state, path.join('schemas', 'eval-output-v1.json'));
	if (!loaded) return;
	let parsed: unknown;
	try {
		parsed = JSON.parse(loaded.text);
	} catch (error) {
		push(state, loaded.file, null, `invalid JSON: ${(error as Error).message}`);
		return;
	}
	if (!validateOutputSchema(state, loaded.file, parsed)) return;
	state.outputSchema = {
		version: EVALUATION_OUTPUT_SCHEMA_VERSION,
		jsonSchema: parsed,
		text: JSON.stringify(parsed, null, 2),
		digest: sha256Hex(loaded.text)
	};
}

// ---------------------------------------------------------------------------
// Scoring (conversion-v1)
// ---------------------------------------------------------------------------
function loadScoring(state: InternalState): void {
	const dir = path.join(state.root, 'scoring');
	if (!fs.existsSync(dir)) return;
	const loaded = readYaml(state, path.join('scoring', 'conversion-v1.yaml'));
	if (!loaded) return;
	const file = loaded.file;
	const doc = loaded.data;
	if (!isRecord(doc)) {
		push(state, file, null, 'file must be a YAML mapping');
		return;
	}
	if (doc.version !== 'conversion-v1') push(state, file, null, 'version: must be conversion-v1');
	if (!['draft', 'validated', 'retired'].includes(String(doc.status))) {
		push(state, file, null, 'status: must be draft, validated or retired');
	}
	const range = isRecord(doc.reported_range) ? doc.reported_range : null;
	if (!range || !isInt(range.min, 0, 300) || !isInt(range.max, 0, 300) || range.min >= range.max) {
		push(state, file, null, 'reported_range: must be {min, max} with min < max');
	}
	const grades = isRecord(doc.grades) ? doc.grades : null;
	if (!grades || !['A', 'B', 'C', 'B2_level'].every((key) => typeof grades[key] === 'number')) {
		push(state, file, null, 'grades: must include A, B, C and B2_level numbers');
	}
	const sections = isRecord(doc.sections) ? doc.sections : null;
	const expectedSections = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'];
	if (!sections) {
		push(state, file, null, 'sections: must be a mapping');
	} else {
		for (const section of expectedSections) {
			const raw = sections[section];
			if (!isRecord(raw) || !isInt(raw.max_marks, 1, 200) || !Array.isArray(raw.points)) {
				push(state, file, section, 'section must have max_marks and points');
				continue;
			}
			let lastX = -1;
			let lastY = -1;
			for (const point of raw.points) {
				if (
					!Array.isArray(point) ||
					point.length !== 2 ||
					!isInt(point[0], 0, 500) ||
					!isInt(point[1], 0, 300)
				) {
					push(state, file, section, 'points: each entry must be [marks, scale]');
					continue;
				}
				if (point[0] <= lastX || point[1] <= lastY) {
					push(state, file, section, 'points: marks and scale must increase');
				}
				lastX = point[0];
				lastY = point[1];
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Anclas C-04
// ---------------------------------------------------------------------------
const WRITING_ANCHOR_KEYS = new Set([
	'id',
	'genre',
	'part',
	'set',
	'task_ref',
	'text',
	'words',
	'origin',
	'bands',
	'justification',
	'grading_runs',
	'regrades',
	'rubric',
	'graded_by',
	'grader_type',
	'graded_at',
	'status'
]);
const SPEAKING_ANCHOR_KEYS = new Set([
	'id',
	'part',
	'set',
	'task_ref',
	'transcript',
	'words',
	'duration_seconds',
	'long_pauses',
	'words_per_minute',
	'origin',
	'bands',
	'justification',
	'grading_runs',
	'graded_by',
	'grader_type',
	'graded_at',
	'status'
]);

interface AnchorDirSpec {
	relative: string;
	genre: EvaluationAnchorGenre;
	part: number;
	idPattern: RegExp;
	expectedPrompt: number;
	expectedCalibration: number;
}

const ANCHOR_DIRS: AnchorDirSpec[] = [
	{ relative: 'writing/essay', genre: 'essay', part: 1, idPattern: /^ANC-W1-ESS-\d{2}$/, expectedPrompt: 4, expectedCalibration: 12 },
	{ relative: 'writing/email_letter', genre: 'email_letter', part: 2, idPattern: /^ANC-W2-LET-\d{2}$/, expectedPrompt: 4, expectedCalibration: 12 },
	{ relative: 'speaking/long_turn', genre: 'long_turn', part: 2, idPattern: /^ANC-S2-LT-\d{2}$/, expectedPrompt: 4, expectedCalibration: 4 }
];

function parseBandMap(
	raw: unknown,
	criteria: readonly string[],
	state: InternalState,
	file: string,
	itemId: string | null,
	where: string
): Record<string, number> | null {
	if (!isRecord(raw)) {
		push(state, file, itemId, `${where}: must be a mapping of criteria to bands`);
		return null;
	}
	const out: Record<string, number> = {};
	for (const criterion of criteria) {
		const value = raw[criterion];
		if (!isInt(value, 0, 5)) {
			push(state, file, itemId, `${where}.${criterion}: must be an integer 0–5`);
			continue;
		}
		out[criterion] = value;
	}
	for (const key of Object.keys(raw)) {
		if (!criteria.includes(key)) {
			push(state, file, itemId, `${where}.${key}: unknown criterion`);
		}
	}
	return Object.keys(out).length === criteria.length ? out : null;
}

function parseAnchor(
	state: InternalState,
	spec: AnchorDirSpec,
	file: string,
	raw: unknown
): EvaluationAnchor | null {
	if (!isRecord(raw)) {
		push(state, file, null, 'file must be a YAML mapping');
		return null;
	}
	const id = nonEmpty(raw.id);
	const itemId = id ?? null;
	if (!id) {
		push(state, file, null, 'id: is required');
		return null;
	}
	const before = state.errors.length;
	if (!spec.idPattern.test(id)) {
		push(state, file, itemId, `id: must match ${spec.idPattern.source}`);
	}
	if (path.basename(file).replace(/\.ya?ml$/, '') !== id) {
		push(state, file, itemId, 'id: must match the file name');
	}
	const keys = spec.genre === 'long_turn' ? SPEAKING_ANCHOR_KEYS : WRITING_ANCHOR_KEYS;
	for (const key of Object.keys(raw)) {
		if (!keys.has(key)) push(state, file, itemId, `${key}: unknown field (anchors only carry their own data)`);
	}
	if (spec.genre !== 'long_turn' && raw.genre !== spec.genre) {
		push(state, file, itemId, `genre: must be "${spec.genre}"`);
	}
	if (raw.part !== spec.part) {
		push(state, file, itemId, `part: must be ${spec.part}`);
	}
	if (raw.set !== 'prompt' && raw.set !== 'calibration') {
		push(state, file, itemId, 'set: must be prompt or calibration');
	}
	if (raw.status !== 'draft') {
		push(state, file, itemId, 'status: anchors must remain draft until the external reference passes (§6.4)');
	}
	if (raw.grader_type !== 'ai') {
		push(state, file, itemId, 'grader_type: must be ai (C-04 is graded by AI, evaluacion.md §5.3)');
	}
	if (!nonEmpty(raw.graded_by)) push(state, file, itemId, 'graded_by: is required');
	if (!nonEmpty(raw.graded_at)) push(state, file, itemId, 'graded_at: is required');
	if (raw.origin !== 'synthetic' && raw.origin !== 'learner') {
		push(state, file, itemId, 'origin: must be synthetic or learner');
	}
	const content = spec.genre === 'long_turn' ? raw.transcript : raw.text;
	if (typeof content !== 'string' || content.trim().length === 0) {
		push(state, file, itemId, spec.genre === 'long_turn' ? 'transcript: is required' : 'text: is required');
	}
	const realWords =
		typeof content === 'string' ? content.trim().split(/\s+/).filter(Boolean).length : 0;
	if (raw.words !== realWords) {
		push(state, file, itemId, `words: must equal the real word count (${realWords})`);
	}
	const taskRef = nonEmpty(raw.task_ref);
	if (!taskRef) {
		push(state, file, itemId, 'task_ref: is required');
	} else if (spec.genre === 'long_turn') {
		if (taskRef !== 'PS-2') push(state, file, itemId, 'task_ref: speaking long_turn anchors must use PS-2');
	} else if (!(taskRef in state.writingTasks)) {
		push(state, file, itemId, `task_ref: unknown task ${taskRef}`);
	}
	const criteria = spec.genre === 'long_turn' ? SPEAKING_LONG_TURN_CRITERIA : WRITING_CRITERIA;
	const bands = parseBandMap(raw.bands, criteria, state, file, itemId, 'bands');
	const runsRaw = raw.grading_runs;
	const runs: Array<Record<string, number>> = [];
	if (!Array.isArray(runsRaw) || runsRaw.length !== 2) {
		push(state, file, itemId, 'grading_runs: must contain exactly 2 runs');
	} else {
		runsRaw.forEach((run, index) => {
			const parsed = parseBandMap(run, criteria, state, file, itemId, `grading_runs.${index}`);
			if (parsed) runs.push(parsed);
		});
	}
	const justificationRaw = raw.justification;
	const justification: Record<string, string> = {};
	if (!isRecord(justificationRaw)) {
		push(state, file, itemId, 'justification: must be a mapping of criteria to sentences');
	} else {
		for (const criterion of criteria) {
			const value = nonEmpty(justificationRaw[criterion]);
			if (!value) push(state, file, itemId, `justification.${criterion}: is required`);
			else justification[criterion] = value;
		}
		for (const key of Object.keys(justificationRaw)) {
			if (!(criteria as readonly string[]).includes(key)) {
				push(state, file, itemId, `justification.${key}: unknown criterion`);
			}
		}
	}
	const regrades: EvaluationRegrade[] = [];
	if (spec.genre === 'long_turn') {
		if (raw.rubric !== undefined) push(state, file, itemId, 'rubric: speaking long_turn anchors have no rubric field');
		if (raw.regrades !== undefined) push(state, file, itemId, 'regrades: only Writing anchors have regrades');
		if (!isInt(raw.duration_seconds, 1, 600)) {
			push(state, file, itemId, 'duration_seconds: must be between 1 and 600');
		}
		if (!isInt(raw.long_pauses, 0, 100)) {
			push(state, file, itemId, 'long_pauses: must be an integer >= 0');
		}
		if (!isInt(raw.words_per_minute, 40, 400)) {
			push(state, file, itemId, 'words_per_minute: must be between 40 and 400');
		}
	} else {
		if (raw.rubric !== 'writing-v2') {
			push(state, file, itemId, 'rubric: writing anchors must be graded with writing-v2');
		}
		if (!Array.isArray(raw.regrades)) {
			push(state, file, itemId, 'regrades: writing anchors must carry the writing-v2 Content regrades');
		} else {
			for (const entry of raw.regrades) {
				if (!isRecord(entry)) {
					push(state, file, itemId, 'regrades: each entry must be a mapping');
					continue;
				}
				const criterion = nonEmpty(entry.criterion);
				const band = entry.band;
				if (!criterion || !WRITING_CRITERIA_SET.has(criterion)) {
					push(state, file, itemId, 'regrades: criterion must be a writing criterion');
					continue;
				}
				if (entry.rubric !== 'writing-v2') {
					push(state, file, itemId, 'regrades: rubric must be writing-v2');
				}
				if (!isInt(band, 0, 5)) {
					push(state, file, itemId, 'regrades: band must be 0–5');
					continue;
				}
				if (entry.previous_rubric !== 'writing-v1') {
					push(state, file, itemId, 'regrades: previous_rubric must be writing-v1');
				}
				if (!isInt(entry.previous_band, 0, 5)) {
					push(state, file, itemId, 'regrades: previous_band must be 0–5');
				}
				if (!nonEmpty(entry.previous_justification)) {
					push(state, file, itemId, 'regrades: previous_justification is required');
				}
				if (regrades.some((existing) => existing.criterion === criterion)) {
					push(state, file, itemId, 'regrades: duplicate criterion');
					continue;
				}
				regrades.push({
					criterion,
					rubric: 'writing-v2',
					band,
					previousRubric: 'writing-v1',
					previousBand: isInt(entry.previous_band, 0, 5) ? entry.previous_band : 0,
					previousJustification: nonEmpty(entry.previous_justification) ?? ''
				});
			}
		}
	}
	// Bandas finales: Writing Content con regrade (si lo hay) y resto media de
	// las 2 pasadas; Speaking todo media de las 2 pasadas. Compara con `bands`.
	if (bands && runs.length === 2) {
		const regradeByCriterion = new Map(regrades.map((regrade) => [regrade.criterion, regrade]));
		for (const criterion of criteria) {
			const fromRuns = floorMean([runs[0]?.[criterion] ?? 0, runs[1]?.[criterion] ?? 0]);
			const regrade = regradeByCriterion.get(criterion);
			const expected = regrade ? regrade.band : fromRuns;
			if (bands[criterion] !== expected) {
				push(
					state,
					file,
					itemId,
					`bands.${criterion}: must be ${expected} (${regrade ? 'regrade' : 'floor(mean of the 2 runs)'}), not ${bands[criterion]}`
				);
			}
		}
	}
	if (state.errors.length > before) return null;
	return {
		id,
		genre: spec.genre,
		part: spec.part,
		set: raw.set as EvaluationAnchorSet,
		taskRef: taskRef as string,
		rubric: spec.genre === 'long_turn' ? null : 'writing-v2',
		...(spec.genre === 'long_turn' ? { transcript: content as string } : { text: content as string }),
		words: realWords,
		...(spec.genre === 'long_turn'
			? {
					durationSeconds: raw.duration_seconds as number,
					longPauses: raw.long_pauses as number,
					wordsPerMinute: raw.words_per_minute as number
				}
			: {}),
		origin: String(raw.origin),
		bands: bands as Record<string, number>,
		gradingRuns: runs,
		...(spec.genre !== 'long_turn' ? { regrades } : {}),
		justification,
		gradedBy: String(raw.graded_by),
		graderType: 'ai',
		gradedAt: String(raw.graded_at),
		status: 'draft'
	};
}

function loadAnchors(state: InternalState): void {
	const anchorsDir = path.join(state.root, 'anchors');
	if (!fs.existsSync(anchorsDir)) return;
	loadTasks(state);
	for (const spec of ANCHOR_DIRS) {
		const dir = path.join(state.root, 'anchors', spec.relative);
		if (!fs.existsSync(dir)) {
			push(state, state.displayFile(dir), null, 'directory is missing');
			continue;
		}
		const entries = fs
			.readdirSync(dir)
			.filter((entry) => /\.ya?ml$/.test(entry))
			.sort();
		let promptCount = 0;
		let calibrationCount = 0;
		for (const entry of entries) {
			const relative = path.join('anchors', spec.relative, entry);
			const loaded = readYaml(state, relative);
			if (!loaded) continue;
			const anchor = parseAnchor(state, spec, loaded.file, loaded.data);
			if (!anchor) continue;
			if (anchor.set === 'prompt') promptCount += 1;
			else calibrationCount += 1;
			if (spec.genre === 'long_turn') state.speaking.push(anchor);
			else state.writing.push(anchor);
		}
		if (promptCount !== spec.expectedPrompt || calibrationCount !== spec.expectedCalibration) {
			push(
				state,
				state.displayFile(dir),
				null,
				`${spec.relative}: expected ${spec.expectedPrompt} prompt + ${spec.expectedCalibration} calibration anchors (got ${promptCount} + ${calibrationCount})`
			);
		}
	}
	// Sin duplicados entre directorios.
	const all = [...state.writing, ...state.speaking];
	const seen = new Set<string>();
	for (const anchor of all) {
		if (seen.has(anchor.id)) {
			push(
				state,
				state.displayFile(path.join(state.root, 'anchors')),
				anchor.id,
				'id: duplicate anchor id'
			);
		}
		seen.add(anchor.id);
	}
	if (all.length !== 40) {
		push(state, state.displayFile(path.join(state.root, 'anchors')), null, `expected 40 anchors (got ${all.length})`);
	}
	// Prompt set de Writing: 4 por género, una por banda global 2–5 (spec §5.1).
	for (const genre of ['essay', 'email_letter'] as const) {
		const promptAnchors = state.writing.filter(
			(anchor) => anchor.genre === genre && anchor.set === 'prompt'
		);
		const globals = promptAnchors
			.map((anchor) => floorMean(WRITING_CRITERIA.map((criterion) => anchor.bands[criterion] ?? 0)))
			.sort((a, b) => a - b);
		if (promptAnchors.length === 4 && globals.join(',') !== '2,3,4,5') {
			push(
				state,
				state.displayFile(path.join(state.root, 'anchors', 'writing', genre)),
				null,
				`prompt anchors for ${genre}: global bands must cover 2, 3, 4 and 5 (got ${globals.join(', ')})`
			);
		}
	}
}

// ---------------------------------------------------------------------------
// Referencia externa (§6.4): solo enlaces/notas/bandas, sin textos
// ---------------------------------------------------------------------------
const EXTERNAL_REF_KEYS = new Set([
	'version',
	'status',
	'terms',
	'writing',
	'speaking',
	'not_used'
]);
const EXTERNAL_SOURCE_KEYS = new Set(['source', 'samples']);
const EXTERNAL_WRITING_SAMPLE_KEYS = new Set(['ref', 'genre', 'bands']);
const EXTERNAL_SPEAKING_SAMPLE_KEYS = new Set(['ref', 'bands']);
const EXTERNAL_NOT_USED_KEYS = new Set(['source', 'reason']);
const EXTERNAL_CHECK_KEYS = new Set(['grader', 'grader_type', 'graded_at', 'rubric', 'samples']);
const EXTERNAL_CHECK_SAMPLE_KEYS = new Set(['ref', 'pass1', 'pass2']);

function isHttpsUrl(value: unknown): boolean {
	return typeof value === 'string' && /^https:\/\/\S+$/.test(value);
}

function metricOf(exact: number, within1: number, n: number, biasSum: number): EvaluationMetric {
	const pct = (value: number): number => (n === 0 ? 0 : round2((value / n) * 100));
	return {
		exact,
		within1,
		n,
		bias: round2(biasSum),
		exactPct: pct(exact),
		within1Pct: pct(within1),
		meanBias: n === 0 ? 0 : round2(biasSum / n)
	};
}

function passesExternal(metric: EvaluationMetric): boolean {
	return metric.within1Pct >= 80 && Math.abs(metric.meanBias) <= 0.5;
}

interface ParsedExternal {
	reference: EvaluationExternalReference;
	writingReferenceBands: number[][];
}

function loadExternalReference(state: InternalState): ParsedExternal | null {
	const anchorsDir = path.join(state.root, 'anchors');
	if (!fs.existsSync(anchorsDir)) return null;
	const refsLoaded = readYaml(state, path.join('anchors', 'external-references.yaml'));
	const checkLoaded = readYaml(state, path.join('anchors', 'external-check-2026-12-23.yaml'));
	const emptyReference: EvaluationExternalReference = {
		present: false,
		referencesVersion: null,
		referencesStatus: null,
		terms: null,
		referenceRubric: null,
		references: null,
		check: null,
		current: false,
		currentPassing: false,
		note: 'Sin referencia externa (§6.4): las bandas se muestran con Low confidence hasta correrla.'
	};
	if (!refsLoaded && !checkLoaded) return { reference: emptyReference, writingReferenceBands: [] };

	let refsDoc: Record<string, unknown> | null = null;
	let references: NonNullable<EvaluationExternalReference['references']> | null = null;
	const writingReferenceBands: number[][] = [];

	if (refsLoaded) {
		const file = refsLoaded.file;
		if (!isRecord(refsLoaded.data)) {
			push(state, file, null, 'file must be a YAML mapping');
		} else {
			refsDoc = refsLoaded.data;
			const refDoc = refsLoaded.data;
			for (const key of Object.keys(refDoc)) {
				if (!EXTERNAL_REF_KEYS.has(key)) {
					push(state, file, null, `${key}: external references may only hold links, notes and bands (no Cambridge texts)`);
				}
			}
			if (nonEmpty(refDoc.version) === null) push(state, file, null, 'version: is required');
			if (!['draft', 'validated', 'retired'].includes(String(refDoc.status))) {
				push(state, file, null, 'status: must be draft, validated or retired');
			}
			if (!isHttpsUrl(refDoc.terms)) push(state, file, null, 'terms: must be an https URL');
			const writingSourcesRaw = Array.isArray(refDoc.writing) ? refDoc.writing : null;
			const speakingSourcesRaw = Array.isArray(refDoc.speaking) ? refDoc.speaking : null;
			if (!writingSourcesRaw) push(state, file, null, 'writing: must be an array of sources');
			if (!speakingSourcesRaw) push(state, file, null, 'speaking: must be an array of sources');
			const validateSources = (
				sources: unknown[],
				kind: 'writing' | 'speaking',
				sampleKeys: Set<string>,
				bandCount: number
			): void => {
				for (const source of sources) {
					if (!isRecord(source)) {
						push(state, file, null, `${kind}: each source must be a mapping`);
						continue;
					}
					for (const key of Object.keys(source)) {
						if (!EXTERNAL_SOURCE_KEYS.has(key)) {
							push(state, file, null, `${kind}.${key}: external references may only hold links, notes, bands and refs`);
						}
					}
					if (!isHttpsUrl(source.source)) push(state, file, null, `${kind}: source must be an https URL`);
					const samples = Array.isArray(source.samples) ? source.samples : null;
					if (!samples || samples.length === 0) {
						push(state, file, null, `${kind}: samples: must be a non-empty array`);
						continue;
					}
					for (const sample of samples) {
						if (!isRecord(sample)) {
							push(state, file, null, `${kind}: each sample must be a mapping`);
							continue;
						}
						for (const key of Object.keys(sample)) {
							if (!sampleKeys.has(key)) {
								push(state, file, null, `${kind}: sample field ${key} is not allowed (no texts or examiner comments)`);
							}
						}
						if (!nonEmpty(sample.ref)) push(state, file, null, `${kind}: sample ref is required`);
						if (kind === 'writing') {
							if (!['essay', 'report', 'review', 'email_letter'].includes(String(sample.genre))) {
								push(state, file, null, 'writing: sample genre is invalid');
							}
						}
						const bands = sample.bands;
						if (
							!Array.isArray(bands) ||
							bands.length !== bandCount ||
							!bands.every((band) => typeof band === 'number' && band >= 0 && band <= 5)
						) {
							push(state, file, null, `${kind}: sample bands must be ${bandCount} numbers 0–5`);
						}
					}
				}
			};
			if (writingSourcesRaw) validateSources(writingSourcesRaw, 'writing', EXTERNAL_WRITING_SAMPLE_KEYS, 4);
			if (speakingSourcesRaw) validateSources(speakingSourcesRaw, 'speaking', EXTERNAL_SPEAKING_SAMPLE_KEYS, 3);
			const notUsedRaw = Array.isArray(refDoc.not_used) ? refDoc.not_used : [];
			for (const entry of notUsedRaw) {
				if (!isRecord(entry)) {
					push(state, file, null, 'not_used: each entry must be a mapping');
					continue;
				}
				for (const key of Object.keys(entry)) {
					if (!EXTERNAL_NOT_USED_KEYS.has(key)) push(state, file, null, `not_used.${key}: not allowed`);
				}
				if (!isHttpsUrl(entry.source)) push(state, file, null, 'not_used: source must be an https URL');
				if (!nonEmpty(entry.reason)) push(state, file, null, 'not_used: reason is required');
			}
			const writingSources = (writingSourcesRaw ?? []).map((raw) => {
				const source = isRecord(raw) ? raw : {};
				const samples = (Array.isArray(source.samples) ? source.samples : []).map((sample) => {
					const entry = isRecord(sample) ? sample : {};
					return {
						ref: asString(entry.ref),
						genre: asString(entry.genre),
						bands: Array.isArray(entry.bands) ? entry.bands.map(Number) : []
					};
				});
				for (const sample of samples) writingReferenceBands.push(sample.bands);
				return { source: asString(source.source), samples };
			});
			const speakingSources = (speakingSourcesRaw ?? []).map((raw) => {
				const source = isRecord(raw) ? raw : {};
				const samples = (Array.isArray(source.samples) ? source.samples : []).map((sample) => {
					const entry = isRecord(sample) ? sample : {};
					return {
						ref: asString(entry.ref),
						bands: Array.isArray(entry.bands) ? entry.bands.map(Number) : []
					};
				});
				return { source: asString(source.source), samples };
			});
			const writingSamples = writingSources.reduce((total, source) => total + source.samples.length, 0);
			const speakingSamples = speakingSources.reduce((total, source) => total + source.samples.length, 0);
			if (writingSamples !== 13) {
				push(state, file, null, `writing: expected 13 external samples (got ${writingSamples})`);
			}
			if (speakingSamples !== 7) {
				push(state, file, null, `speaking: expected 7 external notes (got ${speakingSamples})`);
			}
			references = {
				writingSources,
				speakingSources,
				writingSamples,
				speakingSamples,
				notUsed: notUsedRaw.map((entry) => ({
					source: asString(isRecord(entry) ? entry.source : undefined),
					reason: asString(isRecord(entry) ? entry.reason : undefined)
				}))
			};
		}
	}

	let check: EvaluationExternalCheck | null = null;
	let checkRubric: string | null = null;
	let checkPassed = false;
	let checkGrader: string | null = null;
	if (checkLoaded) {
		const file = checkLoaded.file;
		if (!isRecord(checkLoaded.data)) {
			push(state, file, null, 'file must be a YAML mapping');
		} else {
			const doc = checkLoaded.data;
			for (const key of Object.keys(doc)) {
				if (!EXTERNAL_CHECK_KEYS.has(key)) {
					push(state, file, null, `${key}: external check may only hold refs and bands (no texts or examiner comments)`);
				}
			}
			if (!nonEmpty(doc.grader)) push(state, file, null, 'grader: is required');
			if (doc.grader_type !== 'ai' && doc.grader_type !== 'human_expert') {
				push(state, file, null, 'grader_type: must be ai or human_expert');
			}
			if (!nonEmpty(doc.graded_at)) push(state, file, null, 'graded_at: is required');
			const rubric = nonEmpty(doc.rubric);
			checkRubric = rubric;
			checkGrader = nonEmpty(doc.grader);
			if (!rubric || !state.rubrics.has(rubric)) {
				push(state, file, null, `rubric: unknown rubric ${rubric ?? '(none)'}`);
			}
			const samplesRaw = Array.isArray(doc.samples) ? doc.samples : null;
			const samples: EvaluationExternalCheck['samples'] = [];
			if (!samplesRaw) {
				push(state, file, null, 'samples: must be an array');
			} else {
				for (const sample of samplesRaw) {
					if (!isRecord(sample)) {
						push(state, file, null, 'samples: each entry must be a mapping');
						continue;
					}
					for (const key of Object.keys(sample)) {
						if (!EXTERNAL_CHECK_SAMPLE_KEYS.has(key)) {
							push(state, file, null, `samples.${key}: not allowed (no texts)`);
						}
					}
					const ref = nonEmpty(sample.ref);
					const pass1 = sample.pass1;
					const pass2 = sample.pass2;
					const validPass = (value: unknown): value is number[] =>
						Array.isArray(value) &&
						value.length === 4 &&
						value.every((band) => typeof band === 'number' && band >= 0 && band <= 5);
					if (!ref) push(state, file, null, 'samples.ref: is required');
					if (!validPass(pass1) || !validPass(pass2)) {
						push(state, file, null, 'samples: pass1 and pass2 must be 4 bands 0–5');
						continue;
					}
					samples.push({ ref: ref as string, pass1, pass2 });
				}
				if (samples.length !== 13) {
					push(state, file, null, `samples: expected 13 Writing external samples (got ${samples.length})`);
				}
			}
			if (samples.length === 13 && writingReferenceBands.length === 13) {
				const perCriterion: Record<string, EvaluationMetric> = {};
				for (const criterion of WRITING_CRITERIA) perCriterion[criterion] = metricOf(0, 0, 0, 0);
				const totals = { exact: 0, within1: 0, n: 0, bias: 0 };
				samples.forEach((sample, index) => {
					const referenceBands = writingReferenceBands[index];
					WRITING_CRITERIA.forEach((criterion, criterionIndex) => {
						const aiBand = floorMean([
							sample.pass1[criterionIndex] ?? 0,
							sample.pass2[criterionIndex] ?? 0
						]);
						const refBand = referenceBands[criterionIndex] ?? 0;
						const metric = perCriterion[criterion];
						perCriterion[criterion] = metricOf(
							metric.exact + (aiBand === refBand ? 1 : 0),
							metric.within1 + (Math.abs(aiBand - refBand) <= 1 ? 1 : 0),
							metric.n + 1,
							metric.bias + (aiBand - refBand)
						);
						totals.exact += aiBand === refBand ? 1 : 0;
						totals.within1 += Math.abs(aiBand - refBand) <= 1 ? 1 : 0;
						totals.bias += aiBand - refBand;
						totals.n += 1;
					});
				});
				const total = metricOf(totals.exact, totals.within1, totals.n, totals.bias);
				const passed =
					passesExternal(total) &&
					WRITING_CRITERIA.every((criterion) => passesExternal(perCriterion[criterion]));
				checkPassed = passed;
				check = {
					grader: asString(doc.grader),
					graderType: doc.grader_type as 'ai' | 'human_expert',
					gradedAt: asString(doc.graded_at),
					rubric: rubric ?? '',
					samples,
					summary: { perCriterion, total },
					passed
				};
			} else if (samples.length === 13) {
				push(state, file, null, 'samples: cannot compare with external-references writing samples');
			}
		}
	}

	const referenceRubric = check?.rubric ?? checkRubric;
	const currentWritingRubric = state.prompts.get('writing')?.rubricVersion ?? 'writing-v2';
	const current = referenceRubric !== null && referenceRubric === currentWritingRubric;
	const currentPassing = current && check !== null && check.passed;
	let note: string | null = null;
	if (!check) {
		note = 'No external reference check (§6.4): Low confidence until it runs and passes.';
	} else if (!current) {
		note = `External reference check is ${check.rubric}/${check.grader}; Writing currently uses ${currentWritingRubric}/DeepSeek. Run §6.4 with the current rubric and DeepSeek before the gate can pass; until then bands show Low confidence. Speaking is not checked.`;
	} else if (!check.passed) {
		note = 'External reference check does not meet §6.4 (≥80 % within ±1 and |bias| ≤ 0.5 in total and every criterion): Low confidence.';
	}
	void checkGrader;
	const reference: EvaluationExternalReference = {
		present: true,
		referencesVersion: refsDoc ? nonEmpty(refsDoc.version) : null,
		referencesStatus: refsDoc ? nonEmpty(refsDoc.status) : null,
		terms: refsDoc ? nonEmpty(refsDoc.terms) : null,
		referenceRubric,
		references,
		check,
		current,
		currentPassing,
		note
	};
	void checkPassed;
	return { reference, writingReferenceBands };
}

// ---------------------------------------------------------------------------
// Prompts de evaluación
// ---------------------------------------------------------------------------
const WRITING_PROMPT_PLACEHOLDERS = new Set([
	'rubric',
	'anchors',
	'schema',
	'genre',
	'task',
	'learner_text'
]);
const SPEAKING_PROMPT_PLACEHOLDERS = new Set([
	'rubric',
	'anchors',
	'schema',
	'mode',
	'part',
	'task',
	'duration_seconds',
	'long_pauses',
	'words_per_minute',
	'transcript'
]);

function findPlaceholders(template: string): string[] {
	const found = new Set<string>();
	for (const match of template.matchAll(/\{\{(\w+)\}\}/g)) found.add(match[1]);
	return [...found];
}

function loadPrompts(state: InternalState): void {
	const dir = path.join(state.root, 'prompts');
	if (!fs.existsSync(dir)) return;
	for (const kind of ['writing', 'speaking'] as const) {
		const expectedVersion = EVALUATION_PROMPT_FILES[kind];
		const relative = path.join('prompts', `${expectedVersion}.md`);
		const absolute = path.join(state.root, relative);
		if (!fs.existsSync(absolute)) {
			push(state, state.displayFile(absolute), null, 'file is missing');
			continue;
		}
		const loaded = readText(state, relative);
		if (!loaded) continue;
		const parsed = parseFrontmatter(state, loaded.file, loaded.text);
		if (!parsed) continue;
		const { header, body } = parsed;
		const file = loaded.file;
		const before = state.errors.length;
		for (const key of Object.keys(header)) {
			if (
				![
					'version',
					'rubric',
					'anchor_set',
					'output_schema',
					'temperature',
					'runs',
					'status',
					'spec'
				].includes(key)
			) {
				push(state, file, null, `frontmatter.${key}: unknown field`);
			}
		}
		if (header.version !== expectedVersion) {
			push(state, file, null, `frontmatter.version: must be "${expectedVersion}"`);
		}
		if (!['draft', 'validated', 'retired'].includes(String(header.status))) {
			push(state, file, null, 'frontmatter.status: must be draft, validated or retired');
		}
		if (header.temperature !== 0.2) push(state, file, null, 'frontmatter.temperature: must be 0.2');
		if (header.runs !== 2) push(state, file, null, 'frontmatter.runs: must be 2');
		const rubricVersion = nonEmpty(header.rubric);
		if (!rubricVersion || !state.rubrics.has(rubricVersion)) {
			push(state, file, null, `frontmatter.rubric: unknown rubric ${rubricVersion ?? '(none)'}`);
		}
		const anchorSetVersion = nonEmpty(header.anchor_set);
		const expectedAnchorSet = kind === 'writing' ? 'anchors-writing-v1' : 'anchors-speaking-v1';
		if (anchorSetVersion !== expectedAnchorSet) {
			push(state, file, null, `frontmatter.anchor_set: must be "${expectedAnchorSet}"`);
		}
		if (header.output_schema !== EVALUATION_OUTPUT_SCHEMA_VERSION) {
			push(state, file, null, `frontmatter.output_schema: must be "${EVALUATION_OUTPUT_SCHEMA_VERSION}"`);
		}
		const allowed = kind === 'writing' ? WRITING_PROMPT_PLACEHOLDERS : SPEAKING_PROMPT_PLACEHOLDERS;
		const placeholders = findPlaceholders(body);
		for (const placeholder of placeholders) {
			if (!allowed.has(placeholder)) {
				push(state, file, null, `placeholder {{${placeholder}}}: unknown for ${kind}`);
			}
		}
		for (const required of allowed) {
			if (!placeholders.includes(required)) {
				push(state, file, null, `placeholder {{${required}}}: is required`);
			}
		}
		const position = (key: string): number => body.indexOf(`{{${key}}}`);
		if (
			position('rubric') >= 0 &&
			position('anchors') >= 0 &&
			position('schema') >= 0 &&
			!(position('rubric') < position('anchors') && position('anchors') < position('schema'))
		) {
			push(state, file, null, 'order: rubric → anchors → schema is required (evaluacion.md §4)');
		}
		if (kind === 'writing') {
			if (body.indexOf('{{task}}') <= position('schema')) {
				push(state, file, null, 'order: task must come after the schema');
			}
			if (!body.includes('<learner_text>') || !body.includes('</learner_text>')) {
				push(state, file, null, 'template: <learner_text> tags are required');
			}
		} else {
			if (!body.includes('<learner_transcript>') || !body.includes('</learner_transcript>')) {
				push(state, file, null, 'template: <learner_transcript> tags are required');
			}
		}
		// Un ancla calibration nunca aparece en el prompt (ni id ni texto).
		const calibration = [...state.writing, ...state.speaking].filter(
			(anchor) => anchor.set === 'calibration'
		);
		for (const anchor of calibration) {
			const content = anchor.text ?? anchor.transcript ?? '';
			if (
				body.includes(anchor.id) ||
				(content.trim().length >= 20 && body.includes(content.trim()))
			) {
				push(state, file, null, `calibration anchor ${anchor.id} must not appear in a prompt`);
			}
		}
		if (state.errors.length !== before || !rubricVersion || !anchorSetVersion) continue;
		state.prompts.set(kind, {
			version: expectedVersion,
			rubricVersion,
			anchorSetVersion,
			outputSchema: EVALUATION_OUTPUT_SCHEMA_VERSION,
			temperature: 0.2,
			runs: 2,
			status: String(header.status),
			template: body,
			raw: loaded.text,
			digest: sha256Hex(loaded.text),
			promptVersion: promptVersionFor(expectedVersion, loaded.text)
		});
	}
}

// ---------------------------------------------------------------------------
// Prompt capture-chunk-v1 (H-303/H-410)
// ---------------------------------------------------------------------------
function capturePromptFromDir(contentDir: string): CaptureChunkPromptContent {
	const absolute = path.resolve(contentDir, 'prompts', 'capture-chunk-v1.md');
	const file = defaultDisplayFile(absolute);
	if (!fs.existsSync(absolute)) {
		throw new EvaluationContentError([{ file, itemId: null, message: 'file is missing' }]);
	}
	const raw = fs.readFileSync(absolute, 'utf8');
	const normalized = raw.replace(/\r\n/g, '\n');
	const end = normalized.indexOf('\n---\n', 4);
	if (!normalized.startsWith('---\n') || end < 0) {
		throw new EvaluationContentError([{ file, itemId: null, message: 'frontmatter: invalid' }]);
	}
	let header: unknown;
	try {
		header = YAML.parse(normalized.slice(4, end));
	} catch (error) {
		throw new EvaluationContentError([
			{ file, itemId: null, message: `frontmatter: invalid YAML: ${(error as Error).message}` }
		]);
	}
	if (
		!isRecord(header) ||
		header.version !== 'capture-chunk-v1' ||
		header.output_schema !== 'capture-chunk-v1'
	) {
		throw new EvaluationContentError([
			{ file, itemId: null, message: 'frontmatter: expected capture-chunk-v1 prompt' }
		]);
	}
	const body = normalized.slice(end + 5);
	// El prompt no lleva placeholders: la entrada va como mensaje de usuario JSON
	// `{"selection","sentence"}` (sección Input (JSON) del propio prompt).
	if (!body.includes('proposed_chunk')) {
		throw new EvaluationContentError([
			{ file, itemId: null, message: 'template: expected proposed_chunk output contract' }
		]);
	}
	return {
		version: 'capture-chunk-v1',
		promptVersion: 'capture-chunk-v1',
		outputSchema: 'capture-chunk-v1',
		template: body,
		raw,
		digest: sha256Hex(raw)
	};
}

// ---------------------------------------------------------------------------
// Render del prompt
// ---------------------------------------------------------------------------
function formatPromptAnchors(anchors: readonly EvaluationAnchor[], genre: EvaluationAnchorGenre): string {
	const criteria = genre === 'long_turn' ? SPEAKING_LONG_TURN_CRITERIA : WRITING_CRITERIA;
	const blocks: string[] = [];
	for (const anchor of [...anchors].sort((a, b) => a.id.localeCompare(b.id))) {
		const bands = criteria.map((criterion) => `${criterion}=${anchor.bands[criterion]}`).join(', ');
		const lines = [`### Anchor ${anchor.id}`, `Bands: ${bands}`];
		if (genre === 'long_turn') {
			lines.push(
				`Timing: duration ${anchor.durationSeconds ?? 0} s · long pauses ${anchor.longPauses ?? 0} · ${anchor.wordsPerMinute ?? 0} words per minute`
			);
		}
		lines.push(anchor.text ?? anchor.transcript ?? '');
		const justification = criteria
			.filter((criterion) => anchor.justification[criterion])
			.map((criterion) => `- ${criterion}: ${anchor.justification[criterion]}`);
		if (justification.length > 0) lines.push('Justification:', ...justification);
		blocks.push(lines.join('\n'));
	}
	return blocks.join('\n\n');
}

function renderPrompt(
	pack: EvaluationCalibrationPack,
	input: EvaluationRenderPromptInput
): EvaluationRenderedPrompt | null {
	if (!input || (input.kind !== 'writing' && input.kind !== 'speaking')) return null;
	const section = input.kind === 'writing' ? pack.writing : pack.speaking;
	const defaultGenre: EvaluationAnchorGenre =
		input.kind === 'speaking'
			? 'long_turn'
			: input.taskRef === 'PW-1' || input.taskRef === 'AT-E2'
				? 'essay'
				: 'email_letter';
	const requestedGenre =
		typeof input.genre === 'string' && input.genre.trim().length > 0
			? input.genre.trim().toLowerCase()
			: defaultGenre;
	// H-410 bis: modo externo solo con purpose='external_reference' + taskText.
	const external =
		input.purpose === 'external_reference' &&
		input.kind === 'writing' &&
		typeof input.taskText === 'string' &&
		input.taskText.trim().length > 0;
	const externalTaskText = external ? input.taskText!.trim() : null;
	const taskGenreRaw =
		typeof input.taskGenre === 'string' && input.taskGenre.trim().length > 0
			? input.taskGenre.trim().toLowerCase()
			: requestedGenre;
	const taskGenre = taskGenreRaw.replace(/\s+/g, '_').replace('email/letter', 'email_letter');
	const allowed = ['essay', 'email_letter', 'report', 'review', 'proposal'];
	let anchorGenre: EvaluationAnchorGenre;
	let taskText: string | undefined;
	let promptGenre: string;
	if (external) {
		if (!allowed.includes(taskGenre)) return null;
		anchorGenre = taskGenre === 'email_letter' ? 'email_letter' : 'essay';
		taskText = externalTaskText!;
		promptGenre = taskGenre;
	} else {
		if (input.kind === 'speaking') {
			if (requestedGenre !== 'long_turn') return null;
			anchorGenre = 'long_turn';
		} else if (requestedGenre !== 'essay' && requestedGenre !== 'email_letter') {
			return null;
		} else {
			anchorGenre = requestedGenre;
		}
		const contentTask = section.tasks[input.taskRef];
		const contentTaskText = section.taskTexts[input.taskRef];
		if (!contentTask || !contentTaskText) return null;
		if (contentTask.genre && contentTask.genre !== anchorGenre) return null;
		taskText = contentTaskText;
		promptGenre = anchorGenre;
	}
	const task = section.tasks[input.taskRef];
	if (typeof input.learnerText !== 'string' || input.learnerText.trim().length === 0) return null;
	const promptAnchors = section.promptAnchors.filter(
		(anchor) => anchor.genre === anchorGenre && anchor.set === 'prompt'
	);
	if (promptAnchors.length !== 4) return null;
	const values: Record<string, string> = {
		rubric: section.rubric.text,
		anchors: formatPromptAnchors(promptAnchors, anchorGenre),
		schema: section.outputSchema.text,
		task: taskText ?? '',
		genre: promptGenre,
		learner_text: input.learnerText,
		learner_transcript: input.learnerText,
		part: String(task?.part ?? 1)
	};
	if (input.kind === 'speaking') {
		if (!input.timing) return null;
		if (!Number.isFinite(input.timing.durationSeconds) || !Number.isFinite(input.timing.longPauses) || !Number.isFinite(input.timing.wordsPerMinute)) {
			return null;
		}
		values.mode = input.mode ?? 'monologue';
		values.duration_seconds = String(input.timing.durationSeconds);
		values.long_pauses = String(input.timing.longPauses);
		values.words_per_minute = String(input.timing.wordsPerMinute);
	}
	let failed = false;
	const prompt = section.prompt.template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
		if (!(key in values)) {
			failed = true;
			return '';
		}
		return values[key];
	});
	if (failed || /\{\{\w+\}\}/.test(prompt)) return null;
	return {
		prompt,
		promptVersion: section.promptVersion,
		rubricVersion: section.rubricVersion,
		anchorSetVersion: section.anchorSetVersion,
		outputSchemaVersion: EVALUATION_OUTPUT_SCHEMA_VERSION,
		kind: input.kind,
		genre: anchorGenre,
		anchorGenre,
		taskGenre: promptGenre,
		taskRef: input.taskRef
	};
}

// ---------------------------------------------------------------------------
// Carga + validación
// ---------------------------------------------------------------------------
interface LoadedEvaluation {
	pack: EvaluationCalibrationPack | null;
	external: EvaluationExternalReference;
	errors: EvaluationValidationError[];
	filesChecked: string[];
}

function buildGenrePack(
	kind: EvaluationKind,
	state: InternalState,
	writingRubricVersion: string | null
): EvaluationGenrePack | null {
	const prompt = state.prompts.get(kind);
	const rubric = prompt ? state.rubrics.get(prompt.rubricVersion) : undefined;
	const outputSchema = state.outputSchema;
	if (!prompt || !rubric || !outputSchema) return null;
	const anchors = kind === 'writing' ? state.writing : state.speaking;
	const promptAnchors = anchors
		.filter((anchor) => anchor.set === 'prompt')
		.sort((a, b) => a.id.localeCompare(b.id));
	const calibrationAnchors = anchors
		.filter((anchor) => anchor.set === 'calibration')
		.sort((a, b) => a.id.localeCompare(b.id));
	const tasks = kind === 'writing' ? state.writingTasks : state.speakingTasks;
	const taskTexts = kind === 'writing' ? state.writingTaskTexts : state.speakingTaskTexts;
	const anchorsDigest = sha256Hex(JSON.stringify([...promptAnchors, ...calibrationAnchors]));
	void writingRubricVersion;
	return {
		kind,
		anchorSetVersion: prompt.anchorSetVersion,
		rubricVersion: prompt.rubricVersion,
		promptVersion: prompt.promptVersion,
		promptDigest: prompt.digest,
		rubricDigest: rubric.content.digest,
		anchorsDigest,
		outputSchemaDigest: outputSchema.digest,
		prompt,
		rubric: rubric.content,
		outputSchema,
		promptAnchors,
		calibrationAnchors,
		tasks,
		taskTexts
	};
}

/**
 * Carga (y valida) C-04, rúbricas, prompts de evaluación, scoring y schema.
 * Los grupos ausentes se omiten (fixtures que copian solo una parte de
 * content/); si el directorio existe, sus archivos son obligatorios.
 */
export function loadEvaluationContent(
	options: LoadOptions,
	requireComplete: boolean
): LoadedEvaluation {
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const state: InternalState = {
		errors: [],
		filesChecked: [],
		root: path.resolve(options.contentDir),
		displayFile,
		checkSubskills: options.checkSubskills,
		writing: [],
		speaking: [],
		writingTasks: {},
		speakingTasks: {},
		writingTaskTexts: {},
		speakingTaskTexts: {},
		rubrics: new Map(),
		outputSchema: null,
		prompts: new Map(),
		external: null
	};
	loadRubrics(state);
	loadOutputSchema(state);
	const anchorsPresent = fs.existsSync(path.join(state.root, 'anchors'));
	let parsedExternal: ParsedExternal | null = null;
	if (anchorsPresent) {
		loadAnchors(state);
		parsedExternal = loadExternalReference(state);
	}
	loadPrompts(state);
	loadScoring(state);

	const writing = buildGenrePack('writing', state, null);
	const speaking = buildGenrePack('speaking', state, null);
	let external: EvaluationExternalReference = {
		present: false,
		referencesVersion: null,
		referencesStatus: null,
		terms: null,
		referenceRubric: null,
		references: null,
		check: null,
		current: false,
		currentPassing: false,
		note: null
	};
	// La referencia externa se recalcula con la rúbrica vigente de Writing ya cargada.
	if (anchorsPresent && parsedExternal) {
		external = parsedExternal.reference;
		const currentWritingRubric = writing?.rubricVersion ?? 'writing-v2';
		const current = external.referenceRubric === currentWritingRubric;
		const currentPassing = current && external.check !== null && external.check.passed;
		let note = external.note;
		if (external.check && !current) {
			note = `External reference check is ${external.check.rubric}/${external.check.grader}; Writing currently uses ${currentWritingRubric}/DeepSeek. Run §6.4 with the current rubric and DeepSeek before the gate can pass; until then bands show Low confidence. Speaking is not checked.`;
		}
		external = { ...external, current, currentPassing, note };
	}
	const pack: EvaluationCalibrationPack | null =
		writing && speaking
			? {
					writing,
					speaking,
					outputSchemaVersion: EVALUATION_OUTPUT_SCHEMA_VERSION
				}
			: null;
	if (requireComplete && !pack) {
		state.errors.push({
			file: 'content',
			itemId: null,
			message: 'H-410 evaluation content is incomplete (anchors/rubrics/prompts/schema)'
		});
	}
	return { pack, external, errors: state.errors, filesChecked: state.filesChecked };
}

export function validateEvaluationContent(options: LoadOptions): EvaluationValidationResult {
	const loaded = loadEvaluationContent(options, false);
	return { errors: loaded.errors, filesChecked: loaded.filesChecked };
}

/** Fuente inyectada a content-service: lee YAML/JSON en runtime (sin BD). */
export function createEvaluationSource(
	options: { contentDir?: string; displayFile?: (absolutePath: string) => string } = {}
): EvaluationContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	const loadPack = async (): Promise<EvaluationCalibrationPack> => {
		const loaded = loadEvaluationContent(
			{ contentDir, ...(options.displayFile ? { displayFile: options.displayFile } : {}) },
			true
		);
		if (loaded.errors.length > 0 || !loaded.pack) {
			throw new EvaluationContentError(loaded.errors);
		}
		return loaded.pack;
	};
	return {
		calibrationPack: loadPack,
		externalReference: async () => {
			const loaded = loadEvaluationContent(
				{ contentDir, ...(options.displayFile ? { displayFile: options.displayFile } : {}) },
				true
			);
			if (loaded.errors.length > 0 || !loaded.pack) {
				throw new EvaluationContentError(loaded.errors);
			}
			return loaded.external;
		},
		capturePrompt: async () => capturePromptFromDir(contentDir)
	};
}

export function renderEvaluationPrompt(
	pack: EvaluationCalibrationPack,
	input: EvaluationRenderPromptInput
): EvaluationRenderedPrompt | null {
	return renderPrompt(pack, input);
}

export type { EvaluationValidationError as EvaluationContentIssue };
export type { LoadOptions as EvaluationLoadOptions };
