/**
 * H-306 · Textos legales versionados (aviso de privacidad EN sencillo y su
 * versión legal en español; privacidad.md §3; CU-01/CU-24; ADR-041/H-410/
 * H-306; RN-69). Dominio puro: parser Markdown mínimo, validación de contenido
 * y render HTML sin dependencias (el PDF no es viable sin herramientas nuevas:
 * la versión legal ES se sirve como HTML en `GET /legal/privacy-notice-v2.es`; v1 queda como registro).
 *
 * - **Borrador para revisión de Pablo**: ambos textos llevan una línea de
 *   borrador; la validación exige que digan que son borrador, que no son
 *   asesoría legal y que no están aprobados. No se afirma aprobación legal.
 * - **Auditoría R-01/R-02**: los textos deben reflejar la evaluación IA
 *   definitiva (DeepSeek, China), la ausencia de tutor humano (sin
 *   "pending tutor confirmation") y que sin `llm_transfer` no hay evaluación IA
 *   ni banda. La validación rechaza afirmaciones viejas de tutor humano.
 * - Los errores de validación son mensajes genéricos (tema que falta, frase
 *   antigua detectada); nunca vuelcan el texto de los documentos.
 */
/** Límites mínimos de estructura (no de contenido de estudio). */
export const PRIVACY_NOTICE_LIMITS = {
	minSections: 6,
	minParagraphs: 12,
	minWordsEnglish: 350
} as const;

export interface LegalSection {
	heading: string;
	paragraphs: string[];
}

export interface ParsedLegalDocument {
	title: string;
	/** Línea de borrador (p. ej. «Draft for review by Pablo — …»), sin los `_`. */
	draftLine: string | null;
	/** Párrafos antes de la primera sección (sin la línea de borrador). */
	intro: string[];
	sections: LegalSection[];
}

export class LegalDocumentError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'LegalDocumentError';
	}
}

function cleanInline(text: string): string {
	return text
		.replace(/\*\*/g, '')
		.replace(/`/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Parser Markdown mínimo para los textos legales: `#` título, `##` secciones,
 * párrafos separados por línea en blanco y viñetas `- …` (cada una se expone
 * como un párrafo más, sin marcadores de formato ni `**`/backticks). La línea
 * `_…_` inicial se devuelve como `draftLine`.
 */
export function parseLegalMarkdown(markdown: string): ParsedLegalDocument {
	const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
	let title = '';
	let draftLine: string | null = null;
	const intro: string[] = [];
	const sections: LegalSection[] = [];
	let current: LegalSection | null = null;
	let buffer: string[] = [];
	let bulletContinuation = false;

	const flush = (): void => {
		if (buffer.length === 0) return;
		const text = cleanInline(buffer.join(' '));
		buffer = [];
		if (!text) return;
		if (current) current.paragraphs.push(text);
		else intro.push(text);
	};

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line) {
			flush();
			bulletContinuation = false;
			continue;
		}
		if (line.startsWith('## ')) {
			flush();
			bulletContinuation = false;
			current = { heading: cleanInline(line.slice(3)), paragraphs: [] };
			sections.push(current);
			continue;
		}
		if (line.startsWith('# ')) {
			flush();
			bulletContinuation = false;
			if (!title) title = cleanInline(line.slice(2));
			continue;
		}
		// Línea de borrador: `_…_` antes de la primera sección.
		if (!current && draftLine === null && /^_.*_$/.test(line)) {
			flush();
			draftLine = cleanInline(line.replace(/^_|_$/g, ''));
			continue;
		}
		if (/^[-*]\s+/.test(line)) {
			flush();
			const item = cleanInline(line.replace(/^[-*]\s+/, ''));
			if (item) {
				if (current) current.paragraphs.push(item);
				else intro.push(item);
			}
			bulletContinuation = true;
			continue;
		}
		if (bulletContinuation && buffer.length === 0) {
			// Continuación de una viñeta: se une a la última entrada.
			const target = current ? current.paragraphs : intro;
			const last = target.length - 1;
			if (last >= 0) target[last] = `${target[last]} ${cleanInline(line)}`.trim();
			continue;
		}
		bulletContinuation = false;
		buffer.push(line);
	}
	flush();
	return { title, draftLine, intro, sections };
}

interface TopicRule {
	label: string;
	pattern: RegExp;
}

