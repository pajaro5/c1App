/**
 * H-302 · Fuente de datos C-11 y marcos C-07 para el Reader (sin BD/red).
 *
 * - `content/reference/zipf-en.json` y `glosses-en.json` (C-11; README con la
 *   atribución obligatoria wordfreq 3.1.1 CC BY-SA 4.0 / Open English WordNet
 *   2026 CC BY 4.0). Se leen una vez y se cachean en memoria.
 * - Marcos C-07: `content/functions/frames.yaml` (`frames[].detect`); los
 *   marcos con `detect_via`/`structure` (p. ej. cleft) resuelven su regex vía
 *   `content/grammar/structures.yaml` (`code` → `detect` = id de patrón) y
 *   `content/grammar/patterns.yaml` (`patterns[].detect`). Si un patrón no
 *   compila o falta, se omite ese marco (nunca rompe el Reader).
 * - Directorios inyectables (`referenceDir`, `contentDir`) para tests; por
 *   defecto `content/reference` y `content` bajo `process.cwd()`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type { ReaderReference, ReferenceSource } from '../../../ports/content';
import type {
	ReferenceData,
	ReferenceFrameDetector,
	ReferenceGlossEntry
} from '../domain/captures';

export interface ReferenceSourceOptions {
	/** Directorio de `zipf-en.json`/`glosses-en.json` (por defecto `content/reference`). */
	referenceDir?: string;
	/** Directorio raíz de `content/` (por defecto `content`). */
	contentDir?: string;
}

interface RawFrame {
	id?: unknown;
	function?: unknown;
	detect?: unknown;
	structure?: unknown;
	detect_via?: unknown;
}

interface RawStructure {
	code?: unknown;
	detect?: unknown;
}

interface RawPattern {
	id?: unknown;
	detect?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

async function readJson(file: string): Promise<unknown> {
	return JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
}

async function loadReferenceData(referenceDir: string): Promise<ReferenceData> {
	const zipfRaw = asRecord(await readJson(path.join(referenceDir, 'zipf-en.json')));
	const glossesRaw = asRecord(await readJson(path.join(referenceDir, 'glosses-en.json')));
	const zipfObject = asRecord(zipfRaw?.zipf);
	const glossesObject = asRecord(glossesRaw?.glosses);
	if (!zipfObject || !glossesObject) {
		throw new Error('content:reference · formato C-11 inesperado (zipf/glosses)');
	}
	const zipf: Record<string, number> = {};
	for (const [key, value] of Object.entries(zipfObject)) {
		if (typeof value === 'number' && Number.isFinite(value)) zipf[key] = value;
	}
	const glosses: Record<string, ReferenceGlossEntry> = {};
	for (const [key, value] of Object.entries(glossesObject)) {
		const entry = asRecord(value);
		if (!entry) continue;
		const gloss: ReferenceGlossEntry = {};
		for (const category of ['n', 'v', 'a', 'r'] as const) {
			const text = entry[category];
			if (typeof text === 'string' && text.trim()) gloss[category] = text.trim();
		}
		glosses[key] = gloss;
	}
	return { zipf, glosses };
}

async function readYamlFile(file: string): Promise<unknown> {
	try {
		return YAML.parse(await fs.readFile(file, 'utf8')) as unknown;
	} catch {
		return null;
	}
}

async function loadFrameDetectors(contentDir: string): Promise<ReferenceFrameDetector[]> {
	const framesDoc = asRecord(await readYamlFile(path.join(contentDir, 'functions', 'frames.yaml')));
	if (!framesDoc || !Array.isArray(framesDoc.frames)) return [];
	const structuresDoc = asRecord(
		await readYamlFile(path.join(contentDir, 'grammar', 'structures.yaml'))
	);
	const patternsDoc = asRecord(
		await readYamlFile(path.join(contentDir, 'grammar', 'patterns.yaml'))
	);
	const structureDetect = new Map<string, string>();
	for (const raw of Array.isArray(structuresDoc?.structures) ? structuresDoc.structures : []) {
		const structure = raw as RawStructure;
		if (typeof structure.code === 'string' && typeof structure.detect === 'string') {
			structureDetect.set(structure.code, structure.detect);
		}
	}
	const patternDetect = new Map<string, string>();
	for (const raw of Array.isArray(patternsDoc?.patterns) ? patternsDoc.patterns : []) {
		const pattern = raw as RawPattern;
		if (typeof pattern.id === 'string' && typeof pattern.detect === 'string') {
			patternDetect.set(pattern.id, pattern.detect);
		}
	}
	const detectors: ReferenceFrameDetector[] = [];
	for (const raw of framesDoc.frames) {
		const frame = raw as RawFrame;
		if (typeof frame.id !== 'string' || typeof frame.function !== 'string') continue;
		let source: string | null = null;
		if (typeof frame.detect === 'string' && frame.detect.trim()) {
			source = frame.detect;
		} else if (typeof frame.structure === 'string') {
			const patternId = structureDetect.get(frame.structure);
			const regex = patternId ? patternDetect.get(patternId) : undefined;
			if (regex) source = regex;
		}
		if (!source) continue;
		try {
			// `detect` viene sin flags; se compila insensible a mayúsculas y global.
			const pattern = new RegExp(source, 'gi');
			detectors.push({ id: frame.id, function: frame.function, pattern });
		} catch {
			// Patrón no compilable: se omite este marco (no rompe el Reader).
		}
	}
	return detectors;
}

export function createReferenceSource(options: ReferenceSourceOptions = {}): ReferenceSource {
	const referenceDir = path.resolve(
		options.referenceDir ?? path.join(process.cwd(), 'content', 'reference')
	);
	const contentDir = path.resolve(options.contentDir ?? path.join(process.cwd(), 'content'));
	let cached: Promise<ReaderReference> | null = null;
	return {
		load(): Promise<ReaderReference> {
			if (!cached) {
				cached = (async () => {
					const [reference, frames] = await Promise.all([
						loadReferenceData(referenceDir),
						loadFrameDetectors(contentDir)
					]);
					return { reference, frames };
				})();
			}
			return cached;
		}
	};
}
