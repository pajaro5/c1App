/**
 * Fuente de la autoevaluación C-01: `content/placement/self-assessment.yaml`.
 *
 * Se importa como texto en el build (`?raw`), así el YAML queda dentro del
 * bundle del servidor y la imagen de producción no necesita la carpeta
 * `content/`. Se valida con Zod la parte que usa H-105 (10 descriptores, uno
 * B2 y uno C1 por destreza, escala de 4 puntos, instrucciones) para fallar
 * ruidosamente si el contenido cambia de forma incompatible.
 */
import { parse } from 'yaml';
import { z } from 'zod';
import type { SelfAssessmentInstrument, SelfAssessmentSource } from '../../../ports/learner';
import {
	SELF_ASSESSMENT_DESCRIPTOR_COUNT,
	SELF_ASSESSMENT_SKILLS
} from '../domain/self-assessment';
import selfAssessmentRaw from '../../../../../../content/placement/self-assessment.yaml?raw';

const instrumentSchema = z.object({
	version: z.string().min(1),
	status: z.string().optional(),
	scale: z
		.array(z.object({ value: z.number().int().min(1).max(4), label: z.string().min(1) }))
		.min(2),
	instructions: z.string().min(1),
	descriptors: z.array(
		z.object({
			id: z.string().min(1),
			skill: z.enum(SELF_ASSESSMENT_SKILLS),
			level: z.enum(['B2', 'C1']),
			text: z.string().min(1),
			status: z.string().optional()
		})
	),
	scoring: z.object({ rule: z.string().min(1) }).optional()
});

function buildInstrument(): SelfAssessmentInstrument {
	const parsed = instrumentSchema.safeParse(parse(selfAssessmentRaw));
	if (!parsed.success) {
		throw new Error(
			'content/placement/self-assessment.yaml no tiene la forma esperada (C-01): revisa la versión y los descriptores.'
		);
	}
	const data = parsed.data;
	if (data.descriptors.length !== SELF_ASSESSMENT_DESCRIPTOR_COUNT) {
		throw new Error(
			`content/placement/self-assessment.yaml debe tener ${SELF_ASSESSMENT_DESCRIPTOR_COUNT} descriptores.`
		);
	}
	for (const skill of SELF_ASSESSMENT_SKILLS) {
		const levels = data.descriptors.filter((d) => d.skill === skill).map((d) => d.level);
		if (levels.filter((l) => l === 'B2').length !== 1 || levels.filter((l) => l === 'C1').length !== 1) {
			throw new Error(
				`content/placement/self-assessment.yaml: la destreza ${skill} necesita un descriptor B2 y uno C1.`
			);
		}
	}
	return {
		version: data.version,
		instructions: data.instructions,
		scale: data.scale.map((entry) => ({ value: entry.value, label: entry.label })),
		descriptors: data.descriptors.map((descriptor) => ({
			id: descriptor.id,
			skill: descriptor.skill,
			level: descriptor.level,
			text: descriptor.text
		})),
		scoringRule: data.scoring?.rule ?? ''
	};
}

export function createSelfAssessmentSource(): SelfAssessmentSource {
	let cached: SelfAssessmentInstrument | null = null;
	return {
		load(): SelfAssessmentInstrument {
			if (!cached) cached = buildInstrument();
			return cached;
		}
	};
}