const ENGLISH_TOPICS: TopicRule[] = [
	{ label: 'DigitalOcean', pattern: /\bDigitalOcean\b/ },
	{ label: 'Azure', pattern: /\bAzure\b/ },
	{ label: 'DeepSeek', pattern: /\bDeepSeek\b/ },
	{ label: 'China', pattern: /\bChina\b/ },
	{ label: 'Google (conditional)', pattern: /\bGoogle\b[^.\n]*\bonly if\b/ },
	{ label: 'no human tutor', pattern: /\bno human tutor\b/i },
	{ label: 'AI evaluation is the final evaluation', pattern: /\bfinal evaluation\b/i },
	{ label: 'without llm_transfer there is no AI evaluation', pattern: /\bnot evaluated by AI\b/i },
	{ label: 'without llm_transfer there is no band', pattern: /\bdo not receive a band\b/i },
	{ label: 'DeepSeek cannot delete what it received', pattern: /\bcannot delete\b/i },
	{ label: 'retention 90 days', pattern: /\b90 days\b/i },
	{ label: 'retention 30 days', pattern: /\b30 days\b/i },
	{ label: 'retention 5 years', pattern: /\b5 years\b/i },
	{ label: 'retention 24 months', pattern: /\b24 months\b/i },
	{ label: 'retention 13 months', pattern: /\b13 months\b/i },
	{ label: 'inactive accounts 3 months', pattern: /\b3 months\b/i },
	{ label: 'deletion grace 7 days', pattern: /\b7 days\b/i },
	{ label: 'incident assessment 72 hours', pattern: /\b72 hours\b/i },
	{ label: 'right to export', pattern: /\bexport\b/i },
	{ label: 'right to delete', pattern: /\bdelete\b/i },
	{ label: 'right to rectify', pattern: /\brectif/i },
	{ label: 'right to withdraw consent', pattern: /\bwithdraw\b/i },
	{ label: 'inactive deletion automatic and without notice', pattern: /\bautomatically and without notice\b/i },
	{ label: 'data: email address', pattern: /\bemail address\b/i },
	{ label: 'data: timezone', pattern: /\btimezone\b/i },
	{ label: 'data: private reading passages', pattern: /\bpassage\b/i },
	{ label: 'data: voice recordings', pattern: /\bvoice recordings?\b/i },
	{ label: 'data: consent records', pattern: /\bconsent records?\b/i },
	{ label: 'encrypted backups', pattern: /\bencrypted backups\b/i }
];

const SPANISH_TOPICS: TopicRule[] = [
	{ label: 'DigitalOcean', pattern: /\bDigitalOcean\b/ },
	{ label: 'Azure', pattern: /\bAzure\b/ },
	{ label: 'DeepSeek', pattern: /\bDeepSeek\b/ },
	{ label: 'China', pattern: /\bChina\b/ },
	{ label: 'Google (condicional)', pattern: /\bGoogle\b[^.\n]*únicamente si/i },
	{ label: 'sin tutor humano', pattern: /\bno hay tutor humano\b/i },
	{ label: 'evaluación de IA definitiva', pattern: /\bevaluación de IA es la evaluación definitiva\b/i },
	{ label: 'sin llm_transfer no se evalúa con IA', pattern: /\bno se evalúan con IA\b/i },
	{ label: 'sin llm_transfer no hay banda', pattern: /\bno reciben banda\b/i },
	{ label: 'DeepSeek no puede borrar lo recibido', pattern: /\bno puede borrar\b/i },
	{ label: 'retención 90 días', pattern: /\b90 días\b/i },
	{ label: 'retención 30 días', pattern: /\b30 días\b/i },
	{ label: 'retención 5 años', pattern: /\b5 años\b/i },
	{ label: 'retención 24 meses', pattern: /\b24 meses\b/i },
	{ label: 'retención 13 meses', pattern: /\b13 meses\b/i },
	{ label: 'inactividad 3 meses', pattern: /\b3 meses\b/i },
	{ label: 'gracia de borrado 7 días', pattern: /\b7 días\b/i },
	{ label: 'evaluación de incidentes 72 horas', pattern: /\b72 horas\b/i },
	{ label: 'derecho a exportar', pattern: /\bExportar\b/i },
	{ label: 'derecho a borrar', pattern: /\bBorrar\b/i },
	{ label: 'derecho a rectificar', pattern: /\bRectificar\b/i },
	{ label: 'derecho a revocar', pattern: /\bRevocar\b/i },
	{ label: 'baja automática sin aviso', pattern: /\bautomáticamente y sin aviso\b/i },
	{ label: 'LOPDP Ecuador', pattern: /\bLOPDP\b/ },
	{ label: 'Ecuador', pattern: /\bEcuador\b/ },
	{ label: 'datos: correo', pattern: /\bcorreo electrónico\b/i },
	{ label: 'datos: pasajes de lectura', pattern: /\bpasaje\b/i },
	{ label: 'datos: grabaciones de voz', pattern: /\bgrabaciones de Speaking\b/i },
	{ label: 'datos: consentimientos', pattern: /\bconsentimientos\b/i },
	{ label: 'copias cifradas', pattern: /\bcopias (de seguridad )?cifradas\b/i }
];

