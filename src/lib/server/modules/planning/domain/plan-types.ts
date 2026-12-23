/**
 * Vocabulario compartido del dominio de planning (plan.md; H-108).
 * Sin imports externos.
 */
export const SKILLS = [
	'reading',
	'use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;
export type Skill = (typeof SKILLS)[number];

export const SKILL_LABELS: Record<Skill, string> = {
	reading: 'Reading',
	use_of_english: 'Use of English',
	writing: 'Writing',
	listening: 'Listening',
	speaking: 'Speaking'
};

/** Destrezas con actividad propia en la release R1 (SRS/PHaVE → UoE). */
export const R1_IN_APP_SKILLS: readonly Skill[] = ['use_of_english'];
/** Destrezas sin actividad propia en R1: tarea guiada fuera de la app. */
export const R1_SELF_REPORTED_SKILLS: readonly Skill[] = ['reading', 'listening', 'speaking'];

export const WRITING_GENRES = ['essay', 'email_letter', 'proposal', 'report', 'review'] as const;
export type WritingGenre = (typeof WRITING_GENRES)[number];

export const GENRE_LABELS: Record<WritingGenre, string> = {
	essay: 'Essay',
	email_letter: 'Email or letter',
	proposal: 'Proposal',
	report: 'Report',
	review: 'Review'
};

export const GENRE_PARTS: Record<WritingGenre, number> = {
	essay: 1,
	email_letter: 2,
	proposal: 2,
	report: 2,
	review: 2
};

export const GENRE_DESCRIPTIONS: Record<WritingGenre, string> = {
	essay: 'an essay',
	email_letter: 'an email or letter',
	proposal: 'a proposal',
	report: 'a report',
	review: 'a review'
};

export const WEEKDAY_LABELS = [
	'Monday',
	'Tuesday',
	'Wednesday',
	'Thursday',
	'Friday',
	'Saturday',
	'Sunday'
] as const;
