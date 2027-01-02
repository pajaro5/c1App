import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { acquireContentTestLock, closeContentTest, REPO_ROOT } from '../content/helpers';
import { getContent } from '../../../src/lib/server/content';
import {
  getCurrentConsentVersions,
  LLM_TRANSFER_DOCUMENT_VERSION,
  PRIVACY_NOTICE_DOCUMENT_VERSION,
} from '../../../src/lib/server/consents';
import {
  PRIVACY_NOTICE_DRAFT_NOTICE,
  PRIVACY_NOTICE_ENGLISH_URL,
  PRIVACY_NOTICE_LEGAL_ES_URL,
} from '../../../src/lib/shared/legal';

/**
 * H-306 · QA de integración de los textos legales/versionados (content):
 * aviso de privacidad v2 vigente en inglés sencillo y v1 como registro histórico y versión legal en español
 * (`privacidad.md` §3; CU-01/CU-24; auditoría R-01/R-02; ADR-041/RN-69).
 *
 * - `getContent().legal.privacyNotice()`: `document_version` y versión legal ES;
 *   estado **borrador** (no afirma aprobación legal); EN cubre datos/fines/
 *   proveedores y países (DigitalOcean, Azure EE. UU., DeepSeek China, Google),
 *   plazos (inactividad 3 meses, copias 30 días), derechos (exportar/borrar/
 *   rectificar/revocar) y que DeepSeek no puede borrar lo ya enviado; sin
 *   afirmaciones viejas de tutor humano ("pending tutor confirmation").
 * - `getContent().legal.page(...)`: HTML público EN/ES (`/legal/...`), versión y
 *   borrador; documento desconocido → null.
 * - `getCurrentConsentVersions()`: versiones vigentes (aviso desde content,
 *   `llm-transfer-v1`); constantes compartidas.
 * - `pnpm content:validate`: **81 archivos** (20 + 4 legales + 3 C-07 + 50 H-410 + 2 H-304 + 1 H-411), exit 0.
 * - v1 (registro histórico) sigue servible en `/legal/privacy-notice-v1[.es]`.
 *
 * No se copian textos legales completos a este test ni a mensajes: se comprueba
 * versión, estado, estructura, enlaces y palabras clave públicas; el enlace HTTP
 * real y la UI se prueban en `tests/e2e/h306-consents.e2e.ts`. Sin ítems/claves.
 */

