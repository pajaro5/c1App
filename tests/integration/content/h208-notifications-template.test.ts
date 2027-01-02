/**
 * H-208 Â· plantillas de aviso N-L1 (`content/notifications/`) y su validaciÃ³n.
 *
 * Sin BD. Lee los YAML en runtime; los fixtures mutan copias temporales. No
 * copia Ã­tems/claves a este archivo (los textos de la plantilla se comprueban
 * por invariantes, no por literales).
 *
 * Cubre:
 * - `content:validate` real = 81 archivos (18 + N-L1 + weekly-review + 4 legales H-306/#231: v1 registro + v2 vigente + 3 C-07 + 50 de H-410);
 * - N-L1: `template`, `version`, `status`, `source`, `channels: [app, push]`,
 *   `variables: {}`, tÃ­tulo â‰¤ 60, cuerpo â‰¤ 180, acciÃ³n con href `/app/â€¦` y
 *   label â‰¤ 24; in-app y push usan los mismos textos;
 * - tono: ninguna plantilla del estudiante (N-L1 ni weekly-review) contiene
 *   "streak"/"missed"/"lost" (claves ni valores parseados, sin distinguir
 *   mayÃºsculas; `streaks` incluido);
 * - variables tipadas, placeholders declarados, contenido de aprendizaje
 *   rechazado en avisos, `when` de weekly-review con variables declaradas;
 * - API de content: `createNotificationTemplateSource` (get/list) y
 *   `getContent().notifications` en `h208-notifications-api.test.ts`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import { createNotificationTemplateSource } from '../../../src/lib/server/modules/content/infrastructure/notification-templates';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const NOTIFICATIONS_DIR = path.join(CONTENT_DIR, 'notifications');
const N_L1_FILE = 'n-l1-reminder.yaml';
const WEEKLY_FILE = 'weekly-review.yaml';
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface NotificationDoc {
	template?: string;
	version: string;
	status: string;
	source?: string;
	channels?: string[];
	variables: Record<string, string>;
	title?: string;
	body?: string;
	action?: { label: string; href: string };
	validated_by?: string | null;
	validated_at?: string | null;
	[key: string]: unknown;
}

function readNotification(file: string, dir = NOTIFICATIONS_DIR): NotificationDoc {
	return YAML.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as NotificationDoc;
}

function writeNotification(dir: string, file: string, doc: NotificationDoc | Record<string, unknown>): void {
	fs.writeFileSync(path.join(dir, file), YAML.stringify(doc));
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal todo lo que valida content:validate (incluidas notifications). */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h208-');
	for (const sub of ['subskills', 'guided-tasks', 'practice', 'placement', 'phave/encounters', 'notifications']) {
		fs.mkdirSync(path.join(dir, sub), { recursive: true });
	}
	fs.copyFileSync(path.join(CONTENT_DIR, 'exam-parts.yaml'), path.join(dir, 'exam-parts.yaml'));
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'subskills', 'subskills.yaml'),
		path.join(dir, 'subskills', 'subskills.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'guided-tasks', 'guided-tasks.yaml'),
		path.join(dir, 'guided-tasks', 'guided-tasks.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'practice', 'phave-practice.yaml'),
		path.join(dir, 'practice', 'phave-practice.yaml')
	);
	for (const entry of fs.readdirSync(path.join(CONTENT_DIR, 'placement'))) {
		if (!entry.endsWith('.yaml')) continue;
		fs.copyFileSync(
			path.join(CONTENT_DIR, 'placement', entry),
			path.join(dir, 'placement', entry)
		);
	}
	// H-401: el validador de listening comprueba que el audio C-02 existe.
	fs.cpSync(
		path.join(CONTENT_DIR, 'placement', 'audio'),
		path.join(dir, 'placement', 'audio'),
		{ recursive: true }
	);
	for (const entry of fs.readdirSync(path.join(CONTENT_DIR, 'phave', 'encounters'))) {
		if (!/^band-\d+\.yaml$/.test(entry)) continue;
		fs.copyFileSync(
			path.join(CONTENT_DIR, 'phave', 'encounters', entry),
			path.join(dir, 'phave', 'encounters', entry)
		);
	}
	for (const entry of fs.readdirSync(NOTIFICATIONS_DIR)) {
		if (!/\.ya?ml$/.test(entry)) continue;
		fs.copyFileSync(path.join(NOTIFICATIONS_DIR, entry), path.join(dir, 'notifications', entry));
	}
	// H-305: C-07 (marcos, estructuras y patrones).
	fs.mkdirSync(path.join(dir, 'functions'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'grammar'), { recursive: true });
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'functions', 'frames.yaml'),
		path.join(dir, 'functions', 'frames.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'grammar', 'structures.yaml'),
		path.join(dir, 'grammar', 'structures.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'grammar', 'patterns.yaml'),
		path.join(dir, 'grammar', 'patterns.yaml')
	);
	return dir;
}

