/**
 * H-502 Â· Planificar antes de escribir (`lectura-escritura.md` Â§4.1/Â§4.1.1).
 *
 * Content: valida `content/writing/genres.yaml` (+1 â†’ `content:validate` 89)
 * y expone `getContent().writingPlan.genres()` (gÃ©neros/plantillas/paragraphs).
 * No expone chunks ni C1:
 * - Chunks = marcos C-07 (FunctionFrame) del repertorio; compatibilidad
 *   `frame.use` efectivo (`report`/`proposal` â†’ `report_proposal`) + register
 *   del gÃ©nero; los selecciona auth/planning (mÃ¡x 6). PHaVE/C-08 no se usan.
 * - C1 = 19 estructuras C-07 (`c07.catalog()`) con `register`; registro
 *   efectivo de plantilla (`-informal`/`-formal`/genre.register) y filtro
 *   RN-25 son de auth; email informal sin inversiÃ³n.
 * Sin BD/LLM; sin Ã­tems/claves/PII; sin textos de alumnos; sin archivos content
 * nuevos ni cambios a C-07/C-02/C-04/rÃºbrica/anclas.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { afterAll, describe, expect, it } from 'vitest';
import { CONTENT_DIR, closeContentTest, contentService } from './helpers';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	createWritingPlanContentSource,
	loadWritingPlanContent,
	WRITING_PLAN_CONTENT_RELATIVE
} from '../../../src/lib/server/modules/content/infrastructure/writing-plan-content';
import {
	WRITING_PLAN_GENRES,
	WRITING_PLAN_REGISTERS,
	type WritingPlanGenre
} from '../../../src/lib/server/modules/content/domain/writing-plan';

const tempDirs: string[] = [];
afterAll(async () => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	await closeContentTest();
});

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h502-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function genresErrors(result: { errors: ContentValidationError[] }): ContentValidationError[] {
	return result.errors.filter((error) =>
		error.file.replace(/\\/g, '/').includes('writing/genres.yaml')
	);
}

function withGenresMutation(mutate: (raw: string) => string): ContentValidationError[] {
	const dir = tempContentCopy();
	const filePath = path.join(dir, WRITING_PLAN_CONTENT_RELATIVE);
	fs.writeFileSync(
		filePath,
		mutate(fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')),
		'utf8'
	);
	const result = validateContentDir(dir, { displayRoot: dir });
	const errors = genresErrors(result);
	fs.rmSync(dir, { recursive: true, force: true });
	return errors;
}

const EFFECTIVE: Record<string, string[]> = {
	'letter-informal': ['informal'],
	'letter-formal': ['formal'],
	'essay-balanced': ['formal', 'neutral']
};

function effectiveRegister(genre: WritingPlanGenre, templateId: string): string[] {
	if (templateId.endsWith('-informal')) return ['informal'];
	if (templateId.endsWith('-formal')) return ['formal'];
	return templateId in EFFECTIVE ? EFFECTIVE[templateId] : genre.register;
}

/** `frame.use` efectivo acordado: report/proposal â†’ report_proposal; speaking no. */
function effectiveUse(genre: string): string {
	return genre === 'report' || genre === 'proposal' ? 'report_proposal' : genre;
}

