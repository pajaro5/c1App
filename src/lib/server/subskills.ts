/**
 * H-702/H-703 · nombres cortos de C-03 (`content/subskills/subskills.yaml`).
 *
 * La corrección de Use of English (H-702) y el mapa de conocimiento (H-703)
 * deben mostrar el MISMO `name` de la subdestreza, no el código interno
 * (`RUE2.LINK`). El YAML es la única fuente; se lee del disco una vez y se
 * cachea. No inventa nombres: si un código no existe, el llamador decide el
 * fallback (se conserva el código para no ocultar el dato).
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

interface SubskillFile {
	subskills?: Array<{ code?: unknown; name?: unknown }>;
}

let cache: Map<string, string> | null = null;

function loadNames(): Map<string, string> {
	const contentDir = path.resolve(process.cwd(), 'content');
	const raw = fs.readFileSync(path.join(contentDir, 'subskills', 'subskills.yaml'), 'utf8');
	const parsed = YAML.parse(raw) as SubskillFile | null;
	const names = new Map<string, string>();
	for (const entry of parsed?.subskills ?? []) {
		if (typeof entry.code !== 'string' || typeof entry.name !== 'string') continue;
		const code = entry.code.trim();
		const name = entry.name.trim();
		if (code && name) names.set(code, name);
	}
	return names;
}

/** Nombre corto de C-03 para un código, o `null` si no está en el YAML. */
export function getSubskillName(code: string): string | null {
	if (!cache) cache = loadNames();
	return cache.get(code) ?? null;
}

/** Solo para composición/tests manuales; no llamar desde rutas. */
export function resetSubskillsCache(): void {
	cache = null;
}
