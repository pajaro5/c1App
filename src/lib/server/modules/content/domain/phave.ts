/**
 * Dominio puro de la PHaVE List (H-101, arquitectura §6.5, ADR-013/ADR-036).
 *
 * La lista oficial tiene 150 verbos y 288 acepciones. `band = ceil(rank / 25)`
 * (1–6). Cada verbo tiene de 1 a 4 acepciones numeradas desde 1. `learnability`
 * llega nula y la infiere el tutor (RN-55): aquí se rechaza si viene informada.
 *
 * Este archivo no importa nada externo (regla H-002 para `domain`). La lectura
 * del JSON y la escritura en BD viven en `infrastructure/phave.ts`.
 */

export const PHAVE_SOURCE_ID = 'phave-list-2014';
export const PHAVE_EXPECTED_VERBS = 150;
export const PHAVE_EXPECTED_SENSES = 288;

export interface PhaveSense {
	/** Número de acepción dentro del verbo (1–4). */
	sense: number;
	definition: string;
	example: string;
	/** Porcentaje de uso (0–100). Se guarda como `numeric(5,2)`. */
	usagePct: number;
}

export interface PhaveVerb {
	/** Rango del verbo en la lista (1–150). */
	rank: number;
	/** Banda de frecuencia: `ceil(rank / 25)` (1–6). */
	band: number;
	lemma: string;
	senses: PhaveSense[];
}

export interface PhaveMeta {
	id: string;
	title: string;
	version: string;
	citation: string;
	sourceUrl: string | null;
}

export interface PhaveList {
	meta: PhaveMeta;
	verbs: PhaveVerb[];
}

export interface PhaveValidationIssue {
	/** Fila 1-based de la acepción en el archivo aplanado (la fila del CSV); null en errores de archivo. */
	row: number | null;
	rank?: number;
	sense?: number;
	/** Campo del JSON que falla (`definition`, `rank`, `meta.version`, `counts`…). */
	field: string;
	message: string;
}

export type PhaveValidationResult =
	| { ok: true; list: PhaveList }
	| { ok: false; issues: PhaveValidationIssue[] };

/** Banda de frecuencia PHaVE: 1–25 → 1, 26–50 → 2, …, 126–150 → 6. */
export function phaveBand(rank: number): number {
	return Math.ceil(rank / 25);
}

/**
 * Partícula que la definición PHaVE marca como obligatoria: "(+ with)" → "with".
 * "(+ well/badly)" o "(Make it out)" no son partículas → null.
 */
export function phaveParticleMarker(definition: string): string | null {
	const match = definition.match(/\(\+\s*([A-Za-z]+)\)/);
	return match?.[1] ? match[1].toLowerCase() : null;
}

/**
 * Forma a mostrar de una acepción PHaVE: verbo base + partícula marcada "(+ X)"
 * si existe (p. ej. `come up` + `(+ with)` → `come up with`); si no, el verbo base.
 * Es la misma regla que `content:validate` aplica a `phave-recognition.yaml`.
 */
