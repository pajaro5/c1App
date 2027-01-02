/**
 * H-811 · unit de dominio de la Libreta (sin BD): normalización, dedupe por
 * `sha256(skill|group_key)`, límites, href interno, mapeo Writing/Reading y
 * contrato de fuentes ausentes (no se inventan).
 */
import { describe, expect, it } from 'vitest';
import {
	NOTEBOOK_LIMITS,
	clipText,
	normalizeRecommendation,
	notebookDedupeKey,
	errorNotebookEntries,
	readingNotebookEntries,
	safeInternalHref,
	speakingNotebookEntries,
	writingNotebookEntries
} from '../../../src/lib/server/notebook';

describe('H-811 · dedupe/normalización/límites', () => {
	it('normaliza espacios, minúsculas y puntuación final solo para agrupar', () => {
		expect(normalizeRecommendation('  Add   a  reason.  ')).toBe('add a reason');
		expect(normalizeRecommendation('Add a reason!')).toBe('add a reason');
		expect(normalizeRecommendation('Add a reason?')).toBe('add a reason');
		expect(normalizeRecommendation('Add a reason')).toBe('add a reason');
		expect(normalizeRecommendation('Add a reason;')).toBe('add a reason');
	});
	it('dedupe_key = sha256(skill|group_key), misma skill y clave → misma entrada', () => {
		const a = notebookDedupeKey('writing', 'add a reason');
		const b = notebookDedupeKey('writing', 'add a reason');
		const c = notebookDedupeKey('reading', 'add a reason');
		expect(a).toMatch(/^[0-9a-f]{64}$/);
		expect(a).toBe(b);
		expect(a).not.toBe(c);
	});
	it('clipText respeta los máximos de la spec y colapsa espacios', () => {
		expect(clipText('  a   b  ', 10)).toBe('a b');
		expect(clipText('x'.repeat(600), NOTEBOOK_LIMITS.recommendation)).toHaveLength(500);
		expect(clipText('x'.repeat(400), NOTEBOOK_LIMITS.youTextSpeaking)).toHaveLength(200);
		expect(clipText('x'.repeat(400), NOTEBOOK_LIMITS.youText)).toHaveLength(300);
		expect(clipText(null, 10)).toBe('');
	});
	it('source_href solo admite rutas internas /app/ (nunca URLs externas o ..)', () => {
		expect(safeInternalHref('/app/read')).toBe('/app/read');
		expect(safeInternalHref('/app/result/abc')).toBe('/app/result/abc');
		expect(safeInternalHref('https://example.test/x')).toBeNull();
		expect(safeInternalHref('//example.test/x')).toBeNull();
		expect(safeInternalHref('/app/../account')).toBeNull();
		expect(safeInternalHref('/account')).toBeNull();
	});
});

describe('H-811 · mapeo Writing (H-411/H-503)', () => {
	const base = {
		id: 'eval-1',
		learner_id: 'learner-1',
		kind: 'writing',
		task_ref: 'WEEKLY',
		status: 'completed',
		output: {
			improvements: [
				{ quote: 'I think it is very good', suggestion: 'Add a reason for your claim.', criterion: 'organisation' },
				{ quote: 'I think it is very good', suggestion: 'Add a reason for your claim.', criterion: 'language' }
			]
		},
		low_confidence: true,
		completed_at: new Date('2027-01-01T10:00:00Z'),
		created_at: new Date('2027-01-01T09:00:00Z')
	};
	it('una ocurrencia por improvement; misma recomendación normalizada → mismo dedupe (se agrupa)', () => {
		const entries = writingNotebookEntries(base);
		expect(entries).toHaveLength(2);
		expect(entries[0]).toMatchObject({
			skill: 'writing',
			sourceKind: 'writing_evaluation',
			sourceRef: 'eval-1:0',
			sourceHref: '/app/writing/creative',
			youKind: 'wrote',
			youText: 'I think it is very good',
			recommendation: 'Add a reason for your claim.',
			lowConfidence: true,
			reviewKind: null
		});
		// §2: el dedupe de Writing incluye criterion; dos criterios con la misma
		// sugerencia no se agrupan.
		expect(entries[0]!.groupKey).toContain('writing:organisation:');
		expect(entries[1]!.groupKey).toContain('writing:language:');
		expect(entries[0]!.groupKey).not.toBe(entries[1]!.groupKey);
	});
	it('label/href por origen: placement Starting point → placement/result; weekly Weekly writing → creative; práctica Practice writing → result/{id}', () => {
		const initial = writingNotebookEntries({ ...base, id: 'eval-pw', task_ref: 'PW-1', origin: 'placement' });
		expect(initial[0]!.sourceLabel).toBe('Starting point');
		expect(initial[0]!.sourceHref).toBe('/app/placement/result');
		expect(writingNotebookEntries(base)[0]!.sourceLabel).toBe('Weekly writing');
		expect(writingNotebookEntries(base)[0]!.sourceHref).toBe('/app/writing/creative');
		const practice = writingNotebookEntries({ ...base, id: 'eval-practice', task_ref: 'PW-1', origin: 'practice' });
		expect(practice[0]!.sourceLabel).toBe('Practice writing');
		expect(practice[0]!.sourceHref).toBe('/app/result/eval-practice');
		expect(writingNotebookEntries({ ...base, output: {} })).toEqual([]);
		expect(writingNotebookEntries({ ...base, output: null })).toEqual([]);
	});
	it('descarta suggestions vacías y recorta a límites', () => {
		const entries = writingNotebookEntries({
			...base,
			output: { improvements: [{ quote: 'x'.repeat(500), suggestion: 'y'.repeat(700) }, { quote: 'q', suggestion: '   ' }] }
		});
		expect(entries).toHaveLength(1);
		expect(entries[0]!.recommendation).toHaveLength(500);
		expect(entries[0]!.youText).toHaveLength(300);
	});
});

