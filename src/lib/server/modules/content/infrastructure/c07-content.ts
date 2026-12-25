/**
 * H-305 · C-07 en `content/`: carga y validación de `functions/frames.yaml`,
 * `grammar/structures.yaml` y `grammar/patterns.yaml` (versiones 0.2.0/0.2.0/
 * 0.1.0). Lo comparten `content:validate` (errores con archivo e id) y
 * `content:import frames` (valida todo antes de escribir; si hay un error no
 * importa nada).
 *
 * Reglas (funciones-estructuras.md §1–6, task-89):
 * - 40 marcos = 10 funciones × 4; cada función 2 de ola 1 + 2 de ola 2;
 *   `functions.seed_order` = orden aprobado; orden de marco = función y, dentro,
 *   ola 1 antes que ola 2 (orden del YAML); `use` obligatorio (RN-95);
 *   `register` 1–3 de formal/neutral/informal; `detect` o `structure` con
 *   patrón resoluble y regex compilable; `exam_target` con parte/subdestrezas.
 * - 19 estructuras; `structures.seed_order` = orden aprobado; grupos 1–4 con
 *   7/4/4/4 y no decrecientes en el orden; 3 de cohesión (`GS.COH.REF`,
 *   `GS.COH.SUBST`, `GS.COH.ELLIPSIS`, `layer: cohesion`, `check: llm`); grupos
 *   3/4 solo en marcos de ola 2; `frames` enlazados existen y son coherentes.
 * - 13 patrones con `detect` regex compilable; todos los `detect` de
 *   estructuras resuelven a un patrón existente.
 *
 * No imprime ni devuelve ejemplos/frases en los errores: solo archivo, id y
 * mensaje. Sin LLM ni BD.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import {
	C07_FRAME_COUNT,
	C07_FRAMES_VERSION,
	C07_PATTERN_COUNT,
	C07_PATTERNS_VERSION,
	C07_STRUCTURE_COUNT,
	C07_STRUCTURES_VERSION,
	COHESION_STRUCTURE_CODES,
	FRAME_FUNCTIONS,
	FRAME_REGISTER_VALUES,
	FRAME_USE_VALUES,
	STRUCTURE_GROUP_VALUES,
	type FrameFunction,
	type FrameRegister,
	type FrameUse,
	type StructureGroup
} from '../domain/c07';

export interface C07ContentError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface C07ExamTarget {
	part: string;
	subskills: string[];
}

export interface C07FrameRecord {
	frameId: string;
	/** Texto del marco (`frame`, p. ej. con elipsis). */
	frame: string;
	functionId: FrameFunction;
	functionOrder: number;
	wave: 1 | 2;
	register: FrameRegister[];
	use: FrameUse[];
	examTarget: C07ExamTarget;
	alsoIn: string[];
	example: string;
	note: string | null;
	/** Regex determinista resuelta (sin flags) de `detect` o `structure`/patrón. */
	detect: string;
	structureCode: string | null;
	detectVia: string | null;
	seedOrder: number;
}

export interface C07StructureRecord {
	code: string;
	name: string;
	pattern: string;
	cefrLevel: string | null;
	egpRef: string | null;
	examples: string[];
	register: FrameRegister[];
	group: StructureGroup;
	seedOrder: number;
	layer: 'cohesion' | null;
	/** Regex resuelta del patrón, o null si no hay detección determinista. */
	detect: string | null;
	detectPatternId: string | null;
	checkMode: 'llm' | null;
	/** Status del documento C-07 (cabecera); el import no pisa validated/retired. */
	status: 'draft' | 'validated' | 'retired';
	frames: string[];
	alsoIn: string[];
	examTarget: C07ExamTarget;
	commonError: string | null;
	note: string | null;
}

export interface C07PatternRecord {
	id: string;
	name: string;
	register: FrameRegister[];
	detect: string;
	example: string;
	hint: string;
	exclude: string | null;
	notExample: string | null;
	seedOrder: number;
}

export interface ParsedC07 {
	frames: C07FrameRecord[];
	structures: C07StructureRecord[];
	patterns: C07PatternRecord[];
}

export interface C07ContentLoadResult {
	parsed: ParsedC07;
	errors: C07ContentError[];
	filesChecked: string[];
}

