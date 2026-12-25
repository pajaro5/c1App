/**
 * H-306 · Textos legales versionados (aviso de privacidad; privacidad.md §3;
 * CU-01/CU-24; ADR-010; RN-69). Constantes compartidas cliente/servidor:
 * versión vigente, URLs públicas y etiqueta de borrador.
 *
 * - Aviso (inglés sencillo + versión legal en español): `privacy-notice-v1`.
 *   Archivos: `content/legal/privacy-notice-v1.md` y `.es.md`; el aviso EN se
 *   lee con `getContent().legal.privacyNotice()`; la versión legal ES se sirve
 *   como HTML en `GET /legal/privacy-notice-v1.es` (sin PDF: `pdfUrl: null`).
 * - `llm_transfer`: el prompt de transferencia a DeepSeek (China) es copy de
 *   UI versionada con `llm-transfer-v1`; no es un archivo de `content/legal`.
 * - Los textos son **borrador para revisión de Pablo** (no es asesoría legal
 *   ni están aprobados). Si cambian de fondo, se sube la versión
 *   (`privacy-notice-v2`, …) y se vuelve a pedir el consentimiento.
 */
export const PRIVACY_NOTICE_DOCUMENT_VERSION = 'privacy-notice-v1';

/** Documento del aviso de privacidad (EN) y su versión legal (ES) en `/legal/`. */
export const PRIVACY_NOTICE_ENGLISH_URL = '/legal/privacy-notice-v1';
export const PRIVACY_NOTICE_LEGAL_ES_URL = '/legal/privacy-notice-v1.es';

/** Versión del prompt de consentimiento `llm_transfer` (copy de UI). */
export const LLM_TRANSFER_DOCUMENT_VERSION = 'llm-transfer-v1';

/** Etiqueta de borrador que acompaña al aviso (EN); la versión ES lleva la suya. */
export const PRIVACY_NOTICE_DRAFT_NOTICE =
	'Draft for review by Pablo — not legal advice and not approved.';

/** Ids de documento que sirve `GET /legal/[...doc]` (versión vigente). */
export const LEGAL_PAGE_DOCUMENTS = [
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	`${PRIVACY_NOTICE_DOCUMENT_VERSION}.es`
] as const;

export type LegalPageDocumentId = (typeof LEGAL_PAGE_DOCUMENTS)[number];
