/**
 * H-614 · Composition root de aprendibilidad (app root).
 *
 * - `getLearnabilityAdmin()`: une las acepciones PHaVE de content con la
 *   evidencia agregada de learner (solo cifras; sin PII, sin textos).
 * - `recalculateLearnability()`: ejecuta la regla de `tutor-ia.md` §6 sobre
 *   todas las acepciones con evidencia y asigna la etiqueta con autor `system`
 *   (fecha/motivo). No pisa etiquetas del curador; es idempotente. Lo usa el
 *   CLI `pnpm learnability:recalc` documentado (y no hay que ejecutarlo en cada
 *   intento: el cálculo es determinista sobre los ReviewLogs).
 * - `setManualLearnability()`: cambio del curador en `/admin/content`; guarda
 *   autor admin, fecha y motivo.
 *
 * Solo escribe `content.lexical_senses` (learnability_*); nunca reescribe
 * `learner.learner_items`: las siembras futuras leen la etiqueta vigente y a
 * los ítems existentes no les cambia FSRS.
 */
import { getContent } from './content';
import {
	avgReviewsToWithCue,
	canRuleAssign,
	evaluateLearnabilityRule,
	formatAvgReviewsToWithCue,
	formatFirstTrySuccessPct,
	type Learnability,
	type LearnabilityEvidence,
	type LearnabilityRuleDecision
} from './modules/content/domain/learnability';

export interface LearnabilityAdminEvidenceView {
	students: number;
	productiveAttempts: number;
	firstTrySuccesses: number;
	firstTrySuccessPct: string;
	itemsReachedWithCue: number;
	reviewsToWithCueTotal: number;
	avgReviewsToWithCue: string;
}

export interface LearnabilityAdminSense {
	senseId: string;
	rank: number;
	sense: number;
	band: number;
	verb: string;
	definition: string;
	learnability: Learnability | null;
	authorKind: 'system' | 'admin' | null;
	setAt: string | null;
	reason: string | null;
	/** Evidencia agregada de todos los aprendices (null si no hay repasos productivos). */
	evidence: LearnabilityAdminEvidenceView | null;
	/** Lo que asignaría la regla hoy con esta evidencia (null si nada). */
	suggestion: { learnability: Learnability; reason: string } | null;
}

export interface LearnabilityBandAverage {
	/** Cifras agregadas de la banda (sin alumnos identificables). */
	firstTrySuccessPct: string;
	avgReviewsToWithCue: string;
	productiveAttempts: number;
}

export interface LearnabilityAdminView {
	senses: LearnabilityAdminSense[];
	selected: LearnabilityAdminSense | null;
	selectedEvidence: LearnabilityAdminEvidenceView | null;
	selectedSuggestion: { learnability: Learnability; reason: string } | null;
	bandAverage: LearnabilityBandAverage | null;
}

function evidenceView(evidence: LearnabilityEvidence | null): LearnabilityAdminEvidenceView | null {
	if (!evidence || evidence.productiveAttempts <= 0) return null;
	return {
		students: evidence.students,
		productiveAttempts: evidence.productiveAttempts,
		firstTrySuccesses: evidence.firstTrySuccesses,
		firstTrySuccessPct: formatFirstTrySuccessPct(evidence),
		itemsReachedWithCue: evidence.itemsReachedWithCue,
		reviewsToWithCueTotal: evidence.reviewsToWithCueTotal,
		avgReviewsToWithCue: formatAvgReviewsToWithCue(evidence)
	};
}

function suggestionView(decision: LearnabilityRuleDecision | null): {
	learnability: Learnability;
	reason: string;
} | null {
	return decision ? { learnability: decision.learnability, reason: decision.reason } : null;
}

/** Evidencia agregada por sentido; las filas sin intentos productivos no entran. */
async function loadEvidence(): Promise<Map<string, LearnabilityEvidence>> {
	// Import diferido: el CLI aporta la evidencia directamente para no cargar
	// el grafo de learner (que incluye YAML `?raw` solo resoluble por Vite).
	const { getLearner } = await import('./learner');
	const rows = await getLearner().learnabilityEvidence();
	const map = new Map<string, LearnabilityEvidence>();
	for (const row of rows) {
		if (row.productiveAttempts > 0) {
			map.set(row.senseId, {
				senseId: row.senseId,
				students: row.students,
				productiveAttempts: row.productiveAttempts,
				firstTrySuccesses: row.firstTrySuccesses,
				itemsReachedWithCue: row.itemsReachedWithCue,
				reviewsToWithCueTotal: row.reviewsToWithCueTotal
			});
		}
	}
	return map;
}