describe('H-306 · textos legales versionados y versiones vigentes (content)', () => {
  beforeAll(async () => {
    await acquireContentTestLock();
  });

  afterAll(async () => {
    await closeContentTest();
  });

  test('privacyNotice(): versión, borrador, EN con proveedores/plazos/derechos y versión legal ES; sin tutor humano', async () => {
    const notice = await getContent().legal.privacyNotice();
    expect(notice.documentVersion, 'document_version').toBe(PRIVACY_NOTICE_DOCUMENT_VERSION);
    expect(notice.documentVersion).toBe('privacy-notice-v2');
    expect(notice.status, 'borrador para revisión de Pablo').toBe('draft');
    expect(notice.language).toBe('en');
    expect(notice.title, 'título EN').toMatch(/privacy notice/i);
    expect(notice.intro.trim().length, 'intro EN').toBeGreaterThan(40);
    expect(notice.sections.length, 'secciones EN').toBeGreaterThanOrEqual(6);
    for (const section of notice.sections) {
      expect(section.heading.trim().length, 'heading no vacío').toBeGreaterThan(3);
      expect(section.paragraphs.length, `párrafos de "${section.heading}"`).toBeGreaterThan(0);
      for (const paragraph of section.paragraphs) {
        expect(paragraph.trim().length, 'párrafo no vacío').toBeGreaterThan(10);
      }
    }
    expect(notice.draftNotice, 'aviso de borrador').toMatch(/draft for review/i);
    expect(notice.draftNotice).toMatch(/not legal advice/i);
    expect(PRIVACY_NOTICE_DRAFT_NOTICE).toMatch(/Draft for review/);

    expect(notice.legalVersion, 'versión legal ES').toMatchObject({
      language: 'es',
      url: PRIVACY_NOTICE_LEGAL_ES_URL,
      format: 'html',
      status: 'draft',
    });
    expect(notice.legalVersion.url).toBe('/legal/privacy-notice-v2.es');
    expect(notice.legalVersion.title, 'título legal ES').toMatch(/aviso de privacidad/i);
    expect(notice.pdfUrl, 'sin PDF (HTML servido)').toBeNull();

    const english = [
      notice.title,
      notice.intro,
      ...notice.sections.flatMap((section) => [section.heading, ...section.paragraphs]),
    ].join('\n');
    // Proveedores y países (privacidad §3).
    for (const keyword of ['DigitalOcean', 'Azure', 'DeepSeek', 'China', 'Google']) {
      expect(english, `EN menciona ${keyword}`).toContain(keyword);
    }
    // Datos/fines, plazos y derechos.
    expect(english, 'EN: datos y fines').toMatch(/what we collect|why we keep|what we do/i);
    expect(english, 'EN: inactividad 3 meses').toMatch(/3 months|three months/i);
    expect(english, 'EN: copias 30 días').toMatch(/30 days/i);
    for (const [label, regex] of [
      ['exportar', /export|download/i],
      ['borrar', /delet|erase|erasure/i],
      ['rectificar', /rectif|correct/i],
      ['revocar', /withdraw|revoke/i],
    ] as const) {
      expect(english, `EN: derecho a ${label}`).toMatch(regex);
    }
    // DeepSeek no puede borrar lo ya enviado; sin tutor humano ni confirmación.
    expect(english, 'EN: DeepSeek no borra lo enviado').toMatch(
      /DeepSeek.{0,160}(?:cannot|can't|not able).{0,80}(?:delete|erase|remove)|(?:cannot|can't).{0,80}delete.{0,120}DeepSeek/is,
    );
    expect(english, 'EN: sin afirmaciones viejas de tutor humano').not.toMatch(
      /pending tutor|tutor will review|tutor confirmation|human tutor will|a tutor will/i,
    );
  });

  test('page(): HTML público EN y ES; documento desconocido → null; versiones vigentes', async () => {
    const es = await getContent().legal.page('privacy-notice-v2.es');
    expect(es, 'página legal ES').toBeTruthy();
    expect(es).toMatchObject({
      documentId: 'privacy-notice-v2.es',
      language: 'es',
    });
    expect(es?.title, 'título ES').toMatch(/aviso de privacidad/i);
    expect(es?.html, 'HTML ES').toMatch(/<h1[^>]*>.*aviso de privacidad/i);
    expect(es?.html, 'HTML ES: versión').toContain('privacy-notice-v2');
    expect(es?.html, 'HTML ES: borrador').toMatch(/borrador para revisi/i);
    expect(es?.html, 'HTML ES: DeepSeek/China').toMatch(/DeepSeek[\s\S]*China|China[\s\S]*DeepSeek/);

    const en = await getContent().legal.page('privacy-notice-v2');
    expect(en, 'página legal EN').toBeTruthy();
    expect(en).toMatchObject({ documentId: 'privacy-notice-v2', language: 'en' });
    expect(en?.title, 'título EN').toMatch(/privacy notice/i);
    expect(en?.html).toMatch(/<h1[^>]*>.*privacy notice/i);
    expect(en?.html).toMatch(/draft for review/i);

    // v1 se conserva como registro histórico (no es la versión activa).
    const v1Es = await getContent().legal.page('privacy-notice-v1.es');
    expect(v1Es, 'registro v1 ES').toBeTruthy();
    expect(v1Es).toMatchObject({ documentId: 'privacy-notice-v1.es', language: 'es' });
    expect(v1Es?.html, 'registro v1: versión').toContain('privacy-notice-v1');
    expect((await getContent().legal.privacyNotice()).documentVersion).toBe('privacy-notice-v2');
    expect(await getContent().legal.page('no-existe'), 'documento desconocido').toBeNull();
    expect(PRIVACY_NOTICE_ENGLISH_URL).toBe('/legal/privacy-notice-v2');
    expect(PRIVACY_NOTICE_LEGAL_ES_URL).toBe('/legal/privacy-notice-v2.es');

    const versions = await getCurrentConsentVersions();
    expect(versions).toEqual({
      privacyNotice: 'privacy-notice-v2',
      llmTransfer: 'llm-transfer-v1',
    });
    expect(PRIVACY_NOTICE_DOCUMENT_VERSION).toBe('privacy-notice-v2');
    expect(LLM_TRANSFER_DOCUMENT_VERSION).toBe('llm-transfer-v1');
  });

  test('content:validate valida 124 archivos (20 + v1 registro y v2 vigente, EN y ES + 3 C-07 + 50 H-410 + 2 H-304 + 1 H-411 + 1 H-307 + 1 H-613 + LP3 + meaning-check-v1 + speaking-practice-v1 + reading-p8-v1 + error-review-v1 + part1 + H-810 prompts)', () => {
    const result = spawnSync(
      process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
      ['content:validate'],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        shell: process.platform === 'win32',
        timeout: 120_000,
      },
    );
    expect(result.status, `content:validate falló: ${result.stderr || result.stdout}`).toBe(0);
    expect(`${result.stdout}\n${result.stderr}`, 'conteo de archivos validados').toMatch(
      /124 archivo\(s\)/,
    );
  });
});
