/**
 * H-308 · PDFs de prueba generados con texto propio y sintético.
 *
 * Nunca se usa un libro real ni contenido de bancos: los tokens (`p12w1`,
 * `c3p5w2`, `longw4500`…) son de prueba. El PDF se construye en memoria con
 * objetos PDF mínimos (páginas, texto, metadatos, marcadores de índice,
 * cabecera/pie y número de página) y se entrega a Playwright como buffer; no
 * se sube a ningún sitio ni se guarda en el repo.
 */

export interface PdfFixturePage {
  paragraphs: string[];
  header?: string;
  footer?: string;
  pageNumber?: string;
}

export interface PdfFixtureOutline {
  title: string;
  /** Página 1-based. */
  page: number;
}

export interface PdfFixture {
  title?: string;
  author?: string;
  pages: PdfFixturePage[];
  outline?: PdfFixtureOutline[];
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapParagraph(text: string, maxChars = 90): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= maxChars) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function pageContentStream(page: PdfFixturePage): string {
  const lines: Array<{ text: string; y: number }> = [];
  if (page.header) lines.push({ text: page.header, y: 770 });
  let y = 730;
  for (const paragraph of page.paragraphs) {
    const wrapped = wrapParagraph(paragraph);
    for (const line of wrapped) {
      lines.push({ text: line, y });
      y -= 10;
    }
    y -= 12; // hueco de párrafo (mayor que el interlineado)
  }
  if (page.footer) lines.push({ text: page.footer, y: 42 });
  if (page.pageNumber) lines.push({ text: page.pageNumber, y: 24 });
  const commands = lines
    .map((line) => `1 0 0 1 40 ${line.y} Tm (${escapePdfText(line.text)}) Tj`)
    .join('\n');
  return `BT\n/F1 9 Tf\n${commands}\nET\n`;
}

