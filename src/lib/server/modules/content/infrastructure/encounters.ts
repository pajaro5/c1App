/**
 * Importación de C-08 a `content.encounter_cards` (H-207; `content:import encounters`).
 *
 * - Valida TODO con `validateEncounterCardsDir` (las mismas reglas que
 *   `content:validate`) antes de escribir; si hay un error no se importa nada.
 * - Resuelve `sense_id` por `(rank, sense, form)` contra `lexical_senses`/
 *   `lexical_items` PHaVE (hay que importar PHaVE antes).
 * - Upsert idempotente por `sense_id`: segunda pasada = `unchanged`.
 * - Conserva las fichas `status = 'reported'` (no las pisa) y
 *   `image_status = 'reported'` (no la revive); el resto se actualiza desde el YAML.
 * - `content_version` = versión del YAML de la banda (p. ej. 0.1.0).
 *
 * Los errores nombran archivo e id de ficha y número de problema; nunca vuelcan
 * el texto de la ficha (definición, ejemplo, respuesta de Now you…).
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { EncounterCardStatus, EncounterImageStatus } from '../../../ports/content';
import {
	formatContentValidationError,
	validateEncounterCardsDir
} from './validate';
import { encounterBandFileSchema, type EncounterYamlCard } from './encounter-schema';
import type { ContentDb } from './db';
import { encounterCards, lexicalItems, lexicalSenses } from './schema';

export class EncounterImportError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'EncounterImportError';
	}
}

export interface ImportEncountersOptions {
	db: ContentDb;
	/** Directorio con `band-1.yaml` … `band-6.yaml`. */
	dir: string;
}

export interface ImportEncountersResult {
	/** Fichas leídas del YAML (288 en C-08). */
	total: number;
	inserted: number;
	updated: number;
	unchanged: number;
	/** Fichas que ya estaban `reported` y no se han tocado. */
	skippedReported: number;
	contentVersion: string;
}

interface LoadedBand {
	file: string;
	version: string;
	cards: Array<{
		id: string;
		form: string;
		rank: number;
		sense: number;
		/* resto de campos ya validados */
		card: EncounterYamlCard;
	}>;
}

function loadValidatedBands(dir: string): LoadedBand[] {
	const validation = validateEncounterCardsDir(dir);
	if (validation.filesChecked.length === 0) {
		throw new EncounterImportError('content/phave/encounters: no hay archivos band-*.yaml que importar');
	}
	if (validation.errors.length > 0) {
		throw new EncounterImportError(
			validation.errors.map((error) => formatContentValidationError(error)).join('\n')
		);
	}
	const bands: LoadedBand[] = [];
	const entries = fs
		.readdirSync(dir)
		.filter((entry) => /^band-\d+\.yaml$/.test(entry))
		.sort((a, b) => Number(a.match(/band-(\d+)/)?.[1]) - Number(b.match(/band-(\d+)/)?.[1]));
	for (const entry of entries) {
		const label = `content/phave/encounters/${entry}`;
		let parsed: unknown;
		try {
			parsed = YAML.parse(fs.readFileSync(path.join(dir, entry), 'utf8'));
		} catch {
			throw new EncounterImportError(`${label}: YAML inválido`);
		}
		const result = encounterBandFileSchema.safeParse(parsed);
		if (!result.success) {
			throw new EncounterImportError(
				`${label}: forma inesperada (${result.error.issues.length} problema(s))`
			);
		}
		bands.push({
			file: label,
			version: result.data.version,
			cards: result.data.cards.map((card) => ({
				id: card.id,
				form: card.form,
				rank: card.rank,
				sense: card.sense,
				card
			}))
		});
	}
	return bands;
}

interface DbSense {
	senseId: string;
	rank: number;
	sense: number;
	lemma: string;
}

async function listDbPhaveSenses(db: ContentDb): Promise<DbSense[]> {
	const rows = await db
		.select({
			senseId: lexicalSenses.id,
			rank: lexicalSenses.sourceRank,
			sense: lexicalSenses.sourceSenseNo,
			lemma: lexicalItems.lemma
		})
		.from(lexicalSenses)
		.innerJoin(lexicalItems, eq(lexicalSenses.lexicalItemId, lexicalItems.id))
		.where(
			and(
				eq(lexicalSenses.sourceListId, 'phave-list-2014'),
				isNotNull(lexicalSenses.sourceRank),
				isNotNull(lexicalSenses.sourceSenseNo)
			)
		);
	return rows.flatMap((row) =>
		row.rank !== null && row.sense !== null
			? [{ senseId: row.senseId, rank: row.rank, sense: row.sense, lemma: row.lemma }]
			: []
	);
}

interface CardRowValues {
	senseId: string;
	form: string;
	ipa: string | null;
	definition: string;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	/** JSON de §9 tal cual se guarda en BD: `{ sentence, gap, accepted_lemmas }`. */
	nowYou: EncounterYamlCard['now_you'];
	imageKey: string | null;
	imageAlt: string | null;
	imageStatus: EncounterImageStatus;
	audioKey: string | null;
	status: EncounterCardStatus;
	source: 'author' | 'ai';
	contentVersion: string;
	validatedBy: string | null;
	validatedAt: Date | null;
}

