/**
 * H-308 · Lógica pura del PDF (`docs/specs/lectura-escritura.md` §2.1, RN-98,
 * RN-87): limpieza determinista del texto, límites de archivo/páginas, errores
 * de apertura y capítulos del índice.
 *
 * Texto sintético propio; sin libros reales, ítems, claves ni PII.
 */
import { describe, expect, it } from 'vitest';
import {
  PDF_MAX_BYTES,
  chapterNumberFromTitle,
  classifyPdfError,
  cleanPdfPages,
  normalizePdfChapters,
  validatePageRange,
  validatePdfSize,
  type PdfTextPage
} from '../../../src/lib/client/pdf-text';

function page(lines: Array<[string, number]>): PdfTextPage {
  return { lines: lines.map(([text, y]) => ({ text, y })) };
}

const HEADER = 'Synthetic Reader';
const FOOTER = 'Synthetic Press';

describe('H-308 · limpieza determinista del texto del PDF', () => {
  it('une palabras cortadas con guion, rehace párrafos por hueco y quita encabezados/pies/números', () => {
    const pages: PdfTextPage[] = [
      page([
        [HEADER, 780],
        ['The first para-', 740],
        ['graph continues here.', 726],
        ['Second paragraph starts.', 700],
        [FOOTER, 50],
        ['1', 20]
      ]),
      page([
        [HEADER, 780],
        ['Page two text.', 740],
        ['Page two second line.', 726],
        [FOOTER, 50],
        ['2', 20]
      ])
    ];
    const text = cleanPdfPages(pages);
    expect(text).toBe(
      'The first paragraph continues here.\n\nSecond paragraph starts.\n\nPage two text. Page two second line.'
    );
    expect(text).not.toContain(HEADER);
    expect(text).not.toContain(FOOTER);
    expect(text).not.toMatch(/\n1\n|\n2\n/);
  });

  it('conserva un guion de compuesto ante mayúscula y no toca un guion interno', () => {
    const text = cleanPdfPages([
      page([
        ['A well-known fact stays as it is.', 720],
        ['An Anglo-', 690],
        ['Saxon term.', 676]
      ])
    ]);
    expect(text).toBe('A well-known fact stays as it is.\n\nAn Anglo-Saxon term.');
  });

  it('une una palabra cortada entre páginas (guion + minúscula) en el mismo párrafo', () => {
    const text = cleanPdfPages([
      page([
        [HEADER, 780],
        ['First page ends with inter-', 720],
        [FOOTER, 50],
        ['1', 20]
      ]),
      page([
        [HEADER, 780],
        ['national cooperation.', 720],
        [FOOTER, 50],
        ['2', 20]
      ])
    ]);
    expect(text).toBe('First page ends with international cooperation.');
  });

  it('reconoce números de página en el borde ("Page 3 of 10") y no borra cifras del cuerpo', () => {
    const text = cleanPdfPages([
      page([
        ['Page 3 of 10', 780],
        ['In 1984 the figure was 42.', 700],
        ['Page 4 of 10', 40]
      ]),
      page([
        ['Page 4 of 10', 780],
        ['Another body line with 7 numbers.', 700],
        ['Page 5 of 10', 40]
      ])
    ]);
    expect(text).toContain('In 1984 the figure was 42.');
    expect(text).toContain('Another body line with 7 numbers.');
    expect(text).not.toContain('Page 3 of 10');
    expect(text).not.toContain('Page 5 of 10');
  });

  it('páginas vacías/no textuales no inventan texto y los párrafos no se pegan entre páginas', () => {
    expect(cleanPdfPages([])).toBe('');
    expect(cleanPdfPages([{ lines: [] }, { lines: [] }])).toBe('');
    const text = cleanPdfPages([
      page([['End of chapter one.', 700]]),
      { lines: [] },
      page([['Start of chapter two.', 700]])
    ]);
    expect(text).toBe('End of chapter one.\n\nStart of chapter two.');
  });

  it('con una sola página no quita como "repetida" una línea que solo aparece una vez', () => {
    const text = cleanPdfPages([
      page([
        ['A single page opening line.', 720],
        ['A single page closing line.', 700]
      ])
    ]);
    expect(text).toBe('A single page opening line. A single page closing line.');
  });

  it('limpia solo las páginas recibidas (rango elegido) y no reescribe palabras ni puntuación', () => {
    const text = cleanPdfPages([
      page([
        ['Selected page says: "keep it!"', 720],
        ['—and a dash; nothing else changes…', 706]
      ])
    ]);
    expect(text).toBe('Selected page says: "keep it!" —and a dash; nothing else changes…');
  });
});

