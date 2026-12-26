/**
 * H-402 · Fuente de las estructuras C1 de C-07 para la detección determinista
 * de `placement.md` §7.3. Lee `content/grammar/structures.yaml` y
 * `content/grammar/patterns.yaml` en runtime con el mismo parser/validación
 * que el import C-07 (`loadC07Content`); no usa BD, LLM ni archivos nuevos.
 *
 * Solo salen las 13 estructuras con `detect` regex resuelta; el `exclude` del
 * patrón se conserva para descartar falsos positivos. Las 6 sin regex (3
 * cohesión `check:'llm'`/null + 3 C1 null) quedan fuera.
 */
import path from 'node:path';
import { loadC07Content } from './c07-content';
import type { C1StructureDefinition } from '../domain/c1-structures';

export interface C1StructureSource {
	/** Definiciones resolubles (13) con regex detect/exclude y orden de siembra. */
	list(): Promise<C1StructureDefinition[]>;
}

export function createC1StructureSource(options: { contentDir?: string } = {}): C1StructureSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async list(): Promise<C1StructureDefinition[]> {
			const result = loadC07Content({ contentDir });
			const patternsById = new Map(result.parsed.patterns.map((pattern) => [pattern.id, pattern]));
			const definitions: C1StructureDefinition[] = [];
			for (const structure of result.parsed.structures) {
				if (structure.detect === null || structure.detect.trim().length === 0) continue;
				const pattern = structure.detectPatternId
					? patternsById.get(structure.detectPatternId)
					: undefined;
				definitions.push({
					code: structure.code,
					name: structure.name,
					group: structure.group,
					seedOrder: structure.seedOrder,
					detect: structure.detect,
					exclude: pattern?.exclude ?? null,
					examTarget: {
						part: structure.examTarget.part,
						subskills: [...structure.examTarget.subskills]
					},
					alsoIn: [...structure.alsoIn]
				});
			}
			return definitions;
		}
	};
}
