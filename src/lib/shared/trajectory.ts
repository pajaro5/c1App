/**
 * H-704 · Trayectoria hacia la meta (CU-48; puntuacion.md §5).
 *
 * Fórmula ÚNICA compartida por H-611 (`coaching-core.ts`, señal semanal) y
 * H-704 (`progress.ts`, pantalla Progreso). No duplicar la línea esperada ni
 * el umbral en cada módulo: ambos usan `expectedAt`/`computeTrajectoryStep`.
 *
 * Reglas:
 * - Meta por destreza: 193.
 * - `esperada(t) = b + (193 − b) × (t − t0) / (T − t0)`; si b ≥ 193 o
 *   t ≥ T, 193.
 * - `brecha = media − esperada(t)` (se compara la MEDIA, no el límite).
 * - Alerta: brecha < −3 en DOS revisiones semanales seguidas y estimación no
 *   provisional. La señal de H-611 es la fuente semanal; Progreso no inventa
 *   una revisión extra.
 */
export const TRAJECTORY_GOAL = 193;
export const TRAJECTORY_ALERT_GAP = -3;
export const TRAJECTORY_TREND_EPSILON = 0.5;

export type TrajectoryTrend = 'up' | 'down' | 'stable';

export interface TrajectoryGoalBand {
	code: 'A' | 'B' | 'C' | 'B2' | 'below_c1';
	label: string;
	min: number;
}

/** Tramos del grado previsto (puntuacion.md §4.3); el grado oficial no es oficial aquí. */
export const PREDICTED_GRADE_BANDS: readonly TrajectoryGoalBand[] = [
	{ code: 'A', label: 'A', min: 200 },
	{ code: 'B', label: 'B', min: 193 },
	{ code: 'C', label: 'C', min: 180 },
	{ code: 'B2', label: 'B2 level', min: 160 },
	{ code: 'below_c1', label: 'below C1 certificate', min: 0 }
];

export function roundTrajectory(value: number): number {
	return Math.round((value + Number.EPSILON) * 10) / 10;
}

function daysBetweenIso(fromIso: string, toIso: string): number {
	const from = Date.parse(`${fromIso}T00:00:00Z`);
	const to = Date.parse(`${toIso}T00:00:00Z`);
	if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
	return Math.round((to - from) / 86_400_000);
}

/** Línea esperada en `today` (puntuacion.md §5.1). Redondeada a 1 decimal. */
export function expectedAt(
	baseMean: number,
	baseDay: string,
	targetDay: string,
	today: string
): number {
	if (baseMean >= TRAJECTORY_GOAL) return TRAJECTORY_GOAL;
	const total = daysBetweenIso(baseDay, targetDay);
	if (total <= 0 || today >= targetDay) return TRAJECTORY_GOAL;
	const elapsed = Math.max(0, daysBetweenIso(baseDay, today));
	return roundTrajectory(
		baseMean + ((TRAJECTORY_GOAL - baseMean) * elapsed) / total
	);
}

export interface TrajectoryPrevious {
	gap: number | null;
	consecutiveBelow: number;
}

export interface TrajectoryStepInput {
	/** Media actual (null si no hay estimación). */
	mean: number | null;
	/** Base de la trayectoria: primera estimación no provisional. */
	baseMean: number | null;
	baseDay: string | null;
	/** Fecha del examen o base + 52 semanas (RN-48). */
	targetDay: string | null;
	today: string;
	provisional: boolean;
	previous?: TrajectoryPrevious | null;
}

export interface TrajectoryStepResult {
	path: number | null;
	gap: number | null;
	trend: TrajectoryTrend;
	/** Semanas seguidas con brecha < −3, incluida la revisión actual. */
	consecutiveBelow: number;
	below: boolean;
	offTrack: boolean;
}

/**
 * Paso de trayectoria para una destreza. H-611 lo usa para decidir la señal
 * semanal; H-704 lo usa para mostrar línea/brecha actuales. La alerta de
 * Progreso, en cambio, lee `signals.trajectory` de la última revisión semanal
 * de H-611 para que ambas coincidan exactamente sin inventar una revisión.
 */
export function computeTrajectoryStep(input: TrajectoryStepInput): TrajectoryStepResult {
	if (
		input.mean === null ||
		input.baseMean === null ||
		input.baseDay === null ||
		input.targetDay === null
	) {
		return {
			path: null,
			gap: null,
			trend: 'stable',
			consecutiveBelow: 0,
			below: false,
			offTrack: false
		};
	}
	const path = expectedAt(input.baseMean, input.baseDay, input.targetDay, input.today);
	const gap = roundTrajectory(input.mean - path);
	const currentBelow = gap < TRAJECTORY_ALERT_GAP;
	const prevGap = input.previous?.gap ?? null;
	const prevBelow = prevGap !== null && prevGap < TRAJECTORY_ALERT_GAP;
	const consecutiveBelow = currentBelow
		? prevBelow
			? (input.previous?.consecutiveBelow ?? 0) + 1
			: 1
		: 0;
	const offTrack = currentBelow && prevBelow && !input.provisional;
	const trend: TrajectoryTrend =
		prevGap !== null
			? gap > prevGap + TRAJECTORY_TREND_EPSILON
				? 'up'
				: gap < prevGap - TRAJECTORY_TREND_EPSILON
					? 'down'
					: 'stable'
			: 'stable';
	return { path, gap, trend, consecutiveBelow, below: currentBelow, offTrack };
}

/** Grado previsto por tramos de la media global (puntuacion.md §4.3). */
export function predictedGradeFor(score: number): TrajectoryGoalBand {
	for (const band of PREDICTED_GRADE_BANDS) {
		if (score >= band.min) return band;
	}
	return PREDICTED_GRADE_BANDS[PREDICTED_GRADE_BANDS.length - 1];
}

/** Grados posibles entre el límite inferior y el superior del intervalo global. */
export function possibleGradesBetween(lo: number, hi: number): TrajectoryGoalBand[] {
	const low = Math.min(lo, hi);
	const high = Math.max(lo, hi);
	return PREDICTED_GRADE_BANDS.filter((band, index) => {
		// Primer tramo: cualquier valor por debajo de 160; el resto, su rango.
		if (band.code === 'below_c1') return low < 160;
		const upper =
			index === 0 ? Number.POSITIVE_INFINITY : PREDICTED_GRADE_BANDS[index - 1].min - 0.0001;
		return high >= band.min && low <= upper;
	}).sort((a, b) => b.min - a.min);
}

/** Formatea "C or B" en orden descendente; "C" si solo hay un grado. */
export function gradeRangeLabel(lo: number, hi: number): string {
	const bands = possibleGradesBetween(lo, hi);
	const labels = bands.length > 0 ? bands.map((band) => band.label) : [predictedGradeFor((lo + hi) / 2).label];
	return labels.join(' or ');
}
