/**
 * H-102 · Programación FSRS compartida (srs.md §4.1): FSRS-6 fijado,
 * `fsrs-params-v1`, tarjeta nueva, `good`, serialización JSONB y fuzz.
 */
import { describe, expect, it } from 'vitest';
import {
	FSRS_LIB_VERSION,
	FSRS_MAXIMUM_INTERVAL_DAYS,
	FSRS_MODEL,
	FSRS_PARAMS_VERSION,
	FSRS_REQUEST_RETENTION,
	deserializeCard,
	newFsrsCard,
	reviewFsrsCard,
	serializeCard,
	type StoredFsrsCard
} from '../../../src/lib/shared/fsrs/scheduling';

const NOW = new Date('2026-01-05T13:00:00.000Z');
const NEXT_DAY = new Date('2026-01-06T13:00:00.000Z');

describe('H-102 · FSRS-6 y parámetros fsrs-params-v1', () => {
	it('fija FSRS-6 (ts-fsrs 6.0.1 usaría FSRS-7 por defecto) con los parámetros de srs §4.1', () => {
		expect(FSRS_MODEL).toBe('FSRS-6');
		expect(FSRS_PARAMS_VERSION).toBe('fsrs-params-v1');
		expect(FSRS_LIB_VERSION).toBe('6.0.1');
		expect(FSRS_REQUEST_RETENTION).toBe(0.9);
		expect(FSRS_MAXIMUM_INTERVAL_DAYS).toBe(180);
	});

	it('tarjeta nueva: estado New, vence ahora, sin repasos ni tarjeta revisada', async () => {
		const card = await newFsrsCard(NOW, { enableFuzz: false, cardId: 'item-1:receptive' });
		expect(card).toMatchObject({
			state: 0,
			scheduleStatus: 'new',
			dueAt: NOW.toISOString(),
			lastReviewAt: null,
			reps: 0,
			lapses: 0,
			scheduledDays: 0,
			cardId: 'item-1:receptive'
		});
		expect(card.stability).toBe(0);
		expect(card.difficulty).toBe(0);
	});

	it('good sobre tarjeta nueva: pasa a Review y programa +3 días (fuzz off, FSRS-6)', async () => {
		const fresh = await newFsrsCard(NOW, { enableFuzz: false, cardId: 'item-1:receptive' });
		const reviewed = await reviewFsrsCard(fresh, 'good', NOW, { enableFuzz: false });
		expect(reviewed.state).toBe(2);
		expect(reviewed.scheduleStatus).toBe('review');
		expect(reviewed.reps).toBe(1);
		expect(reviewed.lapses).toBe(0);
		expect(reviewed.dueAt).toBe('2026-01-08T13:00:00.000Z');
		expect(reviewed.lastReviewAt).toBe(NOW.toISOString());
		expect(reviewed.stability).toBeCloseTo(2.3065, 3);
	});

	it('segundo good al día siguiente: +7 días y más estabilidad', async () => {
		const fresh = await newFsrsCard(NOW, { enableFuzz: false, cardId: 'item-1:receptive' });
		const first = await reviewFsrsCard(fresh, 'good', NOW, { enableFuzz: false });
		const second = await reviewFsrsCard(first, 'good', NEXT_DAY, { enableFuzz: false });
		expect(second.state).toBe(2);
		expect(second.reps).toBe(2);
		expect(second.dueAt).toBe('2026-01-13T13:00:00.000Z');
		expect(second.stability).toBeGreaterThan(first.stability);
		expect(second.stability).toBeCloseTo(7.3153, 3);
	});

	it('no muta la tarjeta de entrada al revisar', async () => {
		const fresh = await newFsrsCard(NOW, { enableFuzz: false, cardId: 'item-1:receptive' });
		const snapshot = structuredClone(fresh);
		await reviewFsrsCard(fresh, 'good', NOW, { enableFuzz: false });
		expect(fresh).toEqual(snapshot);
	});

	it('serialización JSONB: fechas ISO y round-trip exacto', async () => {
		const fresh = await newFsrsCard(NOW, { enableFuzz: false, cardId: 'item-1:productive' });
		const stored = serializeCard(deserializeCard(fresh));
		expect(typeof stored.dueAt).toBe('string');
		expect(stored.lastReviewAt).toBeNull();
		const reviewed = await reviewFsrsCard(fresh, 'good', NOW, { enableFuzz: false });
		const storedReviewed = serializeCard(deserializeCard(reviewed));
		expect(storedReviewed).toEqual(reviewed);
		expect(typeof storedReviewed.dueAt).toBe('string');
		expect(typeof storedReviewed.lastReviewAt).toBe('string');
		// El JSONB real (JSON.stringify + parse) se puede volver a programar.
		const fromJson = JSON.parse(JSON.stringify(reviewed)) as StoredFsrsCard;
		const again = await reviewFsrsCard(fromJson, 'good', NEXT_DAY, { enableFuzz: false });
		expect(again.reps).toBe(2);
	});

	it('con fuzz activo (app) el estado y los repasos son los mismos; solo varía el intervalo', async () => {
		const fresh = await newFsrsCard(NOW, { enableFuzz: true, cardId: 'item-1:receptive' });
		const reviewed = await reviewFsrsCard(fresh, 'good', NOW, { enableFuzz: true });
		expect(reviewed.state).toBe(2);
		expect(reviewed.reps).toBe(1);
		expect(reviewed.dueAt > NOW.toISOString()).toBe(true);
	});

	it('los ids de tarjeta son independientes por pista', async () => {
		const receptive = await newFsrsCard(NOW, {
			enableFuzz: false,
			cardId: 'item-9:receptive'
		});
		const productive = await newFsrsCard(NOW, {
			enableFuzz: false,
			cardId: 'item-9:productive'
		});
		expect(receptive.cardId).not.toBe(productive.cardId);
	});
});
