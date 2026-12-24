/**
 * `pnpm content:import phave [--file <ruta.json>]` · H-101 (ADR-013/ADR-033).
 * `pnpm content:import encounters [--file <dir>]` · H-207 (C-08).
 *
 * `encounters` valida y carga/actualiza `content.encounter_cards` desde
 * `content/phave/encounters` (por defecto) de forma idempotente: conserva las
 * fichas `status='reported'` y la `image_status='reported'`, y requiere la
 * PHaVE List ya importada (resuelve `sense_id` por rank/sense/form). Al
 * terminar bien registra la release, igual que `phave`.
 *
 * `phave` importa la PHaVE List oficial (`docs/referencias/phave/phave-list-2014.json`;
 * 150 verbos / 288 acepciones) de forma idempotente:
 * - valida TODO el archivo antes de escribir (si hay un error no se importa nada;
 *   el error nombra fila y campo);
 * - upsert por `reference_lists(id)`, `(lemma, kind)` y
 *   `(source_list_id, source_rank, source_sense_no)`;
 * - `learnability` queda nula y sin autor (RN-55);
 * - al terminar bien registra la release de contenido (tabla
 *   `content.content_releases`) que usan las sesiones de placement.
 *
 * `--file` sirve para importar una copia/fixture en tests. Usa `DATABASE_URL`
 * (para la base de tests: ejecuta con `DATABASE_URL=$TEST_DATABASE_URL`).
 *
 * Salida: 0 ok · 1 error de validación/import · 2 uso o entorno.
 */
import 'dotenv/config';
import path from 'node:path';
import process from 'node:process';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../src/lib/server/modules/content/infrastructure/schema';
import { createContentFor } from '../src/lib/server/modules/content/infrastructure/composition';
import {
	importPhaveFromFile,
	PhaveImportError
} from '../src/lib/server/modules/content/infrastructure/phave';
import {
	importEncountersFromDir,
	EncounterImportError
} from '../src/lib/server/modules/content/infrastructure/encounters';

const DEFAULT_PHAVE_FILE = 'docs/referencias/phave/phave-list-2014.json';
const DEFAULT_ENCOUNTERS_DIR = 'content/phave/encounters';

function printUsage(): void {
	console.error('Uso: pnpm content:import phave [--file <ruta.json>]');
	console.error('     pnpm content:import encounters [--file <dir de bandas>]');
}

function parseArgs(argv: string[]): { target: string; file: string | null } | { error: string } {
	let target: string | null = null;
	let file: string | null = null;
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index] ?? '';
		if (arg === '--file') {
			const value = argv[index + 1];
			if (!value || value.startsWith('--')) return { error: '--file necesita una ruta' };
			file = value;
			index += 1;
		} else if (arg.startsWith('--file=')) {
			const value = arg.slice('--file='.length);
			if (!value) return { error: '--file necesita una ruta' };
			file = value;
		} else if (arg.startsWith('--')) {
			return { error: `opción desconocida: ${arg}` };
		} else if (target === null) {
			target = arg;
		} else {
			return { error: `argumento inesperado: ${arg}` };
		}
	}
	if (!target) return { error: 'falta el destino de importación (phave o encounters)' };
	return { target, file };
}

async function main(argv: string[]): Promise<number> {
	if (argv.includes('--help') || argv.includes('-h')) {
		printUsage();
		return 0;
	}
	const parsed = parseArgs(argv);
	if ('error' in parsed) {
		console.error(`content:import · ${parsed.error}`);
		printUsage();
		return 2;
	}
	if (parsed.target !== 'phave' && parsed.target !== 'encounters') {
		console.error(
			`content:import · destino desconocido "${parsed.target}" (disponibles: phave, encounters)`
		);
		printUsage();
		return 2;
	}

	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		console.error('content:import · DATABASE_URL no está definido. Copia .env.example a .env.');
		return 2;
	}
	const inputPath = path.resolve(
		process.cwd(),
		parsed.file ?? (parsed.target === 'phave' ? DEFAULT_PHAVE_FILE : DEFAULT_ENCOUNTERS_DIR)
	);

	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const db = drizzle(pool, { schema });
		const content = createContentFor(db);

		if (parsed.target === 'encounters') {
			let result;
			try {
				result = await importEncountersFromDir({ db, dir: inputPath });
			} catch (error) {
				if (error instanceof EncounterImportError) {
					console.error('content:import · error de validación; no se ha importado nada:');
					for (const line of error.message.split('\n')) console.error(`  ${line}`);
					return 1;
				}
				throw error;
			}
			// Release de contenido: se registra solo si la importación terminó bien.
			try {
				const release = await content.releases.ensure();
				console.log(
					`content:import · encounters: ${result.total} fichas ` +
						`(insertadas ${result.inserted}, actualizadas ${result.updated}, ` +
						`sin cambios ${result.unchanged}, reportadas conservadas ${result.skippedReported}; ` +
						`versión ${result.contentVersion}).`
				);
				console.log(
					`content:release · ${release.id} (${release.commitSha.slice(0, 7)}) registrada: ` +
						`${JSON.stringify(release.summary)}`
				);
			} catch (error) {
				console.error(
					`content:import · el contenido se importó, pero no se pudo registrar la release: ` +
						`${error instanceof Error ? error.message : String(error)}. ` +
						'Reintenta la importación (es idempotente).'
				);
				return 1;
			}
			return 0;
		}

		let result;
		try {
			result = await importPhaveFromFile({ db, filePath: inputPath });
		} catch (error) {
			if (error instanceof PhaveImportError) {
				console.error('content:import · error de validación; no se ha importado nada:');
				for (const line of error.message.split('\n')) console.error(`  ${line}`);
				return 1;
			}
			throw error;
		}

		// Release de contenido (H-104/H-106 la referencian). Se registra solo si
		// la importación terminó bien.
		try {
			const release = await content.releases.ensure();
			console.log(
				`content:import · phave: ${result.verbs} verbos y ${result.senses} acepciones ` +
					`(${result.referenceListId}, versión ${result.version}, ${result.importedAt.toISOString()}).`
			);
			console.log(
				`content:release · ${release.id} (${release.commitSha.slice(0, 7)}) registrada: ` +
					`${JSON.stringify(release.summary)}`
			);
		} catch (error) {
			console.error(
				`content:import · el contenido se importó, pero no se pudo registrar la release: ` +
					`${error instanceof Error ? error.message : String(error)}. ` +
					'Reintenta la importación (es idempotente).'
			);
			return 1;
		}
		return 0;
	} catch (error) {
		console.error(
			`content:import · error inesperado: ${error instanceof Error ? error.message : String(error)}`
		);
		return 1;
	} finally {
		await pool.end();
	}
}

main(process.argv.slice(2))
	.then((code) => {
		process.exitCode = code;
	})
	.catch((error: unknown) => {
		console.error(`content:import · error inesperado: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
