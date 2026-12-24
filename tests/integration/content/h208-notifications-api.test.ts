/**
 * H-208 · API de content para N-L1: `getContent().notifications.get('N-L1')` /
 * `list()` y `contentService().notifications`. Sin consultas a BD (las
 * plantillas se leen de `content/notifications`); no toca tablas.
 *
 * Contrato para auth/ui: `title`/`body`/`action` salen listos para in-app y
 * push (`{ title, body, url: action.href }`); `variables` vacío en N-L1;
 * `version` es la que notifications guarda en `template_version`; `get` no
 * distingue mayúsculas/minúsculas y devuelve null si no existe. `weekly-review`
 * no es un aviso y no sale por esta API.
 */
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import fs from 'node:fs';
import path from 'node:path';
import { closeContent, getContent } from '../../../src/lib/server/content';
import { REPO_ROOT, closeContentTest, contentService } from './helpers';

const N_L1_PATH = path.join(REPO_ROOT, 'content', 'notifications', 'n-l1-reminder.yaml');

afterAll(async () => {
	await closeContent();
	await closeContentTest();
});

describe('H-208 · getContent().notifications', () => {
	it('get("N-L1") devuelve la plantilla real con title/body/action y version; list() solo avisos', async () => {
		const raw = YAML.parse(fs.readFileSync(N_L1_PATH, 'utf8')) as {
			version: string;
			status: string;
			source: string;
			title: string;
			body: string;
			action: { label: string; href: string };
		};
		const app = getContent();
		const tpl = await app.notifications.get('N-L1');
		expect(tpl).not.toBeNull();
		expect(tpl).toMatchObject({
			template: 'N-L1',
			version: raw.version,
			status: raw.status,
			source: raw.source,
			channels: ['app', 'push'],
			variables: {},
			title: raw.title,
			body: raw.body,
			action: { label: raw.action.label, href: '/app/today' }
		});
		expect(tpl!.title.length).toBeLessThanOrEqual(60);
		expect(tpl!.body.length).toBeLessThanOrEqual(180);
		expect(tpl!.action.label.length).toBeLessThanOrEqual(24);

		// Idempotente y sin distinguir mayúsculas/minúsculas.
		expect(await app.notifications.get(' n-l1 ')).toEqual(tpl);
		expect(await app.notifications.get('N-L9')).toBeNull();
		expect(await app.notifications.get('weekly-review')).toBeNull();

		const list = await app.notifications.list();
		expect(list).toHaveLength(1);
		expect(list[0]).toEqual(tpl);

		// El servicio de scripts/tests (mismo contrato) devuelve lo mismo.
		const service = contentService();
		expect(await service.notifications.get('N-L1')).toEqual(tpl);
		expect(await service.notifications.list()).toEqual(list);
	});
});
