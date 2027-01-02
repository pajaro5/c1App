import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import {
	corruptPdf,
	emptyBookPdf,
	outlineBookPdf,
	protectedPdf
} from './helpers/pdf-fixtures';
import { fetchBooksDb, fetchChaptersDb } from './helpers/reading-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-308 ampliado · Nota DEV 50 · PDF entero → partes (Reading now, `/app/read`).
 *
 * Sustituye al e2e del flujo antiguo de «fragmento de páginas»: ahora el PDF se
 * lee entero en el navegador, se limpia/parte y se revisan las partes antes de
 * guardar libro + todas las partes (capítulos H-301). PDFs sintéticos propios
 * (`helpers/pdf-fixtures.ts`); nunca libros reales ni bancos; no se imprimen
 * pasajes. El archivo no se sube: no hay endpoint de archivo.
 *
 * 1. **A (camino completo):** privacidad antes de elegir; índice de 3 capítulos
 *    → 3 partes con título/palabras/fragmento; títulos editables; guardar con
 *    `?/save-parts` crea libro + 3 capítulos; ninguna petición lleva el PDF;
 *    axe/reflow a 390/1280.
 * 2. **B (errores H-308):** PDF sin texto, protegido, corrupto y >50 MB; nada
 *    se guarda; mensajes visibles en `#reader-import-error`; axe/reflow.
 *
 * Limpieza: `cleanupE2eAccounts` borra libros/capítulos/invitaciones/usuarios
 * e2e. Sin ítems/claves/PII.
 */

async function openRead(page: import('@playwright/test').Page): Promise<void> {
	await page.goto('/app/read');
	await expect(page.locator('#reader-import')).toBeVisible({ timeout: 30_000 });
	await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
	await settleUi(page);
}

async function uploadPdf(
	page: import('@playwright/test').Page,
	name: string,
	buffer: Buffer
): Promise<void> {
	await page.locator('#reader-import-file').setInputFiles({
		name,
		mimeType: 'application/pdf',
		buffer
	});
}

async function waitReview(page: import('@playwright/test').Page): Promise<void> {
	await expect(page.locator('#reader-import')).toHaveAttribute('data-state', 'review', {
		timeout: 45_000
	});
}

async function waitError(page: import('@playwright/test').Page, text: string): Promise<void> {
	await expect(page.locator('#reader-import')).toHaveAttribute('data-state', 'error', {
		timeout: 30_000
	});
	await expect(page.locator('#reader-import-error')).toContainText(text);
}