/** Afirmaciones del modelo antiguo (tutor humano) que NO deben aparecer. */
const FORBIDDEN_ENGLISH: RegExp[] = [
	/\bpending\s+(?:the\s+|your\s+|a\s+)?tutor\b/i,
	/\bawaiting\s+(?:the\s+|your\s+|a\s+)?tutor\b/i,
	/\btutor\s+confirmation\b/i,
	/\btutor\s+(?:will|would|is going to|should)\s+(?:review|confirm|grade|check|evaluate)/i,
	/\b(?:reviewed|graded|confirmed|approved)\s+by\s+(?:a|your|the)\s+tutor\b/i,
	/\byour\s+tutor\b/i,
	/\buntil\s+(?:a\s+|the\s+)?tutor\s+(?:confirms|reviews|grades)\b/i
];

const FORBIDDEN_SPANISH: RegExp[] = [
	/\bpendiente\s+de\s+(?:la\s+)?(?:confirmación|revisión)\s+del\s+tutor\b/i,
	/\bpendiente\s+de\s+que\s+(?:un|el)\s+tutor\b/i,
	/\bconfirmación\s+del\s+tutor\b/i,
	/\bel\s+tutor\s+(?:revisará|confirmará|corregirá|evaluará|calificará)\b/i,
	/\b(?:tu|su)\s+tutor\b/i,
	/\brevisad[oa]\s+por\s+(?:un|el|tu)\s+tutor\b/i
];

const DRAFT_ENGLISH: TopicRule[] = [
	{ label: 'draft for review', pattern: /draft for review/i },
	{ label: 'not legal advice', pattern: /\bnot legal advice\b/i },
	{ label: 'not legally approved', pattern: /\bnot been legally approved\b/i }
];

const DRAFT_SPANISH: TopicRule[] = [
	{ label: 'borrador para revisión de Pablo', pattern: /borrador para revisión de pablo/i },
	{ label: 'no es asesoría legal', pattern: /\bno es asesoría legal\b/i },
	{ label: 'no aprobado', pattern: /\bno ha sido aprobado\b/i }
];