export function phaveDisplayVerb(verb: string, definition: string): string {
	const marker = phaveParticleMarker(definition);
	return marker ? `${verb} ${marker}` : verb;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Formato estable de un error de importación (lo usan CLI y tests):
 * `fila 12 (rank 4, sense 2): campo "definition": must not be empty`
 * o `campo "counts": expected 150 verbs and 288 senses, found …`.
 */
export function formatPhaveIssue(issue: PhaveValidationIssue): string {
	if (issue.row === null) {
		return `campo "${issue.field}": ${issue.message}`;
	}
	const detail: string[] = [];
	if (issue.rank !== undefined) detail.push(`rank ${issue.rank}`);
	if (issue.sense !== undefined) detail.push(`sense ${issue.sense}`);
	const suffix = detail.length > 0 ? ` (${detail.join(', ')})` : '';
	return `fila ${issue.row}${suffix}: campo "${issue.field}": ${issue.message}`;
}

/**
 * Valida TODO el documento antes de escribir nada (H-101: si hay un error no se
 * importa nada). Devuelve todos los errores encontrados, no solo el primero.
 */
export function validatePhaveList(raw: unknown): PhaveValidationResult {
	const issues: PhaveValidationIssue[] = [];

	if (!isRecord(raw)) {
		return {
			ok: false,
			issues: [{ row: null, field: 'file', message: 'must be a JSON object with "meta" and "verbs"' }]
		};
	}

	// --- meta (id, nombre, versión y cita; RN-27) ---
	const meta: PhaveMeta = { id: '', title: '', version: '', citation: '', sourceUrl: null };
	const metaRaw = raw.meta;
	if (!isRecord(metaRaw)) {
		issues.push({ row: null, field: 'meta', message: 'is required and must be an object' });
	} else {
		const readMetaString = (key: string, field: string): string => {
			const value = metaRaw[key];
			if (typeof value !== 'string' || value.trim() === '') {
				issues.push({ row: null, field, message: 'must be a non-empty string' });
				return '';
			}
			return value.trim();
		};
		meta.id = readMetaString('id', 'meta.id');
		meta.title = readMetaString('name', 'meta.name');
		meta.version = readMetaString('version', 'meta.version');
		meta.citation = readMetaString('citation', 'meta.citation');
		const sourceUrl = metaRaw.source_url;
		meta.sourceUrl = typeof sourceUrl === 'string' && sourceUrl.trim() ? sourceUrl.trim() : null;
		if (meta.id && meta.id !== PHAVE_SOURCE_ID) {
			issues.push({ row: null, field: 'meta.id', message: `must be "${PHAVE_SOURCE_ID}"` });
		}
	}

	// --- verbs ---
	const verbsRaw = raw.verbs;
	if (!Array.isArray(verbsRaw)) {
		issues.push({ row: null, field: 'verbs', message: 'must be an array' });
		return { ok: false, issues };
	}

	const verbs: PhaveVerb[] = [];
	const rankFirstRow = new Map<number, number>();
	const lemmaFirstRow = new Map<string, number>();
	let row = 0;
	let totalSenses = 0;

	for (let verbIndex = 0; verbIndex < verbsRaw.length; verbIndex += 1) {
		const rawVerb: unknown = verbsRaw[verbIndex];
		const firstRow = row + 1;
		if (!isRecord(rawVerb)) {
			issues.push({
				row: firstRow,
				field: `verbs[${verbIndex}]`,
				message: 'must be an object'
			});
			continue;
		}

		const rankRaw = rawVerb.rank;
		const rank =
			typeof rankRaw === 'number' && Number.isInteger(rankRaw) ? rankRaw : null;
		const rankContext = rank !== null ? { rank } : {};

		// lemma
		let lemma = '';
		const verbRaw = rawVerb.verb;
		if (typeof verbRaw !== 'string' || verbRaw.trim() === '') {
			issues.push({
				row: firstRow,
				...rankContext,
				field: 'verb',
				message: 'must be a non-empty string'
			});
		} else {
			lemma = verbRaw.trim();
		}

		// rank: entero 1–150, único
		if (rank === null || rank < 1 || rank > PHAVE_EXPECTED_VERBS) {
			issues.push({
				row: firstRow,
				...rankContext,
				field: 'rank',
				message: `must be an integer between 1 and ${PHAVE_EXPECTED_VERBS}`
			});
		} else {
			const previousRow = rankFirstRow.get(rank);
			if (previousRow !== undefined) {
				issues.push({
					row: firstRow,
					rank,
					field: 'rank',
					message: `duplicate rank ${rank} (first used at fila ${previousRow})`
				});
			} else {
				rankFirstRow.set(rank, firstRow);
			}
		}

		// band = ceil(rank / 25)
		const bandRaw = rawVerb.band;
		const band =
			typeof bandRaw === 'number' && Number.isInteger(bandRaw) ? bandRaw : null;
		if (rank !== null && rank >= 1 && rank <= PHAVE_EXPECTED_VERBS) {
			const expectedBand = phaveBand(rank);
			if (band !== expectedBand) {
				issues.push({
					row: firstRow,
					rank,
					field: 'band',
					message: `must be ${expectedBand} (ceil(${rank}/25)), found ${band === null ? 'a non-integer' : band}`
				});
			}
		} else if (band === null || band < 1 || band > 6) {
			issues.push({
				row: firstRow,
				...rankContext,
				field: 'band',
				message: 'must be an integer between 1 and 6'
			});
		}

		// (lemma, kind) es único en lexical_items
		if (lemma) {
			const previousRow = lemmaFirstRow.get(lemma);
			if (previousRow !== undefined) {
				issues.push({
					row: firstRow,
					...rankContext,
					field: 'verb',
					message: `duplicate verb (first used at fila ${previousRow})`
				});
			} else {
				lemmaFirstRow.set(lemma, firstRow);
			}
		}

		// senses: 1–4, numeradas 1..n
		const sensesRaw = rawVerb.senses;
		if (!Array.isArray(sensesRaw)) {
			issues.push({
				row: firstRow,
				...rankContext,
				field: 'senses',
				message: 'must be an array of 1 to 4 senses'
			});
			continue;
		}
		if (sensesRaw.length < 1 || sensesRaw.length > 4) {
			issues.push({
				row: firstRow,
				...rankContext,
				field: 'senses',
				message: `must contain between 1 and 4 senses, found ${sensesRaw.length}`
			});
		}

		const senses: PhaveSense[] = [];
		for (let senseIndex = 0; senseIndex < sensesRaw.length; senseIndex += 1) {
			row += 1;
			totalSenses += 1;
			const rawSense: unknown = sensesRaw[senseIndex];
			const expectedSense = senseIndex + 1;
			const senseContext = { row, ...rankContext, sense: expectedSense };

			if (!isRecord(rawSense)) {
				issues.push({ ...senseContext, field: 'sense', message: 'must be an object' });
				continue;
			}

			if (rawSense.sense !== expectedSense) {
				issues.push({
					...senseContext,
					field: 'sense',
					message: `must be ${expectedSense} (senses are numbered from 1 in order)`
				});
			}

			const definition =
				typeof rawSense.definition === 'string' ? rawSense.definition.trim() : '';
			if (!definition) {
				issues.push({
					...senseContext,
					field: 'definition',
					message:
						rawSense.definition === undefined
							? 'is required; must not be empty'
							: 'must not be empty'
				});
			}

			const example = typeof rawSense.example === 'string' ? rawSense.example.trim() : '';
			if (!example) {
				issues.push({
					...senseContext,
					field: 'example',
					message:
						rawSense.example === undefined
							? 'is required; must not be empty'
							: 'must not be empty'
				});
			}

			const usage = rawSense.usage_pct;
			if (typeof usage !== 'number' || !Number.isFinite(usage) || usage < 0 || usage > 100) {
				issues.push({
					...senseContext,
					field: 'usage_pct',
					message: 'must be a number between 0 and 100'
				});
			}

			// RN-55: la PHaVE List no trae aprendibilidad; debe llegar nula.
			if (rawSense.learnability !== null) {
				issues.push({
					...senseContext,
					field: 'learnability',
					message: 'must be null; learnability is inferred by the tutor (RN-55)'
				});
			}

			senses.push({
				sense: expectedSense,
				definition,
				example,
				usagePct:
					typeof usage === 'number' && Number.isFinite(usage)
						? Math.round(usage * 100) / 100
						: 0
			});
		}

		if (lemma && rank !== null && band !== null && senses.length === sensesRaw.length) {
			verbs.push({ rank, band, lemma, senses });
		}
	}

	// Conteos del documento (H-101: 150 verbos, 288 acepciones). Se comprueba
	// después de los campos para que un archivo mal formado también informe de
	// sus errores de fila+campo.
	if (verbsRaw.length !== PHAVE_EXPECTED_VERBS || totalSenses !== PHAVE_EXPECTED_SENSES) {
		issues.push({
			row: null,
			field: 'counts',
			message: `expected ${PHAVE_EXPECTED_VERBS} verbs and ${PHAVE_EXPECTED_SENSES} senses, found ${verbsRaw.length} verbs and ${totalSenses} senses`
		});
	}

	if (issues.length > 0) return { ok: false, issues };
	return { ok: true, list: { meta, verbs } };
}
