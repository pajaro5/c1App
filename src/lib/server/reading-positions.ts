/**
 * Nota DEV 50 · Posición de lectura (`learner.reading_positions`, migración
 * 0039) y última parte leída de un libro. App root: no es un módulo; las rutas
 * del lector llaman aquí y aquí se usa el pool de la app. Sin sync H-205, sin
 * texto, sin logs del body.
 *
 * - `getReadingPosition`: fila de la parte (o null → página 0/anchor 0/escala m).
 * - `saveReadingPosition`: upsert por (learner, chapter); valida enteros ≥0,
 *   `pageIndex <= 10000`, `anchorOffset <= passage.length` (lo pasa la ruta,
 *   que ya comprobó dueño/libro) y `fontScale` s|m|l; idempotente.
 * - `findLastReadPosition`: posición más reciente del LIBRO (por `updated_at
 *   desc, chapter_id asc`) entre las partes dadas; null si no hay.
 * - `listReadingPositions`/`exportReadingPositions`/`eraseReadingPositions`:
 *   exportación/borrado H-608 (`reading_positions.json`); el borrado por
 *   aprendiz/capítulo también ocurre por FK/cascada de 0039.
 */
import 'dotenv/config';
import { pool } from './db/client';

export type ReadingFontScale = 's' | 'm' | 'l';

export interface ReadingPosition {
	pageIndex: number;
	anchorOffset: number;
	fontScale: ReadingFontScale;
	updatedAt: string;
}

export interface ReadingPositionRow extends ReadingPosition {
	chapterId: string;
}

export const READER_PAGE_INDEX_MAX = 10_000;
export const READER_FONT_SCALES: readonly ReadingFontScale[] = ['s', 'm', 'l'];

export type ReadingPositionSaveResult =
	| { ok: true; position: ReadingPosition }
	| { ok: false; error: 'invalid_position' | 'invalid_font_scale' };

type PositionDbRow = {
	chapter_id: string;
	page_index: number;
	anchor_offset: number;
	font_scale: string;
	updated_at: Date | string;
};

function mapRow(row: PositionDbRow): ReadingPositionRow {
	const fontScale = row.font_scale === 's' || row.font_scale === 'l' ? row.font_scale : 'm';
	return {
		chapterId: row.chapter_id,
		pageIndex: row.page_index,
		anchorOffset: row.anchor_offset,
		fontScale,
		updatedAt:
			row.updated_at instanceof Date ? row.updated_at.toISOString() : new Date(row.updated_at).toISOString()
	};
}

function positionOf(row: ReadingPositionRow): ReadingPosition {
	return {
		pageIndex: row.pageIndex,
		anchorOffset: row.anchorOffset,
		fontScale: row.fontScale,
		updatedAt: row.updatedAt
	};
}

function parseInteger(value: unknown): number | null {
	const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
	return Number.isInteger(number) ? number : null;
}

/** Posición guardada de una parte; null si no hay fila. */
export async function getReadingPosition(
	learnerId: string,
	chapterId: string
): Promise<ReadingPosition | null> {
	const rows = await pool.query<PositionDbRow>(
		`select chapter_id, page_index, anchor_offset, font_scale, updated_at
		   from learner.reading_positions
		  where learner_id=$1 and chapter_id=$2 limit 1`,
		[learnerId, chapterId]
	);
	return rows.rows[0] ? positionOf(mapRow(rows.rows[0])) : null;
}

/** Todas las posiciones del aprendiz (exportación H-608); orden estable. */
export async function listReadingPositions(learnerId: string): Promise<ReadingPositionRow[]> {
	const rows = await pool.query<PositionDbRow>(
		`select chapter_id, page_index, anchor_offset, font_scale, updated_at
		   from learner.reading_positions
		  where learner_id=$1
		  order by updated_at desc, chapter_id asc`,
		[learnerId]
	);
	return rows.rows.map(mapRow);
}

/** Exportación H-608 (`reading_positions.json`): filas del aprendiz. */
export async function exportReadingPositions(learnerId: string): Promise<ReadingPositionRow[]> {
	return listReadingPositions(learnerId);
}

/** Borrado H-608 (además de la cascada por aprendiz/capítulo de 0039). */
export async function eraseReadingPositions(learnerId: string): Promise<number> {
	const result = await pool.query(
		`delete from learner.reading_positions where learner_id=$1`,
		[learnerId]
	);
	return result.rowCount ?? 0;
}

/**
 * Última posición del libro: la fila más reciente entre las partes del libro.
 * `chapterIds` son las partes del libro ya verificadas por el load.
 */
export async function findLastReadPosition(
	learnerId: string,
	chapterIds: readonly string[]
): Promise<ReadingPositionRow | null> {
	if (chapterIds.length === 0) return null;
	const allowed = new Set(chapterIds);
	const rows = await listReadingPositions(learnerId);
	return rows.find((row) => allowed.has(row.chapterId)) ?? null;
}

/**
 * Guarda (upsert) la posición de la parte actual. `passageLength` es la
 * longitud del pasaje de ESTA parte; la ruta comprueba antes dueño y URL.
 */
export async function saveReadingPosition(
	learnerId: string,
	chapterId: string,
	input: { pageIndex?: unknown; anchorOffset?: unknown; fontScale?: unknown },
	options: { passageLength: number }
): Promise<ReadingPositionSaveResult> {
	const pageIndex = parseInteger(input.pageIndex);
	const anchorOffset = parseInteger(input.anchorOffset);
	if (
		pageIndex === null ||
		pageIndex < 0 ||
		pageIndex > READER_PAGE_INDEX_MAX ||
		anchorOffset === null ||
		anchorOffset < 0 ||
		anchorOffset > options.passageLength
	) {
		return { ok: false, error: 'invalid_position' };
	}
	let fontScale: ReadingFontScale | null = null;
	if (input.fontScale !== undefined && input.fontScale !== null && input.fontScale !== '') {
		if (typeof input.fontScale !== 'string' || !(READER_FONT_SCALES as readonly string[]).includes(input.fontScale)) {
			return { ok: false, error: 'invalid_font_scale' };
		}
		fontScale = input.fontScale as ReadingFontScale;
	}
	const rows = await pool.query<PositionDbRow>(
		`insert into learner.reading_positions
		   (learner_id, chapter_id, page_index, anchor_offset, font_scale, updated_at)
		 values ($1,$2,$3,$4,coalesce($5,'m'),now())
		 on conflict (learner_id, chapter_id) do update
		   set page_index=excluded.page_index,
		       anchor_offset=excluded.anchor_offset,
		       font_scale=coalesce($5, learner.reading_positions.font_scale),
		       updated_at=now()
		 returning chapter_id, page_index, anchor_offset, font_scale, updated_at`,
		[learnerId, chapterId, pageIndex, anchorOffset, fontScale]
	);
	const row = rows.rows[0];
	if (!row) return { ok: false, error: 'invalid_position' };
	return { ok: true, position: positionOf(mapRow(row)) };
}
