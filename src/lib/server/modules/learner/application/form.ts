/**
 * Lectura de los formularios de perfil/metas (H-105, CU-03). Funciona con
 * `FormData` de SvelteKit y con POST sin JavaScript; la validación de reglas
 * (minutos, fecha, intereses, autoevaluación) vive en el servicio.
 */
export interface ProfileFormValues {
	examMode: 'date' | 'none';
	examDate: string;
	minutes: string;
	interests: string[];
	answers?: Record<string, string>;
}

export interface ParsedProfileForm {
	/** null = "I don't have a date yet"; string = fecha tal cual (el servicio valida). */
	examDate: string | null;
	sessionTargetMinutes: number;
	interests: string[];
	selfAssessmentAnswers?: Record<string, string>;
	/** Valores tal cual se enviaron, para repintar el formulario sin JS. */
	values: ProfileFormValues;
}

const DESCRIPTOR_FIELD = /^SA-\d{2}$/;

export function readProfileForm(
	form: FormData,
	options: { withSelfAssessment: boolean }
): ParsedProfileForm {
	const rawMode = form.get('examMode');
	const examMode: 'date' | 'none' = rawMode === 'none' ? 'none' : 'date';
	const rawExamDate = form.get('examDate');
	const examDate = typeof rawExamDate === 'string' ? rawExamDate.trim() : '';
	const rawMinutes = form.get('minutes');
	const minutesRaw = typeof rawMinutes === 'string' ? rawMinutes.trim() : '';
	const sessionTargetMinutes = minutesRaw === '' ? Number.NaN : Number(minutesRaw);
	const interests = form
		.getAll('interests')
		.filter((value): value is string => typeof value === 'string');

	const answers: Record<string, string> = {};
	if (options.withSelfAssessment) {
		for (const [key, value] of form.entries()) {
			if (typeof value === 'string' && DESCRIPTOR_FIELD.test(key)) answers[key] = value;
		}
	}

	const values: ProfileFormValues = {
		examMode,
		examDate,
		minutes: minutesRaw,
		interests: [...interests],
		...(options.withSelfAssessment ? { answers } : {})
	};

	return {
		examDate: examMode === 'none' ? null : examDate,
		sessionTargetMinutes,
		interests,
		...(options.withSelfAssessment ? { selfAssessmentAnswers: answers } : {}),
		values
	};
}
