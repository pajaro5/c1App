/**
 * Forma Zod de las plantillas de `content/notifications/*.yaml` (H-208;
 * `docs/specs/notificaciones.md` §2, §3.1, §6).
 *
 * - Plantilla de aviso (`template: N-L1`): título, cuerpo y acción para in-app
 *   y push; variables tipadas (solo ids/textos de plantilla, sin contenido de
 *   aprendizaje). Campos estrictos: un campo inesperado en el payload se rechaza.
 * - Plantilla de mensaje (`weekly-review.yaml`, sin `template`): variables
 *   tipadas y textos con `{{variable}}`; el resto de claves es libre (la valida
 *   `validate.ts` en cuanto a placeholders, condiciones `when` y tono).
 *
 * Tipos de variable: `int`, `number`, `string`, `bool`, `time`, `date`,
 * `skill_name`, `genre_name`, con `|null` opcional. En N-L1 solo se admiten los
 * tipos no docentes (`int`, `number`, `string`, `bool`, `time`, `date`).
 */
import { z } from 'zod';

export const NOTIFICATION_CHANNELS = ['app', 'push', 'email'] as const;
export const NOTIFICATION_VARIABLE_TYPES = [
	'int',
	'number',
	'string',
	'bool',
	'time',
	'date',
	'skill_name',
	'genre_name'
] as const;
/** Tipos permitidos en avisos N-L1: ids/textos de plantilla, nunca contenido de aprendizaje. */
export const NOTIFICATION_SAFE_VARIABLE_TYPES = ['int', 'number', 'string', 'bool', 'time', 'date'] as const;

const variableTypeRe = new RegExp(
	`^(${NOTIFICATION_VARIABLE_TYPES.join('|')})(\\|null)?$`
);

export const notificationVariablesSchema = z.record(
	z.string().regex(/^[a-z][a-z0-9_]*$/, 'must be a snake_case variable name'),
	z.string().regex(variableTypeRe, 'must be a known variable type (optionally with |null)')
);

export const notificationTemplateSchema = z
	.object({
		template: z.string().regex(/^N-L\d+$/),
		version: z.string().regex(/^\d+\.\d+\.\d+$/),
		status: z.enum(['draft', 'validated']),
		source: z.enum(['ai', 'author']),
		channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1),
		variables: notificationVariablesSchema,
		title: z.string().min(1),
		body: z.string().min(1),
		action: z
			.object({
				label: z.string().min(1),
				href: z.string().min(1)
			})
			.strict(),
		validated_by: z.string().min(1).nullable().optional(),
		validated_at: z.string().min(1).nullable().optional()
	})
	.strict();

export const messageTemplateSchema = z
	.object({
		version: z.string().regex(/^\d+\.\d+\.\d+$/),
		status: z.enum(['draft', 'validated']),
		variables: notificationVariablesSchema,
		validated_by: z.string().min(1).nullable().optional(),
		validated_at: z.string().min(1).nullable().optional()
	})
	.passthrough();

export type NotificationTemplateYaml = z.infer<typeof notificationTemplateSchema>;
export type NotificationMessageTemplateYaml = z.infer<typeof messageTemplateSchema>;