function countWords(markdown: string): number {
	return markdown
		.replace(/^[#_*`-]+\s*/gm, '')
		.trim()
		.split(/\s+/)
		.filter(Boolean).length;
}

/**
 * Valida un aviso de privacidad (EN o ES). Devuelve mensajes genéricos: nunca
 * incluye el texto ni la frase detectada. La versión del archivo se comprueba
 * aparte contra `PRIVACY_NOTICE_DOCUMENT_VERSION` (validate.ts).
 */
export function validatePrivacyNoticeDocument(
	kind: 'en' | 'es',
	markdown: string
): string[] {
	const errors: string[] = [];
	const label = kind === 'en' ? 'privacy notice (English)' : 'privacy notice (legal Spanish)';
	const doc = parseLegalMarkdown(markdown);
	if (!doc.title) errors.push(`${label}: missing title`);
	if (!doc.draftLine) errors.push(`${label}: missing draft line`);
	if (doc.intro.length === 0) errors.push(`${label}: missing intro`);
	if (doc.sections.length < PRIVACY_NOTICE_LIMITS.minSections) {
		errors.push(
			`${label}: expected at least ${PRIVACY_NOTICE_LIMITS.minSections} sections, found ${doc.sections.length}`
		);
	}
	const paragraphCount =
		doc.intro.length + doc.sections.reduce((sum, section) => sum + section.paragraphs.length, 0);
	if (paragraphCount < PRIVACY_NOTICE_LIMITS.minParagraphs) {
		errors.push(
			`${label}: expected at least ${PRIVACY_NOTICE_LIMITS.minParagraphs} paragraphs, found ${paragraphCount}`
		);
	}
	if (kind === 'en' && countWords(markdown) < PRIVACY_NOTICE_LIMITS.minWordsEnglish) {
		errors.push(`${label}: too short for the simple-English notice`);
	}

	for (const rule of kind === 'en' ? DRAFT_ENGLISH : DRAFT_SPANISH) {
		if (!rule.pattern.test(markdown)) {
			errors.push(`${label}: must state that it is a draft and not legal advice/approved (${rule.label})`);
		}
	}
	for (const rule of kind === 'en' ? ENGLISH_TOPICS : SPANISH_TOPICS) {
		if (!rule.pattern.test(markdown)) {
			errors.push(`${label}: missing required topic: ${rule.label}`);
		}
	}
	const forbidden = kind === 'en' ? FORBIDDEN_ENGLISH : FORBIDDEN_SPANISH;
	if (forbidden.some((pattern) => pattern.test(markdown))) {
		errors.push(
			`${label}: contains an outdated human-tutor claim (ADR-041/H-410/H-306: AI evaluation is final and there is no human tutor)`
		);
	}
	return errors;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * Documento HTML autónomo y sin scripts para la versión legal (o el aviso EN)
 * en `GET /legal/...`. Sin CSS inline ni recursos externos: la hoja externa
 * `/legal.css` (mismo origen) es la única; el contenido se escapa.
 *
 * H-306b · estructura: header (volver + h1 + borrador) → nav TOC generada de
 * los h2 con ids `legal-section-N` → body con secciones → footer con la
 * versión. Los `<h1>`, `<h2>` y `<strong>` de contenido se mantienen exactos
 * para no romper los tests de content; los ids de ancla viven en cada
 * `<section id="legal-section-N">` y el TOC enlaza a `#legal-section-N`.
 */
export function renderLegalHtmlDocument(
	doc: ParsedLegalDocument,
	language: 'en' | 'es',
	options: { documentId?: string } = {}
): string {
	const labels =
		language === 'es'
			? { back: 'C1 Advanced', tocAria: 'Contenido', tocTitle: 'Contenido' }
			: { back: 'C1 Advanced', tocAria: 'Contents', tocTitle: 'Contents' };
	const tocLabel = (heading: string, index: number): string =>
		/^\d+[.)]\s/.test(heading) ? heading : `${index + 1}. ${heading}`;
	const parts: string[] = [
		'<!doctype html>',
		`<html lang="${language}">`,
		'<head>',
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		`<title>${escapeHtml(doc.title)}</title>`,
		'<link rel="stylesheet" href="/legal.css">',
		'</head>',
		'<body>',
		'<main class="legal" id="legal">',
		'<div class="legal__wrap" id="legal-wrap">',
		'<header class="legal__header" id="legal-header">',
		`<a class="legal__back" id="legal-back" href="/"><span aria-hidden="true">←</span> ${labels.back}</a>`,
		`<h1>${escapeHtml(doc.title)}</h1>`
	];
	if (doc.draftLine) {
		parts.push(`<p class="legal__draft"><strong>${escapeHtml(doc.draftLine)}</strong></p>`);
	}
	parts.push('</header>');
	parts.push(
		`<nav class="legal__toc" id="legal-toc" aria-label="${labels.tocAria}">`,
		`<h2 class="legal__toc-title">${labels.tocTitle}</h2>`,
		'<ol>'
	);
	doc.sections.forEach((section, index) => {
		parts.push(
			`<li><a href="#legal-section-${index + 1}">${escapeHtml(tocLabel(section.heading, index))}</a></li>`
		);
	});
	parts.push('</ol>', '</nav>', '<div class="legal__body" id="legal-body">');
	for (const paragraph of doc.intro) parts.push(`<p>${escapeHtml(paragraph)}</p>`);
	doc.sections.forEach((section, index) => {
		parts.push(
			`<section class="legal__section" id="legal-section-${index + 1}">`,
			`<h2>${escapeHtml(section.heading)}</h2>`
		);
		for (const paragraph of section.paragraphs) parts.push(`<p>${escapeHtml(paragraph)}</p>`);
		parts.push('</section>');
	});
	if (options.documentId) {
		parts.push(
			`<footer class="legal__footer" id="legal-footer"><p>${escapeHtml(options.documentId)}</p></footer>`
		);
	}
	parts.push('</div>', '</div>', '</main>', '</body>', '</html>');
	return `${parts.join('\n')}\n`;
}