/** Vista de `/admin/content` (CuratorLearnability): solo cifras agregadas. */
export async function getLearnabilityAdmin(selectedSenseId?: string | null): Promise<LearnabilityAdminView> {
	const [records, evidenceBySense] = await Promise.all([
		getContent().learnability.listSenses(),
		loadEvidence()
	]);
	const senses: LearnabilityAdminSense[] = records.map((record) => {
		const evidence = evidenceBySense.get(record.senseId) ?? null;
		return {
			senseId: record.senseId,
			rank: record.rank,
			sense: record.sense,
			band: record.band,
			verb: record.verb,
			definition: record.definition,
			learnability: record.learnability,
			authorKind: record.authorKind,
			setAt: record.setAt ? record.setAt.toISOString() : null,
			reason: record.reason,
			evidence: evidenceView(evidence),
			suggestion: suggestionView(evidence ? evaluateLearnabilityRule(evidence) : null)
		};
	});
	const requested =
		typeof selectedSenseId === 'string'
			? senses.find((candidate) => candidate.senseId === selectedSenseId)
			: undefined;
	const withEvidence = senses
		.filter((candidate) => candidate.evidence !== null)
		.sort((a, b) => (b.evidence?.productiveAttempts ?? 0) - (a.evidence?.productiveAttempts ?? 0));
	const withLabel = senses.filter((candidate) => candidate.learnability !== null);
	const selected = requested ?? withEvidence[0] ?? withLabel[0] ?? senses[0] ?? null;

	let bandAverage: LearnabilityBandAverage | null = null;
	if (selected) {
		const bandSenses = senses.filter((candidate) => candidate.band === selected.band);
		let attempts = 0;
		let successes = 0;
		let itemsReached = 0;
		let reviewsTotal = 0;
		for (const candidate of bandSenses) {
			const evidence = evidenceBySense.get(candidate.senseId);
			if (!evidence) continue;
			attempts += evidence.productiveAttempts;
			successes += evidence.firstTrySuccesses;
			itemsReached += evidence.itemsReachedWithCue;
			reviewsTotal += evidence.reviewsToWithCueTotal;
		}
		if (attempts > 0) {
			const combined: LearnabilityEvidence = {
				senseId: '',
				students: 0,
				productiveAttempts: attempts,
				firstTrySuccesses: successes,
				itemsReachedWithCue: itemsReached,
				reviewsToWithCueTotal: reviewsTotal
			};
			const avg = avgReviewsToWithCue(combined);
			bandAverage = {
				firstTrySuccessPct: formatFirstTrySuccessPct(combined),
				avgReviewsToWithCue: avg === null ? '—' : formatAvgReviewsToWithCue(combined),
				productiveAttempts: attempts
			};
		}
	}

	return {
		senses,
		selected,
		selectedEvidence: selected?.evidence ?? null,
		selectedSuggestion: selected?.suggestion ?? null,
		bandAverage
	};
}

export interface LearnabilityRecalcSummary {
	/** Acepciones con evidencia evaluada por la regla. */
	evaluated: number;
	/** Asignadas/cambiadas por system en esta pasada. */
	applied: number;
	/** Ya tenían la misma etiqueta de system (idempotente). */
	unchanged: number;
	/** Etiqueta puesta por el curador: la regla no la pisa. */
	adminLocked: number;
	/** Sin evidencia suficiente o sin umbral alcanzado. */
	noRule: number;
	/** Evidencia de una acepción que ya no existe en content (no debería). */
	notFound: number;
}

/**
 * Ejecuta la regla sobre todas las acepciones y asigna con autor `system`
 * (fecha y motivo). Idempotente: repetir sin datos nuevos no cambia nada.
 * No toca `learner.learner_items`. Solo cifras en el resultado.
 */
export async function recalculateLearnability(
	options: { now?: Date; evidence?: readonly LearnabilityEvidence[] } = {}
): Promise<LearnabilityRecalcSummary> {
	const records = await getContent().learnability.listSenses();
	let evidenceBySense: Map<string, LearnabilityEvidence>;
	if (options.evidence) {
		evidenceBySense = new Map();
		for (const row of options.evidence) {
			if (row.productiveAttempts > 0) evidenceBySense.set(row.senseId, { ...row });
		}
	} else {
		evidenceBySense = await loadEvidence();
	}
	const summary: LearnabilityRecalcSummary = {
		evaluated: 0,
		applied: 0,
		unchanged: 0,
		adminLocked: 0,
		noRule: 0,
		notFound: 0
	};
	for (const record of records) {
		const evidence = evidenceBySense.get(record.senseId);
		if (!evidence) continue;
		summary.evaluated += 1;
		const decision = evaluateLearnabilityRule(evidence);
		if (!decision) {
			summary.noRule += 1;
			continue;
		}
		if (!canRuleAssign({ learnability: record.learnability, authorKind: record.authorKind })) {
			summary.adminLocked += 1;
			continue;
		}
		const result = await getContent().learnability.applyRule({
			senseId: record.senseId,
			learnability: decision.learnability,
			reason: decision.reason,
			...(options.now ? { now: options.now } : {})
		});
		if (result.outcome === 'applied') summary.applied += 1;
		else if (result.outcome === 'unchanged') summary.unchanged += 1;
		else if (result.outcome === 'admin_locked') summary.adminLocked += 1;
		else if (result.outcome === 'not_found') summary.notFound += 1;
	}
	return summary;
}

/** Cambio manual del curador (autor admin, fecha y motivo); solo content. */
export async function setManualLearnability(input: {
	senseId: string;
	learnability: Learnability;
	reason: string;
	actorId: string;
}): Promise<boolean> {
	const updated = await getContent().learnability.setManual(input);
	return updated !== null;
}