function messagesFor(result: { errors: Array<{ file: string; message: string }> }, filePart: string): string[] {
	return result.errors
		.filter((error) => error.file.replace(/\\/g, '/').endsWith(filePart))
		.map((error) => error.message);
}

/** Recorre claves y strings de un YAML parseado (criterio de tono). */
function parsedStrings(value: unknown, out: string[] = []): string[] {
	if (typeof value === 'string') {
		out.push(value);
	} else if (Array.isArray(value)) {
		for (const entry of value) parsedStrings(entry, out);
	} else if (value !== null && typeof value === 'object') {
		for (const [key, entry] of Object.entries(value)) {
			out.push(key);
			parsedStrings(entry, out);
		}
	}
	return out;
}

describe('H-208 Â· N-L1 actual', () => {
	it('content:validate valida 81 archivos (incluye N-L1, weekly-review, textos legales, C-07, H-410, H-304 y H-411) y N-L1 cumple el contrato', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		for (const file of [
			'content/notifications/n-l1-reminder.yaml',
			'content/notifications/weekly-review.yaml',
			'content/legal/privacy-notice-v1.md',
			'content/legal/privacy-notice-v1.es.md',
			'content/legal/privacy-notice-v2.md',
			'content/legal/privacy-notice-v2.es.md'
		]) {
			expect(result.filesChecked).toContain(file);
		}

		const doc = readNotification(N_L1_FILE);
		expect(doc.template).toBe('N-L1');
		expect(doc.version).toBe('1.0.0');
		expect(['draft', 'validated']).toContain(doc.status);
		expect(['ai', 'author']).toContain(doc.source);
		expect(doc.channels).toEqual(['app', 'push']);
		expect(doc.variables).toEqual({});
		expect(doc.action?.href).toBe('/app/today');
		expect(doc.title?.trim().length).toBeGreaterThan(0);
		expect(doc.body?.trim().length).toBeGreaterThan(0);
		expect(doc.action?.label.trim().length).toBeGreaterThan(0);
		expect(doc.title!.length).toBeLessThanOrEqual(60);
		expect(doc.body!.length).toBeLessThanOrEqual(180);
		expect(doc.action!.label.length).toBeLessThanOrEqual(24);
		expect(doc.title).not.toContain('\n');
		expect(doc.body).not.toContain('\n');
	});

	it('ninguna plantilla del estudiante contiene "streak", "missed" ni "lost" (parseada, sin mayÃºsculas)', () => {
		const forbidden = /\b(streaks?|missed|lost)\b/i;
		for (const file of fs.readdirSync(NOTIFICATIONS_DIR).filter((entry) => /\.ya?ml$/.test(entry))) {
			const doc = readNotification(file);
			for (const text of parsedStrings(doc)) {
				expect(forbidden.test(text), `"${file}" contiene una palabra prohibida`).toBe(false);
			}
		}
		// El criterio cubre plurales y mayÃºsculas.
		expect(forbidden.test('Your STREAKS are safe')).toBe(true);
		expect(forbidden.test('You MISSED yesterday')).toBe(true);
		expect(forbidden.test('You lost the habit')).toBe(true);
		expect(forbidden.test('lost')).toBe(true);
	});
});

