/**
 * H-207 · auditoría de `Report a problem` de una ficha C-08.
 *
 * `identity.recordEncounterReported` escribe en `public.audit_log` la fila
 * `content.encounter_reported` con solo ids internos (aprendiz, ficha,
 * acepción): sin email, nombre, definiciones, ejemplos ni frases.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	identity,
	insertUser,
	pool,
	resetIdentityTables
} from './helpers';

interface AuditRow {
	actor_id: string | null;
	action: string;
	subject_type: string | null;
	subject_id: string | null;
	details: Record<string, unknown>;
}

async function encounterAuditRows(): Promise<AuditRow[]> {
	const result = await pool.query<AuditRow>(
		`select actor_id, action, subject_type, subject_id, details
		   from public.audit_log
		  where action = 'content.encounter_reported'
		  order by at desc, id desc`
	);
	return result.rows;
}

describe('H-207 · audit content.encounter_reported (identity)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetIdentityTables();
	});
	// Limpia también tras el último test: estos usuarios son `learner` activos y
	// el escaneo de recordatorios (H-208) recorre todos los aprendices activos;
	// dejar `h207-audit2@example.test` hacía fallar la suite completa.
	afterEach(async () => {
		await resetIdentityTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('escribe una fila con ids internos y sin PII/contenido', async () => {
		const actor = await insertUser({
			email: 'h207-audit@example.test',
			displayName: 'Audit Learner'
		});
		const senseId = randomUUID();
		await identity.recordEncounterReported({
			actorId: actor.userId,
			learnerId: actor.userId,
			senseId,
			cardId: 'PHV-001-1'
		});
		const rows = await encounterAuditRows();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toEqual({
			actor_id: actor.userId,
			action: 'content.encounter_reported',
			subject_type: 'content_card',
			subject_id: senseId,
			details: {
				learner_id: actor.userId,
				sense_id: senseId,
				card_id: 'PHV-001-1'
			}
		});
		// Sin PII ni contenido: ni email, ni nombre, ni claves de contenido.
		const serialized = JSON.stringify(rows[0]);
		expect(serialized).not.toContain('@example.test');
		expect(serialized).not.toContain('Audit Learner');
		expect(Object.keys(rows[0]!.details).sort()).toEqual([
			'card_id',
			'learner_id',
			'sense_id'
		]);
	});

	it('sin cardId el subject_id sigue siendo senseId y card_id queda null', async () => {
		const actor = await insertUser({ email: 'h207-audit2@example.test' });
		const senseId = randomUUID();
		await identity.recordEncounterReported({ actorId: actor.userId, learnerId: actor.userId, senseId });
		const rows = await encounterAuditRows();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			subject_type: 'content_card',
			subject_id: senseId,
			details: { learner_id: actor.userId, sense_id: senseId, card_id: null }
		});
	});
});
