/**
 * Fuente de plantillas de aviso N-L1 (`content/notifications/n-l1-reminder.yaml`,
 * H-208). Lee en runtime (como C-08/practice) y expone la plantilla ya lista
 * para notifications: `title`/`body`/`action` se usan tal cual en in-app y en
 * el push (`{ title, body, url: action.href }`). N-L1 no tiene variables, así
 * que no hay sustitución que hacer; en plantillas futuras con variables, los
 * `{{...}}` solo pueden ser variables declaradas en el YAML.
 *
 * Los errores de carga nombran archivo y número de problema, nunca el texto.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { NotificationTemplate, NotificationTemplateSource } from '../../../ports/content';
import { notificationTemplateSchema } from './notification-schema';

export interface NotificationTemplateSourceOptions {
	/** Directorio de plantillas (por defecto `content/notifications`). */
	notificationsDir?: string;
}

export function createNotificationTemplateSource(
	options: NotificationTemplateSourceOptions = {}
): NotificationTemplateSource {
	const dir = options.notificationsDir ?? path.resolve(process.cwd(), 'content', 'notifications');
	let cache: NotificationTemplate[] | null = null;

	async function load(): Promise<NotificationTemplate[]> {
		if (cache) return cache;
		let entries: string[];
		try {
			entries = fs
				.readdirSync(dir)
				.filter((entry) => /\.ya?ml$/.test(entry))
				.sort();
		} catch {
			cache = [];
			return cache;
		}
		const templates: NotificationTemplate[] = [];
		for (const entry of entries) {
			const label = `content/notifications/${entry}`;
			let parsed: unknown;
			try {
				parsed = YAML.parse(fs.readFileSync(path.join(dir, entry), 'utf8'));
			} catch {
				throw new Error(`${label}: YAML inválido`);
			}
			if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
			if (!('template' in parsed)) continue; // plantillas de mensaje (weekly-review) no son avisos
			const result = notificationTemplateSchema.safeParse(parsed);
			if (!result.success) {
				throw new Error(`${label}: forma inesperada (${result.error.issues.length} problema(s))`);
			}
			const tpl = result.data;
			templates.push({
				template: tpl.template,
				version: tpl.version,
				status: tpl.status,
				source: tpl.source,
				channels: [...tpl.channels],
				variables: { ...tpl.variables },
				title: tpl.title,
				body: tpl.body,
				action: { label: tpl.action.label, href: tpl.action.href }
			});
		}
		templates.sort((a, b) => a.template.localeCompare(b.template));
		cache = templates;
		return cache;
	}

	return {
		listTemplates: () => load()
	};
}
