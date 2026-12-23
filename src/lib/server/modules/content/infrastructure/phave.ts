/**
 * Importación de la PHaVE List (H-101, arquitectura §6.5).
 *
 * - Valida TODO el archivo antes de escribir: si hay un error no se importa nada
 *   (`PhaveImportError` con todos los `fila/campo`).
 * - Escritura en una transacción; idempotente por `reference_lists(id)`,
 *   `(lemma, kind)` y `(source_list_id, source_rank, source_sense_no)`.
 * - Reimportar actualiza definición/ejemplo/usage_pct y conserva los UUID y la
 *   `learnability` que haya inferido el tutor (RN-08, RN-55).
 * - Al importar, `learnability` y su autor/fecha/motivo quedan nulos.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import {
	formatPhaveIssue,
	validatePhaveList,
	type PhaveList,
	type PhaveValidationIssue
} from '../domain/phave';
import type { ContentDb } from './db';
import { lexicalItems, lexicalSenses, referenceLists } from './schema';

/** Error de validación/lectura del archivo PHaVE; `issues` trae fila+campo. */
export class PhaveImportError extends Error {
	readonly issues: PhaveValidationIssue[];

	constructor(issues: PhaveValidationIssue[]) {
		super(issues.map(formatPhaveIssue).join('\n'));
		this.name = 'PhaveImportError';
		this.issues = issues;
	}
}

export interface ImportPhaveOptions {
	db: ContentDb;
	filePath: string;
	now?: Date;
}

export interface ImportPhaveResult {
	referenceListId: string;
	title: string;
	version: string;
	citation: string;
	verbs: number;
	senses: number;
	importedAt: Date;
}

/** Lee y valida el JSON; no toca la BD. Lanza `PhaveImportError` si algo falla. */
export async function loadPhaveListFromFile(filePath: string): Promise<PhaveList> {
	let text: string;
	try {
		text = await readFile(filePath, 'utf8');
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code ?? 'read error';
		throw new PhaveImportError([
			{ row: null, field: 'file', message: `cannot read PHaVE file (${code})` }
		]);
	}

	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		throw new PhaveImportError([
			{
				row: null,
				field: 'file',
				message: `invalid JSON: ${(error as Error).message}`
			}
		]);
	}

	const result = validatePhaveList(raw);
	if (!result.ok) throw new PhaveImportError(result.issues);
	return result.list;
}

/**
 * Escribe una lista ya validada en una sola transacción. Devuelve los conteos
 * del documento (no los de la BD). Idempotente.
 */
export async function importPhaveList(
	db: ContentDb,
	list: PhaveList,
	now: Date
): Promise<ImportPhaveResult> {
	const referenceListId = list.meta.id;
	await db.transaction(async (tx) => {
		await tx
			.insert(referenceLists)
			.values({
				id: referenceListId,
				title: list.meta.title,
				citation: list.meta.citation,
				version: list.meta.version,
				importedAt: now
			})
			.onConflictDoUpdate({
				target: referenceLists.id,
				set: {
					title: list.meta.title,
					citation: list.meta.citation,
					version: list.meta.version,
					importedAt: now
				}
			});

		for (const verb of list.verbs) {
			// (lemma, kind) único: si ya existe, se reutiliza su UUID.
			const [item] = await tx
				.insert(lexicalItems)
				.values({
					id: randomUUID(),
					lemma: verb.lemma,
					kind: 'phrasal_verb',
					pos: null
				})
				.onConflictDoUpdate({
					target: [lexicalItems.lemma, lexicalItems.kind],
					set: { lemma: verb.lemma }
				})
				.returning({ id: lexicalItems.id });
			if (!item) throw new Error('lexical_items upsert returned no row');

			for (const sense of verb.senses) {
				const fields = {
					lexicalItemId: item.id,
					definition: sense.definition,
					example: sense.example,
					usagePct: sense.usagePct.toFixed(2)
				};
				// ON CONFLICT sobre el índice único parcial (source_list_id is not null):
				// hay que repetir el predicado en `targetWhere` de Postgres.
				// `set` NO incluye learnability_*: reimportar no pisa la inferencia del tutor.
				await tx
					.insert(lexicalSenses)
					.values({
						id: randomUUID(),
						...fields,
						// RN-55: nula al importar y sin autor.
						learnability: null,
						learnabilitySetBy: null,
						learnabilitySetAt: null,
						learnabilityReason: null,
						formalEquivalent: null,
						sourceListId: referenceListId,
						sourceRank: verb.rank,
						sourceSenseNo: sense.sense
					})
					.onConflictDoUpdate({
						target: [
							lexicalSenses.sourceListId,
							lexicalSenses.sourceRank,
							lexicalSenses.sourceSenseNo
						],
						targetWhere: sql`${lexicalSenses.sourceListId} is not null`,
						set: fields
					});
			}
		}
	});

	return {
		referenceListId,
		title: list.meta.title,
		version: list.meta.version,
		citation: list.meta.citation,
		verbs: list.verbs.length,
		senses: list.verbs.reduce((total, verb) => total + verb.senses.length, 0),
		importedAt: now
	};
}

/** Lee, valida e importa el archivo PHaVE en una transacción (idempotente). */
export async function importPhaveFromFile(
	options: ImportPhaveOptions
): Promise<ImportPhaveResult> {
	const list = await loadPhaveListFromFile(options.filePath);
	return importPhaveList(options.db, list, options.now ?? new Date());
}