describe('H-208 Â· validador de notifications (fixtures)', () => {
	it('palabras prohibidas en tÃ­tulo/cuerpo/acciÃ³n de N-L1 y en weekly-review', () => {
		const dir = copyValidatedContent();
		const doc = readNotification(N_L1_FILE, path.join(dir, 'notifications'));
		doc.title = 'Do not break your streak';
		doc.body = 'You missed yesterday. You lost your progress.';
		doc.action = { label: 'Your STREAK awaits', href: '/app/today' };
		writeNotification(path.join(dir, 'notifications'), N_L1_FILE, doc);
		const messages = messagesFor(validateContentDir(dir), 'notifications/n-l1-reminder.yaml');
		expect(messages).toContain('title: must not contain "streak" (sin rachas ni culpa; notificaciones.md Â§1 y Â§8)');
		expect(messages).toContain('body: must not contain "missed" (sin rachas ni culpa; notificaciones.md Â§1 y Â§8)');
		expect(messages).toContain('body: must not contain "lost" (sin rachas ni culpa; notificaciones.md Â§1 y Â§8)');
		expect(
			messages.some((message) => message.startsWith('action.label: must not contain "streak"'))
		).toBe(true);

		const dir2 = copyValidatedContent();
		const weekly = readNotification(WEEKLY_FILE, path.join(dir2, 'notifications')) as Record<string, unknown>;
		weekly.note_line = 'You lost the thread this week.';
		writeNotification(path.join(dir2, 'notifications'), WEEKLY_FILE, weekly);
		expect(messagesFor(validateContentDir(dir2), 'notifications/weekly-review.yaml')).toContain(
			'note_line: must not contain "lost" (sin rachas ni culpa; notificaciones.md Â§1 y Â§8)'
		);

		// La palabra prohibida como clave tambiÃ©n se detecta.
		const dir3 = copyValidatedContent();
		const doc3 = readNotification(N_L1_FILE, path.join(dir3, 'notifications'));
		doc3.streak = 3;
		writeNotification(path.join(dir3, 'notifications'), N_L1_FILE, doc3);
		const keyMessages = messagesFor(validateContentDir(dir3), 'notifications/n-l1-reminder.yaml');
		expect(
			keyMessages.some((message) => message.includes('must not contain "streak"'))
		).toBe(true);
	});

	it('variables tipadas, placeholders declarados y sin contenido de aprendizaje en N-L1', () => {
		// Placeholder no declarado.
		const dir = copyValidatedContent();
		const doc = readNotification(N_L1_FILE, path.join(dir, 'notifications'));
		doc.body = 'Hi {{first_name}}, your session is ready.';
		writeNotification(path.join(dir, 'notifications'), N_L1_FILE, doc);
		expect(messagesFor(validateContentDir(dir), 'notifications/n-l1-reminder.yaml')).toContain(
			'body: placeholder "{{first_name}}" is not declared in variables'
		);

		// Variable declarada de tipo permitido y usada: vÃ¡lida.
		const dir2 = copyValidatedContent();
		const doc2 = readNotification(N_L1_FILE, path.join(dir2, 'notifications'));
		doc2.variables = { first_name: 'string' };
		doc2.body = 'Hi {{first_name}}, your session is ready.';
		writeNotification(path.join(dir2, 'notifications'), N_L1_FILE, doc2);
		expect(messagesFor(validateContentDir(dir2), 'notifications/n-l1-reminder.yaml')).toEqual([]);

		// Tipo desconocido.
		const dir3 = copyValidatedContent();
		const doc3 = readNotification(N_L1_FILE, path.join(dir3, 'notifications'));
		doc3.variables = { minutes: 'float' };
		writeNotification(path.join(dir3, 'notifications'), N_L1_FILE, doc3);
		expect(
			messagesFor(validateContentDir(dir3), 'notifications/n-l1-reminder.yaml').some(
				(message) => message.includes('variables.minutes') && message.includes('known variable type')
			)
		).toBe(true);

		// Tipo docente no permitido en un aviso.
		const dir4 = copyValidatedContent();
		const doc4 = readNotification(N_L1_FILE, path.join(dir4, 'notifications'));
		doc4.variables = { weak_skill: 'skill_name' };
		writeNotification(path.join(dir4, 'notifications'), N_L1_FILE, doc4);
		expect(
			messagesFor(validateContentDir(dir4), 'notifications/n-l1-reminder.yaml').some((message) =>
				message.startsWith('variables.weak_skill: type "skill_name" is not allowed')
			)
		).toBe(true);

		// Variable de contenido de aprendizaje rechazada.
		const dir5 = copyValidatedContent();
		const doc5 = readNotification(N_L1_FILE, path.join(dir5, 'notifications'));
		doc5.variables = { answer: 'string' };
		doc5.body = 'Your answer is {{answer}}.';
		writeNotification(path.join(dir5, 'notifications'), N_L1_FILE, doc5);
		const messages5 = messagesFor(validateContentDir(dir5), 'notifications/n-l1-reminder.yaml');
		expect(messages5).toContain(
			'variables.answer: must not hold learning content (only ids/text of the template)'
		);

		// Campo inesperado (p. ej. texto de contenido): strict lo rechaza.
		const dir6 = copyValidatedContent();
		const doc6 = readNotification(N_L1_FILE, path.join(dir6, 'notifications'));
		doc6.example = 'An example sentence with the target word.';
		writeNotification(path.join(dir6, 'notifications'), N_L1_FILE, doc6);
		expect(
			messagesFor(validateContentDir(dir6), 'notifications/n-l1-reminder.yaml').some((message) =>
				/examples?|Unrecognized/i.test(message)
			)
		).toBe(true);
	});

	it('longitudes push-safe, una lÃ­nea, acciÃ³n interna, canales y plantilla soportada', () => {
		const dir = copyValidatedContent();
		const doc = readNotification(N_L1_FILE, path.join(dir, 'notifications'));
		doc.title = 'x'.repeat(61);
		doc.body = 'y'.repeat(181);
		doc.action = { label: 'z'.repeat(25), href: 'https://example.test/app/today' };
		writeNotification(path.join(dir, 'notifications'), N_L1_FILE, doc);
		const longMessages = messagesFor(validateContentDir(dir), 'notifications/n-l1-reminder.yaml');
		expect(longMessages).toContain('title: must be 60 characters or fewer, found 61');
		expect(longMessages).toContain('body: must be 180 characters or fewer, found 181');
		expect(longMessages).toContain('action.label: must be 24 characters or fewer, found 25');
		expect(longMessages).toContain(
			'action.href: must be an internal app path starting with "/app/"'
		);

		const dir2 = copyValidatedContent();
		const doc2 = readNotification(N_L1_FILE, path.join(dir2, 'notifications'));
		doc2.title = 'Line one\nLine two';
		doc2.body = 'Line one\nLine two';
		doc2.action = { label: 'Open Today', href: '/other/todo' };
		writeNotification(path.join(dir2, 'notifications'), N_L1_FILE, doc2);
		const lineMessages = messagesFor(validateContentDir(dir2), 'notifications/n-l1-reminder.yaml');
		expect(lineMessages).toContain('title: must be a single line');
		expect(lineMessages).toContain('body: must be a single line');
		expect(lineMessages).toContain('action.href: must be an internal app path starting with "/app/"');

		// Canales: app obligatorio, sin email en N-L1, sin duplicados.
		const dir3 = copyValidatedContent();
		const doc3 = readNotification(N_L1_FILE, path.join(dir3, 'notifications'));
		doc3.channels = ['push'];
		writeNotification(path.join(dir3, 'notifications'), N_L1_FILE, doc3);
		expect(messagesFor(validateContentDir(dir3), 'notifications/n-l1-reminder.yaml')).toContain(
			'channels: must include "app"'
		);

		const dir4 = copyValidatedContent();
		const doc4 = readNotification(N_L1_FILE, path.join(dir4, 'notifications'));
		doc4.channels = ['app', 'email'];
		writeNotification(path.join(dir4, 'notifications'), N_L1_FILE, doc4);
		expect(messagesFor(validateContentDir(dir4), 'notifications/n-l1-reminder.yaml')).toContain(
			'channels: N-L1 supports only app and push'
		);

		const dir5 = copyValidatedContent();
		const doc5 = readNotification(N_L1_FILE, path.join(dir5, 'notifications'));
		doc5.channels = ['app', 'app'];
		writeNotification(path.join(dir5, 'notifications'), N_L1_FILE, doc5);
		expect(messagesFor(validateContentDir(dir5), 'notifications/n-l1-reminder.yaml')).toContain(
			'channels: must be unique'
		);

		// Solo N-L1 en R1; status validated exige validated_by/at.
		const dir6 = copyValidatedContent();
		const doc6 = readNotification(N_L1_FILE, path.join(dir6, 'notifications'));
		doc6.template = 'N-L2';
		doc6.status = 'validated';
		writeNotification(path.join(dir6, 'notifications'), N_L1_FILE, doc6);
		const templateMessages = messagesFor(validateContentDir(dir6), 'notifications/n-l1-reminder.yaml');
		expect(templateMessages).toContain(
			'template: only "N-L1" is supported in R1 (H-208), found "N-L2"'
		);
		expect(templateMessages).toContain('validated_by: is required when status is "validated"');
		expect(templateMessages).toContain('validated_at: is required when status is "validated"');
	});

	it('weekly-review: variables tipadas, placeholders y condiciones `when` declaradas', () => {
		const dir = copyValidatedContent();
		const doc = readNotification(WEEKLY_FILE, path.join(dir, 'notifications')) as Record<string, unknown>;
		doc.variables = {
			sessions_done: 'float',
			sessions_planned: 'int',
			best_skill: 'skill_name',
			best_subskill: 'string|null',
			adjusted_skill: 'skill_name|null',
			delta_points: 'int|null',
			weeks: 'int|null',
			path_gap: 'number|null',
			genre: 'genre_name|null',
			has_student_note: 'bool'
		};
		writeNotification(path.join(dir, 'notifications'), WEEKLY_FILE, doc);
		expect(
			messagesFor(validateContentDir(dir), 'notifications/weekly-review.yaml').some((message) =>
				message.includes('variables.sessions_done') && message.includes('known variable type')
			)
		).toBe(true);

		const dir2 = copyValidatedContent();
		const doc2 = readNotification(WEEKLY_FILE, path.join(dir2, 'notifications')) as Record<string, unknown>;
		doc2.note_line = 'Thank you for your note, {{unknown_var}}.';
		writeNotification(path.join(dir2, 'notifications'), WEEKLY_FILE, doc2);
		expect(messagesFor(validateContentDir(dir2), 'notifications/weekly-review.yaml')).toContain(
			'note_line: placeholder "{{unknown_var}}" is not declared in variables'
		);

		const dir3 = copyValidatedContent();
		const doc3 = readNotification(WEEKLY_FILE, path.join(dir3, 'notifications')) as Record<string, unknown>;
		doc3.went_well = [{ when: 'unknown_var > 2', text: 'Well done.' }];
		writeNotification(path.join(dir3, 'notifications'), WEEKLY_FILE, doc3);
		expect(messagesFor(validateContentDir(dir3), 'notifications/weekly-review.yaml')).toContain(
			'went_well.0.when: identifier "unknown_var" is not declared in variables'
		);
	});

	it('sin directorio notifications, la validaciÃ³n lo omite (fixtures sin plantillas)', () => {
		const dir = copyValidatedContent();
		fs.rmSync(path.join(dir, 'notifications'), { recursive: true, force: true });
		const result = validateContentDir(dir);
		expect(result.errors).toEqual([]);
		// 12 base + 6 bandas C-08 + 3 C-07 (sin notifications ni legales en la copia).
		expect(result.filesChecked).toHaveLength(21);
	});
});