describe('H-308 · límites, errores y páginas', () => {
  it('50 MB: exacto se acepta; un byte más no; tamaños inválidos no', () => {
    expect(validatePdfSize(0)).toBeNull();
    expect(validatePdfSize(PDF_MAX_BYTES)).toBeNull();
    expect(validatePdfSize(PDF_MAX_BYTES + 1)).toBe('too_large');
    expect(validatePdfSize(Number.NaN)).toBe('too_large');
    expect(validatePdfSize(-1)).toBe('too_large');
  });

  it('clasifica contraseña/protegido frente a archivo inválido/dañado', () => {
    const password = Object.assign(new Error('password'), { name: 'PasswordException' });
    expect(classifyPdfError(password)).toBe('protected');
    const invalid = Object.assign(new Error('invalid'), { name: 'InvalidPDFException' });
    expect(classifyPdfError(invalid)).toBe('invalid');
    expect(classifyPdfError(new Error('boom'))).toBe('invalid');
    expect(classifyPdfError(null)).toBe('invalid');
    expect(classifyPdfError({ name: 'PasswordException' })).toBe('protected');
  });

  it('valida el rango de páginas 1-based', () => {
    expect(validatePageRange(1, 1, 1)).toBeNull();
    expect(validatePageRange(12, 18, 18)).toBeNull();
    expect(validatePageRange(0, 2, 5)).toBe('invalid');
    expect(validatePageRange(3, 2, 5)).toBe('invalid');
    expect(validatePageRange(1, 6, 5)).toBe('invalid');
    expect(validatePageRange(1.5, 2, 5)).toBe('invalid');
    expect(validatePageRange(1, 2, 0)).toBe('invalid');
  });
});

describe('H-308 · capítulos del índice', () => {
  it('ordena por página, calcula endPage y descarta entradas inválidas/duplicadas', () => {
    const chapters = normalizePdfChapters(
      [
        { title: 'Chapter 3', page: 5 },
        { title: ' Chapter 1 ', page: 1 },
        { title: 'Chapter 2', page: 3 },
        { title: 'No page', page: 0 },
        { title: 'Beyond end', page: 12 },
        { title: '', page: 2 },
        { title: 'Chapter 2', page: 3 }
      ],
      8
    );
    expect(chapters).toEqual([
      { title: 'Chapter 1', page: 1, endPage: 2 },
      { title: 'Chapter 2', page: 3, endPage: 4 },
      { title: 'Chapter 3', page: 5, endPage: 8 }
    ]);
    expect(normalizePdfChapters([], 8)).toEqual([]);
    expect(normalizePdfChapters([{ title: 'Only', page: 2 }], 8)).toEqual([
      { title: 'Only', page: 2, endPage: 8 }
    ]);
  });

  it('sugiere el número de capítulo desde el título del índice', () => {
    expect(chapterNumberFromTitle('Chapter 3', 9)).toBe(3);
    expect(chapterNumberFromTitle('chapter 12: The end', 1)).toBe(12);
    expect(chapterNumberFromTitle('Ch. 4', 1)).toBe(4);
    expect(chapterNumberFromTitle('Introduction', 2)).toBe(2);
    expect(chapterNumberFromTitle('Chapter 0', 2)).toBe(2);
    expect(chapterNumberFromTitle('', 5)).toBe(5);
  });
});
