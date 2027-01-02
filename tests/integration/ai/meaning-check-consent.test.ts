/**
 * Punto 51 · seguridad de `checkMeaning`: sin consentimiento `llm_transfer`
 * devuelve `not_authorized` sin llamar al LLM (fake ni real) y sin escribir
 * en `ai.usage_ledger`. Test dirigido de la capa app (sin suite completa).
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkMeaning, resetAi } from '../../../src/lib/server/ai';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL/TEST_DATABASE_URL requerido');
const pool = new pg.Pool({ connectionString: databaseUrl });

let userId = '';
const emailPrefix = 'm51-consent-';
const originalMode = process.env.AI_MODE;

async function ledgerCount(learnerId: string): Promise<number> {
	const result = await pool.query<{ total: string }>(
		'select count(*)::text as total from ai.usage_ledger where learner_id = $1',
		[learnerId]
	);
	return Number(result.rows[0]?.total ?? 0);
}

const taskInput = () => ({
	learnerId: userId,
	word: 'climb',
	sentence: 'They climb the hill every morning.',
	pos: 'verb',
	selected: { senseId: null, gloss: 'go upward with gradual or continuous progress' },
	candidates: [
		{
			senseId: null,
			gloss: 'go upward with gradual or continuous progress',
			pos: 'verb',
			source: 'wordnet' as const,
			canonical: true
		},
		{
			senseId: null,
			gloss: 'increase in value or amount',
			pos: 'verb',
			source: 'wordnet' as const,
			canonical: false
		}
	]
});

beforeAll(async () => {
	userId = randomUUID();
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		userId,
		`${emailPrefix}${userId.slice(0, 8)}@example.test`,
		'Meaning consent test'
	]);
});

beforeEach(async () => {
	await pool.query('delete from identity.consents where user_id = $1', [userId]);
	await pool.query('delete from ai.usage_ledger where learner_id = $1', [userId]);
	process.env.AI_MODE = originalMode;
});

afterAll(async () => {
	process.env.AI_MODE = originalMode;
	await pool.query('delete from identity.consents where user_id = $1', [userId]);
	await pool.query('delete from ai.usage_ledger where learner_id = $1', [userId]);
	await pool.query('delete from identity.users where id = $1', [userId]);
	resetAi();
	await pool.end();
});

describe('Punto 51 · checkMeaning sin llm_transfer', () => {
	it('fake: not_authorized, 0 llamada (fetch) y 0 ledger', async () => {
		process.env.AI_MODE = 'fake';
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const result = await checkMeaning(taskInput());
		expect(result).toEqual({ status: 'not_authorized' });
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(await ledgerCount(userId)).toBe(0);
		fetchSpy.mockRestore();
	});

	it('real: not_authorized antes de tocar IA, 0 llamada (fetch) y 0 ledger', async () => {
		process.env.AI_MODE = 'real';
		// Sin consentimiento no debe ni construir/llamar al cliente real, aunque
		// falte la clave; si llamara, fallaría o haría fetch.
		delete process.env.DEEPSEEK_API_KEY;
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const result = await checkMeaning(taskInput());
		expect(result).toEqual({ status: 'not_authorized' });
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(await ledgerCount(userId)).toBe(0);
		fetchSpy.mockRestore();
	});
});
