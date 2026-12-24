/**
 * H-207 bis · `/admin` y API segura de fichas reportadas.
 *
 * - `encounters.listReportedSummaries()`: solo resúmenes seguros (cardId,
 *   senseId, form, band, definition, status); NUNCA nowYou, acceptedLemmas,
 *   respuestas, ejemplo, metáfora ni el resto de la ficha.
 * - Solo aparecen fichas `status='reported'`; el resto no.
 * - Reimportar C-08 no quita `reported` ni revive la imagen reportada; la
 *   ficha sigue en la lista segura.
 *
 * BD real; sin copiar ítems ni claves al test.
 */
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import { importEncountersFromDir } from '../../../src/lib/server/modules/content/infrastructure/encounters';
import {
	PHAVE_JSON,
	REPO_ROOT,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	resetContentTables
} from './helpers';

const ENCOUNTERS_DIR = path.join(REPO_ROOT, 'content', 'phave', 'encounters');

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	try {
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		await closeContentTest();
	}
});

describe('H-207 bis · resúmenes seguros de fichas reportadas', () => {
	it('sin fichas reportadas: lista vacía', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(await contentService().encounters.listReportedSummaries()).toEqual([]);
	});

	it('solo la ficha reportada; resumen con datos seguros y sin nowYou/acceptedLemmas/respuestas', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		const all = await contentService().encounters.list();
		expect(all.length).toBe(288);
		const target = all[0];
		if (!target) throw new Error('expected at least one encounter card');
		const other = all[1];
		if (!other) throw new Error('expected at least two encounter cards');

		await contentService().encounters.report(target.senseId);
		const summaries = await contentService().encounters.listReportedSummaries();

		expect(summaries).toHaveLength(1);
		const summary = summaries[0];
		expect(summary).toEqual({
			cardId: target.cardId,
			senseId: target.senseId,
			form: target.form,
			band: target.band,
			definition: target.definition,
			status: 'reported'
		});
		// Lista blanca estricta de campos: nada de respuestas ni contenido de la ficha.
		expect(Object.keys(summary).sort()).toEqual([
			'band',
			'cardId',
			'definition',
			'form',
			'senseId',
			'status'
		]);
		const json = JSON.stringify(summary);
		expect(json).not.toMatch(
			/now_?you|accepted_?lemmas|"answer"|answer_?text|example|metaphor|partners|audio|image/i
		);
		expect(json).not.toContain(other.cardId);
		expect(await contentService().encounters.listReportedSummaries()).toHaveLength(1);
	});

	it('reimportar C-08 no quita reported ni revive la imagen; el resumen sigue', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		const all = await contentService().encounters.list();
		const target = all[0];
		if (!target) throw new Error('expected at least one encounter card');
		await contentService().encounters.report(target.senseId);

		const reimport = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(reimport.skippedReported).toBeGreaterThanOrEqual(1);

		const after = await contentService().encounters.getBySenseId(target.senseId);
		expect(after?.status).toBe('reported');
		expect(after?.image.status).toBe('reported');
		const summaries = await contentService().encounters.listReportedSummaries();
		expect(summaries.map((entry) => entry.cardId)).toEqual([target.cardId]);
	});
});
