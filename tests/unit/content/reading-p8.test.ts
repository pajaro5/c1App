/** H-808 · dominio/prompt reading-p8-v1 (sin BD/red; sin artículos reales). */
import { describe, expect, it } from 'vitest';
import {
	buildReadingP8Prompt,
	countWords,
	fakeReadingP8Output,
	normalizeEvidenceText,
	validateReadingP8ArticleInput,
	validateReadingP8Output,
	type ReadingP8Section
} from '../../../src/lib/server/modules/content/domain/reading-p8';
import {
	validateReadingP8Content,
	validateReadingP8Prompt
} from '../../../src/lib/server/modules/content/infrastructure/reading-p8-content';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listReadingP8TaskIds, isReadingP8Task } from '../../../src/lib/server/reading-p8';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sections = (w = 120): ReadingP8Section[] => [
	{ key: 'A', text: Array.from({ length: w }, (_, i) => `alpha${i}`).join(' ') + '.' },
	{ key: 'B', text: Array.from({ length: w }, (_, i) => `bravo${i}`).join(' ') + '.' },
	{ key: 'C', text: Array.from({ length: w }, (_, i) => `charlie${i}`).join(' ') + '.' },
	{ key: 'D', text: Array.from({ length: w }, (_, i) => `delta${i}`).join(' ') + '.' }
];
const sectionMap = (list: ReadingP8Section[]) => Object.fromEntries(list.map((s) => [s.key, s.text]));
const input = (over: Record<string, unknown> = {}) => ({ title: 'A synthetic article', sourceUrl: 'https://example.test/x', sections: sectionMap(sections()), ...over });

describe('H-808 · artículo', () => {
	it('valida 400–1200 palabras, 4 secciones no vacías, título/URL', () => {
		expect(validateReadingP8ArticleInput(input())).toMatchObject({ ok: true, wordCount: 480 });
		expect(validateReadingP8ArticleInput(input({ sections: sectionMap(sections(99)) }))).toEqual({ ok: false, error: 'too_short' });
		expect(validateReadingP8ArticleInput(input({ sections: sectionMap(sections(301)) }))).toEqual({ ok: false, error: 'too_long' });
		const missing = sectionMap(sections(120));
		missing.C = '   ';
		expect(validateReadingP8ArticleInput(input({ sections: missing }))).toEqual({ ok: false, error: 'missing_section' });
		expect(validateReadingP8ArticleInput(input({ title: '' }))).toEqual({ ok: false, error: 'invalid_title' });
		expect(validateReadingP8ArticleInput(input({ sourceUrl: 'x'.repeat(501) }))).toEqual({ ok: false, error: 'invalid_url' });
		expect(countWords('  one   two\nthree ')).toBe(3);
	});
	it('fingerprintSource excluye la URL', () => {
		const a = validateReadingP8ArticleInput(input({ sourceUrl: 'https://a.test' }));
		const b = validateReadingP8ArticleInput(input({ sourceUrl: 'https://b.test' }));
		expect(a.ok && b.ok && a.fingerprintSource === b.fingerprintSource).toBe(true);
	});
});

describe('H-808 · 10 preguntas/evidencia literal', () => {
	it('acepta 10 válidas con todas las secciones; normaliza espacios/mayúsculas', () => {
		const out = fakeReadingP8Output({ title: 'T', sections: sections() });
		expect(validateReadingP8Output(out, sections()).ok).toBe(true);
		expect(normalizeEvidenceText('  Alpha0   ALPHA1. ')).toBe('alpha0 alpha1.');
	});
	it('rechaza <10, >10, sección inválida, sección sin usar, evidencia no literal, evidencia de otra sección, duplicadas y campos extra', () => {
		const base = fakeReadingP8Output({ title: 'T', sections: sections() });
		expect(validateReadingP8Output({ questions: base.questions.slice(0, 9) }, sections()).ok).toBe(false);
		expect(validateReadingP8Output({ questions: [...base.questions, base.questions[0]] }, sections()).ok).toBe(false);
		const bad = base.questions.map((q) => ({ ...q }));
		bad[0].evidence.quote = 'not in the article at all';
		expect(validateReadingP8Output({ questions: bad }, sections()).ok).toBe(false);
		const wrongSection = base.questions.map((q) => ({ ...q }));
		wrongSection[0].evidence = { section: 'B', quote: wrongSection[0].evidence.quote };
		expect(validateReadingP8Output({ questions: wrongSection }, sections()).ok).toBe(false);
		const onlyA = base.questions.map((q) => ({ ...q, answerSection: 'A', evidence: { ...q.evidence, section: 'A', quote: 'alpha0' } }));
		expect(validateReadingP8Output({ questions: onlyA }, sections()).ok).toBe(false);
		const dup = base.questions.map((q, i) => (i === 1 ? { ...q, prompt: base.questions[0].prompt } : q));
		expect(validateReadingP8Output({ questions: dup }, sections()).ok).toBe(false);
		expect(validateReadingP8Output({ questions: base.questions, extra: 1 }, sections()).ok).toBe(false);
	});
});

describe('H-808 · prompt/fake/Today', () => {
	it('prompt valida y no admite URL; fake usa las 4 secciones', () => {
		const raw = fs.readFileSync(path.join(ROOT, 'content/prompts/reading-p8-v1.md'), 'utf8');
		const validated = validateReadingP8Prompt(raw, 'reading-p8-v1.md');
		expect(validated.errors).toEqual([]);
		expect(validated.prompt?.promptVersion).toMatch(/^reading-p8@v1\+[0-9a-f]{8}$/);
		expect(validateReadingP8Content({ contentDir: path.join(ROOT, 'content') }).filesChecked).toHaveLength(1);
		const rendered = buildReadingP8Prompt(validated.prompt!.template, { title: 'T', sections: sections() });
		expect(rendered).toContain('<title>T</title>');
		expect(rendered).not.toContain('https://example.test');
		const fake = fakeReadingP8Output({ title: 'T', sections: sections() });
		expect(fake.questions).toHaveLength(10);
		expect(new Set(fake.questions.map((q) => q.answerSection))).toEqual(new Set(['A', 'B', 'C', 'D']));
	});
	it('Today solo read-03', () => {
		expect(listReadingP8TaskIds()).toEqual(['read-03']);
		expect(isReadingP8Task('read-03')).toBe(true);
		expect(isReadingP8Task('read-01')).toBe(false);
	});
});
