/**
 * Helpers de integración de planning (H-108). Usa SOLO `TEST_DATABASE_URL` y
 * el advisory lock `c1app-r1-integration` (compartido con los tests R1 de qa)
 * para no pisarse con content/assessment. Limpia solo las tablas de planning
 * y sus usuarios de prueba `pltest-%@example.test`; no trunca identity ni
 * content.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as planningSchema from '../../../src/lib/server/modules/planning/infrastructure/schema';
import { createPlanningFor } from '../../../src/lib/server/modules/planning/infrastructure/composition';
import type { PlanningService } from '../../../src/lib/server/modules/planning/application/service';
import type {
	PlanningAssessmentGateway,
	PlanningEncounterCard,
	PlanningEstimateRecord,
	PlanningLearnerGateway,
	PlanningLearnerItem,
	PlanningPhaveSense,
	PlanningPlacementInfo,
	PlanningProfileRecord,
	PlanningReviewLogEntry
} from '../../../src/lib/server/ports/planning';
import type { Skill } from '../../../src/lib/server/modules/planning/domain/plan';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
	throw new Error(
		'TEST_DATABASE_URL es obligatorio para los tests de integración de planning. ' +
			'Usa `pnpm db:test:setup` y ejecuta con TEST_DATABASE_URL=postgres://c1:c1@localhost:5433/c1_test.'
	);
}

export const pool = new pg.Pool({ connectionString: testUrl });
export const db = drizzle(pool, { schema: planningSchema });

let lockClient: pg.Client | null = null;

export async function acquireTestLock(): Promise<void> {
	if (lockClient) return;
	lockClient = new pg.Client({ connectionString: testUrl });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
}

export async function releaseTestLock(): Promise<void> {
	if (!lockClient) return;
	const client = lockClient;
	lockClient = null;
	try {
		await client.query("select pg_advisory_unlock(hashtext('c1app-r1-integration')::bigint)");
	} finally {
		await client.end();
	}
}

export async function closeAll(): Promise<void> {
	await releaseTestLock();
	await pool.end();
}

/** Deja planning vacío y borra los usuarios de prueba de planning. */
export async function resetPlanningTables(): Promise<void> {
	await pool.query(
		'TRUNCATE TABLE planning.practice_sessions, planning.slot_completions, planning.plan_adjustments, planning.plan_snapshots RESTART IDENTITY CASCADE'
	);
	await pool.query("DELETE FROM identity.users WHERE email LIKE 'pltest-%@example.test'");
}

export const NOW = new Date('2026-12-23T15:00:00.000Z'); // 2026-12-23 10:00 en Bogotá (miércoles)
export const WEEK0 = '2026-12-21';
export const WEEK1 = '2026-12-28';

export async function createLearnerUser(displayName = 'Plan Learner'): Promise<{
	learnerId: string;
	actor: Actor;
}> {
	const learnerId = randomUUID();
	const email = `pltest-${learnerId.slice(0, 8)}@example.test`;
	await pool.query(
		`insert into identity.users (id, email, display_name, status, created_at)
		 values ($1, $2, $3, 'active', now())`,
		[learnerId, email, displayName]
	);
	return {
		learnerId,
		actor: {
			userId: learnerId,
			role: 'learner',
			capabilities: [],
			email,
			displayName
		}
	};
}

/** Estimaciones tipo Ejemplo 1 de plan.md §8 (R/UoE de etapa 1; L/W/S prior). */
export function exampleEstimates(): Record<Skill, PlanningEstimateRecord> {
	return {
		reading: { mean: 185, lo: 178, hi: 192, provisional: true, source: 'placement' },
		use_of_english: { mean: 182, lo: 176, hi: 188, provisional: true, source: 'placement' },
		writing: { mean: 180, lo: 165, hi: 195, provisional: true, source: 'self_assessment' },
		listening: { mean: 188, lo: 173, hi: 203, provisional: true, source: 'self_assessment' },
		speaking: { mean: 186, lo: 171, hi: 201, provisional: true, source: 'self_assessment' }
	};
}

export function examplePlacement(): PlanningPlacementInfo {
	return {
		vocabulary: { range: { lo: 3000, hi: 4200 }, reliable: true },
		phaveBand: 2
	};
}

