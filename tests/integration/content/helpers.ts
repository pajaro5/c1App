/**
 * Helpers de integración del módulo content (H-101/H-103).
 *
 * Usa SOLO `TEST_DATABASE_URL` (nunca cae a `DATABASE_URL` de desarrollo): se
 * asigna también a `process.env.DATABASE_URL` para que `getContent()` (que lee
 * esa variable) apunte a la base de tests dentro de este archivo.
 *
 * Serialización: los archivos que truncan `content` toman el advisory lock
 * `c1app-r1-integration` (el mismo que los tests R1 de qa-dev) y
 * `vitest` corre con `fileParallelism: false`. Se truncan solo las tablas de
 * `content` (con CASCADE, porque learner/assessment referencian content; en
 * serie no pisa a otros tests).
 */
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../src/lib/server/modules/content/infrastructure/schema';
import type { ContentDb } from '../../../src/lib/server/modules/content/infrastructure/db';
import { createContentFor } from '../../../src/lib/server/modules/content/infrastructure/composition';
import type {
	ContentReleaseRef,
	ContentService
} from '../../../src/lib/server/modules/content/application/content-service';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
	throw new Error(
		'TEST_DATABASE_URL es obligatorio para los tests de integración de content. ' +
			'Copia .env.example y ejecuta `pnpm db:test:setup`.'
	);
}

// `src/lib/server/content.ts` (getContent) lee DATABASE_URL; en estos tests debe ser la base de tests.
process.env.DATABASE_URL = testUrl;

export const testDatabaseUrl: string = testUrl;
/** Raíz del repo (este archivo vive en tests/integration/content/). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const CONTENT_DIR = path.join(REPO_ROOT, 'content');
export const PHAVE_JSON = path.join(
	REPO_ROOT,
	'docs',
	'referencias',
	'phave',
	'phave-list-2014.json'
);

/** Release de contenido local de referencia (tag docs-v0.8.41). */
export const TEST_RELEASE_REF: ContentReleaseRef = {
	id: 'docs-v0.8.41',
	commitSha: '26d631bc2d67f86dc5fdf6ca0a819fbc0af63d9d'
};

export const pool = new pg.Pool({ connectionString: testUrl });
export const db: ContentDb = drizzle(pool, { schema });

/** Servicio de aplicación de content sobre la base de tests (con release determinista). */
export function contentService(
	options: { releaseRef?: ContentReleaseRef; now?: Date } = {}
): ContentService {
	const releaseRef = options.releaseRef ?? TEST_RELEASE_REF;
	const clock = options.now
		? { now: () => options.now as Date }
		: { now: () => new Date() };
	return createContentFor(db, { releaseRef, clock });
}

let lockClient: pg.Client | null = null;

/** Serializa los tests R1 que truncan las mismas tablas (mismo lock que qa-dev). */
export async function acquireContentTestLock(): Promise<void> {
	if (lockClient) return;
	lockClient = new pg.Client({ connectionString: testUrl });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
}

export async function releaseContentTestLock(): Promise<void> {
	if (!lockClient) return;
	const client = lockClient;
	lockClient = null;
	try {
		await client.query("select pg_advisory_unlock(hashtext('c1app-r1-integration')::bigint)");
	} finally {
		await client.end();
	}
}

/** Deja vacías SOLO las tablas de content (solo para tests). */
export async function resetContentTables(): Promise<void> {
	await pool.query(
		`TRUNCATE TABLE
			content.captures,
			content.chapters,
			content.books,
			content.encounter_cards,
			content.exam_item_targets,
			content.exam_item_subskills,
			content.exam_items,
			content.frame_details,
			content.lexical_senses,
			content.lexical_items,
			content.reference_lists,
			content.subskills,
			content.exam_parts,
			content.content_releases,
			content.grammar_patterns,
			content.grammar_structures
		RESTART IDENTITY CASCADE`
	);
}

/**
 * H-401 · release mínima para la FK `assessment.placement_sessions.content_release_id`
 * en `c1_test` (que puede no tener ninguna release importada). Solo para tests:
 * no importa anclas ni C-02; inserta la fila `content.content_releases` con
 * `summary: {}` y la devuelve. Idempotente por id.
 */
export async function ensureTestContentReleaseFixture(
	id = 'h401-placement2-test-release'
): Promise<string> {
	await pool.query(
		`insert into content.content_releases (id, commit_sha, imported_at, summary)
		 values ($1, $2, now(), $3::jsonb)
		 on conflict (id) do nothing`,
		[id, 'h401-placement2-test', '{}']
	);
	return id;
}

/** Suelta el lock, cierra el pool y (si se cargó) el pool de `getContent()`. */
export async function closeContentTest(): Promise<void> {
	await releaseContentTestLock();
	try {
		const app = await import('../../../src/lib/server/content');
		await app.closeContent();
	} catch {
		// Si el archivo no cargó `getContent()`, no hay pool de app que cerrar.
	}
	await pool.end();
}