describe('H-502 Â· genres.yaml validado y writingPlan.genres() (content:validate 89)', () => {
	it('content:validate real = 89; 5 gÃ©neros, plantillas/pÃ¡rrafos function/guide, register; email con formal e informal; API', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(
			result.filesChecked.some((file) => file.replace(/\\/g, '/').endsWith('writing/genres.yaml'))
		).toBe(true);

		const loaded = loadWritingPlanContent(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(1);
		expect(loaded.catalog).not.toBeNull();

		const source = createWritingPlanContentSource({ contentDir: CONTENT_DIR });
		const genres = await source.genres();
		expect(genres.map((genre) => genre.genre)).toEqual([...WRITING_PLAN_GENRES]);
		expect(genres).toHaveLength(5);
		for (const genre of genres) {
			expect([1, 2]).toContain(genre.part);
			expect(genre.register.length).toBeGreaterThan(0);
			for (const register of genre.register) {
				expect(WRITING_PLAN_REGISTERS as readonly string[]).toContain(register);
			}
			expect(genre.templates.length).toBeGreaterThan(0);
			for (const template of genre.templates) {
				expect(template.id.trim().length).toBeGreaterThan(0);
				expect(template.label.trim().length).toBeGreaterThan(0);
				expect(template.paragraphs.length).toBeGreaterThan(0);
				expect(template).not.toHaveProperty('register'); // sin campo nuevo por plantilla
				for (const paragraph of template.paragraphs) {
					expect(Object.keys(paragraph).sort()).toEqual(['function', 'guide']);
					expect(paragraph.function.trim().length).toBeGreaterThan(0);
					expect(paragraph.guide.trim().length).toBeGreaterThan(0);
				}
			}
			// Sin campos de Ã­tems/claves/feedback; solo plantillas/paragraphs.
			expect(genre).not.toHaveProperty('answer');
			expect(genre).not.toHaveProperty('keys');
			expect(genre).not.toHaveProperty('feedback');
		}
		const email = genres.find((genre) => genre.genre === 'email_letter')!;
		expect(email.templates.map((template) => template.id).sort()).toEqual([
			'letter-formal',
			'letter-informal'
		]);
		expect(email.register).toContain('informal');
		for (const genre of genres) {
			for (const template of genre.templates) {
				expect(template.paragraphs.some((paragraph) => paragraph.guide.length > 0)).toBe(true);
			}
		}

		// La API de content expone los mismos gÃ©neros (sin chunks ni C1).
		void contentService();
		const apiGenres = await contentService().writingPlan.genres();
		expect(apiGenres.map((genre) => genre.genre)).toEqual([...WRITING_PLAN_GENRES]);
		expect(apiGenres.find((genre) => genre.genre === 'essay')?.templates[0].id).toBe('essay-balanced');
		expect(apiGenres.find((genre) => genre.genre === 'email_letter')?.templates).toHaveLength(2);
		// No se exponen textos de Ã­tems ni claves; solo plantillas/pÃ¡rrafos.
		expect(JSON.stringify(apiGenres)).not.toMatch(/"(answer|answers|feedback|key|keys|items?)":/);
	});

	it('negativos de genres.yaml: gÃ©nero faltante/desconocido, register invÃ¡lido, pÃ¡rrafo sin guide, plantilla duplicada, campo desconocido, email sin informal', () => {
		const cases: Array<[string, (raw: string) => string, string]> = [
			[
				'falta review',
				(raw) => raw.replace(/^ {2}review:\n(?: {4}.*\n)*/m, ''),
				'genres: missing genre'
			],
			[
				'gÃ©nero desconocido',
				(raw) => raw.replace('genres:\n', 'genres:\n  poem:\n    part: 1\n'),
				'unknown genre'
			],
			[
				'register invÃ¡lido',
				(raw) => raw.replace('register: [formal, neutral]', 'register: [academic, neutral]'),
				'register: invalid value academic'
			],
			[
				'pÃ¡rrafo sin guide',
				(raw) => raw.replace(/guide: "[^"]*"/, 'guide: ""'),
				'guide: must be a non-empty string'
			],
			[
				'plantilla duplicada',
				(raw) => raw.replace('      - id: letter-informal', '      - id: letter-formal'),
				'id: duplicated "letter-formal"'
			],
			[
				'campo desconocido',
				(raw) => raw.replace('    reader:', '    chunkGenre: essay\n    reader:'),
				'genre: unknown field "chunkGenre"'
			],
			[
				'email sin informal',
				(raw) => raw.replace('      - id: letter-informal', '      - id: letter-other'),
				'templates: missing -informal template'
			]
		];
		for (const [label, mutate, expected] of cases) {
			const errors = withGenresMutation(mutate);
			expect(errors.some((error) => error.message.includes(expected)), label).toBe(true);
		}
	});
});

