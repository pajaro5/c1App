/**
 * H-306 / #231 · Textos legales versionados (aviso de privacidad; privacidad.md
 * §3; CU-01/CU-24; ADR-010; RN-69). Constantes compartidas cliente/servidor:
 * versión vigente, versiones históricas, URLs públicas y etiqueta de borrador.
 *
 * - **Vigente**: `privacy-notice-v2` (docs-v0.8.44). Archivos:
 *   `content/legal/privacy-notice-v2.md` y `.es.md`; el aviso EN se lee con
 *   `getContent().legal.privacyNotice()`; la versión legal ES se sirve como
 *   HTML en `GET /legal/privacy-notice-v2.es` (sin PDF: `pdfUrl: null`).
 * - **Registro histórico**: `privacy-notice-v1` se conserva en
 *   `content/legal/privacy-notice-v1*.md` y se puede leer/servir en
 *   `GET /legal/privacy-notice-v1[.es]` (solo registro; NO es la versión
 *   activa). `content:validate` valida v1 y v2 (4 archivos legales).
 * - **H-306**: aceptar la versión vigente guarda `privacy-notice-v2` en
 *   `identity.consents`; quien tenga v1 activo vuelve a aceptar (el grant de
 *   identity revoca la fila v1 y crea una nueva v2, sin editar la anterior).
 * - `llm_transfer`: el prompt de transferencia a DeepSeek (China) es copy de
 *   UI versionada con `llm-transfer-v1`; no es un archivo de `content/legal`
 *   (el texto v2 no cambia el prompt: sigue `llm-transfer-v1`).
 * - Los textos son **borrador para revisión de Pablo** (no es asesoría legal
 *   ni están aprobados). Si cambian de fondo, se sube la versión
 *   (`privacy-notice-v3`, …) y se vuelve a pedir el consentimiento.
 */
export const PRIVACY_NOTICE_DOCUMENT_VERSION = 'privacy-notice-v2';

/** Versiones que se conservan en `content/legal` (registro + vigente). */
export const PRIVACY_NOTICE_DOCUMENT_VERSIONS = [
	'privacy-notice-v1',
	'privacy-notice-v2'
] as const;

/** Documento del aviso de privacidad vigente (EN) y su versión legal (ES). */
export const PRIVACY_NOTICE_ENGLISH_URL = '/legal/privacy-notice-v2';
export const PRIVACY_NOTICE_LEGAL_ES_URL = '/legal/privacy-notice-v2.es';

/** Versión del prompt de consentimiento `llm_transfer` (copy de UI). */
export const LLM_TRANSFER_DOCUMENT_VERSION = 'llm-transfer-v1';

/** Etiqueta de borrador que acompaña al aviso (EN); la versión ES lleva la suya. */
export const PRIVACY_NOTICE_DRAFT_NOTICE =
	'Draft for review by Pablo — not legal advice and not approved.';

/**
 * Ids de documento que sirve `GET /legal/[...doc]`: v1 (registro histórico) y
 * v2 (vigente), en inglés y en español.
 */
export const LEGAL_PAGE_DOCUMENTS = [
	'privacy-notice-v1',
	'privacy-notice-v1.es',
	'privacy-notice-v2',
	'privacy-notice-v2.es'
] as const;

export type LegalPageDocumentId = (typeof LEGAL_PAGE_DOCUMENTS)[number];
