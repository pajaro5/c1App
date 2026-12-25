/**
 * H-306 · Fuente de textos legales desde `content/legal/`.
 *
 * Lee `privacy-notice-v1.md` (aviso EN sencillo) y `privacy-notice-v1.es.md`
 * (versión legal ES) y los parsea con `domain/legal.ts`. Sin BD, sin red y sin
 * credenciales. Si alguno falta o no se puede leer devuelve `null`: el servicio
 * decide (el gate de auth puede usar la versión constante como fallback; la
 * ruta `/legal/...` responde 404). La ruta del directorio se puede inyectar
 * (`legalDir`) para tests; por defecto `content/legal` bajo `process.cwd()`
 * (igual que `content/notifications` o `content/phave/encounters`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { LegalDocumentSource } from '../../../ports/content';
import { PRIVACY_NOTICE_DOCUMENT_VERSION } from '../../../../shared/legal';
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
	const englishFile = path.join(legalDir, `${PRIVACY_NOTICE_DOCUMENT_VERSION}.md`);
	const spanishFile = path.join(legalDir, `${PRIVACY_NOTICE_DOCUMENT_VERSION}.es.md`);

	return {
		async readPrivacyNotice() {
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
