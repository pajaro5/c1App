import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateCaptureDraft } from '$lib/client/captures-core';
import { manualErrorKey, manualReviewReason } from '$lib/client/reader-manual';

describe('reader-manual · CU-07a (Type a word)', () => {
	it('valida palabra/frase y frase de ejemplo con las reglas de siempre', () => {
		const ok = validateCaptureDraft({
			chapterId: 'ch-1',
			selection: '  wake up  ',
			sentence: 'I wake up early.',
			channel: 'manual'
		});
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			expect(ok.value.selection).toBe('wake up');
			expect(ok.value.channel).toBe('manual');
			expect(ok.value.sentence).toBe('I wake up early.');
		}

		const empty = validateCaptureDraft({
			chapterId: 'ch-1',
			selection: '   ',
			sentence: '',
			channel: 'manual'
		});
		expect(empty).toEqual({ ok: false, error: 'capture_selection_required' });
		expect(manualErrorKey('capture_selection_required')).toBe('selectionRequired');

		const longWord = validateCaptureDraft({
			chapterId: 'ch-1',
			selection: 'q'.repeat(201),
			sentence: '',
			channel: 'manual'
		});
		expect(longWord).toEqual({ ok: false, error: 'capture_selection_too_long' });
		expect(manualErrorKey('capture_selection_too_long')).toBe('selectionTooLong');

		const longSentence = validateCaptureDraft({
			chapterId: 'ch-1',
			selection: 'reluctant',
			sentence: 'word '.repeat(41),
			channel: 'manual'
		});
		expect(longSentence).toEqual({ ok: false, error: 'capture_sentence_too_long' });
		expect(manualErrorKey('capture_sentence_too_long')).toBe('sentenceTooLong');

		expect(manualErrorKey('capture_chapter_required')).toBe('saveError');
		expect(manualErrorKey('capture_sense_invalid')).toBe('saveError');
	});

	it('la captura manual lleva razón user (no es una búsqueda) y por defecto Review', () => {
		expect(manualReviewReason()).toBe('user');
	});

	it('tiene el copy de captura manual', () => {
		const en = JSON.parse(readFileSync('src/lib/i18n/en.json', 'utf8')) as {
			reader: Record<string, string>;
		};
		for (const key of [
			'manualToggle',
			'manualTitle',
			'manualWordLabel',
			'manualSentenceLabel',
			'manualSentenceHint',
			'manualSentenceCount',
			'manualSubmit',
			'manualCancel',
			'reviewManualReview',
			'reviewManualSkip'
		]) {
			expect(en.reader[key], key).toBeTruthy();
		}
		expect(en.reader.manualToggle).toBe('Type a word');
		expect(en.reader.reviewManualReview).toBe('In your review · you typed this word');
		expect(en.reader.reviewManualSkip).toBe('Not in your review · you typed this word');
	});
});
