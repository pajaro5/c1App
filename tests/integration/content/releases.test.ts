/**
 * Releases de contenido y su uso desde otros módulos (H-101/H-104/H-106).
 *
 * - `content.content_releases` guarda qué versión de `content/` está cargada
 *   (ADR-033, modelo-datos §3.2/§4) y las sesiones de placement la referencian.
 * - `ensure()` es idempotente por id y determinista (tag `docs-v*` + commit).
 * - `getContent().releases` / `getContent().phave` son la API para otros módulos
 *   (composition root `src/lib/server/content.ts`), sin importar infrastructure.
 */
import os from 'node:os';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import { resolveContentReleaseRef } from '../../../src/lib/server/modules/content/infrastructure/release-ref';
import {
	DEFAULT_CONTENT_RELEASE_COMMIT,
	DEFAULT_CONTENT_RELEASE_ID,
	CONTENT_SUMMARY_KEYS
} from '../../../src/lib/server/modules/content/domain/content-release';
import {
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	PHAVE_JSON,
	pool,
	resetContentTables,
	TEST_RELEASE_REF
} from './helpers';

async function releaseCount(): Promise<number> {
	const { rows } = await pool.query<{ n: number }>(
		'select count(*)::int as n from content.content_releases'
	);
	return rows[0]?.n ?? 0;
}

describe('H-101/H-104/H-106 · content_releases', () => {
	beforeAll(async () => {
		await acquireContentTestLock();
	});

	beforeEach(async () => {
		await resetContentTables();
	});

	afterAll(async () => {
		try {
			// Deja la base de tests como baseline (PHaVE importada + release) para
			// archivos posteriores (p. ej. R1 #190 y H-207); antes quedaba vacía.
			await resetContentTables();
			await importPhaveFromFile({ db, filePath: PHAVE_JSON });
			await contentService().releases.ensure();
		} finally {
			await closeContentTest();
		}
	});

	it('ensure() sin argumentos usa la release determinista y cuenta el contenido real', async () => {
		const now = new Date('2026-12-23T09:00:00.000Z');
		const service = contentService({ now });

		const release = await service.releases.ensure();
		expect(release.id).toBe(TEST_RELEASE_REF.id);
		expect(release.commitSha).toBe(TEST_RELEASE_REF.commitSha);
		expect(release.importedAt).toEqual(now);
		for (const key of CONTENT_SUMMARY_KEYS) {
			expect(release.summary[key]).toBe(0);
		}

		// Idempotente: mismo id, una sola fila.
		const again = await service.releases.ensure();
		expect(again.id).toBe(release.id);
		expect(await releaseCount()).toBe(1);

		expect(await service.releases.current()).toMatchObject({
			id: release.id,
			commitSha: release.commitSha
		});
		expect(await service.releases.get(release.id)).toMatchObject({ id: release.id });
		expect(await service.releases.get('no-existe')).toBeNull();
	});

	it('ensure() con id/summary propios, upsert idempotente y current() = la más reciente', async () => {
		const t1 = new Date('2026-12-20T00:00:00.000Z');
		const t2 = new Date('2026-12-21T00:00:00.000Z');
		const t3 = new Date('2026-12-22T00:00:00.000Z');
		const service = contentService();

		await service.releases.ensure({ id: 'release-a', commitSha: 'aaaaaaa', summary: { exam_items: 1 }, importedAt: t1 });
		await service.releases.ensure({ id: 'release-b', commitSha: 'bbbbbbb', summary: { exam_items: 2 }, importedAt: t2 });

		expect((await service.releases.current())?.id).toBe('release-b');
		expect(await releaseCount()).toBe(2);

		// Mismo id: actualiza, no duplica; la release pasa a ser la más reciente.
		const updated = await service.releases.ensure({
			id: 'release-a',
			commitSha: 'ccccccc',
			summary: { exam_items: 5 },
			importedAt: t3
		});
		expect(updated).toMatchObject({
			id: 'release-a',
			commitSha: 'ccccccc',
			importedAt: t3,
			summary: { exam_items: 5 }
		});
		expect(await releaseCount()).toBe(2);
		expect((await service.releases.current())?.id).toBe('release-a');
		// La otra sigue intacta.
		expect(await service.releases.get('release-b')).toMatchObject({
			commitSha: 'bbbbbbb',
			summary: { exam_items: 2 }
		});
	});

	it('tras importar PHaVE, la release registrada refleja los conteos', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const service = contentService();
		const release = await service.releases.ensure();
		expect(release.summary).toMatchObject({
			reference_lists: 1,
			lexical_items: 150,
			lexical_senses: 288
		});
		expect(await releaseCount()).toBe(1);
	});

	it('resolveContentReleaseRef: env > tag docs-v* > constantes', () => {
		// Override por entorno.
		expect(
			resolveContentReleaseRef({
				env: { CONTENT_RELEASE_ID: 'release-x', CONTENT_COMMIT_SHA: 'deadbeef' },
				cwd: os.tmpdir()
			})
		).toEqual({ id: 'release-x', commitSha: 'deadbeef' });

		// Sin git (cwd fuera del repo): constantes deterministas de docs-v0.8.41.
		expect(resolveContentReleaseRef({ env: {}, cwd: os.tmpdir() })).toEqual({
			id: DEFAULT_CONTENT_RELEASE_ID,
			commitSha: DEFAULT_CONTENT_RELEASE_COMMIT
		});

		// En el repo: tag docs-v* alcanzable y su commit (el id concreto puede
		// avanzar cuando se etiqueta un docs-v* nuevo; la forma es estable).
		const resolved = resolveContentReleaseRef({ env: {} });
		expect(resolved.id).toMatch(/^docs-v\d/);
		expect(resolved.commitSha).toMatch(/^[0-9a-f]{40}$/);
	});

	it('getContent() (composition root de la app) expone releases y phave', async () => {
		const app = await import('../../../src/lib/server/content');
		const now = new Date('2026-12-23T11:00:00.000Z');
		const release = await app.getContent().releases.ensure({
			id: 'getcontent-test',
			commitSha: 'abc1234',
			summary: { exam_items: 7 },
			importedAt: now
		});
		expect(release).toMatchObject({ id: 'getcontent-test', summary: { exam_items: 7 } });
		expect((await app.getContent().releases.get('getcontent-test'))?.commitSha).toBe('abc1234');
		expect(await app.getContent().releases.current()).toMatchObject({ id: 'getcontent-test' });
		expect(await app.getContent().phave.resolveSenses([])).toEqual([]);
		await app.closeContent();
	});
});
