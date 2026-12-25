/**
 * H-410 · Composition root de calibración para la app, `/admin` y `pnpm calibrate`.
 *
 * - BD propia del módulo assessment (`assessment.calibration_runs`).
 * - content: `getContent().evaluation` (C-04/rúbrica/prompts; sin migración).
 * - evaluador: `getWritingEvaluator()` (DeepSeek o fake) con ledger `ai` y
 *   guard `llm_transfer`; la calibración no tiene learner (anclas sintéticas).
 * - `model`: `fake` en AI_MODE=fake; `LLM_MODEL` en real. La combinación de la
 *   puerta es (promptVersion, rubricVersion, anchorSetVersion, model).
 */
import 'dotenv/config';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as assessmentSchema from './modules/assessment/infrastructure/schema';
import type { AssessmentDb } from './modules/assessment/infrastructure/db';
import { createCalibrationRepository } from './modules/assessment/infrastructure/calibration-repository';
import {
	CalibrationError,
	createCalibrationService,
	type AdminCalibrationView,
	type CalibrationService,
	type RunCalibrationInput,
	type RunCalibrationResult
} from './modules/assessment/application/calibration';
import { getAiConfig } from './ai';
import { getContent } from './content';
import { getWritingEvaluator } from './ai';
import type { EvaluationContentGateway } from './ports/ai';

let pool: pg.Pool | null = null;
let db: AssessmentDb | null = null;
let service: CalibrationService | null = null;

function getDb(): AssessmentDb {
	if (!db) {
		const databaseUrl = process.env.DATABASE_URL?.trim();
		if (!databaseUrl) {
			throw new Error('DATABASE_URL no está definido. Copia .env.example a .env.');
		}
		pool = new pg.Pool({ connectionString: databaseUrl });
		db = drizzle(pool, { schema: assessmentSchema });
	}
	return db;
}

function getEvaluationContent(): EvaluationContentGateway {
	const content = getContent() as unknown as { evaluation?: EvaluationContentGateway };
	if (!content.evaluation) {
		throw new CalibrationError('content_unavailable', 'getContent().evaluation no está disponible');
	}
	return content.evaluation;
}

export function getCalibration(): CalibrationService {
	if (!service) {
		const config = getAiConfig();
		service = createCalibrationService({
			repository: createCalibrationRepository(getDb()),
			content: getEvaluationContent(),
			evaluator: getWritingEvaluator(),
			model: config.model,
			clock: { now: () => new Date() }
		});
	}
	return service;
}

export async function runCalibration(input: RunCalibrationInput = {}): Promise<RunCalibrationResult> {
	return getCalibration().runCalibration(input);
}

export async function getAdminCalibration(): Promise<AdminCalibrationView> {
	return getCalibration().getAdminCalibration();
}

export async function decideCalibration(input: Parameters<CalibrationService['decideCalibration']>[0]): Promise<AdminCalibrationView> {
	return getCalibration().decideCalibration(input);
}

export function resetCalibration(): void {
	if (pool) void pool.end().catch(() => undefined);
	pool = null;
	db = null;
	service = null;
}

export async function closeCalibration(): Promise<void> {
	const current = pool;
	pool = null;
	db = null;
	service = null;
	if (current) await current.end();
}

export { CalibrationError };
export type { AdminCalibrationView, RunCalibrationResult };
