import type { AuditEntry } from '../../../ports/identity';
import { uuidv7 } from './ids';

/** Fila de `public.audit_log` (solo inserción, sin datos personales en claro). */
export function buildAuditRow(entry: AuditEntry) {
	return {
		id: uuidv7(),
		actorId: entry.actorId ?? null,
		action: entry.action,
		subjectType: entry.subjectType ?? null,
		subjectId: entry.subjectId ?? null,
		details: entry.details ?? {},
		at: entry.at ?? new Date()
	};
}
