/**
 * H-207 · C-08: `content:import encounters` (+ API `getContent().encounters`).
 *
 * BD de tests. Cubre:
 * - requiere PHaVE importada; si falta, no escribe nada;
 * - importa 288 fichas en `content.encounter_cards` y es idempotente (2.ª pasada
 *   = `unchanged 288`); release con `encounter_cards: 288`;
 * - API: `list()` (288, rank/sense, campos), `listStatuses()`, `getBySenseId()`;
 *   `nowYou` se guarda como JSON de §9 (`accepted_lemmas`) y se expone camelCase;
 * - `report()`: idempotente, marca ficha e imagen `reported` sin borrar; NO
 *   escribe auditoría (la escribe la ruta de practice; aquí se comprueba que no
 *   se duplica); reimport no pisa la ficha reportada ni una edición del admin, y
 *   no revive una imagen reportada;
 * - fixture inválida: error de validación y no se importa nada.
 *
 * No copia ítems/claves: solo comprueba invariantes en runtime.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import {
	importEncountersFromDir,
	EncounterImportError
} from '../../../src/lib/server/modules/content/infrastructure/encounters';
import {
	PHAVE_JSON,
	REPO_ROOT,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	pool,
	resetContentTables
} from './helpers';

const ENCOUNTERS_DIR = path.join(REPO_ROOT, 'content', 'phave', 'encounters');
const tempDirs: string[] = [];

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function copyEncountersDir(): string {
	const dir = tempDir('c1-encounters-h207-');
	for (const entry of fs.readdirSync(ENCOUNTERS_DIR)) {
		if (/^band-\d+\.yaml$/.test(entry)) {
			fs.copyFileSync(path.join(ENCOUNTERS_DIR, entry), path.join(dir, entry));
		}
	}
	return dir;
}

function readBand(dir: string, band: number): { cards: Array<Record<string, unknown>> } {
	return YAML.parse(fs.readFileSync(path.join(dir, `band-${band}.yaml`), 'utf8')) as {
		cards: Array<Record<string, unknown>>;
	};
}

function writeBand(dir: string, band: number, doc: { cards: Array<Record<string, unknown>> }): void {
	fs.writeFileSync(path.join(dir, `band-${band}.yaml`), YAML.stringify(doc));
}

async function countEncounterCards(): Promise<number> {
	const { rows } = await pool.query<{ n: string }>('select count(*)::text as n from content.encounter_cards');
	return Number(rows[0]?.n ?? 0);
}

async function auditReportCount(): Promise<number> {
	const { rows } = await pool.query<{ n: string }>(
		"select count(*)::text as n from public.audit_log where action = 'content.encounter_reported'"
	);
	return Number(rows[0]?.n ?? 0);
}

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	try {
		// Baseline para archivos posteriores (p. ej. R1 #190): PHaVE + release.
		// Las fichas C-08 quedan truncadas; los tests de H-207 las importan.
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		await closeContentTest();
		for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe('H-207 · import encounters', () => {
	it('sin PHaVE importada: error claro y no escribe nada', async () => {
		await expect(importEncountersFromDir({ db, dir: ENCOUNTERS_DIR })).rejects.toThrow(
			EncounterImportError
		);
		await expect(importEncountersFromDir({ db, dir: ENCOUNTERS_DIR })).rejects.toThrow(/PHaVE/);
		expect(await countEncounterCards()).toBe(0);
	});

	it('importa 288 fichas, es idempotente y registra release con encounter_cards=288', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const first = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(first).toMatchObject({
			total: 288,
			inserted: 288,
			updated: 0,
			unchanged: 0,
			skippedReported: 0,
			contentVersion: '0.1.0'
		});
		expect(await countEncounterCards()).toBe(288);

		const second = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(second).toMatchObject({
			total: 288,
			inserted: 0,
			updated: 0,
			unchanged: 288,
			skippedReported: 0
		});
		expect(await countEncounterCards()).toBe(288);

		const release = await contentService().releases.ensure();
		expect(release.summary.encounter_cards).toBe(288);
		expect(release.summary.lexical_senses).toBe(288);
	});
});

describe('H-207 · API encounters (lectura)', () => {
	it('list()/listStatuses()/getBySenseId(): 288 fichas ordenadas, campos y now_you camelCase', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		const service = contentService();
		const [phave, cards, statuses] = await Promise.all([
			service.phave.list(),
			service.encounters.list(),
			service.encounters.listStatuses()
		]);
		expect(cards).toHaveLength(288);
		expect(statuses).toHaveLength(288);
		const phaveBySense = new Map(phave.map((sense) => [sense.senseId, sense] as const));

		let withMetaphor = 0;
		let verbOnly = 0;
		for (let index = 0; index < cards.length; index += 1) {
			const card = cards[index]!;
			const sense = phaveBySense.get(card.senseId);
			expect(sense).toBeDefined();
			expect(card.cardId).toBe(`PHV-${String(card.rank).padStart(3, '0')}-${card.sense}`);
			expect(card.rank).toBe(sense!.rank);
			expect(card.sense).toBe(sense!.sense);
			expect(card.band).toBe(sense!.band);
			expect(card.form).toBe(sense!.verb);
			expect(card.definition.trim().length).toBeGreaterThan(0);
			expect(card.definitionList).toBe(sense!.definition);
			expect(card.exampleContext).toBe(sense!.example);
			expect(card.usagePct).toBe(sense!.usagePct);
			expect(card.learnability).toBeNull();
			expect((card.exampleOtherRegister ?? '').trim().length).toBeGreaterThan(0);
			expect(card.partners).toHaveLength(3);
			expect(Array.isArray(card.family)).toBe(true);
			expect(card.ipa).toBeNull();
			expect(card.audioKey).toBeNull();
			expect(card.image).toEqual({ key: null, alt: null, status: 'pending' });
			expect(card.status).toBe('unreviewed');
			expect(card.source).toBe('ai');
			expect(card.contentVersion).toBe('0.1.0');
			expect((card.nowYou.sentence.match(/____/g) ?? []).length).toBe(1);
			expect(['full', 'verb_only']).toContain(card.nowYou.gap);
			expect(card.nowYou.acceptedLemmas.length).toBeGreaterThan(0);
			if (card.nowYou.gap === 'verb_only') verbOnly += 1;
			if (card.metaphor) withMetaphor += 1;
			expect(statuses[index]).toMatchObject({
				senseId: card.senseId,
				cardId: card.cardId,
				rank: card.rank,
				sense: card.sense,
				status: 'unreviewed'
			});
			if (index > 0) {
				const previous = cards[index - 1]!;
				expect(
					previous.rank < card.rank || (previous.rank === card.rank && previous.sense < card.sense)
				).toBe(true);
			}
		}
		expect(withMetaphor).toBe(146);
		expect(verbOnly).toBe(6);

		// En BD `now_you` conserva el JSON de §9 (snake_case).
		const sample = cards[0]!;
		const { rows } = await pool.query<{ now_you: Record<string, unknown> }>(
			'select now_you from content.encounter_cards where sense_id = $1',
			[sample.senseId]
		);
		expect(Array.isArray(rows[0]?.now_you.accepted_lemmas)).toBe(true);

		const found = await service.encounters.getBySenseId(sample.senseId);
		expect(found).toEqual(sample);
		expect(await service.encounters.getBySenseId(randomUUID())).toBeNull();
	});

	it('sin fichas importadas: list()/listStatuses() vacías y getBySenseId null', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const service = contentService();
		expect(await service.encounters.list()).toEqual([]);
		expect(await service.encounters.listStatuses()).toEqual([]);
		expect(await service.encounters.getBySenseId(randomUUID())).toBeNull();
	});
});

describe('H-207 · report y reimport', () => {
	it('report() marca ficha e imagen reported sin borrar, es idempotente y NO escribe auditoría', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		const service = contentService();
		const target = (await service.encounters.list())[0]!;
		const auditBefore = await auditReportCount();

		expect(await service.encounters.report(target.senseId, { actorId: randomUUID() })).toEqual({
			status: 'reported'
		});
		expect(await auditReportCount()).toBe(auditBefore);
		const reported = await service.encounters.getBySenseId(target.senseId);
		expect(reported).not.toBeNull();
		expect(reported!.status).toBe('reported');
		expect(reported!.image.status).toBe('reported');
		expect(reported!.form).toBe(target.form);
		expect(reported!.nowYou).toEqual(target.nowYou);
		expect(await countEncounterCards()).toBe(288);

		// Idempotente.
		expect(await service.encounters.report(target.senseId)).toEqual({ status: 'reported' });
		const statuses = await service.encounters.listStatuses();
		expect(statuses.find((entry) => entry.senseId === target.senseId)?.status).toBe('reported');
		expect(statuses.filter((entry) => entry.status === 'reported')).toHaveLength(1);

		expect(await service.encounters.report(randomUUID())).toEqual({ status: 'not_found' });
	});

	it('reimport no pisa la ficha reportada (ni una edición del admin) y no revive imagen reportada', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		const service = contentService();
		const [reportedCard, imageCard] = await service.encounters.list();
		expect(reportedCard).toBeDefined();
		expect(imageCard).toBeDefined();

		// Ficha A: reportada + edición del admin en BD (simula la corrección).
		expect(await service.encounters.report(reportedCard!.senseId)).toEqual({
			status: 'reported'
		});
		await pool.query("update content.encounter_cards set definition = 'Admin fix' where sense_id = $1", [
			reportedCard!.senseId
		]);
		// Ficha B: imagen reportada con key/alt (no debe revivir al reimportar).
		await pool.query(
			"update content.encounter_cards set image_status = 'reported', image_key = 'phave/x.webp', image_alt = 'x' where sense_id = $1",
			[imageCard!.senseId]
		);

		const result = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(result).toMatchObject({
			total: 288,
			inserted: 0,
			updated: 0,
			unchanged: 287,
			skippedReported: 1
		});

		const kept = await service.encounters.getBySenseId(reportedCard!.senseId);
		expect(kept!.status).toBe('reported');
		expect(kept!.definition).toBe('Admin fix');
		const image = await service.encounters.getBySenseId(imageCard!.senseId);
		expect(image!.status).toBe('unreviewed');
		expect(image!.image).toEqual({ key: 'phave/x.webp', alt: 'x', status: 'reported' });
	});

	it('fixture inválida: error de validación sin escribir nada', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });

		const dir = copyEncountersDir();
		const band = readBand(dir, 1);
		const card = band.cards[0]!;
		card.definition = Array.from({ length: 16 }, () => 'word').join(' ');
		writeBand(dir, 1, band);
		await expect(importEncountersFromDir({ db, dir })).rejects.toThrow(/15 words or fewer/);
		expect(await countEncounterCards()).toBe(0);

		const dir2 = copyEncountersDir();
		const band2 = readBand(dir2, 2);
		band2.cards.pop();
		writeBand(dir2, 2, band2);
		await expect(importEncountersFromDir({ db, dir: dir2 })).rejects.toThrow(
			/expected 288 cards/
		);
		expect(await countEncounterCards()).toBe(0);
	});
});
