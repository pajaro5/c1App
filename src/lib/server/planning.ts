/**
 * Composition root de planning para la app (H-108).
 *
 * `getPlanning()`: instancia única sobre el pool de la app. Reexporta la
 * implementación de `$lib/server/auth/planning` para que las rutas y otros
 * módulos (assessment → `ensureProvisionalPlan`) importen siempre desde aquí.
 */
export {
	getPlanning,
	resetPlanning,
	createPlanningFor,
	createPlanningContentSource,
	PlanningRuleError,
	PlanValidationError,
	validateWeightAdjustment,
	type CreatePlanningOptions,
	type PlanningRuleErrorCode,
	type AppliedPlanAdjustmentView,
	type ApplyPlanAdjustmentInput,
	type ClosePracticeResult,
	type CompleteGuidedTaskInput,
	type CompleteGuidedTaskResult,
	type DailyQueueView,
	type FirstEncounterView,
	type ReportFirstEncounterInput,
	type ReportFirstEncounterResult,
	type PlacementResultEstimate,
	type PlacementResultPlan,
	type PlacementResultView,
	type PlanAdjustmentValidationView,
	type PlanSnapshotView,
	type PlanWeightProposalView,
	type PlanStatusForApp,
	type PlanningService,
	type PracticeCapView,
	type PracticeCloseView,
	type PracticeMovedUpView,
	type PracticeStateView,
	type PracticeTurnView,
	type TodaySessionState,
	type TodaySessionView,
	type TodayTaskView,
	type TodayView,
	type Skill
} from './auth/planning';
