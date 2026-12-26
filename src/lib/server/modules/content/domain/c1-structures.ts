/**
 * H-402 · Estructuras C1 usadas/evitadas en una producción Writing (C-07;
 * `placement.md` §7.3, contrato docs/h402-placement-writing).
 *
 * - Universo evaluable = las **13** `GrammarStructure` de C-07 con `detect`
 *   regex determinista (g1 4, g2 3, g3 4, g4 2). Las 6 sin regex (3 cohesión
 *   `detect:null`/`check:'llm'` + 3 C1 `detect:null`) quedan fuera de ambas
 *   listas: no se evalúan por LLM ni se amplía `eval-output-v1`/prompt H-411.
 * - Detección determinista y sin LLM: `detect` regex de `patterns.yaml`
 *   (resuelta en `structures.yaml`) y, si el patrón tiene `exclude`, se
 *   descarta cuando `exclude` coincide (falsos positivos conocidos).
 * - `used` = detectadas entre las 13; `avoided` = de las 13 con
 *   `exam_target.part === 'W1'` o `also_in` incluye `W1` y no detectadas.
 *   Ambas en orden de siembra (`seed_order`), con nombre C-07. No se exponen
 *   regex, evidencias ni claves; no hay ítems del banco.
 */
import type { StructureGroup } from './c07';

export interface C1StructureExamTarget {
	part: string;
	subskills: string[];
}

/** Definición interna resuelta desde `structures.yaml` + `patterns.yaml`. */
export interface C1StructureDefinition {
	code: string;
	name: string;
	group: StructureGroup;
	seedOrder: number;
	/** Regex determinista (resuelta desde `patterns.yaml`). */
	detect: string;
	/** Regex de exclusión (`patterns.yaml.exclude`), si existe. */
	exclude: string | null;
	examTarget: C1StructureExamTarget;
	alsoIn: readonly string[];
}

/** Lo que recibe auth/UI: sin regex, sin evidencias y sin claves. */
export interface C1StructureMatch {
	code: string;
	name: string;
	group: StructureGroup;
	/** Orden de siembra C-07 (1..19; solo las 13 detectables salen). */
	seedOrder: number;
}

export interface C1StructuresResult {
	/** Detectadas en el texto, en orden de siembra. */
	used: C1StructureMatch[];
	/** De las 13, las que apuntan a W1 (exam_target/also_in) y no se detectaron. */
	avoided: C1StructureMatch[];
}

function view(def: C1StructureDefinition): C1StructureMatch {
	return {
		code: def.code,
		name: def.name,
		group: def.group,
		seedOrder: def.seedOrder
	};
}

/** ¿La estructura está orientada a Writing Part 1 (W1)? */
export function isW1Structure(def: Pick<C1StructureDefinition, 'examTarget' | 'alsoIn'>): boolean {
	return def.examTarget.part === 'W1' || def.alsoIn.includes('W1');
}

function compile(source: string): RegExp | null {
	try {
		// Sin flags globales: solo se pregunta si el rasgo aparece en el texto.
		return new RegExp(source, 'i');
	} catch {
		return null;
	}
}

/**
 * Detecta estructuras C1 en un texto del alumno. Determinista y sin LLM.
 * `definitions` debe venir de C-07 (`structures.yaml` + `patterns.yaml`).
 * Si una regex no compila (no debería: `content:validate` lo impide), se
 * omite esa estructura; nunca lanza por un patrón roto.
 */
export function detectC1Structures(
	text: string,
	definitions: readonly C1StructureDefinition[]
): C1StructuresResult {
	const safeText = typeof text === 'string' ? text : '';
	const universe = [...definitions]
		.filter((def) => def.detect.trim().length > 0)
		.sort((a, b) => a.seedOrder - b.seedOrder);
	const used: C1StructureMatch[] = [];
	const usedCodes = new Set<string>();
	for (const def of universe) {
		const detect = compile(def.detect);
		if (!detect) continue;
		const excluded = def.exclude !== null && def.exclude.trim().length > 0 ? compile(def.exclude) : null;
		if (excluded && excluded.test(safeText)) continue;
		if (!detect.test(safeText)) continue;
		used.push(view(def));
		usedCodes.add(def.code);
	}
	const avoided = universe
		.filter((def) => !usedCodes.has(def.code) && isW1Structure(def))
		.map(view);
	return { used, avoided };
}
