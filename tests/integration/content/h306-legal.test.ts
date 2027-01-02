/**
 * H-306 / #231 Â· Textos legales versionados (privacidad.md Â§3; CU-01/CU-24;
 * ADR-041/H-410/H-306). Sin consultas a BD: los textos viven en `content/legal/`.
 *
 * Cubre: `content:validate` en **89 archivos** (20 + v1 + v2 legales + 3 C-07 + 50 de H-410), v2
 * vigente y v1 como registro histÃ³rico; `getContent().legal.privacyNotice()`
 * devuelve **v2** (`privacy-notice-v2`: versiÃ³n, borrador, shape estructurado
 * EN, enlace ES v2, pdfUrl null, temas de privacidad Â§3 y auditorÃ­a R-01/R-02);
 * `legal.page()` sirve v1 y v2 (EN/ES) con HTML autÃ³nomo y 404 para ids
 * desconocidos/traversal; validaciÃ³n negativa (tema que falta, lÃ­nea de
 * borrador ausente, afirmaciones viejas de tutor humano) y fallback cuando
 * faltan los textos (privacyNotice lanza; page null). Sin Ã­tems/claves; no se
 * copia el texto de los avisos a este archivo (solo se comprueban temas).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
	LEGAL_PAGE_DOCUMENTS,
	LLM_TRANSFER_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DOCUMENT_VERSIONS,
	PRIVACY_NOTICE_DRAFT_NOTICE,
	PRIVACY_NOTICE_ENGLISH_URL,
	PRIVACY_NOTICE_LEGAL_ES_URL
} from '../../../src/lib/shared/legal';
import {
	parseLegalMarkdown,
	renderLegalHtmlDocument,
	validatePrivacyNoticeDocument
} from '../../../src/lib/server/modules/content/domain/legal';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import { createContentFor } from '../../../src/lib/server/modules/content/infrastructure/composition';
import { closeContent, getContent } from '../../../src/lib/server/content';
import { CONTENT_DIR, REPO_ROOT, closeContentTest, contentService, db } from './helpers';

const LEGAL_DIR = path.join(CONTENT_DIR, 'legal');
const V2_EN = path.join(LEGAL_DIR, `${PRIVACY_NOTICE_DOCUMENT_VERSION}.md`);
const V2_ES = path.join(LEGAL_DIR, `${PRIVACY_NOTICE_DOCUMENT_VERSION}.es.md`);
const V1_EN = path.join(LEGAL_DIR, 'privacy-notice-v1.md');
const V1_ES = path.join(LEGAL_DIR, 'privacy-notice-v1.es.md');

afterAll(async () => {
	await closeContent();
	await closeContentTest();
});

function noticeText(notice: {
	title: string;
	intro: string;
	sections: Array<{ heading: string; paragraphs: string[] }>;
}): string {
	return [
		notice.title,
		notice.intro,
		...notice.sections.flatMap((section) => [section.heading, ...section.paragraphs])
	].join('\n');
}

const ES_TOPICS = [
	'DigitalOcean',
	'Azure',
	'DeepSeek',
	'China',
	'Google',
	'LOPDP',
	'Ecuador',
	'90 dÃ­as',
	'30 dÃ­as',
	'5 aÃ±os',
	'24 meses',
	'13 meses',
	'3 meses',
	'7 dÃ­as',
	'72 horas',
	'no se evalÃºan con IA',
	'no reciben banda',
	'no puede borrar',
	'Exportar',
	'Borrar',
	'Rectificar',
	'Revocar'
] as const;

describe('H-306 / #231 Â· content:validate con textos legales v1 (registro) y v2 (vigente) â€” 89 archivos (incluye C-07, H-410, H-304 y H-411)', () => {
	it('el content/ actual valida sin errores y cuenta los cuatro textos legales', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: REPO_ROOT });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(101); // 94 main + LP3 (43) + speaking (44) + reading P8 (45) + error-review (48) + part1 (59) + H-810 prompts (47)
		for (const file of [
			'content/legal/privacy-notice-v1.md',
			'content/legal/privacy-notice-v1.es.md',
			'content/legal/privacy-notice-v2.md',
			'content/legal/privacy-notice-v2.es.md'
		]) {
			expect(result.filesChecked).toContain(file);
		}
		// 12 base + 6 bandas C-08 + 3 C-07 + 2 notificaciones + 4 legales + 50 H-410
		// + 2 H-304 + 1 H-411 + 1 H-502 + 1 H-307 + 1 H-307-v2 + 2 H-503 + 1 H-613 + 1 H-504 + 2 H-501
// + 3 ficheros de contenido ya presentes en main (el 89 estaba obsoleto) + prompt listening-reflection-v1 (42)
		// + lp3.mp3 (43) + meaning-check-v1 (51/55) + speaking-practice-v1 (44) + reading-p8-v1 (45) + error-review-v1 (48) + exercise-generation-v1 + exercise-validation-v1 (H-810) = 100.
		expect(result.filesChecked).toHaveLength(12 + 6 + 3 + 2 + 4 + 50 + 2 + 1 + 1 + 1 + 1 + 2 + 1 + 1 + 2 + 3 + 1 + 2 + 2 + 1 + 2);
	});

	it('v2 (vigente) y v1 (registro) existen, estÃ¡n versionados y marcados como borrador (EN y ES)', () => {
		expect(PRIVACY_NOTICE_DOCUMENT_VERSION).toBe('privacy-notice-v2');
		expect(PRIVACY_NOTICE_DOCUMENT_VERSIONS).toEqual(['privacy-notice-v1', 'privacy-notice-v2']);
		for (const file of [V2_EN, V2_ES, V1_EN, V1_ES]) {
			expect(fs.existsSync(file), path.basename(file)).toBe(true);
		}
		for (const [kind, file] of [
			['en', V2_EN],
			['es', V2_ES],
			['en', V1_EN],
			['es', V1_ES]
		] as const) {
			const text = fs.readFileSync(file, 'utf8');
			expect(validatePrivacyNoticeDocument(kind, text), path.basename(file)).toEqual([]);
			expect(text, path.basename(file)).toMatch(/draft for review|borrador para revisiÃ³n/i);
			expect(text, path.basename(file)).toMatch(/not legal advice|no es asesorÃ­a legal/i);
			expect(text, path.basename(file)).toMatch(/not been legally approved|no ha sido aprobado/i);
		}
		expect(fs.readFileSync(V2_EN, 'utf8')).toContain('privacy-notice-v2');
		expect(fs.readFileSync(V2_ES, 'utf8')).toContain('privacy-notice-v2');
		expect(fs.readFileSync(V1_EN, 'utf8')).toContain('privacy-notice-v1');
		expect(fs.readFileSync(V1_ES, 'utf8')).toContain('privacy-notice-v1');
	});
});

describe('H-306 / #231 Â· getContent().legal.privacyNotice (v2 vigente; API para auth/ui)', () => {
	it('devuelve v2: versiÃ³n, borrador, EN estructurado (sin markdown), enlace ES v2 y pdfUrl null', async () => {
		const notice = await getContent().legal.privacyNotice();
		expect(notice.documentVersion).toBe(PRIVACY_NOTICE_DOCUMENT_VERSION);
		expect(notice.documentVersion).toBe('privacy-notice-v2');
		expect(LLM_TRANSFER_DOCUMENT_VERSION).toBe('llm-transfer-v1');
		expect(notice.status).toBe('draft');
		expect(notice.language).toBe('en');
		expect(notice.title).toBeTruthy();
		expect(notice.intro.length).toBeGreaterThan(40);
		expect(notice.sections.length).toBeGreaterThanOrEqual(6);
		for (const section of notice.sections) {
			expect(section.heading.length).toBeGreaterThan(0);
			expect(section.paragraphs.length).toBeGreaterThan(0);
			for (const paragraph of section.paragraphs) {
				// Estructura lista para pintar en <p>: sin markdown ni HTML.
				expect(paragraph).not.toMatch(/\*\*|`|^\s*#|^\s*-\s/);
				expect(paragraph).not.toMatch(/<[a-z]/i);
			}
		}
		expect(notice.draftNotice).toBe(PRIVACY_NOTICE_DRAFT_NOTICE);
		expect(notice.draftNotice).toMatch(/draft for review/i);
		expect(notice.draftNotice).toMatch(/not legal advice/i);
		expect(notice.draftNotice).toMatch(/not approved/i);
		expect(notice.pdfUrl).toBeNull();
		expect(notice.legalVersion).toMatchObject({
			language: 'es',
			url: PRIVACY_NOTICE_LEGAL_ES_URL,
			format: 'html',
			status: 'draft'
		});
		expect(notice.legalVersion.title).toMatch(/^Aviso de privacidad/);
		expect(notice.legalVersion.url).toBe('/legal/privacy-notice-v2.es');
		expect(PRIVACY_NOTICE_ENGLISH_URL).toBe('/legal/privacy-notice-v2');
	});

	it('el aviso EN v2 cubre privacidad Â§3 y auditorÃ­a R-01/R-02 (sin afirmar aprobaciÃ³n legal)', async () => {
		const notification = await getContent().legal.privacyNotice();
		const text = `${noticeText(notification)}\n${notification.draftNotice}`;
		// Proveedores y paÃ­ses.
		for (const provider of ['DigitalOcean', 'Azure', 'DeepSeek', 'China', 'Google']) {
			expect(text, provider).toContain(provider);
		}
		expect(text).toMatch(/only if/i); // Google condicional
		// Datos/fines; retenciÃ³n.
		for (const topic of [
			'email address',
			'timezone',
			'passage',
			'voice recordings',
			'consent records',
			'encrypted backups',
			'90 days',
			'30 days',
			'5 years',
			'24 months',
			'13 months',
			'3 months',
			'7 days',
			'72 hours',
			'automatically and without notice'
		]) {
			expect(text, topic).toContain(topic);
		}
		// Derechos.
		for (const right of ['export', 'delete', 'rectify', 'withdraw']) {
			expect(text.toLowerCase(), right).toContain(right);
		}
		// AuditorÃ­a R-01/R-02: IA definitiva, sin tutor humano, sin llm_transfer no hay evaluaciÃ³n IA;
		// DeepSeek no puede borrar lo ya enviado.
		expect(text).toMatch(/no human tutor/i);
		expect(text).toMatch(/final evaluation/i);
		expect(text).toMatch(/not evaluated by AI/i);
		expect(text).toMatch(/do not receive a band/i);
		expect(text).toMatch(/llm_transfer/);
		expect(text).toMatch(/cannot delete/i);
		expect(text).toMatch(/China/);
		// No quedan afirmaciones del modelo antiguo de tutor humano.
		expect(text).not.toMatch(/pending\s+(the\s+|your\s+)?tutor|awaiting\s+tutor|tutor\s+confirmation/i);
		expect(text).not.toMatch(/tutor\s+(will|would|should)\s+(review|confirm|grade)/i);
		expect(text).not.toMatch(/your\s+tutor/i);
		// Borrador.
		expect(text).toMatch(/draft for review/i);
		expect(text).toMatch(/not legal advice/i);
		expect(text).toMatch(/not been legally approved/i);
	});

	it('la versiÃ³n legal ES v2 cubre los mismos puntos y el enlace es su URL', async () => {
		const notice = await contentService().legal.privacyNotice();
		expect(notice.documentVersion).toBe('privacy-notice-v2');
		expect(notice.legalVersion.url).toBe('/legal/privacy-notice-v2.es');
		const page = await getContent().legal.page('privacy-notice-v2.es');
		expect(page).not.toBeNull();
		expect(page!.language).toBe('es');
		expect(page!.documentId).toBe('privacy-notice-v2.es');
		expect(page!.html).toContain('<html lang="es">');
		expect(page!.html).toContain('Aviso de privacidad');
		expect(page!.html).toMatch(/Borrador para revisiÃ³n de Pablo/);
		expect(page!.html).toMatch(/no es asesorÃ­a legal/);
		for (const topic of ES_TOPICS) {
			expect(page!.html, topic).toContain(topic);
		}
		expect(page!.html).toMatch(/no hay tutor humano/i);
		expect(page!.html).toContain('privacy-notice-v2');
		expect(page!.html).not.toMatch(/pendiente de confirmaciÃ³n del tutor|tu tutor|su tutor/i);
	});
});

describe('H-306 / #231 Â· pÃ¡ginas /legal: v2 vigente y v1 como registro histÃ³rico', () => {
	it('page(): v2 y v1 (EN/ES) devuelven HTML sin scripts; el registro v1 conserva su versiÃ³n', async () => {
		const app = getContent();
		expect([...LEGAL_PAGE_DOCUMENTS]).toEqual([
			'privacy-notice-v1',
			'privacy-notice-v1.es',
			'privacy-notice-v2',
			'privacy-notice-v2.es'
		]);
		for (const documentId of [
			'privacy-notice-v2',
			'privacy-notice-v2.es',
			'privacy-notice-v1',
			'privacy-notice-v1.es'
		]) {
			const page = await app.legal.page(documentId);
			expect(page, documentId).not.toBeNull();
			expect(page!.documentId).toBe(documentId);
			expect(page!.language).toBe(documentId.endsWith('.es') ? 'es' : 'en');
			expect(page!.html.startsWith('<!doctype html>')).toBe(true);
			expect(page!.html).toContain(`<html lang="${page!.language}">`);
			expect(page!.html).toContain('<meta charset="utf-8">');
			expect(page!.html).toMatch(/<h1>/);
			expect(page!.html).toMatch(/<h2>/);
			expect(page!.html).not.toMatch(/<script|onclick=|javascript:/i);
			expect(page!.html).toContain(documentId.replace('.es', ''));
		}

		const enV2 = await app.legal.page('privacy-notice-v2');
		expect(enV2!.html).toMatch(/Draft for review by Pablo/);
		expect(enV2!.html).toContain('privacy-notice-v2');
		const esV2 = await app.legal.page('privacy-notice-v2.es');
		expect(esV2!.html).toMatch(/<h1>Aviso de privacidad/);
		expect(esV2!.html).toMatch(/no hay tutor humano/i);

		// v1 es registro histÃ³rico: se sirve con su propia versiÃ³n y borrador.
		const enV1 = await app.legal.page('privacy-notice-v1');
		expect(enV1!.language).toBe('en');
		expect(enV1!.html).toMatch(/Draft for review by Pablo/);
		expect(enV1!.html).toContain('privacy-notice-v1');
		expect(enV1!.html).not.toContain('privacy-notice-v2');
		const esV1 = await app.legal.page('privacy-notice-v1.es');
		expect(esV1!.language).toBe('es');
		expect(esV1!.html).toMatch(/<h1>Aviso de privacidad/);
		expect(esV1!.html).toMatch(/Borrador para revisiÃ³n de Pablo/);
		expect(esV1!.html).toContain('privacy-notice-v1');
		// El texto v1 menciona v2 solo como ejemplo de versiÃ³n futura; su versiÃ³n
		// vigente declarada sigue siendo v1 y no sirve el documento v2.
		expect(esV1!.html).toMatch(/versiÃ³n vigente de este documento es privacy-notice-v1/i);

		// v2 es la versiÃ³n activa de la API.
		expect((await app.legal.privacyNotice()).documentVersion).toBe('privacy-notice-v2');

		for (const bad of [
			'',
			'privacy-notice-v3',
			'privacy-notice-v3.es',
			'privacy-notice-v1.es.md',
			'privacy-notice-v2.md',
			'../content/legal/privacy-notice-v2.es.md',
			'../../package.json',
			'legal/privacy-notice-v2.es'
		]) {
			expect(await app.legal.page(bad), JSON.stringify(bad)).toBeNull();
		}
	});

	it('render escapa HTML del contenido y mantiene la estructura parseada (2 args)', () => {
		const parsed = parseLegalMarkdown(
			'# TÃ­tulo\n\n_Borrador._\n\nIntro con <b>etiqueta</b>.\n\n## SecciÃ³n\n\nTexto & mÃ¡s.\n\n- ViÃ±eta **uno**\n- ViÃ±eta dos\n'
		);
		expect(parsed.title).toBe('TÃ­tulo');
		expect(parsed.draftLine).toBe('Borrador.');
		expect(parsed.sections[0]?.paragraphs).toEqual(['Texto & mÃ¡s.', 'ViÃ±eta uno', 'ViÃ±eta dos']);
		const html = renderLegalHtmlDocument(parsed, 'es');
		expect(html).toContain('Intro con &lt;b&gt;etiqueta&lt;/b&gt;.');
		expect(html).toContain('Texto &amp; mÃ¡s.');
		expect(html).not.toContain('<b>etiqueta</b>');
		expect(html).toContain('<strong>Borrador.</strong>');
	});
});

describe('H-306 / #231 Â· validaciÃ³n negativa y fallback si faltan los textos', () => {
	it('detecta temas ausentes, falta de borrador y afirmaciones viejas de tutor humano (sin volcar el texto)', () => {
		const en = fs.readFileSync(V2_EN, 'utf8');
		const es = fs.readFileSync(V2_ES, 'utf8');

		const noDigitalOcean = validatePrivacyNoticeDocument('en', en.replaceAll('DigitalOcean', 'Proveedor'));
		expect(noDigitalOcean.some((message) => message.includes('DigitalOcean'))).toBe(true);

		const oldTutor = validatePrivacyNoticeDocument(
			'en',
			`${en}\n\nYour tutor will review your essay and confirm the band.\n`
		);
		expect(oldTutor.some((message) => message.includes('outdated human-tutor claim'))).toBe(true);
		// El mensaje no incluye la frase ni el texto.
		expect(oldTutor.join('\n')).not.toContain('Your tutor will review');
		expect(oldTutor.join('\n')).not.toContain('DigitalOcean');

		const noDraft = validatePrivacyNoticeDocument(
			'en',
			en.replace(/_Draft for review by Pablo[^\n]*_/, '')
		);
		expect(noDraft.some((message) => message.includes('missing draft line'))).toBe(true);
		expect(noDraft.some((message) => message.includes('must state that it is a draft'))).toBe(true);

		const noHuman = validatePrivacyNoticeDocument(
			'es',
			es.replace(/no hay tutor humano/gi, 'el equipo')
		);
		expect(noHuman.some((message) => message.includes('sin tutor humano'))).toBe(true);

		const oldTutorEs = validatePrivacyNoticeDocument(
			'es',
			`${es}\n\nTu tutor revisarÃ¡ el ensayo y confirmarÃ¡ la banda.\n`
		);
		expect(oldTutorEs.some((message) => message.includes('outdated human-tutor claim'))).toBe(true);
		expect(oldTutorEs.join('\n')).not.toContain('Tu tutor revisarÃ¡');

		const noGoogle = validatePrivacyNoticeDocument('es', es.replaceAll('Google', 'Proveedor'));
		expect(noGoogle.some((message) => message.includes('Google'))).toBe(true);

		// El registro v1 tambiÃ©n tiene que seguir cumpliendo las reglas.
		expect(validatePrivacyNoticeDocument('en', fs.readFileSync(V1_EN, 'utf8'))).toEqual([]);
		expect(validatePrivacyNoticeDocument('es', fs.readFileSync(V1_ES, 'utf8'))).toEqual([]);
	});

	it('sin textos legales: privacyNotice() lanza LegalDocumentError y page() â†’ null', async () => {
		const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-legal-empty-'));
		try {
			const svc = createContentFor(db, { legalDir: emptyDir });
			await expect(svc.legal.privacyNotice()).rejects.toThrow(/no disponible/);
			expect(await svc.legal.page('privacy-notice-v2.es')).toBeNull();
			expect(await svc.legal.page('privacy-notice-v2')).toBeNull();
			expect(await svc.legal.page('privacy-notice-v1.es')).toBeNull();
		} finally {
			fs.rmSync(emptyDir, { recursive: true, force: true });
		}
	});
});


