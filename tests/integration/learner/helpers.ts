/**
 * Helpers de integración de learner (H-102/H-105).
 *
 * - Usa `TEST_DATABASE_URL` si está definida (base exclusiva de tests) y si no
 *   `DATABASE_URL`; nunca toca `content.*` más allá de sus fixtures, para no
 *   pisar los datos de content-dev/placement-dev.
 * - Trunca `learner.learner_items`/`learner.profiles` y borra solo usuarios de
 *   prueba `ltest-%@example.test` (no hace TRUNCATE de identity.users CASCADE:
 *   ahora arrastraría content.lexical_senses por la FK de learnability).
 * - Advisory lock compartido con los tests de identity (`c1app-identity-integration`)
 *   para serializar los archivos que comparten base.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../../src/lib/server/modules/learner/infrastructure/schema';
import type { LearnerDb } from '../../../src/lib/server/modules/learner/infrastructure/db';
import { createLearnerFor } from '../../../src/lib/server/modules/learner/infrastructure/composition';
import type { LearnerService } from '../../../src/lib/server/modules/learner/application/service';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';
import type { SelfAssessmentRecord } from '../../../src/lib/server/modules/learner/domain/self-assessment';

if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
	throw new Error('DATABASE_URL (o TEST_DATABASE_URL) es obligatorio para los tests de learner.');
}

export const pool = new pg.Pool({ connectionString: databaseUrl });
export const db: LearnerDb = drizzle(pool, { schema });
/** FSRS con fuzz desactivado: resultados deterministas (srs.md §4.1). */
export const learner: LearnerService = createLearnerFor(db, { enableFuzz: false });

const fixtureSenseIds: string[] = [];
const fixtureLexicalItemIds: string[] = [];
const fixtureStructureIds: string[] = [];

let lockClient: pg.Client | null = null;

export async function acquireTestLock(): Promise<void> {
	if (lockClient) return;
	lockClient = new pg.Client({ connectionString: databaseUrl });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-identity-integration')::bigint)");
}

export async function releaseTestLock(): Promise<void> {
	if (!lockClient) return;
	const client = lockClient;
	lockClient = null;
	try {
		await client.query("select pg_advisory_unlock(hashtext('c1app-identity-integration')::bigint)");
	} finally {
		await client.end();
	}
}

export async function closeAll(): Promise<void> {
	await releaseTestLock();
	await pool.end();
}

/** Deja learner vacío, borra los usuarios de prueba y los fixtures de content creados. */
export async function resetLearnerTables(): Promise<void> {
	await db.execute(
		// H-305: `chapter_finishes` no tiene FK cross-módulo → se trunca también
		// (si no, quedan huérfanas al borrar usuarios ltest).
		sql`TRUNCATE TABLE learner.learner_items, learner.profiles, learner.chapter_finishes RESTART IDENTITY CASCADE`
	);
	await db.execute(sql`DELETE FROM identity.users WHERE email LIKE 'ltest-%@example.test'`);
	for (const id of fixtureSenseIds) {
		await db.execute(sql`DELETE FROM content.lexical_senses WHERE id = ${id}`);
	}
	for (const id of fixtureLexicalItemIds) {
		await db.execute(sql`DELETE FROM content.lexical_items WHERE id = ${id}`);
	}
	for (const id of fixtureStructureIds) {
		await db.execute(sql`DELETE FROM content.grammar_structures WHERE id = ${id}`);
	}
	fixtureSenseIds.length = 0;
	fixtureLexicalItemIds.length = 0;
	fixtureStructureIds.length = 0;
}

/** Crea un `content.lexical_senses` de prueba (con su lexical_item) y lo limpia en el reset. */
export async function createSenseFixture(): Promise<string> {
	const itemId = randomUUID();
	const senseId = randomUUID();
	await db.execute(
		sql`INSERT INTO content.lexical_items (id, lemma, kind) VALUES (${itemId}, ${`ltest-${senseId.slice(0, 8)}`}, 'word')`
	);
	await db.execute(
		sql`INSERT INTO content.lexical_senses (id, lexical_item_id, definition) VALUES (${senseId}, ${itemId}, 'test definition')`
	);
	fixtureLexicalItemIds.push(itemId);
	fixtureSenseIds.push(senseId);
	return senseId;
}

/** Crea un `content.grammar_structures` de prueba y lo limpia en el reset. */
export async function createStructureFixture(): Promise<string> {
	const id = randomUUID();
	await db.execute(
		// H-305: 0016 añade group_no/seed_order NOT NULL (C-07: grupo 1–4, orden 1–19).
		sql`INSERT INTO content.grammar_structures (id, code, name, pattern, group_no, seed_order) VALUES (${id}, ${`LTEST.${id.slice(0, 8)}`}, 'Test structure', 'not only ... but also', 1, 1)`
	);
	fixtureStructureIds.push(id);
	return id;
}

/** Inserta una cuenta de prueba (rol learner en identity.users) y devuelve su id + Actor learner. */
export async function createLearnerUser(): Promise<{ learnerId: string; actor: Actor }> {
	const learnerId = randomUUID();
	const email = `ltest-${learnerId.slice(0, 8)}@example.test`;
	await db.execute(
		sql`INSERT INTO identity.users (id, email, email_verified, display_name, created_at) VALUES (${learnerId}, ${email}, now(), 'Test Learner', now())`
	);
	return {
		learnerId,
		actor: { userId: learnerId, email, displayName: 'Test Learner', role: 'learner', capabilities: [] }
	};
}

export function makeActor(role: Actor['role'], capabilities: Actor['capabilities'] = []): Actor {
	return {
		userId: randomUUID(),
		email: `ltest-${role}@example.test`,
		displayName: `Test ${role}`,
		role,
		capabilities
	};
}

/** Respuestas de autoevaluación con una combinación conocida por destreza. */
export function sampleAnswers(overrides: Record<string, number> = {}): Record<string, number> {
	return {
		'SA-01': 4, // reading B2
		'SA-02': 3, // reading C1 → c1 (182)
		'SA-03': 3, // listening B2
		'SA-04': 2, // listening C1 → b2_high (172)
		'SA-05': 2, // writing B2
		'SA-06': 2, // writing C1 → b2 (162)
		'SA-07': 4, // speaking B2
		'SA-08': 4, // speaking C1 → c1 (182)
		'SA-09': 3, // use_of_english B2
		'SA-10': 1, // use_of_english C1 → b2_high (172)
		...overrides
	};
}

export async function readProfileRow(learnerId: string): Promise<{
	phone?: never;
	selfAssessment: SelfAssessmentRecord | null;
	interests: string[];
	examDate: string | null;
	horizonMonths: number;
	sessionTargetMinutes: number;
} | null> {
	const rows = await db.execute(sql`SELECT * FROM learner.profiles WHERE learner_id = ${learnerId}`);
	const row = rows.rows[0] as
		| {
				self_assessment: SelfAssessmentRecord | null;
				interests: string[];
				exam_date: string | null;
				horizon_months: number;
				session_target_minutes: number;
		  }
		| undefined;
	if (!row) return null;
	return {
		selfAssessment: row.self_assessment,
		interests: row.interests,
		examDate: row.exam_date,
		horizonMonths: row.horizon_months,
		sessionTargetMinutes: row.session_target_minutes
	};
}
