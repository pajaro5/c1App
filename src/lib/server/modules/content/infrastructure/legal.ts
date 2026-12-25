/**
 * H-306 / #231 · Fuente de textos legales desde `content/legal/`.
 *
 * Lee `<versión>.md` (aviso EN sencillo) y `<versión>.es.md` (versión legal ES)
 * y los parsea con `domain/legal.ts`. Sin BD, sin red y sin credenciales. Si
 * alguno falta o no se puede leer devuelve `null`: el servicio decide (el gate
 * de auth puede usar la versión constante como fallback; la ruta `/legal/...`
 * responde 404). La versión debe estar en `PRIVACY_NOTICE_DOCUMENT_VERSIONS`
 * (v1 registro + v2 vigente; nunca se lee una ruta arbitraria). La ruta del
 * directorio se puede inyectar (`legalDir`) para tests; por defecto
 * `content/legal` bajo `process.cwd()` (igual que `content/notifications`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { LegalDocumentSource } from '../../../ports/content';
import {
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DOCUMENT_VERSIONS
} from '../../../../shared/legal';
import { parseLegalMarkdown } from '../domain/legal';

export interface LegalDocumentSourceOptions {
	/** Directorio de textos legales (por defecto `content/legal`). */
	legalDir?: string;
}

export function defaultLegalDir(): string {
	return path.join(process.cwd(), 'content', 'legal');
}

export function createLegalDocumentSource(
	options: LegalDocumentSourceOptions = {}
): LegalDocumentSource {
	const legalDir = path.resolve(options.legalDir ?? defaultLegalDir());

	return {
		async readPrivacyNotice(documentVersion = PRIVACY_NOTICE_DOCUMENT_VERSION) {
			if (!(PRIVACY_NOTICE_DOCUMENT_VERSIONS as readonly string[]).includes(documentVersion)) {
				return null;
			}
			const englishFile = path.join(legalDir, `${documentVersion}.md`);
			const spanishFile = path.join(legalDir, `${documentVersion}.es.md`);
			try {
				const [englishText, spanishText] = await Promise.all([
					fs.readFile(englishFile, 'utf8'),
					fs.readFile(spanishFile, 'utf8')
				]);
				return {
					english: parseLegalMarkdown(englishText),
					spanish: parseLegalMarkdown(spanishText)
				};
			} catch {
				return null;
			}
		}
	};
}