export function exampleProfile(overrides: Partial<PlanningProfileRecord> = {}): PlanningProfileRecord {
	return {
		sessionTargetMinutes: 18,
		sessionsPerWeek: 6,
		sessionDays: [1, 2, 3, 4, 5, 6],
		timezone: 'America/Bogota',
		examDate: null,
		horizonMonths: 12,
		newItemsPerDay: 10,
		corePacePerDay: 4,
		...overrides
	};
}

export interface HarnessState {
	blockOneComplete: boolean;
	estimates: Record<Skill, PlanningEstimateRecord> | null;
	placement: PlanningPlacementInfo | null;
	profile: PlanningProfileRecord;
	estimateReads: number;
	placementReads: number;
	blockReads: number;
	/** H-202: estado del aprendiz simulado (ítems, pendientes, catálogo PHaVE, logs). */
	learnerItems: PlanningLearnerItem[];
	pendingEvaluationItemIds: string[];
	phaveCatalog: PlanningPhaveSense[];
	reviewLogs: PlanningReviewLogEntry[];
	/** H-207: fichas C-08 simuladas (si se pasan, los encuentros están disponibles). */
	encounterCards: PlanningEncounterCard[];
	encountersEnabled: boolean;
	/** H-207 / RN-01: ids con intento `first_encounter` completado hoy. */
	firstEncounterItemIds: string[];
	/** H-207: auditoría registrada por `reportFirstEncounter` (fake de identity). */
	auditEvents: Array<{
		actorId: string;
		learnerId: string;
		senseId: string;
		cardId: string | null;
	}>;
}

export interface Harness {
	service: PlanningService;
	state: HarnessState;
	assessment: PlanningAssessmentGateway;
	learner: PlanningLearnerGateway;
}

