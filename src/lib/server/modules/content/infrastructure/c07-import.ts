/**
 * H-305 · `content:import frames`: importa C-07 a BD de forma idempotente y
 * atómica (`funciones-estructuras.md` §1–6):
 * - `content.grammar_patterns` (13 patrones, id text)
 * - `content.grammar_structures` (19; id UUID determinista por `code`)
 * - `content.lexical_items` kind `frame` (40; lemma = texto del marco; origin
 *   `list`; id UUID determinista), `content.lexical_senses` (40; definición =
 *   texto del marco, ejemplo = ejemplo; source_* null; learnability null) y
 *   `content.frame_details` (40; `frame_id` C-07, función, ola, `use`,
 *   `register[]`, orden, `detect` resuelto, etc.).
 *
 * Valida TODOS los YAML antes de escribir; si hay un error no importa nada.
 * Reimportar no duplica ni cambia ids; conserva `status` validated/retired de
 * estructuras, `learnability` (y su autor) de acepciones y demás campos que no
 * son de C-07. No toca `reported` de fichas C-08. Sin LLM.
 */
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { ContentDb } from './db';
import {
	frameDetails,
	grammarPatterns,
	grammarStructures,
	lexicalItems,
	lexicalSenses
} from './schema';
import { C07_FRAMES_VERSION } from '../domain/c07';
import {
	loadC07Content,
	type C07ContentError as C07Issue,
	type C07FrameRecord,
	type C07PatternRecord,
	type C07StructureRecord
} from './c07-content';

