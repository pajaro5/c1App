/**
 * Barrel de activities (H-203) para rutas y otros composition roots.
 *
 * H-204 importa `getActivities()` desde aquí; los tests usan
 * `createActivitiesFor` con sus dobles (sin DB ni content real).
 */
export {
	getActivities,
	resetActivities,
	createActivitiesFor,
	type CreateActivitiesOptions
} from './auth/activities';

export type {
	ActivitiesService,
	ActivitiesClock,
	ActivitiesServiceDeps,
	GetPracticeActivityOutcome,
	SubmitPracticeOutcome,
	SubmitPracticeError,
	PracticeFeedback,
	PlanTurnsInput
} from './modules/activities/application/service';

export type {
	GetPracticeActivityInput,
	SubmitPracticeAnswerInput,
	PracticeSchedule,
	PracticeAttemptSummary,
	RecordPracticeAttemptInput,
	RecordPracticeAttemptResult,
	PracticeContentGateway,
	PracticeLearnerGateway
} from './ports/activities';

export type {
	ActivityKind,
	ActivityFamily,
	ActivityView,
	MasteryState,
	PracticeCard,
	PracticeTrack,
	ActivityExamTarget,
	ActivityGrade,
	ActivityErrorKind
} from './modules/activities/domain/activity';

export {
	ACTIVITY_KINDS,
	ACTIVITY_META,
	buildActivity,
	expectedAnswerFor,
	generateActivity,
	gradeActivity,
	normalizePracticeText,
	orderTurns,
	selectActivityKind,
	stateMovedUp,
	validKindsFor
} from './modules/activities/domain/activity';
