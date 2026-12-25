/**
 * H-302 · Lógica pura del Reader: segmentación pasaje/chunks sin perder texto,
 * palabras tocables con offsets y frase privada ≤40 palabras.
 */
import { describe, expect, it } from 'vitest';
import {
  buildReaderItems,
  normalizeChunks,
  sentenceForSelection,
  type ReaderChunk
} from '../../../src/lib/client/reader';

const passage =
  'The harbour was already full when we arrived. Nobody spoke. My brother held my hand, reluctant to let go, and I tried to look calm.\n\nSomewhere behind us a bell rang twice, and the crowd went still. I knew the odds of a good harvest were low this year.';

describe('H-302 · chunks y palabras', () => {
  it('los items reproducen el pasaje exacto (espacios y saltos incluidos)', () => {
    const chunks: ReaderChunk[] = [
      { start: passage.indexOf('reluctant'), end: passage.indexOf('reluctant') + 'reluctant'.length, kind: 'frame' },
      { start: passage.indexOf('went still'), end: passage.indexOf('went still') + 'went still'.length, kind: 'phave' }
    ];
    const items = buildReaderItems(passage, chunks);
    expect(items.map((item) => item.text + (item.kind === 'text' ? '' : (item.suffix ?? ''))).join('')).toBe(passage);
    expect(items.find((item) => item.kind === 'chunk' && item.text === 'reluctant')).toMatchObject({
      start: passage.indexOf('reluctant'),
      end: passage.indexOf('reluctant') + 'reluctant'.length,
      chunkKind: 'frame'
    });
    expect(items.filter((item) => item.kind === 'word').map((item) => item.text)).toContain('brother');
    expect(items.filter((item) => item.kind === 'word').map((item) => item.text)).not.toContain('reluctant');
  });

  it('cada palabra tiene offsets exactos sobre el pasaje', () => {
    const items = buildReaderItems(passage, []);
    const words = items.filter((item) => item.kind === 'word');
    expect(words.length).toBeGreaterThan(20);
    for (const word of words) {
      expect(passage.slice(word.start, word.end)).toBe(word.text);
    }
    expect(items.map((item) => item.text + (item.kind === 'text' ? '' : (item.suffix ?? ''))).join('')).toBe(passage);
  });

  it('descarta chunks fuera de rango, vacíos o solapados y ordena', () => {
    const chunks: ReaderChunk[] = [
      { start: 5, end: 3, kind: 'phave' },
      { start: -1, end: 4, kind: 'phave' },
      { start: 1000, end: 1010, kind: 'phave' },
      { start: 10, end: 20, kind: 'phave' },
      { start: 15, end: 25, kind: 'frame' },
      { start: 30, end: 35, kind: 'frame' }
    ];
    const clean = normalizeChunks(passage, chunks);
    expect(clean.map((c) => [c.start, c.end])).toEqual([
      [10, 20],
      [30, 35]
    ]);
    expect(buildReaderItems(passage, chunks).map((i) => i.text + (i.kind === 'text' ? '' : (i.suffix ?? ''))).join('')).toBe(passage);
  });

  it('palabras con apóstrofo/guion y signos quedan como texto', () => {
    const text = "Don't stop—it's fine. “Yes”";
    const items = buildReaderItems(text, []);
    expect(items.map((i) => i.text + (i.kind === 'text' ? '' : (i.suffix ?? ''))).join('')).toBe(text);
    expect(items.filter((i) => i.kind === 'word').map((i) => i.text)).toEqual([
      "Don't",
      'stop',
      "it's",
      'fine',
      'Yes'
    ]);
  });
});

describe('H-302 · frase para la captura', () => {
  it('detecta la frase completa que contiene la selección', () => {
    const start = passage.indexOf('reluctant');
    const sentence = sentenceForSelection(passage, start, start + 'reluctant'.length);
    expect(sentence).toBe(
      'My brother held my hand, reluctant to let go, and I tried to look calm.'
    );
    expect(sentence!.split(/\s+/).length).toBeLessThanOrEqual(40);
  });

  it('respeta párrafos y signos de interrogación/exclamación', () => {
    const text = 'First one? Second one! Third one.\n\nFourth one.';
    const idx = text.indexOf('Second');
    expect(sentenceForSelection(text, idx, idx + 6)).toBe('Second one!');
    const fourth = text.indexOf('Fourth');
    expect(sentenceForSelection(text, fourth, fourth + 6)).toBe('Fourth one.');
    const first = text.indexOf('First');
    expect(sentenceForSelection(text, first, first + 5)).toBe('First one?');
  });

  it('limita a 40 palabras y conserva la selección dentro de la ventana', () => {
    const words = Array.from({ length: 80 }, (_, i) => `w${i + 1}`);
    const long = `${words.join(' ')}.`;
    const target = long.indexOf('w60');
    const sentence = sentenceForSelection(long, target, target + 3);
    const parts = sentence!.split(' ');
    expect(parts.length).toBe(40);
    expect(parts).toContain('w60');
    expect(sentence).not.toContain('w1 ');
  });

  it('selección al inicio/fin y pasaje vacío', () => {
    expect(sentenceForSelection('One. Two.', 0, 3)).toBe('One.');
    expect(sentenceForSelection('One. Two.', 5, 8)).toBe('Two.');
    expect(sentenceForSelection('', 0, 0)).toBeNull();
    expect(sentenceForSelection('   ', 0, 1)).toBeNull();
  });

  it('sin puntuación devuelve la línea/párrafo que contiene la selección', () => {
    const text = 'line without stop\nsecond line no stop\n\nthird';
    const idx = text.indexOf('second');
    expect(sentenceForSelection(text, idx, idx + 6)).toBe('second line no stop');
  });
});
