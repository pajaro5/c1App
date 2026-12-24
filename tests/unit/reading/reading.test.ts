/**
 * H-301 · Lógica pura de lectura: palabras 150–3000, fragmento ≤3000 sin
 * perder el original, validación de libro/capítulo (RN-87, CU-36).
 */
import { describe, expect, it } from 'vitest';
import {
  READING_AUTHOR_MAX,
  READING_BOOK_TITLE_MAX,
  READING_CHAPTER_NUMBER_MAX,
  READING_CHAPTER_TITLE_MAX,
  READING_MAX_WORDS,
  READING_MIN_WORDS,
  classifyPassage,
  classifyPassageWords,
  countWords,
  parseChapterNumber,
  takeWords,
  validateBookDraft,
  validateChapterDraft,
  validateFragment
} from '../../../src/lib/client/reading';

function words(count: number, prefix = 'word'): string {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`).join(' ');
}

describe('H-301 · conteo de palabras', () => {
  it('cuenta secuencias separadas por espacios, incluidos saltos y NBSP', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   \n\t ')).toBe(0);
    expect(countWords('one')).toBe(1);
    expect(countWords('one two')).toBe(2);
    expect(countWords('one\ntwo\tthree')).toBe(3);
    expect(countWords('one\u00a0two')).toBe(2);
    expect(countWords('  one   two  ')).toBe(2);
  });

  it('clasifica 149/150/3000/3001 y vacío', () => {
    expect(classifyPassageWords(0)).toBe('empty');
    expect(classifyPassageWords(1)).toBe('too_short');
    expect(classifyPassageWords(149)).toBe('too_short');
    expect(classifyPassageWords(150)).toBe('ok');
    expect(classifyPassageWords(3000)).toBe('ok');
    expect(classifyPassageWords(3001)).toBe('too_long');
    expect(classifyPassage('')).toBe('empty');
    expect(classifyPassage(words(149))).toBe('too_short');
    expect(classifyPassage(words(150))).toBe('ok');
    expect(classifyPassage(words(3000))).toBe('ok');
    expect(classifyPassage(words(3001))).toBe('too_long');
  });
});

describe('H-301 · fragmento de 3000', () => {
  it('toma las primeras 3000 palabras de 4500 sin alterar el original', () => {
    const original = words(4500);
    const fragment = takeWords(original);
    expect(countWords(fragment)).toBe(READING_MAX_WORDS);
    expect(fragment.startsWith('word1 ')).toBe(true);
    expect(fragment.endsWith('word3000')).toBe(true);
    expect(original.startsWith(fragment)).toBe(true);
    expect(countWords(original)).toBe(4500);
  });

  it('para 3001 quita solo la última palabra', () => {
    const original = words(3001);
    const fragment = takeWords(original);
    expect(countWords(fragment)).toBe(3000);
    expect(fragment).toBe(original.slice(0, original.lastIndexOf(' ')));
  });

  it('normaliza espacios al recortar (mismo helper que el servidor) sin tocar el original', () => {
    const original = `one two\n\nthree four ${words(2998, 'w')} tail`;
    const fragment = takeWords(original);
    expect(fragment).toContain('one two three four');
    expect(fragment.startsWith('one two three four ')).toBe(true);
    expect(countWords(fragment)).toBe(3000);
    expect(countWords(original)).toBe(3003);
    expect(original).toContain('one two\n\nthree four');
  });

  it('si el texto tiene menos palabras lo devuelve intacto', () => {
    const text = 'one\ntwo  three';
    expect(takeWords(text)).toBe(text);
    expect(takeWords('only', 0)).toBe('');
    expect(countWords(takeWords('one two three', 2))).toBe(2);
  });

  it('valida el fragmento: 149/150/3000/3001', () => {
    expect(validateFragment('')).toBe('passage_too_short');
    expect(validateFragment(words(149))).toBe('passage_too_short');
    expect(validateFragment(words(150))).toBeNull();
    expect(validateFragment(words(3000))).toBeNull();
    expect(validateFragment(words(3001))).toBe('passage_too_long');
  });
});

describe('H-301 · validación de libro y capítulo', () => {
  it('libro: título obligatorio y límites; autor opcional', () => {
    expect(validateBookDraft({ title: '  ', author: '' })).toBe('book_title_required');
    expect(validateBookDraft({ title: 'A', author: '' })).toBeNull();
    expect(validateBookDraft({ title: 'A', author: 'x'.repeat(READING_AUTHOR_MAX) })).toBeNull();
    expect(validateBookDraft({ title: 'A', author: 'x'.repeat(READING_AUTHOR_MAX + 1) })).toBe(
      'book_author_too_long'
    );
    expect(validateBookDraft({ title: 'x'.repeat(READING_BOOK_TITLE_MAX), author: '' })).toBeNull();
    expect(
      validateBookDraft({ title: 'x'.repeat(READING_BOOK_TITLE_MAX + 1), author: '' })
    ).toBe('book_title_too_long');
  });

  it('capítulo: libro, número, título opcional y pasaje 150–3000', () => {
    const base = { bookId: 'book-1', number: '3', title: '', passage: words(150) };
    expect(validateChapterDraft(base)).toBeNull();
    expect(validateChapterDraft({ ...base, bookId: '' })?.errorCode).toBe('chapter_book_required');
    expect(validateChapterDraft({ ...base, number: '0' })?.errorCode).toBe('chapter_number_invalid');
    expect(validateChapterDraft({ ...base, number: '1.5' })?.errorCode).toBe(
      'chapter_number_invalid'
    );
    expect(validateChapterDraft({ ...base, number: '' })?.errorCode).toBe('chapter_number_invalid');
    expect(validateChapterDraft({ ...base, number: String(READING_CHAPTER_NUMBER_MAX + 1) })?.errorCode).toBe(
      'chapter_number_invalid'
    );
    expect(validateChapterDraft({ ...base, number: ' 3 ' })).toBeNull();
    expect(
      validateChapterDraft({ ...base, title: 'x'.repeat(READING_CHAPTER_TITLE_MAX + 1) })?.errorCode
    ).toBe('chapter_title_too_long');
    expect(validateChapterDraft({ ...base, passage: words(149) })).toMatchObject({
      errorCode: 'passage_too_short',
      words: 149
    });
    expect(validateChapterDraft({ ...base, passage: words(3000) })).toBeNull();
    expect(validateChapterDraft({ ...base, passage: words(3001) })).toMatchObject({
      errorCode: 'passage_too_long',
      words: 3001
    });
    expect(validateChapterDraft({ ...base, passage: '' })).toMatchObject({
      errorCode: 'passage_too_short',
      words: 0
    });
  });

  it('parseChapterNumber acepta enteros desde 1 (int4) y rechaza el resto', () => {
    expect(parseChapterNumber('1')).toBe(1);
    expect(parseChapterNumber('3')).toBe(3);
    expect(parseChapterNumber('999')).toBe(999);
    expect(parseChapterNumber('0')).toBeNull();
    expect(parseChapterNumber('1000')).toBe(1000);
    expect(parseChapterNumber('2.5')).toBeNull();
    expect(parseChapterNumber('1e3')).toBeNull();
    expect(parseChapterNumber('abc')).toBeNull();
  });

  it('los límites no dependen del espacio alrededor', () => {
    expect(READING_MIN_WORDS).toBe(150);
    expect(READING_MAX_WORDS).toBe(3000);
  });
});
