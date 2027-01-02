/**
 * H-808 · integración real (BD c1_nota_45/fake): artículo privado/idempotente,
 * consentimiento 0 llamada/0 ledger, generación 10 preguntas/evidencia, carga
 * sin claves, responder/corregir, Attempts RUE8, captura reading_p8 y H-608.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
	ReadingP8Error,
	answerReadingP8,
	generateReadingP8,
	getReadingP8Page,
	saveReadingP8Article
} from '../../../src/lib/server/reading-p8';
import type { ReadingP8ArticleInput } from '../../../src/lib/server/modules/content/domain/reading-p8';
import { getContent } from '../../../src/lib/server/content';
import { exportContentPrivacy, eraseContentPrivacy } from '../../../src/lib/server/modules/content/infrastructure/privacy';
import { eraseReadingP8ForLearner, exportReadingP8ForLearner } from '../../../src/lib/server/reading-p8-privacy';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const users: string[] = [];
const sectionMap = (w: number) => ({
	A: Array.from({ length: w }, (_, i) => `alpha${i}`).join(' ') + '.',
	B: Array.from({ length: w }, (_, i) => `bravo${i}`).join(' ') + '.',
	C: Array.from({ length: w }, (_, i) => `charlie${i}`).join(' ') + '.',
	D: Array.from({ length: w }, (_, i) => `delta${i}`).join(' ') + '.'
});
const articleInput = (): ReadingP8ArticleInput => ({
	title: 'Private synthetic article',
	sourceUrl: 'https://example.test/private',
	sections: sectionMap(120)
});
async function makeUser(): Promise<string> {
	const id = randomUUID();
	await pool.query('insert into identity.users (id, email, display_name) values ($1,$2,$3)', [id, `p8-${id.slice(0, 8)}@example.test`, 'P8']);
	users.push(id);
	return id;
}
async function grantConsent(id: string): Promise<void> {
	await pool.query(`insert into identity.consents (id,user_id,kind,document_version,granted_at) values ($1,$2,'llm_transfer','llm-transfer-v1',now())`, [randomUUID(), id]);
}
async function cleanup(id: string): Promise<void> {
	await eraseReadingP8ForLearner(pool, id);
	await eraseContentPrivacy(pool, id);
	await pool.query('delete from learner.attempts where learner_id=$1', [id]);
	await pool.query('delete from identity.consents where user_id=$1', [id]);
	await pool.query('delete from ai.usage_ledger where learner_id=$1', [id]);
}
beforeEach(async () => {
	while (users.length) await cleanup(users.pop() as string);
});
afterAll(async () => {
	while (users.length) await cleanup(users.pop() as string);
	await pool.end();
});

describe('H-808 · artículo/consentimiento/generación', () => {
	it('sin llm_transfer: not_authorized, 0 llamada/0 ledger y no guarda artículo', async () => {
		const id = await makeUser();
		await expect(generateReadingP8(id, articleInput())).rejects.toMatchObject({ code: 'not_authorized' });
		const rows = await pool.query('select 1 from content.practice_articles where learner_id=$1', [id]);
		const ledger = await pool.query('select 1 from ai.usage_ledger where learner_id=$1', [id]);
		expect(rows.rowCount).toBe(0);
		expect(ledger.rowCount).toBe(0);
	});
	it('con consentimiento: 10 preguntas, todas A–D, evidencia literal; mismo fingerprint no duplica; load sin claves; URL no va a ledger', async () => {
		const id = await makeUser();
		await grantConsent(id);
		const first = await generateReadingP8(id, articleInput());
		expect(first.set.status).toBe('ready');
		expect(first.set.questions).toHaveLength(10);
		expect(first.set.questions.every((question) => ['A', 'B', 'C', 'D'].includes(question.answerSection))).toBe(true);
		expect(new Set(first.set.questions.map((question) => question.answerSection))).toEqual(new Set(['A', 'B', 'C', 'D']));
		const second = await generateReadingP8(id, articleInput());
		expect(second.article.id).toBe(first.article.id);
		expect(second.set.id).toBe(first.set.id);
		const count = await pool.query<{ n: number }>('select count(*)::int as n from content.practice_articles where learner_id=$1', [id]);
		expect(count.rows[0]?.n).toBe(1);
		const page = await getReadingP8Page(id, 'read-03');
		expect(page?.questions).toHaveLength(10);
		expect(JSON.stringify(page)).not.toContain('answerSection');
		expect(JSON.stringify(page)).not.toContain('evidence');
		expect(page?.article?.sourceUrl).toBe('https://example.test/private');
		// Otro aprendiz no ve el artículo/set.
		const other = await makeUser();
		expect((await getReadingP8Page(other, 'read-03'))?.article).toBeNull();
		expect(await getReadingP8Page(id, 'read-01')).toBeNull();
		const ledger = await pool.query('select purpose, prompt_version from ai.usage_ledger where learner_id=$1', [id]);
		expect(ledger.rows[0]).toMatchObject({ purpose: 'reading_p8' });
		expect(JSON.stringify(ledger.rows)).not.toContain('example.test');
	});
});

describe('H-808 · responder/Attempts/captura/H-608', () => {
	it('corrige con evidencia, Attempt RUE8, idempotente; capture reading_p8; export/erase', async () => {
		const id = await makeUser();
		await grantConsent(id);
		const { set } = await generateReadingP8(id, articleInput());
		const question = set.questions[0];
		if (!question) throw new Error('question');
		const attemptId = randomUUID();
		const wrongSection = question.answerSection === 'A' ? 'B' : 'A';
		const feedback = await answerReadingP8(id, 'read-03', { questionIndex: 1, chosenSection: wrongSection, attemptId });
		expect(feedback.verdict).toBe('incorrect');
		expect(feedback.correctSection).toBe(question.answerSection);
		expect(feedback.evidence.quote).toBe(question.evidence.quote);
		const again = await answerReadingP8(id, 'read-03', { questionIndex: 1, chosenSection: question.answerSection, attemptId: randomUUID() });
		expect(again.verdict).toBe('incorrect');
		const attempts = await pool.query<{ activity_type: string; exam_part: string; subskill_codes: string[]; result: unknown }>(`select activity_type, exam_part, subskill_codes, result from learner.attempts where learner_id=$1`, [id]);
		expect(attempts.rowCount).toBe(1);
		expect(attempts.rows[0]).toMatchObject({ activity_type: 'reading_p8', exam_part: 'RUE8' });
		expect(attempts.rows[0]?.subskill_codes).toEqual(['RUE8.DETAIL']);
		const answer = await pool.query('select verdict, evidence_section, evidence_quote from learner.reading_p8_answers where set_id=$1', [set.id]);
		expect(answer.rows[0]).toMatchObject({ verdict: 'incorrect', evidence_section: question.answerSection, evidence_quote: question.evidence.quote });

		// Captura de artículo (sin significado; skip/user honesto) reutilizando H-302.
		const capture = await getContent().captures.createReaderCapture(id, {
			captureId: randomUUID(),
			articleId: set.article_id,
			channel: 'manual',
			selection: 'alpha0',
			sentence: 'alpha0 alpha1.',
			gloss: null,
			senseId: null,
			meaningStatus: 'unverified',
			reviewChoice: 'skip',
			reviewReason: 'user'
		});
		expect(capture.ok).toBe(true);
		if (capture.ok) {
			expect(capture.capture.origin).toBe('reading_p8');
			expect(capture.capture.articleId).toBe(set.article_id);
			expect(capture.capture.gloss).toBeNull();
			expect(capture.capture.senseId).toBeNull();
			expect(capture.capture.learnerItemId).toBeNull();
		}
		const other = await makeUser();
		const foreign = await getContent().captures.createReaderCapture(other, {
			captureId: randomUUID(),
			articleId: set.article_id,
			channel: 'manual',
			selection: 'alpha0',
			sentence: null
		});
		expect(foreign).toMatchObject({ ok: false, error: { code: 'article_not_found' } });

		// H-608: export incluye artículo/set/answers; borrado elimina todo.
		const exported = await exportContentPrivacy(pool, id);
		expect(exported.practice_articles).toHaveLength(1);
		expect(exported.captures).toHaveLength(1);
		const exportedSets = await exportReadingP8ForLearner(pool, id);
		expect(exportedSets.sets).toHaveLength(1);
		expect(exportedSets.answers).toHaveLength(1);
		const erasedContent = await eraseContentPrivacy(pool, id);
		expect(erasedContent.practice_articles).toBe(1);
		expect(erasedContent.captures).toBe(1);
		// practice_articles → sets/answers por FK cascade; el helper de H-608 queda idempotente.
		const erasedSets = await eraseReadingP8ForLearner(pool, id);
		expect(erasedSets.reading_p8_sets).toBe(0);
		expect(erasedSets.reading_p8_answers).toBe(0);
		expect((await pool.query('select 1 from learner.reading_p8_sets where learner_id=$1', [id])).rowCount).toBe(0);
		expect((await pool.query('select 1 from content.practice_articles where learner_id=$1', [id])).rowCount).toBe(0);
	});
	it('article inválido no guarda ni llama; review sin sentido guarda sin ítem', async () => {
		const id = await makeUser();
		await grantConsent(id);
		await expect(generateReadingP8(id, { ...articleInput(), sections: sectionMap(20) })).rejects.toBeInstanceOf(ReadingP8Error);
		expect((await pool.query('select 1 from content.practice_articles where learner_id=$1', [id])).rowCount).toBe(0);
		const saved = await saveReadingP8Article(id, articleInput());
		const capture = await getContent().captures.createReaderCapture(id, {
			captureId: randomUUID(),
			articleId: saved.article.id,
			channel: 'manual',
			selection: 'bravo0',
			sentence: null,
			reviewChoice: 'review',
			reviewReason: 'user'
		});
		expect(capture.ok).toBe(true);
		if (capture.ok) {
			expect(capture.capture.learnerItemId).toBeNull();
			expect(capture.capture.reviewChoice).toBe('review');
		}
	});
});