test.describe('H-308 ampliado · importar un PDF entero en partes (Nota DEV 50)', () => {
	test.afterAll(async () => {
		await cleanupE2eAccounts();
	});

	test('A: índice → 3 partes, títulos editables, guardar libro+partes, sin subir el PDF, axe/reflow', async ({
		page
	}) => {
		test.setTimeout(600_000);
		const email = await createInvitedAccount('learner', 'h308-pdf');
		await completeBlock1ToToday(page, email);
		await openRead(page);

		// Privacidad antes del input de archivo.
		const privacyBeforeInput = await page.evaluate(() => {
			const privacy = document.querySelector('#reader-import-privacy');
			const input = document.querySelector('#reader-import-file');
			if (!privacy || !input) return false;
			return Boolean(privacy.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING);
		});
		expect(privacyBeforeInput, 'privacidad antes del input').toBe(true);
		await expect(page.locator('#reader-import-file')).toHaveAttribute('accept', 'application/pdf,.pdf');
		await expect(page.locator('#reader-import')).toHaveAttribute('data-state', 'idle');

		const posts: Array<{ url: string; body: string }> = [];
		page.on('request', (request) => {
			if (request.method() !== 'GET') {
				posts.push({ url: request.url(), body: request.postData() ?? '' });
			}
		});

		const book = outlineBookPdf();
		await uploadPdf(page, 'synthetic-outline.pdf', book.buffer);
		await waitReview(page);
		await expect(page.locator('#reader-import-clean-note')).toContainText('Check the parts');
		await expect(page.locator('#reader-import-parts [data-part-index]')).toHaveCount(3);
		await expect(page.locator('#reader-import-title-input')).toHaveValue(book.title);
		await expect(page.locator('#reader-import-author-input')).toHaveValue(book.author);
		await expect(page.locator('#reader-import-part-title-0')).toHaveValue('Chapter 1');
		const partsText = await page.locator('#reader-import-parts').innerText();
		await expect(page.locator('#reader-import-part-title-1')).toHaveValue('Chapter 2');
		await expect(page.locator('#reader-import-part-title-2')).toHaveValue('Chapter 3');
		expect(partsText).toContain('160 words');
		expect(partsText).not.toContain('Synthetic Reader');
		expect(partsText).not.toContain('Synthetic Press');
		// Leer/partir en el navegador no ha enviado nada.
		expect(posts, 'leer el PDF no envía peticiones').toEqual([]);

		// axe/reflow en review.
		await setViewport(page, 390);
		await expectNoHorizontalOverflow(page, 390, 'import en review');
		await expectNoAxeViolations(page, 'import en review @390');
		await setViewport(page, 1280);
		await expectNoAxeViolations(page, 'import en review @1280');

		const editedTitle = `Edited Import Book ${Date.now().toString(36)}`;
		await page.locator('#reader-import-title-input').fill(editedTitle);
		await page.locator('#reader-import-author-input').fill('Synthetic Tester');
		await page.locator('#reader-import-part-title-0').fill('Part One Edited');
		await expect(page.locator('#reader-import-part-title-0')).toHaveValue('Part One Edited');
		await page.locator('#reader-import-save').click();
		await expect(page).toHaveURL(/\/app\/read\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, {
			timeout: 45_000
		});

		const books = await fetchBooksDb(email);
		expect(books).toHaveLength(1);
		expect(books[0]?.title).toBe(editedTitle);
		expect(books[0]?.author).toBe('Synthetic Tester');
		const chapters = await fetchChaptersDb(email);
		expect(chapters).toHaveLength(3);
		expect(chapters.map((chapter) => chapter.number).sort()).toEqual([1, 2, 3]);
		expect(chapters.some((chapter) => chapter.title === 'Part One Edited')).toBe(true);

		// El PDF no se subió ni se guardó; solo el texto de las partes.
		expect(posts.length).toBeGreaterThan(0);
		for (const post of posts) {
			expect(post.url, 'sin endpoint de archivo').not.toMatch(/upload|file/i);
			expect(post.body, 'el PDF no viaja en el body').not.toContain('%PDF-');
		}
		expect(posts.some((post) => post.url.includes('?/save-parts'))).toBe(true);
	});

	test('B: PDF sin texto, protegido, corrupto y >50 MB → error visible sin guardar', async ({
		page
	}) => {
		test.setTimeout(600_000);
		const email = await createInvitedAccount('learner', 'h308-pdf-err');
		await completeBlock1ToToday(page, email);
		await openRead(page);

		await uploadPdf(page, 'synthetic-empty.pdf', emptyBookPdf());
		await waitError(page, 'These pages have no text we can read');
		expect(await fetchBooksDb(email)).toHaveLength(0);

		await uploadPdf(page, 'synthetic-protected.pdf', protectedPdf());
		await waitError(page, 'This PDF is protected');
		expect(await fetchBooksDb(email)).toHaveLength(0);

		await uploadPdf(page, 'synthetic-corrupt.pdf', corruptPdf());
		await waitError(page, "We couldn't read this file. Try again.");
		expect(await fetchBooksDb(email)).toHaveLength(0);

		// >50 MB: se rechaza antes de leer el archivo (sin subirlo).
		await page.locator('#reader-import-file').evaluate((input) => {
			const element = input as HTMLInputElement;
			const file = new File([new Uint8Array([1, 2, 3])], 'too-large.pdf', {
				type: 'application/pdf'
			});
			Object.defineProperty(file, 'size', { value: 50 * 1024 * 1024 + 1 });
			const transfer = new DataTransfer();
			transfer.items.add(file);
			element.files = transfer.files;
			element.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await waitError(page, 'This file is too large. The limit is 50 MB.');
		expect(await fetchBooksDb(email)).toHaveLength(0);
		expect(await fetchChaptersDb(email)).toHaveLength(0);

		await setViewport(page, 390);
		await expectNoHorizontalOverflow(page, 390, 'import con error');
		await expectNoAxeViolations(page, 'import con error @390');
	});
});
