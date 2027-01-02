import { describe, expect, it } from 'vitest';
import {
	buildDictoglossPromptInput,
	detectFrame,
	detectPhaveLemma,
	fakeDictoglossOutput,
	pickRecommended,
	validateDictoglossOutput
} from '$lib/shared/dictogloss';
import { redactDictoglossInput, sanitizeEvidence } from '$lib/server/ai-dictogloss';

describe('H-802 · dominio dictogloss', () => {
	it('detecta por lema PHaVE con formas flexivas y límites de palabra', () => {
		expect(detectPhaveLemma('They set up a stall.', 'set up')).toBe(true);
		expect(detectPhaveLemma('She is setting up the tent.', 'set up')).toBe(true);
		expect(detectPhaveLemma('I gave up yesterday.', 'give up')).toBe(true);
		expect(detectPhaveLemma('They setup a stall.', 'set up')).toBe(false);
		expect(detectPhaveLemma('A upsetting story.', 'set up')).toBe(false);
	});
	it('detecta marcos C-07 con regex y no inventa si falta', () => {
		expect(detectFrame('While I agree, I still have doubts.', 'while\\s+[^.]{0,40},')).toBe(true);
		expect(detectFrame('Anything', null)).toBe(false);
		expect(detectFrame('Anything', '[invalid')).toBe(false);
	});
	it('valida salida: IDs exactos, sin extras, status y evidence ≤200', () => {
		expect(validateDictoglossOutput({ targets: [{ targetId: 'a', status: 'missing' }] }, ['a']).ok).toBe(true);
		expect(validateDictoglossOutput({ targets: [] }, ['a']).ok).toBe(false);
		expect(validateDictoglossOutput({ targets: [{ targetId: 'a', status: 'used' }] }, ['a']).ok).toBe(false);
		expect(validateDictoglossOutput({ targets: [{ targetId: 'a', status: 'missing' }, { targetId: 'a', status: 'missing' }] }, ['a']).ok).toBe(false);
		expect(validateDictoglossOutput({ targets: [{ targetId: 'a', status: 'missing', extra: 1 }] }, ['a']).ok).toBe(false);
		expect(validateDictoglossOutput({ targets: [{ targetId: 'a', status: 'missing', evidence: 'x'.repeat(201) }] }, ['a']).ok).toBe(false);
		expect(validateDictoglossOutput({ targets: [{ targetId: 'b', status: 'missing' }] }, ['a']).ok).toBe(false);
	});
	it('fake: missing/paraphrase por defecto no inventa paráfrasis; error lanza', () => {
		expect(fakeDictoglossOutput(['a', 'b'], 'missing', 'text').targets.every((t) => t.status === 'missing')).toBe(true);
		expect(fakeDictoglossOutput(['a'], 'paraphrase', 'my words').targets[0]?.status).toBe('paraphrased');
		expect(() => fakeDictoglossOutput(['a'], 'error', 'x')).toThrow();
	});
	it('selección recomendada por más coincidencias y desempate por orden', () => {
		expect(pickRecommended([{ id: 'a', matchCount: 1 }, { id: 'b', matchCount: 3 }, { id: 'c', matchCount: 3 }])?.id).toBe('b');
		expect(pickRecommended([{ id: 'a', matchCount: 0 }])?.id).toBe('a');
		expect(pickRecommended([])).toBeNull();
	});
	it('PII: email/teléfono se redactan antes del prompt y en evidence', () => {
		const redacted = redactDictoglossInput({ original: 'Contact me at owner@example.com or +44 20 7946 0958.', reconstruction: 'Write to student@example.com or call 555 123 4567.' });
		const serialized = JSON.stringify(redacted);
		expect(serialized).not.toContain('owner@example.com');
		expect(serialized).not.toContain('student@example.com');
		expect(serialized).not.toContain('555 123 4567');
		const clean = sanitizeEvidence({ targets: [{ targetId: 't1', status: 'paraphrased', evidence: 'mail me at leak@example.com '.repeat(10) }] });
		expect(JSON.stringify(clean)).not.toContain('leak@example.com');
		expect((clean.targets[0]?.evidence ?? '').length).toBeLessThanOrEqual(200);
	});

	it('payload de prompt no incluye notas ni campos ajenos', () => {
		const payload = buildDictoglossPromptInput({ original: 'Original', reconstruction: 'Mine', targets: [{ targetId: 't1', kind: 'sense', label: 'set up', definition: 'establish', example: null }] });
		const s = JSON.stringify(payload);
		expect(s).toContain('targetId');
		expect(s).not.toContain('notes');
		expect(s).not.toContain('email');
	});
});
