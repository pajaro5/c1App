import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	captureReviewDecision,
	checkStateFromOutcome,
	isSameMeaning,
	isUnverifiedState,
	isVerifiedState,
	reviewFromLegacyTriage,
	shouldSaveCorrectMeaning
} from '$lib/client/reader-meaning';

describe("reader-meaning · decisión Review/Don't review (55)", () => {
	it('mapea el triage legacy a la decisión nueva', () => {
		expect(reviewFromLegacyTriage('high_value')).toEqual({ choice: 'review', reason: 'looked_up' });
		expect(reviewFromLegacyTriage('book_only')).toEqual({ choice: 'skip', reason: 'book_specific' });
		expect(reviewFromLegacyTriage('low_frequency')).toEqual({ choice: 'skip', reason: 'rare_word' });
		expect(reviewFromLegacyTriage(null)).toEqual({ choice: 'review', reason: 'looked_up' });
	});

	it('los campos nuevos mandan sobre el legacy', () => {
		expect(
			captureReviewDecision({
				triageFinal: 'book_only',
				reviewChoice: 'review',
				reviewReason: 'user'
			})
		).toEqual({ choice: 'review', reason: 'user' });
		expect(captureReviewDecision({ triageFinal: 'high_value', reviewChoice: 'skip' })).toEqual({
			choice: 'skip',
			reason: 'looked_up'
		});
		expect(captureReviewDecision({})).toEqual({ choice: 'review', reason: 'looked_up' });
	});
});

describe('reader-meaning · máquina de check y guardado (51)', () => {
	it('mapea outcomes del contrato a estados de UI', () => {
		expect(checkStateFromOutcome('fit')).toBe('fit');
		expect(checkStateFromOutcome('not_fit')).toBe('not_fit');
		expect(checkStateFromOutcome('not_fit_final')).toBe('not_fit_final');
		expect(checkStateFromOutcome('not_authorized')).toBe('not_authorized');
		expect(checkStateFromOutcome('unavailable')).toBe('unavailable');
		expect(checkStateFromOutcome('otro')).toBe('error');
	});

	it('solo fit / not_fit_final permiten guardar como verificado', () => {
		expect(isVerifiedState('fit')).toBe(true);
		expect(isVerifiedState('not_fit_final')).toBe(true);
		expect(isVerifiedState('not_fit')).toBe(false);
		expect(isVerifiedState('idle')).toBe(false);
		expect(shouldSaveCorrectMeaning('not_fit_final')).toBe(true);
		expect(shouldSaveCorrectMeaning('fit')).toBe(false);
	});

	it('sin IA/red/fallo se puede guardar como no verificado', () => {
		expect(isUnverifiedState('idle')).toBe(true);
		expect(isUnverifiedState('not_authorized')).toBe(true);
		expect(isUnverifiedState('unavailable')).toBe(true);
		expect(isUnverifiedState('error')).toBe(true);
		expect(isUnverifiedState('not_fit')).toBe(false);
		expect(isUnverifiedState('fit')).toBe(false);
	});

	it('compara significados por sentido y, si no hay, por glosa', () => {
		expect(isSameMeaning({ senseId: 's1', gloss: 'go up' }, { senseId: 's1', gloss: 'other' })).toBe(
			true
		);
		expect(isSameMeaning({ senseId: 's1', gloss: 'go up' }, { senseId: 's2', gloss: 'go up' })).toBe(
			false
		);
		expect(isSameMeaning({ senseId: null, gloss: 'go up' }, { senseId: null, gloss: 'go up' })).toBe(
			true
		);
	});
});

describe('reader-copy · 51/55', () => {
	const en = JSON.parse(readFileSync('src/lib/i18n/en.json', 'utf8')) as {
		reader: Record<string, string>;
	};
	it('tiene el copy nuevo de significado y decisión', () => {
		for (const key of [
			'chooseMeaning',
			'checkMeaning',
			'correct',
			'notQuite',
			'saveWithoutChecking',
			'unverifiedStatus',
			'changeMeaning',
			'changeWarning',
			'keepCurrentMeaning',
			'report',
			'reported',
			'review',
			'dontReview',
			'reviewLookedUp',
			'reviewBookSpecific',
			'reviewRare',
			'phraseText',
			'phraseSave',
			'phraseKeep',
			'credits',
			'lastRead',
			'partsContinue',
			'partsNext'
		]) {
			expect(en.reader[key], key).toBeTruthy();
		}
		expect(en.reader.changeWarning).toBe("We'll start this meaning's review again.");
		expect(en.reader.saveWithoutChecking).toBe('Save without checking');
	});
});
