/**
 * H-410 · Puerto/repositorio de calibración (`assessment.calibration_runs`).
 * La aplicación de assessment usa estos tipos; infrastructure los implementa
 * con Drizzle (H-002: application no importa infrastructure).
 */
export type CalibrationDecision = 'pending' | 'approved' | 'rejected';

export interface CalibrationExternalRecord {
	present: boolean;
	current: boolean;
	currentPassing: boolean;
	referenceRubric: string | null;
	note: string | null;
	source: 'content' | 'local-dir' | 'none';
	model?: string | null;
	summary?: unknown;
	externalCheckRubric?: string | null;
	/** H-410 bis: muestras omitidas sin consigna (no evaluadas); currentPassing=false si >0. */
	skipped?: number;
	/** H-410 bis: taskRefs usados en modo legacy (sin taskText, essay/email_letter). */
	legacyTaskRef?: string[] | null;
	/** H-410 bis: anclas de fallback usadas ('essay' para report/review/proposal). */
	anchorGenre?: 'essay' | 'email_letter' | null;
}

export interface CalibrationTargetMetrics {
	total: {
		within1Pct: number;
		exactPct: number;
		meanBias: number;
		kappa: number | null;
		reliabilityPct: number | null;
		n: number;
	};
	criteria: Array<{
		code: string;
		within1Pct: number;
		exactPct: number;
		meanBias: number;
		n: number;
	}>;
}

export interface CalibrationRunRecord {
	id: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	model: string;
	metrics: CalibrationTargetMetrics;
	passed: boolean;
	runAt: Date;
	autoTrigger: { reason: string; at: string } | null;
	externalReference: CalibrationExternalRecord;
	decision: CalibrationDecision;
	decidedAt: Date | null;
	decidedBy: string | null;
	decisionReason: string | null;
}

export interface NewCalibrationRun {
	id: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	model: string;
	metrics: CalibrationTargetMetrics;
	passed: boolean;
	runAt: Date;
	autoTrigger: { reason: string; at: string } | null;
	externalReference: CalibrationExternalRecord;
}

export interface CalibrationRepository {
	insert(input: NewCalibrationRun): Promise<CalibrationRunRecord>;
	/** Último run (de cualquier combinación). */
	latest(): Promise<CalibrationRunRecord | null>;
	findById(id: string): Promise<CalibrationRunRecord | null>;
	/**
	 * Decide la puerta de un run `pending`; devuelve el run actualizado o null
	 * si ya estaba decidida/no existe (el servicio distingue con findById).
	 */
	decide(
		id: string,
		decision: 'approved' | 'rejected',
		input: { reason: string | null; decidedAt: Date; decidedBy: string }
	): Promise<CalibrationRunRecord | null>;
}
