/**
 * `pnpm content:validate [--content-dir <dir>]` · H-103 / C-01 / C-03 (ADR-033).
 *
 * Valida con Zod los archivos de content/ en alcance de R1/R2:
 * - `content/exam-parts.yaml` (incluye `score_section` y `marks_per_item` para H-108)
 * - `content/subskills/subskills.yaml` (C-03)
 * - `content/guided-tasks/guided-tasks.yaml` (H-108, plan.md §4.6)
 * - `content/practice/phave-practice.yaml` (H-203, C-20: contextos con hueco)
 * - `content/phave/encounters/band-*.yaml` (H-207, C-08: 288 fichas; 6 bandas)
 * - `content/notifications/*.yaml` (H-208: N-L1 y plantilla de mensaje)
 * - `content/legal/privacy-notice-v2.md` y `.es.md` (H-306/#231: aviso vigente EN
 *   sencillo + versión legal ES) y `privacy-notice-v1.md`/`.es.md` (registro
 *   histórico); ambos son borrador para revisión de Pablo
 * - los 8 `content/placement/*.yaml` (C-01/C-02)
 *
 * Comprueba, entre otras cosas, que todo ítem/tarea tiene parte y al menos una
 * subdestreza `validated` de esa parte (RN-65/RN-66). Si una subdestreza es de
 * otra parte, el error es exactamente `subskill <code> does not belong to <PART>`
 * y siempre incluye archivo e id: `content/...yaml · R1-01 · <mensaje>`.
 * Para H-107 (routing/etapa 2) exige una sola forma de respuesta por ítem y
 * respuestas abiertas sin ambigüedad tras la normalización canónica.
 * Para `phave-recognition.yaml` (#191/#192) contrasta `(rank, verb, sense, band)`
 * con la PHaVE List, exige `display_verb` = verbo base + 1 partícula cuando la
 * acepción lleva marcador `(+ X)` (y prohíbe partículas extra no mostradas salvo
 * preposición normal declarada), y valida opciones/distractores de la misma banda.
 * Para `practice/phave-practice.yaml` (H-203) exige una entrada por acepción
 * PHaVE, un solo hueco `____`, que `answer`/`gap`/`lemmas`/`source` sean
 * coherentes y que rellenar el hueco reproduzca el `example` oficial.
 * Para `phave/encounters/band-*.yaml` (H-207) exige 6 bandas / 288 fichas, esquema
 * §5.1 estricto (sin campos de clave), definición ≤ 15 palabras, `now_you` con un
 * hueco y lemas/gap coherentes, `partners` 2–3, metáfora en idiomáticas, imagen
 * opcional coherente y coherencia con la PHaVE List; si no hay bandas, se omite.
 * Para `notifications/*.yaml` (H-208) exige que ninguna plantilla del estudiante
 * contenga "streak"/"missed"/"lost" (claves y valores), variables tipadas,
 * placeholders declarados y, en N-L1, canales app/push, título ≤ 60, cuerpo ≤ 180,
 * acción interna `/app/…` y sin contenido de aprendizaje; si no hay archivos, se omite.
 * Para `legal/privacy-notice-v1{,.es}.md` + `privacy-notice-v2{,.es}.md` (H-306/#231) exige los 4, la línea de
 * borrador (no es asesoría legal ni está aprobado), los temas de privacidad §3
 * y la auditoría R-01/R-02 (evaluación IA definitiva, sin tutor humano, sin
 * `llm_transfer` no hay evaluación IA), y rechaza afirmaciones viejas de tutor
 * humano; los mensajes no vuelcan el texto y si no hay `legal/`, se omite.
 * H-305: añade C-07 (`functions/frames.yaml`, `grammar/structures.yaml` y
 * `grammar/patterns.yaml`): 40 marcos (10 funciones × 4; 2+2 olas), `use`
 * obligatorio (RN-95), 19 estructuras (3 de cohesión) y 13 patrones; mismas
 * reglas que `content:import frames`.
 *
 * H-410 (C-04/evaluación): añade 40 anclas + `writing/tasks.yaml` +
 * `external-references.yaml` + `external-check-2026-12-23.yaml` (43), 3
 * rúbricas, 2 prompts de evaluación, `scoring/conversion-v1.yaml` y
 * `schemas/eval-output-v1.json` (50) → 77 con H-410. H-304 (C-04/ficha de
 * captura) añade el prompt `capture-card-v1` y su schema JSON (2 archivos) →
 * 79 con H-304. H-411 (CU-16) añade `schemas/writing-feedback-v1.json` (+1) →
 * **89 archivos** (12 + 6 bandas C-08 + 3 C-07 + 2 notificaciones + 4 legales
 * + 50 de H-410 + 2 de H-304 + 1 de H-411 + 1 de H-502 + 1 de H-307 + 1 de H-307-v2 + 2 de H-503 + 1 de H-613 + 1 de H-504 + 2 de H-501). Los grupos de H-410/H-304/H-411/H-502/H-307/H-503/H-613/H-504/H-309/H-501 se
 * omiten si faltan
 * (fixtures que copian solo una parte de content/); `writing/_template.yaml`
 * no se valida.
 *
 * `--content-dir` permite validar una copia temporal (fixtures de tests).
 * H-702/59: valida `content/bank/uoe/part1.yaml` (grupo opcional; UoE Part 1)
 * → 99 archivos. NO valida el resto de content/bank/, `writing/`, `strategies/`, etc. (los prompts de
 * evaluación de H-410 sí; los demás prompts no).
 *
 * Salida: 0 válido · 1 errores de contenido · 2 uso o IO.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
	formatContentValidationError,
	validateContentDir
} from '../src/lib/server/modules/content/infrastructure/validate';

function printUsage(): void {
	console.error('Uso: pnpm content:validate [--content-dir <dir>]');
}

function parseArgs(argv: string[]): { contentDir: string | null } | { error: string } {
	let contentDir: string | null = null;
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index] ?? '';
		if (arg === '--content-dir') {
			const value = argv[index + 1];
			if (!value || value.startsWith('--')) return { error: '--content-dir necesita una ruta' };
			contentDir = value;
			index += 1;
		} else if (arg.startsWith('--content-dir=')) {
			const value = arg.slice('--content-dir='.length);
			if (!value) return { error: '--content-dir necesita una ruta' };
			contentDir = value;
		} else if (arg.startsWith('--')) {
			return { error: `opción desconocida: ${arg}` };
		} else {
			return { error: `argumento inesperado: ${arg}` };
		}
	}
	return { contentDir };
}

async function main(argv: string[]): Promise<number> {
	if (argv.includes('--help') || argv.includes('-h')) {
		printUsage();
		return 0;
	}
	const parsed = parseArgs(argv);
	if ('error' in parsed) {
		console.error(`content:validate · ${parsed.error}`);
		printUsage();
		return 2;
	}
	const contentDir = path.resolve(process.cwd(), parsed.contentDir ?? 'content');
	if (!fs.existsSync(contentDir) || !fs.statSync(contentDir).isDirectory()) {
		console.error(`content:validate · no existe el directorio ${contentDir}`);
		return 2;
	}

	const result = validateContentDir(contentDir);
	if (result.errors.length > 0) {
		console.error(
			`content:validate · ${result.errors.length} error(es) en ${result.filesChecked.length} archivo(s):`
		);
		for (const error of result.errors) {
			console.error(`  ${formatContentValidationError(error)}`);
		}
		return 1;
	}
	console.log(
		`content:validate · OK: ${result.filesChecked.length} archivo(s) validado(s): ` +
			result.filesChecked.join(', ')
	);
	return 0;
}

main(process.argv.slice(2))
	.then((code) => {
		process.exitCode = code;
	})
	.catch((error: unknown) => {
		console.error(
			`content:validate · error inesperado: ${error instanceof Error ? error.message : String(error)}`
		);
		process.exitCode = 2;
	});