export interface LoadC07ContentOptions {
	contentDir: string;
	/** Ruta mostrada en errores (por defecto relativa a cwd). */
	displayFile?: (absolutePath: string) => string;
	/**
	 * Comprobación adicional de `exam_target` (parte/subdestrezas) con el
	 * contexto de content:validate; si no se pasa, solo se valida la forma.
	 */
	checkTarget?: (input: {
		file: string;
		itemId: string;
		partCode: string;
		codes: string[];
	}) => void;
}

export const C07_RELATIVE_FILES = {
	frames: path.join('functions', 'frames.yaml'),
	structures: path.join('grammar', 'structures.yaml'),
	patterns: path.join('grammar', 'patterns.yaml')
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';
const nonEmptyString = (value: unknown): string | null =>
	typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const FRAME_FUNCTIONS_SET = new Set<string>(FRAME_FUNCTIONS);
const FRAME_USE_SET = new Set<string>(FRAME_USE_VALUES);
const FRAME_REGISTER_SET = new Set<string>(FRAME_REGISTER_VALUES);
const STRUCTURE_GROUP_SET = new Set<number>(STRUCTURE_GROUP_VALUES);
const STATUSES = new Set(['draft', 'validated', 'retired']);

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function compileRegex(source: string): string | null {
	try {
		new RegExp(source);
		return null;
	} catch (error) {
		return `invalid regular expression: ${(error as Error).message}`;
	}
}

function readYamlDoc(
	absolutePath: string,
	file: string,
	errors: C07ContentError[],
	filesChecked: string[]
): unknown {
	if (!fs.existsSync(absolutePath)) {
		errors.push({ file, itemId: null, message: 'file is missing' });
		return null;
	}
	let text: string;
	try {
		text = fs.readFileSync(absolutePath, 'utf8');
	} catch {
		errors.push({ file, itemId: null, message: 'file cannot be read' });
		return null;
	}
	filesChecked.push(file);
	try {
		return YAML.parse(text);
	} catch (error) {
		errors.push({ file, itemId: null, message: `invalid YAML: ${(error as Error).message}` });
		return null;
	}
}

function validateHeader(
	file: string,
	doc: unknown,
	expectedVersion: string,
	errors: C07ContentError[]
): doc is Record<string, unknown> {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return false;
	}
	if (doc.version !== expectedVersion) {
		errors.push({
			file,
			itemId: null,
			message: `version: must be "${expectedVersion}"`
		});
	}
	if (typeof doc.status !== 'string' || !STATUSES.has(doc.status)) {
		errors.push({ file, itemId: null, message: 'status: must be draft, validated or retired' });
	}
	return true;
}

function parseStringArray(
	raw: unknown
): { ok: true; values: string[] } | { ok: false } {
	if (raw === undefined || raw === null) return { ok: true, values: [] };
	if (!Array.isArray(raw)) return { ok: false };
	if (!raw.every((entry) => isString(entry))) return { ok: false };
	return { ok: true, values: raw };
}

function parseExamTarget(
	raw: unknown
): { ok: true; value: C07ExamTarget } | { ok: false; message: string } {
	if (!isRecord(raw)) return { ok: false, message: 'exam_target: must be a mapping' };
	const part = nonEmptyString(raw.part);
	if (!part) return { ok: false, message: 'exam_target.part: is required' };
	const subskills = parseStringArray(raw.subskills);
	if (!subskills.ok || subskills.values.length === 0) {
		return { ok: false, message: 'exam_target.subskills: must be a non-empty array' };
	}
	return { ok: true, value: { part, subskills: subskills.values } };
}