export function createHarness(options: {
	now?: Date;
	blockOneComplete?: boolean;
	estimates?: Record<Skill, PlanningEstimateRecord> | null;
	placement?: PlanningPlacementInfo | null;
	profile?: Partial<PlanningProfileRecord>;
	learnerItems?: PlanningLearnerItem[];
	pendingEvaluationItemIds?: string[];
	phaveCatalog?: PlanningPhaveSense[];
	reviewLogs?: PlanningReviewLogEntry[];
	encounterCards?: PlanningEncounterCard[];
	firstEncounterItemIds?: string[];
} = {}): Harness {
	const state: HarnessState = {
		blockOneComplete: options.blockOneComplete ?? true,
		estimates: options.estimates === undefined ? exampleEstimates() : options.estimates,
		placement: options.placement === undefined ? examplePlacement() : options.placement,
		profile: exampleProfile(options.profile),
		estimateReads: 0,
		placementReads: 0,
		blockReads: 0,
		learnerItems: [...(options.learnerItems ?? [])],
		pendingEvaluationItemIds: [...(options.pendingEvaluationItemIds ?? [])],
		phaveCatalog: [...(options.phaveCatalog ?? [])],
		reviewLogs: [...(options.reviewLogs ?? [])],
		encounterCards: (options.encounterCards ?? []).map((card) => ({
			...card,
			nowYou: { ...card.nowYou, acceptedLemmas: [...card.nowYou.acceptedLemmas] }
		})),
		encountersEnabled: options.encounterCards !== undefined,
		firstEncounterItemIds: [...(options.firstEncounterItemIds ?? [])],
		auditEvents: []
	};
	const assessment: PlanningAssessmentGateway = {
		async getEstimates() {
			state.estimateReads += 1;
			return state.estimates;
		},
		async getPlacementInfo() {
			state.placementReads += 1;
			return state.placement;
		},
		async getBlockStatus() {
			state.blockReads += 1;
			return {
				blockOneComplete: state.blockOneComplete,
				nextStep: state.blockOneComplete ? 'result' : 'stage1'
			};
		}
	};
	const learner: PlanningLearnerGateway = {
		async getProfile() {
			return state.profile;
		},
		async listLearnerItems() {
			return state.learnerItems;
		},
		async listPendingEvaluationItemIds() {
			return state.pendingEvaluationItemIds;
		},
		async seedCapturedItem(_learnerId, input) {
			const existing = state.learnerItems.find(
				(item) => item.senseId === input.senseId && item.origin === input.origin
			);
			if (existing) return { id: existing.id, created: false };
			const id = randomUUID();
			state.learnerItems.push({
				id,
				senseId: input.senseId,
				structureId: null,
				masteryState: 'captured',
				receptiveFsrs: null,
				productiveFsrs: null,
				advanceDays: [],
				origin: input.origin,
				createdAt: (options.now ?? NOW).toISOString()
			});
			return { id, created: true };
		},
		async listReviewLogs(_learnerId, filter) {
			return state.reviewLogs.filter((log) => {
				const at = new Date(log.reviewedAt).getTime();
				return at >= filter.from.getTime() && at <= filter.to.getTime();
			});
		},
		async listFirstEncounterItemIds() {
			return [...state.firstEncounterItemIds];
		},
		// H-311 (stubs de la ronda rápida para tests de H-202/H-204/H-207)
		async listQuickRoundItemIds() {
			return [];
		},
		async recordQuickRound() {
			return { attemptId: 'stub', duplicate: false };
		},
		// H-305 (stubs para tests H-202/H-204/H-207; H-305 tiene sus propios helpers)
		async listChapterFinishes() {
			return [];
		},
		async finishChapter() {
			return { alreadyFinished: false, frames: [], noticedItemIds: [] };
		},
		async seedNoticedC07() {
			return { createdItemIds: [] };
		},
		async listBookContextItemIds() {
			return [];
		},
		// H-304 stubs (los tests con capturas usan el learner real)
		async listPendingFirstEncounterItemIds() {
			return [];
		},
		async recordFirstEncounter() {
			return {
				duplicate: false,
				pendingTomorrow: false,
				pendingFor: null,
				item: { id: '00000000-0000-4000-8000-000000000000', masteryState: 'noticed' }
			};
		},
		async promotePendingFirstEncounters() {
			return { promoted: 0 };
		}
	};
	const service = createPlanningFor(db, {
		assessment,
		learner,
		...(state.phaveCatalog.length > 0 || state.encountersEnabled
			? {
					phave: {
						async loadCatalog() {
							const cards = new Map(state.encounterCards.map((card) => [card.senseId, card]));
							return state.phaveCatalog.map((sense) => {
								const card = cards.get(sense.senseId);
								return {
									...sense,
									encounterStatus: card ? card.status : (sense.encounterStatus ?? null),
									cardId: card?.cardId ?? sense.cardId ?? null,
									hasEncounterCard: state.encountersEnabled ? Boolean(card) : undefined
								};
							});
						},
						async encountersAvailable() {
							return state.encountersEnabled;
						},
						async getEncounterCard(senseId) {
							return state.encounterCards.find((card) => card.senseId === senseId) ?? null;
						},
						async reportEncounter(senseId) {
							const card = state.encounterCards.find((candidate) => candidate.senseId === senseId);
							if (!card) return { status: 'not_found' as const };
							card.status = 'reported';
							return { status: 'reported' as const };
						}
					}
				}
			: {}),
		audit: {
			async recordEncounterReported(input) {
				state.auditEvents.push({ ...input });
			}
		},
		clock: { now: () => options.now ?? NOW },
		ids: { next: () => randomUUID() }
	});
	return { service, state, assessment, learner };
}

/** Inserta un ajuste (capa 2) directamente en `planning.plan_adjustments`. */
export async function insertAdjustment(
	learnerId: string,
	overrides: {
		kind?: string;
		skill?: string | null;
		params?: Record<string, unknown>;
		reason?: string;
		validFrom?: string;
		validTo?: string | null;
		status?: string;
		authorKind?: string;
	} = {}
): Promise<string> {
	const id = randomUUID();
	await pool.query(
		`insert into planning.plan_adjustments
			(id, learner_id, author_kind, kind, skill, params, reason, valid_from, valid_to, status)
		 values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
		[
			id,
			learnerId,
			overrides.authorKind ?? 'ai_tutor',
			overrides.kind ?? 'weight',
			overrides.skill ?? 'listening',
			JSON.stringify(overrides.params ?? { weightPercent: 30 }),
			overrides.reason ?? 'Tutor asks for more Listening this fortnight',
			overrides.validFrom ?? WEEK0,
			overrides.validTo === undefined ? '2027-01-04' : overrides.validTo,
			overrides.status ?? 'active'
		]
	);
	return id;
}

export async function countRows(sqlText: string, params: unknown[] = []): Promise<number> {
	const result = await pool.query<{ n: string }>(sqlText, params);
	return Number(result.rows[0]?.n ?? 0);
}

export { sql };