describe('H-208 Â· fuente de plantillas (infrastructure)', () => {
	it('get/list: N-L1 real, weekly-review no es un aviso; ids desconocidos â†’ null; directorio ausente â†’ vacÃ­o', async () => {
		const source = createNotificationTemplateSource({ notificationsDir: NOTIFICATIONS_DIR });
		const list = await source.listTemplates();
		expect(list).toHaveLength(1);
		const nL1 = list[0]!;
		const raw = readNotification(N_L1_FILE);
		expect(nL1).toMatchObject({
			template: 'N-L1',
			version: raw.version,
			status: raw.status,
			source: raw.source,
			channels: ['app', 'push'],
			variables: {},
			title: raw.title,
			body: raw.body,
			action: { label: raw.action!.label, href: '/app/today' }
		});
		expect(list.some((tpl) => tpl.template === 'weekly-review')).toBe(false);
		expect(list.some((tpl) => tpl.title === undefined)).toBe(false);

		const emptyDir = tempDir('c1-notifications-empty-');
		const empty = createNotificationTemplateSource({ notificationsDir: emptyDir });
		expect(await empty.listTemplates()).toEqual([]);

		const missing = createNotificationTemplateSource({
			notificationsDir: path.join(emptyDir, 'does-not-exist')
		});
		expect(await missing.listTemplates()).toEqual([]);
	});

	it('plantilla con forma inesperada: error con archivo y nÃºmero de problemas, sin volcar el texto', async () => {
		const dir = tempDir('c1-notifications-bad-');
		const doc = readNotification(N_L1_FILE);
		doc.title = '';
		writeNotification(dir, 'broken.yaml', doc);
		const source = createNotificationTemplateSource({ notificationsDir: dir });
		await expect(source.listTemplates()).rejects.toThrow(
			/^content\/notifications\/broken\.yaml: forma inesperada \(\d+ problema\(s\)\)$/
		);
	});
});