function parsePatterns(params: {
	doc: unknown;
	file: string;
	errors: C07ContentError[];
}): C07PatternRecord[] {
	const { doc, file, errors } = params;
	if (!validateHeader(file, doc, C07_PATTERNS_VERSION, errors)) return [];
	const rawPatterns = doc.patterns;
	if (!Array.isArray(rawPatterns)) {
		errors.push({ file, itemId: null, message: 'patterns: must be an array' });
		return [];
	}
	if (rawPatterns.length !== C07_PATTERN_COUNT) {
		errors.push({
			file,
			itemId: null,
			message: `patterns: expected ${C07_PATTERN_COUNT} entries (got ${rawPatterns.length})`
		});
	}
	const patterns: C07PatternRecord[] = [];
	const seen = new Set<string>();
	rawPatterns.forEach((raw, index) => {
		if (!isRecord(raw)) {
			errors.push({ file, itemId: null, message: `patterns[${index}]: must be a mapping` });
			return;
		}
		const id = nonEmptyString(raw.id);
		const itemId = id ?? null;
		if (!id) {
			errors.push({ file, itemId: null, message: `patterns[${index}]: id is required` });
			return;
		}
		if (seen.has(id)) {
			errors.push({ file, itemId, message: 'id: duplicate pattern id' });
			return;
		}
		seen.add(id);
		const name = nonEmptyString(raw.name);
		if (!name) errors.push({ file, itemId, message: 'name: is required' });
		const register = parseStringArray(raw.register);
		if (
			!register.ok ||
			register.values.length === 0 ||
			!register.values.every((value) => FRAME_REGISTER_SET.has(value))
		) {
			errors.push({
				file,
				itemId,
				message: `register: must be a non-empty subset of ${FRAME_REGISTER_VALUES.join(', ')}`
			});
		}
		const detect = nonEmptyString(raw.detect);
		if (!detect) {
			errors.push({ file, itemId, message: 'detect: is required' });
		} else {
			const invalid = compileRegex(detect);
			if (invalid) errors.push({ file, itemId, message: `detect: ${invalid}` });
		}
		if (!nonEmptyString(raw.example)) errors.push({ file, itemId, message: 'example: is required' });
		if (!nonEmptyString(raw.hint)) errors.push({ file, itemId, message: 'hint: is required' });
		for (const key of ['exclude', 'not_example'] as const) {
			if (raw[key] !== undefined && raw[key] !== null && !isString(raw[key])) {
				errors.push({ file, itemId, message: `${key}: must be a string` });
			}
		}
		if (name && register.ok && detect && compileRegex(detect) === null) {
			patterns.push({
				id,
				name,
				register: register.values as FrameRegister[],
				detect,
				example: nonEmptyString(raw.example) ?? '',
				hint: nonEmptyString(raw.hint) ?? '',
				exclude: isString(raw.exclude) ? raw.exclude : null,
				notExample: isString(raw.not_example) ? raw.not_example : null,
				seedOrder: index + 1
			});
		}
	});
	return patterns;
}

