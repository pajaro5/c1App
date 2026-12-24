/**
 * Forma Zod de C-08 (`content/phave/encounters/band-*.yaml`, H-207;
 * `docs/specs/primer-encuentro.md` §5.1 y §7). La usan el validador
 * (`validate.ts`) y el importador (`encounters.ts`).
 *
 * `.strict()` en cabecera, ficha, `now_you` e `image`: así un campo inesperado
 * (p. ej. `answer`, `key` o claves de examen) se rechaza en vez de ignorarse.
 * `image`/`ipa`/`audio_key`/`learnability` son opcionales: H-207 funciona sin
 * imágenes; C-08 no trae IPA, audio ni learnability (la aprendibilidad la
 * infiere el curador en `lexical_senses`).
 */
import { z } from 'zod';

export const ENCOUNTER_STATUSES = ['unreviewed', 'validated', 'reported'] as const;
export const ENCOUNTER_SOURCES = ['ai', 'author'] as const;
export const ENCOUNTER_SEPARABILITIES = ['intransitive', 'separable', 'not_separable'] as const;
export const ENCOUNTER_IMAGE_SOURCES = ['gemini', 'pexels'] as const;
export const ENCOUNTER_IMAGE_STATUSES = ['pending', 'generated', 'reported'] as const;
export const ENCOUNTER_LEARNABILITIES = ['directional', 'aspectual', 'idiomatic'] as const;

export const encounterNowYouSchema = z
	.object({
		sentence: z.string().min(1),
		gap: z.enum(['full', 'verb_only']),
		accepted_lemmas: z.array(z.string().min(1)).min(1)
	})
	.strict();

export const encounterImageSchema = z
	.object({
		source: z.enum(ENCOUNTER_IMAGE_SOURCES),
		prompt: z.string().min(1).nullable().optional(),
		search: z.string().min(1).nullable().optional(),
		key: z.string().min(1).nullable().optional(),
		alt: z.string().min(1).nullable().optional(),
		status: z.enum(ENCOUNTER_IMAGE_STATUSES)
	})
	.strict();

export const encounterCardSchema = z
	.object({
		id: z.string().min(1),
		form: z.string().min(1),
		sense: z.number().int().min(1).max(4),
		rank: z.number().int().min(1).max(150),
		band: z.number().int().min(1).max(6),
		separability: z.enum(ENCOUNTER_SEPARABILITIES),
		definition: z.string().min(1),
		definition_list: z.string().min(1),
		usage_pct: z.number().min(0).max(100),
		example_context: z.string().min(1),
		example_other_register: z.string().min(1),
		partners: z.array(z.string().min(1)).min(1),
		family: z.array(z.string().min(1)),
		metaphor: z.string().min(1).nullable(),
		now_you: encounterNowYouSchema,
		image: encounterImageSchema.nullable().optional(),
		audio_key: z.string().min(1).nullable().optional(),
		ipa: z.string().min(1).nullable().optional(),
		learnability: z.enum(ENCOUNTER_LEARNABILITIES).nullable().optional(),
		status: z.enum(ENCOUNTER_STATUSES),
		source: z.enum(ENCOUNTER_SOURCES),
		validated_by: z.string().min(1).nullable().optional(),
		validated_at: z.string().min(1).nullable().optional()
	})
	.strict();

export const encounterBandFileSchema = z
	.object({
		version: z.string().regex(/^\d+\.\d+\.\d+$/),
		status: z.enum(ENCOUNTER_STATUSES),
		source: z.enum(ENCOUNTER_SOURCES),
		source_list: z.literal('phave-list-2014'),
		citation: z.string().min(1),
		subskill: z.string().min(1).optional(),
		band: z.number().int().min(1).max(6),
		cards: z.array(encounterCardSchema).min(1)
	})
	.strict();

export type EncounterBandFile = z.infer<typeof encounterBandFileSchema>;
export type EncounterYamlCard = z.infer<typeof encounterCardSchema>;
export type EncounterImage = z.infer<typeof encounterImageSchema>;
export type EncounterNowYouYaml = z.infer<typeof encounterNowYouSchema>;