describe('H-502 Â· datos C-07 para chunks y C1 (sin cambios)', () => {
	// Se leen los YAML de C-07 (misma fuente que el import); c1_test no trae el
	// catÃ¡logo C-07 importado en este test de content. c07.catalog() ya expone
	// estos campos en la app (register/use/wave/seedOrder).
	const framesDoc = YAML.parse(
		fs.readFileSync(path.join(CONTENT_DIR, 'functions', 'frames.yaml'), 'utf8')
	) as {
		frames: Array<{ id: string; use: string[]; register: string[]; wave: 1 | 2; function: string }>;
	};
	const structuresDoc = YAML.parse(
		fs.readFileSync(path.join(CONTENT_DIR, 'grammar', 'structures.yaml'), 'utf8')
	) as {
		seed_order: string[];
		structures: Array<{ code: string; group: number; register: string[] }>;
	};
	const frames = framesDoc.frames;
	const structures = structuresDoc.structures.map((structure) => ({
		...structure,
		seedOrder: structuresDoc.seed_order.indexOf(structure.code) + 1
	}));

	it('chunks = marcos: frame.use efectivo (report/proposalâ†’report_proposal) + register del gÃ©nero; PHaVE no se usa', async () => {
		const content = contentService();
		expect(frames).toHaveLength(40);
		expect(structures).toHaveLength(19);
		const useTokens = [...new Set(frames.flatMap((frame) => frame.use))].sort();
		expect(useTokens).toEqual(['email_letter', 'essay', 'report_proposal', 'review', 'speaking']);
		expect(useTokens).not.toContain('report');
		expect(useTokens).not.toContain('proposal');
		for (const frame of frames) {
			expect(frame.wave === 1 || frame.wave === 2).toBe(true);
			expect(Array.isArray(frame.use)).toBe(true);
			expect(Array.isArray(frame.register)).toBe(true);
		}
		const genres = await content.writingPlan.genres();
		const reportProposalFrames = frames.filter(
			(frame) =>
				frame.use.includes('report_proposal') &&
				frame.register.some((register) => ['formal', 'neutral'].includes(register))
		);
		const expected: Record<string, number> = {
			essay: 30,
			email_letter: 9,
			review: 14,
			report: reportProposalFrames.length,
			proposal: reportProposalFrames.length
		};
		for (const genre of genres) {
			const fit = frames.filter(
				(frame) =>
					frame.use.includes(effectiveUse(genre.genre)) &&
					frame.register.some((register) => (genre.register as string[]).includes(register))
			);
			expect(fit.length, `${genre.genre} frames`).toBe(expected[genre.genre]);
			expect(fit.length).toBeGreaterThanOrEqual(2);
		}
	});

	it('C1: 19 estructuras con register; registro efectivo: informal â†’ 7 sin inversiÃ³n; formal â†’ 13; essay â†’ 19; seedOrder', async () => {
		const content = contentService();
		const genres = await content.writingPlan.genres();
		expect(structures).toHaveLength(19);
		for (const structure of structures) {
			expect(Array.isArray(structure.register)).toBe(true);
			expect(structure.register.length).toBeGreaterThan(0);
			expect([1, 2, 3, 4]).toContain(structure.group);
		}
		const eligible = (templateId: string): typeof structures => {
			const genre =
				templateId === 'letter-informal' || templateId === 'letter-formal'
					? genres.find((candidate) => candidate.genre === 'email_letter')!
					: genres.find((candidate) => candidate.templates.some((template) => template.id === templateId))!;
			const effective = effectiveRegister(genre, templateId);
			return structures.filter((structure) =>
				structure.register.some((register) => effective.includes(register))
			);
		};
		const informal = eligible('letter-informal');
		expect(informal).toHaveLength(7);
		expect(informal.some((structure) => structure.code.startsWith('GS.INV.'))).toBe(false);
		expect(informal.some((structure) => structure.code === 'GS.COND.INVERTED')).toBe(false);
		const formal = eligible('letter-formal');
		expect(formal).toHaveLength(13);
		expect(formal.some((structure) => structure.code === 'GS.INV.NOT_ONLY')).toBe(true);
		const essay = eligible('essay-balanced');
		expect(essay).toHaveLength(19);
		for (const list of [informal, formal, essay]) {
			const seeds = list.map((structure) => structure.seedOrder);
			expect(seeds).toEqual([...seeds].sort((a, b) => a - b));
		}
		expect(structures.find((structure) => structure.code === 'GS.INV.NOT_ONLY')?.register).toEqual([
			'formal',
			'neutral'
		]);
	});
});