function parseStructures(params: {
	doc: unknown;
	file: string;
	errors: C07ContentError[];
	patterns: readonly C07PatternRecord[];
	checkTarget?: LoadC07ContentOptions['checkTarget'];
}): C07StructureRecord[] {
	const { doc, file, errors, patterns, checkTarget } = params;
	if (!validateHeader(file, doc, C07_STRUCTURES_VERSION, errors)) return [];
	const rawStructures = doc.structures;
	if (!Array.isArray(rawStructures)) {
		errors.push({ file, itemId: null, message: 'structures: must be an array' });
		return [];
	}
	if (rawStructures.length !== C07_STRUCTURE_COUNT) {
		errors.push({
			file,
			itemId: null,
			message: `structures: expected ${C07_STRUCTURE_COUNT} entries (got ${rawStructures.length})`
		});
	}
	const rawSeedOrder = parseStringArray(doc.seed_order);
	const seedOrderCodes = rawSeedOrder.ok ? rawSeedOrder.values : [];
	if (!rawSeedOrder.ok || seedOrderCodes.length !== rawStructures.length) {
		errors.push({
			file,
			itemId: null,
			message: 'seed_order: must list every structure code once'
		});
	}
	const seedIndex = new Map<string, number>();
	seedOrderCodes.forEach((code, index) => {
		if (seedIndex.has(code)) {
			errors.push({ file, itemId: code, message: 'seed_order: duplicate structure code' });
			return;
		}
		seedIndex.set(code, index);
	});
	const headerStatus = doc.status as 'draft' | 'validated' | 'retired';
	const patternMap = new Map(patterns.map((pattern) => [pattern.id, pattern]));
	const structures: C07StructureRecord[] = [];
	const seen = new Set<string>();
	let maxGroupInSeedOrder = 0;
	rawStructures.forEach((raw, index) => {
		if (!isRecord(raw)) {
			errors.push({ file, itemId: null, message: `structures[${index}]: must be a mapping` });
			return;
		}
		const code = nonEmptyString(raw.code);
		const itemId = code ?? null;
		if (!code) {
			errors.push({ file, itemId: null, message: `structures[${index}]: code is required` });
			return;
		}
		if (seen.has(code)) {
			errors.push({ file, itemId, message: 'code: duplicate structure code' });
			return;
		}
		seen.add(code);
		const name = nonEmptyString(raw.name);
		if (!name) errors.push({ file, itemId, message: 'name: is required' });
		const patternText = nonEmptyString(raw.pattern);
		if (!patternText) errors.push({ file, itemId, message: 'pattern: is required' });
		const group = raw.group;
		if (typeof group !== 'number' || !STRUCTURE_GROUP_SET.has(group)) {
			errors.push({ file, itemId, message: 'group: must be 1, 2, 3 or 4' });
		}
		const register = parseStringArray(raw.register);
		if (
			!register.ok ||
			register.values.length === 0 ||
			!register.values.every((value) => FRAME_REGISTER_SET.has(value))
		) {
			errors.push({
				file,
				itemId,
				message: `register: must be a non-empty subset of ${FRAME_REGISTER_VALUES.join(', ')}`
			});
		}
		const examples = parseStringArray(raw.examples);
		if (!examples.ok || examples.values.length === 0) {
			errors.push({ file, itemId, message: 'examples: must be a non-empty array of strings' });
		}
		const frames = parseStringArray(raw.frames);
		if (!frames.ok) {
			errors.push({ file, itemId, message: 'frames: must be an array of frame ids' });
		}
		const alsoIn = parseStringArray(raw.also_in);
		if (!alsoIn.ok) {
			errors.push({ file, itemId, message: 'also_in: must be an array of strings' });
		}
		const examTarget = parseExamTarget(raw.exam_target);
		if (!examTarget.ok) {
			errors.push({ file, itemId, message: examTarget.message });
		} else {
			checkTarget?.({
				file,
				itemId: code,
				partCode: examTarget.value.part,
				codes: examTarget.value.subskills
			});
		}
		const detectRaw = raw.detect;
		let detectPatternId: string | null = null;
		let detectSource: string | null = null;
		if (detectRaw === null || detectRaw === undefined) {
			detectPatternId = null;
		} else if (typeof detectRaw !== 'string' || detectRaw.trim().length === 0) {
			errors.push({ file, itemId, message: 'detect: must be a pattern id or null' });
		} else {
			detectPatternId = detectRaw.trim();
			const pattern = patternMap.get(detectPatternId);
			if (!pattern) {
				errors.push({ file, itemId, message: `detect: unknown pattern ${detectPatternId}` });
			} else {
				detectSource = pattern.detect;
			}
		}
		const checkRaw = raw.check;
		let checkMode: 'llm' | null = null;
		if (checkRaw !== null && checkRaw !== undefined) {
			if (checkRaw !== 'llm') {
				errors.push({ file, itemId, message: 'check: must be "llm" when present' });
			} else {
				checkMode = 'llm';
			}
		}
		const layerRaw = raw.layer;
		let layer: 'cohesion' | null = null;
		if (layerRaw !== null && layerRaw !== undefined) {
			if (layerRaw !== 'cohesion') {
				errors.push({ file, itemId, message: 'layer: must be "cohesion" when present' });
			} else {
				layer = 'cohesion';
			}
		}
		if (
			layer === 'cohesion' &&
			((detectRaw !== null && detectRaw !== undefined) || checkMode !== 'llm')
		) {
			errors.push({
				file,
				itemId,
				message: 'cohesion structures must have check: llm and detect: null'
			});
		}
		const cefrRaw = raw.cefr_level;
		if (cefrRaw !== null && cefrRaw !== undefined && !nonEmptyString(cefrRaw)) {
			errors.push({ file, itemId, message: 'cefr_level: must be a string' });
		}
		const egpRaw = raw.egp_ref;
		if (egpRaw !== null && egpRaw !== undefined && !isString(egpRaw)) {
			errors.push({ file, itemId, message: 'egp_ref: must be a string or null' });
		}
		for (const key of ['common_error', 'note'] as const) {
			if (raw[key] !== undefined && raw[key] !== null && !isString(raw[key])) {
				errors.push({ file, itemId, message: `${key}: must be a string` });
			}
		}
		const seedPosition = seedIndex.get(code);
		if (rawSeedOrder.ok && seedOrderCodes.length > 0 && seedPosition === undefined) {
			errors.push({ file, itemId, message: 'seed_order: structure code is not listed' });
		}
		const groupOk = typeof group === 'number' && STRUCTURE_GROUP_SET.has(group);
		if (groupOk && seedPosition !== undefined && layer !== 'cohesion') {
			if (group < maxGroupInSeedOrder) {
				errors.push({
					file,
					itemId,
					message: 'seed_order: groups must be ordered 1 → 4'
				});
			}
			maxGroupInSeedOrder = Math.max(maxGroupInSeedOrder, group);
		}
		if (
			name &&
			patternText &&
			groupOk &&
			register.ok &&
			register.values.length > 0 &&
			examples.ok &&
			examples.values.length > 0 &&
			frames.ok &&
			alsoIn.ok &&
			examTarget.ok
		) {
			structures.push({
				code,
				name,
				pattern: patternText,
				cefrLevel: nonEmptyString(cefrRaw) ?? null,
				egpRef: isString(egpRaw) ? egpRaw : null,
				examples: examples.values,
				register: register.values as FrameRegister[],
				group: group as StructureGroup,
				seedOrder: (seedPosition ?? index) + 1,
				layer,
				detect: detectSource,
				detectPatternId,
				checkMode,
				status: headerStatus,
				frames: frames.values,
				alsoIn: alsoIn.values,
				examTarget: examTarget.value,
				commonError: isString(raw.common_error) ? raw.common_error : null,
				note: isString(raw.note) ? raw.note : null
			});
		}
	});

	if (rawSeedOrder.ok && rawStructures.length === C07_STRUCTURE_COUNT) {
		const listed = new Set(seedOrderCodes);
		for (const code of seen) {
			if (!listed.has(code)) {
				errors.push({ file, itemId: code, message: 'seed_order: structure code is not listed' });
			}
		}
		for (const code of seedOrderCodes) {
			if (!seen.has(code)) {
				errors.push({ file, itemId: code, message: 'seed_order: unknown structure code' });
			}
		}
	}
	// Grupos 7/4/4/4 y exactamente las 3 estructuras de cohesión aprobadas.
	if (structures.length === C07_STRUCTURE_COUNT) {
		const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
		for (const structure of structures) counts[structure.group] = (counts[structure.group] ?? 0) + 1;
		if (counts[1] !== 7 || counts[2] !== 4 || counts[3] !== 4 || counts[4] !== 4) {
			errors.push({
				file,
				itemId: null,
				message: `structures: expected 7/4/4/4 per group 1–4 (got ${counts[1]}/${counts[2]}/${counts[3]}/${counts[4]})`
			});
		}
		const cohesion = structures.filter((structure) => structure.layer === 'cohesion');
		const expected = new Set<string>(COHESION_STRUCTURE_CODES);
		if (
			cohesion.length !== COHESION_STRUCTURE_CODES.length ||
			cohesion.some((structure) => !expected.has(structure.code))
		) {
			errors.push({
				file,
				itemId: null,
				message: `cohesion: expected exactly ${COHESION_STRUCTURE_CODES.join(', ')} with layer: cohesion`
			});
		}
	}
	return structures;
}