describe('H-811 · mapeo Reading (captura verificada)', () => {
	const capture = {
		id: 'cap-1',
		learner_id: 'learner-1',
		gloss: 'a careful choice of words',
		sense_id: 'sense-1',
		lemma: 'word',
		selection: 'word',
		meaning_status: 'verified',
		meaning_checked_at: new Date('2027-01-01T12:00:00Z'),
		review_choice: null,
		created_at: new Date('2027-01-01T11:00:00Z')
	};
	it('verified + glosa → review_kind=meaning, review_ref=captura, You chose y group_key meaning:<senseId>', () => {
		const entries = readingNotebookEntries(capture);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			skill: 'reading',
			sourceKind: 'reading_meaning',
			sourceRef: 'cap-1',
			sourceHref: '/app/read',
			youKind: 'chose',
			youText: 'word',
			reviewKind: 'meaning',
			reviewRef: 'cap-1',
			groupKey: 'meaning:sense-1'
		});
		expect(entries[0]!.occurredAt).toEqual(capture.meaning_checked_at);
	});
	it('unverified, sin glosa o pending no se guardan', () => {
		expect(readingNotebookEntries({ ...capture, meaning_status: 'unverified' })).toEqual([]);
		expect(readingNotebookEntries({ ...capture, gloss: null })).toEqual([]);
		expect(readingNotebookEntries({ ...capture, gloss: '   ' })).toEqual([]);
	});
});


describe('H-811 · post-merge · errores (H-809/48) y Speaking (H-807/44)', () => {
	const baseError = {
		id: 'err-1',
		source: 'uoe_practice' as const,
		sourceRef: { part: 2 },
		type: 'word_form' as const,
		original: 'I have went',
		correction: 'I have gone',
		pattern: 'Present perfect: have + past participle',
		alternatives: [],
		correctionSource: 'practice_key' as const,
		status: 'proposed' as const,
		dedupeKey: 'dedupe-abc',
		context: null,
		createdAt: '2027-01-02T10:00:00.000Z',
		confirmedAt: null,
		reportedAt: null,
		reviewItemId: null,
		aiPromptVersion: null,
		aiModel: null
	};
	it('UoE propuesto → review_kind=error, review_ref=id, group_key=error_review:<dedupeKey>, You wrote=original, correction+pattern', () => {
		const entries = errorNotebookEntries(baseError);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			skill: 'use_of_english',
			sourceKind: 'uoe_error',
			sourceRef: 'err-1',
			sourceHref: '/app/practice/uoe/2',
			youKind: 'wrote',
			youText: 'I have went',
			groupKey: 'error_review:dedupe-abc',
			reviewKind: 'error',
			reviewRef: 'err-1'
		});
		expect(entries[0]!.recommendation).toContain('I have gone');
		expect(entries[0]!.recommendation).toContain('Present perfect');
	});
	it('Writing confirmado usa skill writing/sourceKind error_review; descartado/reportado no se proyectan', () => {
		const confirmed = { ...baseError, source: 'writing' as const, status: 'confirmed' as const, confirmedAt: '2027-01-02T11:00:00.000Z' };
		const e = errorNotebookEntries(confirmed)[0]!;
		expect(e.skill).toBe('writing');
		expect(e.sourceKind).toBe('error_review');
		expect(e.sourceHref).toBe('/app/practice/errors');
		expect(e.occurredAt).toEqual(new Date('2027-01-02T11:00:00.000Z'));
		expect(errorNotebookEntries({ ...baseError, status: 'discarded' })).toEqual([]);
		expect(errorNotebookEntries({ ...baseError, status: 'reported' })).toEqual([]);
	});
	it('Speaking: una entrada por nextStep; strengths no se guarda; You said ≤200; review_kind=null', () => {
		const entries = speakingNotebookEntries({
			id: 'sp-1',
			learner_id: 'learner-1',
			transcript: 'word '.repeat(120),
			created_at: new Date('2027-01-02T12:00:00.000Z'),
			feedback: { strengths: ['clear structure'], nextSteps: ['Use linking phrases.', 'Slow down at key points.'] }
		});
		expect(entries).toHaveLength(2);
		expect(entries[0]).toMatchObject({
			skill: 'speaking',
			sourceKind: 'speaking_practice',
			sourceRef: 'sp-1:0',
			sourceHref: '/app/speaking/speak-01',
			youKind: 'said',
			reviewKind: null,
			reviewRef: null
		});
		expect(entries[0]!.youText!.length).toBeLessThanOrEqual(200);
		expect(entries[1]!.recommendation).toBe('Slow down at key points.');
		expect(JSON.stringify(entries)).not.toContain('clear structure');
		expect(speakingNotebookEntries({ id: 'sp-2', transcript: 'x', feedback: { strengths: ['x'], nextSteps: [] } })).toEqual([]);
		expect(speakingNotebookEntries({ id: 'sp-3', transcript: 'x', feedback: null })).toEqual([]);
	});
});