/** UUID determinista (v5-like, SHA-256) para ids estables entre BD y reimports. */
export function stableC07Uuid(scope: string, key: string): string {
	const digest = createHash('sha256').update(`c1app:c07:${scope}:${key}`).digest();
	const bytes = Buffer.from(digest.subarray(0, 16));
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = bytes.toString('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export const c07FrameItemId = (frameId: string): string => stableC07Uuid('frame-item', frameId);
export const c07FrameSenseId = (frameId: string): string => stableC07Uuid('frame-sense', frameId);
export const c07StructureId = (code: string): string => stableC07Uuid('structure', code);

export interface ImportC07Result {
	frames: number;
	structures: number;
	patterns: number;
	inserted: number;
	updated: number;
	contentVersion: string;
}

export class C07ImportError extends Error {
	readonly issues: C07Issue[];
	constructor(issues: C07Issue[]) {
		super(issues.map((issue) => `${issue.file} · ${issue.itemId ?? '-'} · ${issue.message}`).join('\n'));
		this.name = 'C07ImportError';
		this.issues = issues;
	}
}

export interface ImportC07Options {
	db: ContentDb;
	/** Directorio raíz de content/ (por defecto `content`). */
	contentDir?: string;
}

export async function importC07FromDir(options: ImportC07Options): Promise<ImportC07Result> {
	const contentDir = options.contentDir ?? 'content';
	const loaded = loadC07Content({ contentDir });
	if (loaded.errors.length > 0) {
		throw new C07ImportError(loaded.errors);
	}
	const { frames, structures, patterns } = loaded.parsed;

	let inserted = 0;
	let updated = 0;
	await options.db.transaction(async (tx) => {
		const existingPatterns = new Set(
			(await tx.select({ id: grammarPatterns.id }).from(grammarPatterns)).map((row) => row.id)
		);
		for (const pattern of patterns) {
			if (existingPatterns.has(pattern.id)) updated += 1;
			else inserted += 1;
			await upsertPattern(tx, pattern);
		}

		const existingStructures = new Map(
			(
				await tx
					.select({ id: grammarStructures.id, code: grammarStructures.code, status: grammarStructures.status })
					.from(grammarStructures)
			).map((row) => [row.code, row])
		);
		for (const structure of structures) {
			if (existingStructures.has(structure.code)) updated += 1;
			else inserted += 1;
			await upsertStructure(tx, structure, existingStructures.get(structure.code));
		}

		const existingFrames = new Map(
			(
				await tx
					.select({
						frameId: frameDetails.frameId,
						itemId: lexicalItems.id,
						senseId: frameDetails.senseId
					})
					.from(frameDetails)
					.innerJoin(lexicalSenses, eq(lexicalSenses.id, frameDetails.senseId))
					.innerJoin(lexicalItems, eq(lexicalItems.id, lexicalSenses.lexicalItemId))
			).map((row) => [row.frameId, row])
		);
		for (const frame of frames) {
			const existing = existingFrames.get(frame.frameId);
			if (existing) updated += 1;
			else inserted += 1;
			await upsertFrame(tx, frame, existing);
		}
	});

	return {
		frames: frames.length,
		structures: structures.length,
		patterns: patterns.length,
		inserted,
		updated,
		contentVersion: C07_FRAMES_VERSION
	};
}

type Tx = Parameters<Parameters<ContentDb['transaction']>[0]>[0];

async function upsertPattern(tx: Tx, pattern: C07PatternRecord): Promise<void> {
	await tx
		.insert(grammarPatterns)
		.values({
			id: pattern.id,
			name: pattern.name,
			register: pattern.register,
			detect: pattern.detect,
			example: pattern.example,
			hint: pattern.hint,
			exclude: pattern.exclude,
			notExample: pattern.notExample,
			seedOrder: pattern.seedOrder
		})
		.onConflictDoUpdate({
			target: grammarPatterns.id,
			set: {
				name: pattern.name,
				register: pattern.register,
				detect: pattern.detect,
				example: pattern.example,
				hint: pattern.hint,
				exclude: pattern.exclude,
				notExample: pattern.notExample,
				seedOrder: pattern.seedOrder
			}
		});
}

async function upsertStructure(
	tx: Tx,
	structure: C07StructureRecord,
	existing: { id: string; status: string } | undefined
): Promise<void> {
	const id = existing?.id ?? c07StructureId(structure.code);
	// No se pisa una aprobación existente (`validated`/`retired`).
	const status = existing && existing.status !== 'draft' ? existing.status : structure.status;
	await tx
		.insert(grammarStructures)
		.values({
			id,
			code: structure.code,
			name: structure.name,
			pattern: structure.pattern,
			cefrLevel: structure.cefrLevel,
			egpRef: structure.egpRef,
			examples: structure.examples,
			status,
			groupNo: structure.group,
			seedOrder: structure.seedOrder,
			layer: structure.layer,
			detect: structure.detect,
			detectPatternId: structure.detectPatternId,
			checkMode: structure.checkMode,
			register: structure.register,
			frames: structure.frames,
			alsoIn: structure.alsoIn,
			examTarget: structure.examTarget,
			commonError: structure.commonError,
			note: structure.note
		})
		.onConflictDoUpdate({
			target: grammarStructures.code,
			set: {
				name: structure.name,
				pattern: structure.pattern,
				cefrLevel: structure.cefrLevel,
				egpRef: structure.egpRef,
				examples: structure.examples,
				status,
				groupNo: structure.group,
				seedOrder: structure.seedOrder,
				layer: structure.layer,
				detect: structure.detect,
				detectPatternId: structure.detectPatternId,
				checkMode: structure.checkMode,
				register: structure.register,
				frames: structure.frames,
				alsoIn: structure.alsoIn,
				examTarget: structure.examTarget,
				commonError: structure.commonError,
				note: structure.note
			}
		});
}

async function upsertFrame(
	tx: Tx,
	frame: C07FrameRecord,
	existing: { itemId: string; senseId: string } | undefined
): Promise<void> {
	const itemId = existing?.itemId ?? c07FrameItemId(frame.frameId);
	const senseId = existing?.senseId ?? c07FrameSenseId(frame.frameId);
	// `lexical_items` kind frame: la forma es el texto del marco; origin list.
	await tx
		.insert(lexicalItems)
		.values({
			id: itemId,
			lemma: frame.frame,
			kind: 'frame',
			pos: null,
			origin: 'list'
		})
		.onConflictDoUpdate({
			target: lexicalItems.id,
			set: { lemma: frame.frame, kind: 'frame', pos: null }
		});
	// Acepción: definición = texto del marco, ejemplo = ejemplo; source_* null y
	// learnability nula al insertar; en reimport no se pisa learnability/usage/formal.
	await tx
		.insert(lexicalSenses)
		.values({
			id: senseId,
			lexicalItemId: itemId,
			definition: frame.frame,
			example: frame.example,
			usagePct: null,
			learnability: null,
			learnabilitySetBy: null,
			learnabilitySetAt: null,
			learnabilityReason: null,
			formalEquivalent: null,
			sourceListId: null,
			sourceRank: null,
			sourceSenseNo: null
		})
		.onConflictDoUpdate({
			target: lexicalSenses.id,
			set: {
				lexicalItemId: itemId,
				definition: frame.frame,
				example: frame.example
			}
		});
	await tx
		.insert(frameDetails)
		.values({
			senseId,
			frameId: frame.frameId,
			function: frame.functionId,
			functionOrder: frame.functionOrder,
			use: frame.use,
			wave: frame.wave,
			register: frame.register,
			seedOrder: frame.seedOrder,
			detect: frame.detect,
			structureCode: frame.structureCode,
			detectVia: frame.detectVia,
			example: frame.example,
			note: frame.note,
			alsoIn: frame.alsoIn,
			examTarget: frame.examTarget
		})
		.onConflictDoUpdate({
			target: frameDetails.senseId,
			set: {
				frameId: frame.frameId,
				function: frame.functionId,
				functionOrder: frame.functionOrder,
				use: frame.use,
				wave: frame.wave,
				register: frame.register,
				seedOrder: frame.seedOrder,
				detect: frame.detect,
				structureCode: frame.structureCode,
				detectVia: frame.detectVia,
				example: frame.example,
				note: frame.note,
				alsoIn: frame.alsoIn,
				examTarget: frame.examTarget
			}
		});
}