/** Construye un PDF 1.4 mínimo con texto, metadatos y (opcional) índice. */
export function buildPdf(fixture: PdfFixture): Buffer {
  let nextId = 1;
  const alloc = (): number => nextId++;
  const catalogId = alloc();
  const pagesId = alloc();
  const fontId = alloc();
  const pageIds = fixture.pages.map(() => alloc());
  const contentIds = fixture.pages.map(() => alloc());
  const outlineIds = (fixture.outline ?? []).map(() => alloc());
  const outlinesId = outlineIds.length > 0 ? alloc() : null;
  const infoId = fixture.title || fixture.author ? alloc() : null;
  const objects = new Array<string>(nextId - 1);

  const set = (id: number, body: string): void => {
    objects[id - 1] = body;
  };

  const outlineEntries = fixture.outline ?? [];
  const firstOutlineId = outlineIds[0];
  const lastOutlineId = outlineIds[outlineIds.length - 1];
  set(
    catalogId,
    `<< /Type /Catalog /Pages ${pagesId} 0 R${outlinesId ? ` /Outlines ${outlinesId} 0 R` : ''} >>`
  );
  set(pagesId, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  set(fontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  fixture.pages.forEach((page, index) => {
    set(
      pageIds[index]!,
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentIds[index]} 0 R >>`
    );
    const stream = pageContentStream(page);
    set(contentIds[index]!, `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
  });

  if (outlinesId) {
    set(
      outlinesId,
      `<< /Type /Outlines /First ${firstOutlineId} 0 R /Last ${lastOutlineId} 0 R /Count ${outlineEntries.length} >>`
    );
    outlineEntries.forEach((entry, index) => {
      const id = outlineIds[index]!;
      const pageId = pageIds[entry.page - 1] ?? pageIds[0]!;
      const prev = index > 0 ? ` /Prev ${outlineIds[index - 1]} 0 R` : '';
      const next = index + 1 < outlineIds.length ? ` /Next ${outlineIds[index + 1]} 0 R` : '';
      set(
        id,
        `<< /Title (${escapePdfText(entry.title)}) /Parent ${outlinesId} 0 R${prev}${next} /Dest [${pageId} 0 R /Fit] >>`
      );
    });
  }
  if (infoId) {
    const parts: string[] = [];
    if (fixture.title) parts.push(`/Title (${escapePdfText(fixture.title)})`);
    if (fixture.author) parts.push(`/Author (${escapePdfText(fixture.author)})`);
    set(infoId, `<< ${parts.join(' ')} >>`);
  }

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  for (let id = 1; id < nextId; id += 1) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${id} 0 obj\n${objects[id - 1]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${nextId}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextId} /Root ${catalogId} 0 R${infoId ? ` /Info ${infoId} 0 R` : ''} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** 18 páginas sin índice; 25 tokens propios por página (una página = 25 palabras). */
export function pagesBookPdf(): { buffer: Buffer; title: string; author: string } {
  const pages: PdfFixturePage[] = [];
  for (let page = 1; page <= 18; page += 1) {
    pages.push({
      header: 'Synthetic Reader',
      footer: 'Synthetic Press',
      pageNumber: String(page),
      paragraphs: [Array.from({ length: 25 }, (_, i) => `p${page}w${i + 1}`).join(' ')]
    });
  }
  return {
    buffer: buildPdf({
      title: 'Synthetic Pages Book',
      author: 'Synthetic Author',
      pages
    }),
    title: 'Synthetic Pages Book',
    author: 'Synthetic Author'
  };
}

/** 6 páginas con 3 capítulos en el índice (80 tokens por página; capítulo = 160). */
export function outlineBookPdf(): { buffer: Buffer; title: string; author: string } {
  const pages: PdfFixturePage[] = [];
  const chapterOfPage = (page: number): number => Math.ceil(page / 2);
  for (let page = 1; page <= 6; page += 1) {
    const chapter = chapterOfPage(page);
    pages.push({
      header: 'Synthetic Reader',
      footer: 'Synthetic Press',
      pageNumber: String(page),
      paragraphs: [
        Array.from({ length: 80 }, (_, i) => `c${chapter}p${page}w${i + 1}`).join(' ')
      ]
    });
  }
  return {
    buffer: buildPdf({
      title: 'Synthetic Outline Book',
      author: 'Synthetic Author',
      pages,
      outline: [
        { title: 'Chapter 1', page: 1 },
        { title: 'Chapter 2', page: 3 },
        { title: 'Chapter 3', page: 5 }
      ]
    }),
    title: 'Synthetic Outline Book',
    author: 'Synthetic Author'
  };
}

/** 9 páginas con 500 tokens cada una; un capítulo de 4500 palabras (RN-87). */
export function longBookPdf(): { buffer: Buffer; title: string } {
  const pages: PdfFixturePage[] = [];
  for (let page = 1; page <= 9; page += 1) {
    pages.push({
      header: 'Synthetic Reader',
      footer: 'Synthetic Press',
      pageNumber: String(page),
      paragraphs: [
        Array.from({ length: 500 }, (_, i) => `longw${(page - 1) * 500 + i + 1}`).join(' ')
      ]
    });
  }
  return {
    buffer: buildPdf({
      title: 'Synthetic Long Book',
      author: 'Synthetic Author',
      pages,
      outline: [{ title: 'Chapter 1', page: 1 }]
    }),
    title: 'Synthetic Long Book'
  };
}

/** PDF sin texto (páginas escaneadas): 2 páginas vacías. */
export function emptyBookPdf(): Buffer {
  return buildPdf({
    title: 'Synthetic Empty Book',
    pages: [{ paragraphs: [] }, { paragraphs: [] }]
  });
}

/**
 * PDF protegido con contraseña (texto sintético propio, cifrado RC4-128 con
 * una contraseña de prueba; no es ningún libro real). Se guarda en base64 para
 * no depender de utilidades externas en CI.
 */
const PROTECTED_PDF_BASE64 =
  'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgXQovQ291bnQgMQo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0KL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgNCAwIFIKPj4KPj4KL0NvbnRlbnRzIDUgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9TdWJ0eXBlIC9UeXBlMQovQmFzZUZvbnQgL0hlbHZldGljYQovRW5jb2RpbmcgL1dpbkFuc2lFbmNvZGluZwo+PgplbmRvYmoKNSAwIG9iago8PAovTGVuZ3RoIDkzMgo+PgpzdHJlYW0KMLJT5IxmFElONmL7Z/Kr3kH20ncWn24y6RkMqm+Zm47aaLsLpBRMCXqKZJ/PGNiAtqvE9oFyaNFGeJ4YoU0rA0B0bbJgNmq/fjcEigMQ1QranYYmwc4cjYL7hjrt4J0JJSQn5t0/18K0+SCLYJ121HDOSRAP5qieuiQLjUGiOAO6dvy2aFalaTY/sD7SiNXDkPmaChcMOBQcjL/B+yHub/YBHx2yGXdRKzhkwnMLCYFnCkUOlK7d5leoSrq8W8QM4Kcrl+mcFvaRFkAiuAxNeFtOfrKwZXJZxrKoZ/3QNJW9SXk1If284rVFm/t7aNGc9KrQP3oqAYAibz0uqoGlpEyAQoIapo0JLiLOvyMh2y1S55U8ZakJMn01munTO5Quj8qqsz5fFKh3hJ0n7n4VNMP+0VAZY26gFKe7cFNiXhmzUYB93rlSi3MgHMJN0as6iVNrqiaEd3iip5YyNSmpPsoVLlR8NPdg/xTtyAzCGD+A5sa9Q07hdZYqbZJvghSW75ASs8+kkUnGZLiDvayIqCJfpG+I7yC3ir36Hz/pzmgBHRyELXn/yZ0tncytG5rEkndsuzjQJS5MMRys/iLNmGCDrz05ovVJGPrMXTE/g4QNunaKOhwti0TnFqhoW4WMXuKQBeeVUKCxJsZSS0MzmA4RErswCjivPKCn/dNZYXScQbufIN6IyMgwZMgovJeL97e317O4XagvuBz1G4laQ7fhfVIBWeui1JLMaTmk468XOQZSLgwVbuD6nhBFUEgUUeLmnIvbsv8CkzQcsuQwnJAefdmRuXXWyZF2KwQghiErWjnIvjI4Ww8HJaVHGfod1xjzPARslkjR8WmvI8kAUaUWSYowjqLJw4N0MN5UbURtEdsjGqlfxUr4ZUbOVwE5y+HWB/DcSs7ctX5hUBBNrrLr1dNlYVZm1SUQHIqB3BG8aGUFMqmrCx9w3dxVQYzUDMLOpfWVCMgt3gEUwzssvXdVDJ8yremvN38w7mtkNJ0DeEaYjtMSTi0pWhQrlhwxmg/8MSmM9IXCaf3tNVY9BXmcubBYbHC0M7JiLoTjLygStXPbMPbzQ5ziNY+mkhbadWnDNYpeTD/R5V45lJwc56/r+5fsF2JBYKz6KxqeiAN7tbs/LSsPJow+bNq2xTXknDRXgkWiqa7grTWSHlenHsxqpXxOL1PemVy7zegIk03T2Vw5YiM2Ph1EAYuM8Ap0WR3ZnwJdYIb67dxh6RhlytFFbrcKZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjw8Ci9UaXRsZSA8OTcxNDY0MDU4ZDE4OTVhMGMyMjU0YjQxMjY5MGI5MzNhMmY0ZWMyOWM1ZWQ0MmI3PgovQXV0aG9yIDw5NzE0NjQwNThkMTg5NWEwYzIyNTVhNDYzZDhjYjMyMj4KPj4KZW5kb2JqCjcgMCBvYmoKPDwKL1YgMgovUiAzCi9MZW5ndGggMTI4Ci9QIDQyOTQ5NjcyOTIKL0ZpbHRlciAvU3RhbmRhcmQKL08gPDEwZjNkN2U1MDNkZDhmOTYxMTcwOTRkYWUxMDhlYWY0NjIzZDE3OGY5M2IxMTZjNzliMWY4ZTg2ZGE0YWNlZTY+Ci9VIDwzNTA5MzA4ZTFmM2VmNDJlZWMwMTNhMDYzOThjZWFhZTI4YmY0ZTVlNGU3NThhNDE2NDAwNGU1NmZmZmEwMTA4Pgo+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE1IDAwMDAwIG4gCjAwMDAwMDAwNjQgMDAwMDAgbiAKMDAwMDAwMDEyMyAwMDAwMCBuIAowMDAwMDAwMjUxIDAwMDAwIG4gCjAwMDAwMDAzNDggMDAwMDAgbiAKMDAwMDAwMTMzMSAwMDAwMCBuIAowMDAwMDAxNDUzIDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgOAovUm9vdCAxIDAgUgovSW5mbyA2IDAgUgovSUQgWyA8NDIxZDk2Yzk2ZThjN2JlNDJiNWU1MGI4OTczMWM5ZTA+IDw0MjFkOTZjOTZlOGM3YmU0MmI1ZTUwYjg5NzMxYzllMD4gXQovRW5jcnlwdCA3IDAgUgo+PgpzdGFydHhyZWYKMTY2OAolJUVPRgo=';

export function protectedPdf(): Buffer {
  return Buffer.from(PROTECTED_PDF_BASE64, 'base64');
}

/** Archivo que no es un PDF válido. */
export function corruptPdf(): Buffer {
  return Buffer.from('%PDF-1.4\nthis is not a valid pdf body\n', 'latin1');
}