function parseFrames(params: {
	doc: unknown;
	file: string;
	errors: C07ContentError[];
	structures: readonly C07StructureRecord[];
	patternDetect: ReadonlyMap<string, string>;
	checkTarget?: LoadC07ContentOptions['checkTarget'];
}): C07FrameRecord[] {
	const { doc, file, errors, structures, patternDetect, checkTarget } = params;
	if (!validateHeader(file, doc, C07_FRAMES_VERSION, errors)) return [];
	const rawFrames = doc.frames;
	if (!Array.isArray(rawFrames)) {
		errors.push({ file, itemId: null, message: 'frames: must be an array' });
		return [];
	}
	if (rawFrames.length !== C07_FRAME_COUNT) {
		errors.push({
			file,
			itemId: null,
			message: `frames: expected ${C07_FRAME_COUNT} entries (got ${rawFrames.length})`
		});
	}
	const rawSeedOrder = parseStringArray(doc.seed_order);
	const seedOrder = rawSeedOrder.ok ? rawSeedOrder.values : [];
	if (
		!rawSeedOrder.ok ||
		seedOrder.length !== FRAME_FUNCTIONS.length ||
		seedOrder.some((fn, index) => fn !== FRAME_FUNCTIONS[index])
	) {
		errors.push({
			file,
			itemId: null,
			message: `seed_order: must be the ${FRAME_FUNCTIONS.length} functions in the approved order`
		});
	}
	const functionOrder = new Map<string, number>();
	FRAME_FUNCTIONS.forEach((fn, index) => functionOrder.set(fn, index + 1));
	const functionsRaw = doc.functions;
	const functionsRecord = isRecord(functionsRaw) ? functionsRaw : {};
	if (!isRecord(functionsRaw)) {
		errors.push({ file, itemId: null, message: 'functions: must be a mapping' });
	} else {
		for (const fn of FRAME_FUNCTIONS) {
			const entry = functionsRecord[fn];
			if (!isRecord(entry)) {
				errors.push({ file, itemId: fn, message: `functions.${fn}: is required` });
				continue;
			}
			const upgrades = parseStringArray(entry.upgrades_from);
			if (!upgrades.ok || upgrades.values.length === 0) {
				errors.push({
					file,
					itemId: fn,
					message: `functions.${fn}.upgrades_from: must be a non-empty array of strings`
				});
			}
		}
		for (const key of Object.keys(functionsRecord)) {
			if (!FRAME_FUNCTIONS_SET.has(key)) {
				errors.push({ file, itemId: key, message: 'functions: unknown function' });
			}
		}
	}
	const structureMap = new Map(structures.map((structure) => [structure.code, structure]));
	const frames: C07FrameRecord[] = [];
	const seen = new Set<string>();
	interface FrameDraft extends C07FrameRecord {
		orderInFile: number;
	}
	const drafts: FrameDraft[] = [];
	rawFrames.forEach((raw, index) => {
		if (!isRecord(raw)) {
			errors.push({ file, itemId: null, message: `frames[${index}]: must be a mapping` });
			return;
		}
		const frameId = nonEmptyString(raw.id);
		const itemId = frameId ?? null;
		if (!frameId) {
			errors.push({ file, itemId: null, message: `frames[${index}]: id is required` });
			return;
		}
		if (seen.has(frameId)) {
			errors.push({ file, itemId, message: 'id: duplicate frame id' });
			return;
		}
		seen.add(frameId);
		const frameText = nonEmptyString(raw.frame);
		if (!frameText) errors.push({ file, itemId, message: 'frame: is required' });
		const fnRaw = raw.function;
		const fn = isString(fnRaw) && FRAME_FUNCTIONS_SET.has(fnRaw) ? (fnRaw as FrameFunction) : null;
		if (!fn) {
			errors.push({ file, itemId, message: `function: must be one of ${FRAME_FUNCTIONS.join(', ')}` });
		}
		const waveRaw = raw.wave;
		const wave = waveRaw === 1 || waveRaw === 2 ? waveRaw : null;
		if (!wave) errors.push({ file, itemId, message: 'wave: must be 1 or 2' });
		const register = parseStringArray(raw.register);
		if (
			!register.ok ||
			register.values.length === 0 ||
			!register.values.every((value) => FRAME_REGISTER_SET.has(value))
		) {
			errors.push({
				file,
				itemId,
				message: `register: must be a non-empty subset of ${FRAME_REGISTER_VALUES.join(', ')}`
			});
		}
		const useRaw = raw.use;
		if (useRaw === undefined || useRaw === null) {
			errors.push({ file, itemId, message: 'use is required (RN-95)' });
		} else {
			const use = parseStringArray(useRaw);
			if (!use.ok || use.values.length === 0) {
				errors.push({ file, itemId, message: 'use is required (RN-95)' });
			} else if (!use.values.every((value) => FRAME_USE_SET.has(value))) {
				errors.push({
					file,
					itemId,
					message: `use: must be a subset of ${FRAME_USE_VALUES.join(', ')}`
				});
			}
		}
		const use = parseStringArray(useRaw);
		const examTarget = parseExamTarget(raw.exam_target);
		if (!examTarget.ok) {
			errors.push({ file, itemId, message: examTarget.message });
		} else {
			checkTarget?.({
				file,
				itemId: frameId,
				partCode: examTarget.value.part,
				codes: examTarget.value.subskills
			});
		}
		const alsoIn = parseStringArray(raw.also_in);
		if (!alsoIn.ok) {
			errors.push({ file, itemId, message: 'also_in: must be an array of strings' });
		}
		const example = nonEmptyString(raw.example);
		if (!example) errors.push({ file, itemId, message: 'example: is required' });
		const noteRaw = raw.note;
		if (noteRaw !== undefined && noteRaw !== null && !isString(noteRaw)) {
			errors.push({ file, itemId, message: 'note: must be a string' });
		}
		const detectRaw = raw.detect;
		const structureRaw = raw.structure;
		const detectViaRaw = raw.detect_via;
		let structureCode: string | null = null;
		if (structureRaw !== undefined && structureRaw !== null) {
			if (!isString(structureRaw) || !nonEmptyString(structureRaw)) {
				errors.push({ file, itemId, message: 'structure: must be a structure code' });
			} else {
				structureCode = structureRaw.trim();
				const structure = structureMap.get(structureCode);
				if (!structure) {
					errors.push({ file, itemId, message: `structure: unknown structure ${structureCode}` });
				}
			}
		}
		if (detectViaRaw !== undefined && detectViaRaw !== null) {
			if (!isString(detectViaRaw) || !nonEmptyString(detectViaRaw)) {
				errors.push({ file, itemId, message: 'detect_via: must be a string' });
			} else if (!structureCode) {
				errors.push({ file, itemId, message: 'structure: is required when detect_via is set' });
			}
		}
		let detectSource: string | null = null;
		if (detectRaw !== undefined && detectRaw !== null) {
			if (!isString(detectRaw) || !nonEmptyString(detectRaw)) {
				errors.push({ file, itemId, message: 'detect: must be a non-empty regular expression' });
			} else {
				detectSource = detectRaw.trim();
			}
		} else if (structureCode) {
			const structure = structureMap.get(structureCode);
			if (structure?.detectPatternId) {
				detectSource = patternDetect.get(structure.detectPatternId) ?? null;
			}
			if (!detectSource) {
				errors.push({
					file,
					itemId,
					message: `detect: structure ${structureCode} has no deterministic pattern`
				});
			}
		} else {
			errors.push({
				file,
				itemId,
				message: 'detect: is required (or structure with a deterministic pattern)'
			});
		}
		if (detectSource) {
			const invalid = compileRegex(detectSource);
			if (invalid) {
				errors.push({ file, itemId, message: `detect: ${invalid}` });
				detectSource = null;
			}
		}
		const fnOrder = fn ? functionOrder.get(fn) : undefined;
		if (
			frameText &&
			fn &&
			fnOrder !== undefined &&
			wave &&
			register.ok &&
			register.values.length > 0 &&
			use.ok &&
			use.values.length > 0 &&
			use.values.every((value) => FRAME_USE_SET.has(value)) &&
			examTarget.ok &&
			alsoIn.ok &&
			example &&
			detectSource &&
			(noteRaw === undefined || noteRaw === null || isString(noteRaw))
		) {
			drafts.push({
				frameId,
				frame: frameText,
				functionId: fn,
				functionOrder: fnOrder,
				wave,
				register: register.values as FrameRegister[],
				use: use.values as FrameUse[],
				examTarget: examTarget.value,
				alsoIn: alsoIn.values,
				example,
				note: isString(noteRaw) ? noteRaw : null,
				detect: detectSource,
				structureCode,
				detectVia: isString(detectViaRaw) ? detectViaRaw.trim() : null,
				seedOrder: 0,
				orderInFile: index
			});
		}
	});

	// Orden de siembra: función (seed_order) y, dentro, ola 1 antes que ola 2
	// (orden del YAML dentro de cada ola).
	const framesByFunction = new Map<string, FrameDraft[]>();
	for (const fn of FRAME_FUNCTIONS) framesByFunction.set(fn, []);
	for (const draft of drafts) framesByFunction.get(draft.functionId)?.push(draft);
	for (const fn of FRAME_FUNCTIONS) {
		const list = framesByFunction.get(fn) ?? [];
		const wave1 = list.filter((frame) => frame.wave === 1);
		const wave2 = list.filter((frame) => frame.wave === 2);
		if (list.length > 0 && list.length !== 4) {
			errors.push({
				file,
				itemId: fn,
				message: `function ${fn}: expected 4 frames (got ${list.length})`
			});
		}
		if (list.length > 0 && (wave1.length !== 2 || wave2.length !== 2)) {
			errors.push({
				file,
				itemId: fn,
				message: `function ${fn}: expected 2 wave 1 and 2 wave 2 frames`
			});
		}
		list.sort((a, b) => a.wave - b.wave || a.orderInFile - b.orderInFile);
	}
	let seedOrderCounter = 0;
	for (const fn of FRAME_FUNCTIONS) {
		const list = (framesByFunction.get(fn) ?? []).sort(
			(a, b) => a.wave - b.wave || a.orderInFile - b.orderInFile
		);
		for (const draft of list) {
			seedOrderCounter += 1;
			draft.seedOrder = seedOrderCounter;
			frames.push({
				frameId: draft.frameId,
				frame: draft.frame,
				functionId: draft.functionId,
				functionOrder: draft.functionOrder,
				wave: draft.wave,
				register: draft.register,
				use: draft.use,
				examTarget: draft.examTarget,
				alsoIn: draft.alsoIn,
				example: draft.example,
				note: draft.note,
				detect: draft.detect,
				structureCode: draft.structureCode,
				detectVia: draft.detectVia,
				seedOrder: draft.seedOrder
			});
		}
	}
	frames.sort((a, b) => a.seedOrder - b.seedOrder);

	// Coherencia marcos ↔ estructuras.
	const frameById = new Map(frames.map((frame) => [frame.frameId, frame]));
	for (const structure of structures) {
		for (const frameId of structure.frames) {
			const frame = frameById.get(frameId);
			if (!frame) {
				errors.push({ file, itemId: structure.code, message: `frames: unknown frame ${frameId}` });
				continue;
			}
			if (structure.group >= 3 && frame.wave !== 2) {
				errors.push({
					file,
					itemId: structure.code,
					message: `frames: frame ${frameId} uses a group ${structure.group} structure and must be wave 2`
				});
			}
			if (frame.structureCode === structure.code && !structure.frames.includes(frame.frameId)) {
				errors.push({
					file,
					itemId: frame.frameId,
					message: `structure.frames must include this frame for ${structure.code}`
				});
			}
		}
	}
	for (const frame of frames) {
		if (!frame.structureCode) continue;
		const structure = structures.find((candidate) => candidate.code === frame.structureCode);
		if (!structure) continue; // ya reportado arriba
		if (structure.group >= 3 && frame.wave !== 2) {
			errors.push({
				file,
				itemId: frame.frameId,
				message: `wave: frames using a group ${structure.group} structure must be wave 2`
			});
		}
		if (!structure.frames.includes(frame.frameId)) {
			errors.push({
				file,
				itemId: frame.frameId,
				message: `structure ${structure.code}.frames must include this frame`
			});
		}
	}
	return frames;
}