/** JSON canónico (claves ordenadas): Postgres jsonb reordena las claves. */
function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (value !== null && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		return `{${Object.keys(record)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

function sameJson(a: unknown, b: unknown): boolean {
	return canonicalJson(a) === canonicalJson(b);
}

function sameDate(a: Date | null, b: Date | null): boolean {
	if (a === null || b === null) return a === b;
	return a.getTime() === b.getTime();
}

/**
 * Valida las bandas y carga/actualiza `content.encounter_cards`.
 * Lanza `EncounterImportError` (sin haber escrito nada) si la validación falla
 * o si falta alguna acepción PHaVE importada.
 */
export async function importEncountersFromDir(
	options: ImportEncountersOptions
): Promise<ImportEncountersResult> {
	const dir = path.resolve(options.dir);
	const bands = loadValidatedBands(dir);
	const db = options.db;
	const senses = await listDbPhaveSenses(db);
	const byKey = new Map(senses.map((sense) => [`${sense.rank}:${sense.sense}`, sense] as const));

	const missing: string[] = [];
	const planned: CardRowValues[] = [];
	for (const band of bands) {
		for (const entry of band.cards) {
			const card = entry.card;
			const sense = byKey.get(`${card.rank}:${card.sense}`);
			if (!sense || sense.lemma !== card.form) {
				missing.push(`${band.file} · ${entry.id} · PHaVE sense is not imported (run content:import phave first)`);
				continue;
			}
			const image = card.image;
			planned.push({
				senseId: sense.senseId,
				form: card.form,
				ipa: card.ipa ?? null,
				definition: card.definition,
				exampleOtherRegister: card.example_other_register,
				partners: card.partners,
				family: card.family,
				metaphor: card.metaphor,
				nowYou: card.now_you,
				imageKey: image?.key ?? null,
				imageAlt: image?.alt ?? null,
				imageStatus: image?.status ?? 'pending',
				audioKey: card.audio_key ?? null,
				status: card.status,
				source: card.source,
				contentVersion: band.version,
				validatedBy: card.status === 'validated' ? (card.validated_by ?? null) : null,
				validatedAt:
					card.status === 'validated' && card.validated_at ? new Date(card.validated_at) : null
			});
		}
	}
	if (missing.length > 0) {
		throw new EncounterImportError(
			[
				'faltan acepciones PHaVE en content.lexical_senses (importa PHaVE antes):',
				...missing
			].join('\n')
		);
	}

	let inserted = 0;
	let updated = 0;
	let unchanged = 0;
	let skippedReported = 0;

	await db.transaction(async (tx) => {
		const existingRows = await tx.select().from(encounterCards);
		const existingBySense = new Map(existingRows.map((row) => [row.senseId, row] as const));
		for (const row of planned) {
			const existing = existingBySense.get(row.senseId);
			if (existing && existing.status === 'reported') {
				// Ficha reportada: no se pisa (ni sus campos ni la imagen reportada).
				skippedReported += 1;
				continue;
			}
			let imageKey = row.imageKey;
			let imageAlt = row.imageAlt;
			let imageStatus = row.imageStatus;
			if (existing && existing.imageStatus === 'reported') {
				// Una imagen reportada no se revive con un reimport.
				imageKey = existing.imageKey;
				imageAlt = existing.imageAlt;
				imageStatus = 'reported';
			} else if (existing && existing.imageStatus === 'generated' && row.imageKey === null) {
				// H-207 bis: una imagen ya subida por `content:images` no se pierde
				// al reimportar C-08 (el YAML no trae `image.key`). Se conserva la
				// clave/estado y el alt existente si el YAML no trae uno.
				imageKey = existing.imageKey;
				imageAlt = row.imageAlt ?? existing.imageAlt;
				imageStatus = existing.imageKey ? 'generated' : 'pending';
			}
			let audioKey = row.audioKey;
			if (existing && existing.audioKey && row.audioKey === null) {
				// H-210: un audio ya generado por `content:audio` no se pierde al
				// reimportar C-08 (el YAML no trae la clave del MP3). Se conserva.
				audioKey = existing.audioKey;
			}
			if (!existing) {
				await tx
					.insert(encounterCards)
					.values({ ...row, imageKey, imageAlt, imageStatus, audioKey });
				inserted += 1;
				continue;
			}
			const changed =
				existing.form !== row.form ||
				(existing.ipa ?? null) !== row.ipa ||
				existing.definition !== row.definition ||
				(existing.exampleOtherRegister ?? null) !== row.exampleOtherRegister ||
				!sameJson(existing.partners, row.partners) ||
				!sameJson(existing.family, row.family) ||
				(existing.metaphor ?? null) !== row.metaphor ||
				!sameJson(existing.nowYou, row.nowYou) ||
				existing.imageKey !== imageKey ||
				existing.imageAlt !== imageAlt ||
				existing.imageStatus !== imageStatus ||
				(existing.audioKey ?? null) !== audioKey ||
				existing.status !== row.status ||
				existing.source !== row.source ||
				existing.contentVersion !== row.contentVersion ||
				(existing.validatedBy ?? null) !== row.validatedBy ||
				!sameDate(existing.validatedAt ?? null, row.validatedAt);
			if (!changed) {
				unchanged += 1;
				continue;
			}
			await tx
				.update(encounterCards)
				.set({
					form: row.form,
					ipa: row.ipa,
					definition: row.definition,
					exampleOtherRegister: row.exampleOtherRegister,
					partners: row.partners,
					family: row.family,
					metaphor: row.metaphor,
					nowYou: row.nowYou,
					imageKey,
					imageAlt,
					imageStatus,
					audioKey,
					status: row.status,
					source: row.source,
					contentVersion: row.contentVersion,
					validatedBy: row.validatedBy,
					validatedAt: row.validatedAt
				})
				.where(eq(encounterCards.senseId, row.senseId));
			updated += 1;
		}
	});

	return {
		total: planned.length,
		inserted,
		updated,
		unchanged,
		skippedReported,
		contentVersion: bands[0]?.version ?? ''
	};
}
