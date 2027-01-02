/**
 * H-401 Â· VerificaciÃ³n de C-02 para etapa 2 y Listening (content).
 *
 * Sin BD: lee `content/placement/` en runtime y valida fixtures copiados a un
 * temporal. **No imprime Ã­tems, opciones, transcripciones ni claves**; solo
 * estructura, conteos, referencias de audio y mensajes de validaciÃ³n por campo.
 *
 * C-02 validado (decisiÃ³n lead H-401): etapa 2 = UoE 1â€“4 + Reading 5 (14+14
 * Ã­tems; **sin Reading 7**, hueco de contenido/spec fuera de H-401); Listening
 * = LX1 (Part 1, 2 Ã­tems) + LX3 (Part 3, 4 Ã­tems), `plays: 2`, audio
 * `audio/lx1.mp3`/`audio/lx3.mp3`, transcripciÃ³n en `script` (`{speaker,text}`).
 * Las claves (`answer`/`answer_text`) viven en el YAML y las sirve el loader de
 * auth solo en servidor; content no las expone a cliente.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface Stage2Item {
	id: string;
	part: number;
	subskill?: string;
	options?: string[];
	answer?: number;
	answer_text?: string[];
	passage?: string;
	status?: string;
	[key: string]: unknown;
}
interface Stage2Doc {
	stage?: string;
	items: Stage2Item[];
	passages?: Array<{ id?: string; title?: string; text?: string }>;
	[key: string]: unknown;
}
interface ListeningDoc {
	plays?: number;
	extracts: Array<{
		id: string;
		part: number;
		variety?: string;
		voices?: Array<{ speaker?: string; description?: string }>;
		context?: string;
		audio?: string;
		script?: Array<{ speaker?: string; text?: string }>;
		items: Array<{ id: string; answer?: unknown; options?: string[]; [key: string]: unknown }>;
		[key: string]: unknown;
	}>;
	[key: string]: unknown;
}

function readYaml<T>(relative: string): T {
	return YAML.parse(fs.readFileSync(path.join(CONTENT_DIR, relative), 'utf8')) as T;
}

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h401-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function errorsFor(
	result: { errors: ContentValidationError[] },
	file: string,
	fragment: string
): ContentValidationError[] {
	return result.errors.filter(
		(error) => error.file.replace(/\\/g, '/').includes(file) && error.message.includes(fragment)
	);
}

describe('H-401 Â· C-02 etapa 2 (UoE 1â€“4/Reading 5)', () => {
	it('14+14 Ã­tems validados, partes 1â€“5 (sin Reading 7), calificables en servidor y con pasaje Part 5', () => {
		for (const [file, stage] of [
			['placement/stage2-easy.yaml', 'easy'],
			['placement/stage2-hard.yaml', 'hard']
		] as const) {
			const doc = readYaml<Stage2Doc>(file);
			expect(doc.stage, file).toBe(stage);
			expect(doc.items, file).toHaveLength(14);
			const parts = doc.items.map((item) => item.part);
			expect([...new Set(parts)].sort((a, b) => a - b), file).toEqual([1, 2, 3, 4, 5]);
			expect(parts.includes(7), `${file}: sin Reading 7 en C-02`).toBe(false);
			expect(doc.items.every((item) => item.status === 'validated'), file).toBe(true);
			// Claves solo en el dato servidor: Part 1/5 answer (MC) y Part 2/3/4 answer_text (abiertas).
			for (const item of doc.items) {
				expect(item.subskill, `${file}: ${item.id}`).toBeTruthy();
				if (item.part === 1 || item.part === 5) {
					expect(Array.isArray(item.options) && item.options.length === 4, item.id).toBe(true);
					expect(typeof item.answer === 'number', item.id).toBe(true);
					expect(item.answer_text, item.id).toBeUndefined();
				} else {
					expect(Array.isArray(item.answer_text) && item.answer_text.length > 0, item.id).toBe(true);
					expect(item.options, item.id).toBeUndefined();
					expect(item.answer, item.id).toBeUndefined();
				}
				if (item.part === 5) {
					expect(typeof item.passage === 'string' && item.passage.length > 0, item.id).toBe(true);
					const passage = (doc.passages ?? []).find((entry) => entry.id === item.passage);
					expect(passage, `${file}: pasaje de ${item.id}`).toBeTruthy();
					expect(typeof passage?.text === 'string' && passage.text.length > 0, file).toBe(true);
				}
			}
		}
	});
});

describe('H-401 Â· C-02 Listening (LX1/LX3, plays 2, audio y transcripciÃ³n)', () => {
	it('2 extractos (Part 1 y 3), 6 preguntas, plays=2, audio C-02 presente y no vacÃ­o, script con transcripciÃ³n', () => {
		const doc = readYaml<ListeningDoc>('placement/listening.yaml');
		expect(doc.plays).toBe(2);
		expect(doc.extracts).toHaveLength(2);
		expect(doc.extracts.map((extract) => extract.part).sort((a, b) => a - b)).toEqual([1, 3]);
		expect(doc.extracts.map((extract) => extract.id)).toEqual(['LX1', 'LX3']);
		expect(doc.extracts.reduce((total, extract) => total + extract.items.length, 0)).toBe(6);
		for (const extract of doc.extracts) {
			expect(extract.variety, extract.id).toBeTruthy();
			expect(Array.isArray(extract.voices) && extract.voices.length > 0, extract.id).toBe(true);
			expect(
				extract.voices?.every(
					(voice) =>
						typeof voice.speaker === 'string' &&
						voice.speaker.length > 0 &&
						typeof voice.description === 'string' &&
						voice.description.length > 0
				),
				extract.id
			).toBe(true);
			expect(typeof extract.context === 'string' && extract.context.length > 0, extract.id).toBe(true);
			expect(extract.audio, extract.id).toMatch(/^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.mp3$/);
			const audioPath = path.join(CONTENT_DIR, 'placement', extract.audio as string);
			expect(fs.existsSync(audioPath), extract.id).toBe(true);
			expect(fs.statSync(audioPath).size, `${extract.id}: audio no vacÃ­o`).toBeGreaterThan(0);
			// TranscripciÃ³n de review: `script` con lÃ­neas {speaker,text} (no hay campo transcript).
			expect(Array.isArray(extract.script) && extract.script.length > 0, extract.id).toBe(true);
			expect(
				extract.script?.every(
					(line) =>
						typeof line.speaker === 'string' &&
						line.speaker.length > 0 &&
						typeof line.text === 'string' &&
						line.text.length > 0
				),
				extract.id
			).toBe(true);
			expect(extract).not.toHaveProperty('transcript');
			for (const item of extract.items) {
				// Claves solo servidor: presentes en el YAML; el cliente no las recibe (auth/QA).
				expect(item.options?.length, item.id).toBeGreaterThanOrEqual(2);
				expect(item.answer, item.id).toBeDefined();
				expect(item.status, item.id).toBe('validated');
			}
		}
		// Audio C-02 pregenerado intacto: lx1/lx3 bajo content/placement/audio/.
		const audioFiles = fs.readdirSync(path.join(CONTENT_DIR, 'placement', 'audio'));
		expect(audioFiles).toEqual(expect.arrayContaining(['lx1.mp3', 'lx3.mp3']));
	});

	it('content:validate real = 80 y sin errores (C-02 audio/script/plays/partes)', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
	});
});

describe('H-401 Â· Negativos de validaciÃ³n C-02 (sin tocar el content real)', () => {
	it('plays fuera de 1â€“2, audio inexistente/ruta invÃ¡lida, script vacÃ­o y partes incorrectas fallan por campo', () => {
		const cases: Array<{
			label: string;
			file: string;
			fragment: string;
			mutate: (doc: ListeningDoc) => void;
		}> = [
			{
				label: 'plays=3',
				file: 'placement/listening.yaml',
				fragment: 'plays: must be an integer between 1 and 2',
				mutate: (doc) => {
					doc.plays = 3;
				}
			},
			{
				label: 'audio inexistente',
				file: 'placement/listening.yaml',
				fragment: 'audio: file not found or empty',
				mutate: (doc) => {
					doc.extracts[0]!.audio = 'audio/no-existe.mp3';
				}
			},
			{
				label: 'audio fuera de audio/',
				file: 'placement/listening.yaml',
				fragment: 'audio: must be a file under audio/',
				mutate: (doc) => {
					doc.extracts[0]!.audio = '../secret.mp3';
				}
			},
			{
				label: 'script vacÃ­o',
				file: 'placement/listening.yaml',
				fragment: 'script',
				mutate: (doc) => {
					doc.extracts[0]!.script = [];
				}
			},
			{
				label: 'partes incorrectas',
				file: 'placement/listening.yaml',
				fragment: 'extracts: must be Listening Part 1 and Part 3',
				mutate: (doc) => {
					doc.extracts[1]!.part = 2;
				}
			}
		];
		for (const testCase of cases) {
			const dir = tempContentCopy();
			const absolute = path.join(dir, testCase.file);
			const doc = YAML.parse(fs.readFileSync(absolute, 'utf8')) as ListeningDoc;
			testCase.mutate(doc);
			fs.writeFileSync(absolute, YAML.stringify(doc), 'utf8');
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				errorsFor(result, 'placement/listening.yaml', testCase.fragment).length,
				testCase.label
			).toBeGreaterThan(0);
			// Los errores nombran archivo/campo, nunca el contenido de un Ã­tem/clave.
			const messages = result.errors.map((error) => error.message).join('\n');
			expect(messages).not.toContain('speaker:');
			expect(messages).not.toContain('answer:');
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