/**
 * Carga y valida los 3 YAML de C-07. Nunca lanza por errores de contenido; los
 * devuelve en `errors`. Si un archivo falta o es inválido, se reporta y el
 * resto se valida igualmente (los errores no se ocultan).
 */
export function loadC07Content(options: LoadC07ContentOptions): C07ContentLoadResult {
	const errors: C07ContentError[] = [];
	const filesChecked: string[] = [];
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const root = path.resolve(options.contentDir);
	const frameFile = displayFile(path.join(root, C07_RELATIVE_FILES.frames));
	const structureFile = displayFile(path.join(root, C07_RELATIVE_FILES.structures));
	const patternFile = displayFile(path.join(root, C07_RELATIVE_FILES.patterns));

	const patternsDoc = readYamlDoc(
		path.join(root, C07_RELATIVE_FILES.patterns),
		patternFile,
		errors,
		filesChecked
	);
	const structuresDoc = readYamlDoc(
		path.join(root, C07_RELATIVE_FILES.structures),
		structureFile,
		errors,
		filesChecked
	);
	const framesDoc = readYamlDoc(
		path.join(root, C07_RELATIVE_FILES.frames),
		frameFile,
		errors,
		filesChecked
	);

	const patterns = patternsDoc ? parsePatterns({ doc: patternsDoc, file: patternFile, errors }) : [];
	const patternDetect = new Map(patterns.map((pattern) => [pattern.id, pattern.detect]));
	const structures = structuresDoc
		? parseStructures({
				doc: structuresDoc,
				file: structureFile,
				errors,
				patterns,
				checkTarget: options.checkTarget
			})
		: [];
	const frames = framesDoc
		? parseFrames({
				doc: framesDoc,
				file: frameFile,
				errors,
				structures,
				patternDetect,
				checkTarget: options.checkTarget
			})
		: [];

	return {
		parsed: { frames, structures, patterns },
		errors,
		filesChecked
	};
}
