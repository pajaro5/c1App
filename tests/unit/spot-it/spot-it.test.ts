/**
 * H-305 · “Spot it” y fin de capítulo: resaltado del marco sin HTML, vacío
 * honesto, normalización de la respuesta/load (frames/spotIt; phrase/sentence),
 * atributos data-* para QA y persistencia/estado.
 */
import { describe, expect, it } from 'vitest';
import {
  normalizeFinishResult,
  normalizeSpotItFrames,
  spotItDataAttributes,
  spotItEmpty,
  spotItFunctionLabel,
  spotItMatchFor,
  spotItSegments,
  spotItVisible,
  type SpotItFrame
} from '../../../src/lib/client/spot-it';

const frame: SpotItFrame = {
  frameId: 'fr-contrast-whereas',
  functionId: 'contrast',
  functionLabel: 'this writer contrasts two views',
  phrase: 'Whereas the north was dry, the south flooded.',
  match: { start: 0, end: 8 },
  wave: 1,
  noticedAt: '2026-12-25T02:00:00.000Z'
};

describe('H-305 · resaltado de la frase con el marco', () => {
  it('divide en antes / match / después sin HTML', () => {
    expect(spotItSegments('Whereas the north was dry.', { start: 0, end: 7 })).toEqual([
      { text: 'Whereas', match: true },
      { text: ' the north was dry.', match: false }
    ]);
    expect(spotItSegments('They tend to wait.', { start: 5, end: 9 })).toEqual([
      { text: 'They ', match: false },
      { text: 'tend', match: true },
      { text: ' to wait.', match: false }
    ]);
    expect(spotItSegments('Given that it rained, we stayed.', { start: 10, end: 21 })).toEqual([
      { text: 'Given that', match: false },
      { text: ' it rained,', match: true },
      { text: ' we stayed.', match: false }
    ]);
  });

  it('rango inválido o ausente: frase completa sin resaltado (no inventa)', () => {
    expect(spotItSegments('Hello world.', null)).toEqual([{ text: 'Hello world.', match: false }]);
    expect(spotItSegments('Hello world.', { start: 5, end: 5 })).toEqual([
      { text: 'Hello world.', match: false }
    ]);
    expect(spotItSegments('Hello world.', { start: -1, end: 5 })).toEqual([
      { text: 'Hello world.', match: false }
    ]);
    expect(spotItSegments('Hello world.', { start: 0, end: 99 })).toEqual([
      { text: 'Hello world.', match: false }
    ]);
    expect(spotItSegments('', { start: 0, end: 1 })).toEqual([]);
    expect(spotItSegments('Hello world.', { start: 1.5, end: 4 })).toEqual([
      { text: 'Hello world.', match: false }
    ]);
  });

  it('spotItMatchFor valida el rango contra la frase', () => {
    expect(spotItMatchFor(frame)).toEqual({ start: 0, end: 8 });
    expect(spotItMatchFor({ ...frame, match: { start: 0, end: 999 } })).toBeNull();
    expect(spotItMatchFor({ ...frame, match: { start: 4, end: 2 } })).toBeNull();
  });
});

describe('H-305 · normalización de marcos', () => {
  it('acepta frames/spotIt y aliases (phrase/sentence, function/label, matchedText)', () => {
    const fromSentence = normalizeSpotItFrames({
      frames: [
        {
          frame_id: 'fr-contrast-whereas',
          function: 'contrast',
          label: 'this writer contrasts two views',
          sentence: 'Whereas the north was dry, the south flooded.',
          matchedText: 'whereas',
          wave: 2,
          noticed_at: '2026-12-25T02:00:00.000Z'
        }
      ]
    });
    expect(fromSentence).toHaveLength(1);
    expect(fromSentence[0]).toMatchObject({
      frameId: 'fr-contrast-whereas',
      functionId: 'contrast',
      functionLabel: 'this writer contrasts two views',
      phrase: 'Whereas the north was dry, the south flooded.',
      match: { start: 0, end: 7 },
      wave: 2,
      noticedAt: '2026-12-25T02:00:00.000Z'
    });

    expect(normalizeSpotItFrames({ spotIt: [frame] })).toEqual([frame]);
    expect(normalizeSpotItFrames([frame])).toEqual([frame]);
  });

  it('descarta inválidos/duplicados y conserva el orden del servidor', () => {
    const second = { ...frame, frameId: 'fr-concession-while', functionId: 'concession' };
    const result = normalizeSpotItFrames({
      spotIt: [
        { frameId: 'sin-frase', functionId: 'contrast', functionLabel: 'x' },
        frame,
        frame,
        { ...second, frameId: 'fr-...' },
        second
      ]
    });
    expect(result.map((f) => f.frameId)).toEqual(['fr-contrast-whereas', 'fr-...', 'fr-concession-while']);
  });

  it('match inválido se conserva como 0/0 (la UI lo pinta sin mark); no se inventa rango', () => {
    const result = normalizeSpotItFrames({
      frames: [{ ...frame, match: { start: 40, end: 50 } }]
    });
    expect(result[0].match).toEqual({ start: 0, end: 0 });
    expect(spotItSegments(result[0].phrase, spotItMatchFor(result[0]))).toEqual([
      { text: frame.phrase, match: false }
    ]);
  });
});

describe('H-305 · respuesta de fin de capítulo', () => {
  it('chapterFinished + spotIt del endpoint', () => {
    const result = normalizeFinishResult({
      chapterFinished: true,
      spotIt: [frame],
      newTomorrow: '2026-12-26'
    });
    expect(result).toMatchObject({
      chapterFinished: true,
      alreadyFinished: false,
      newTomorrow: '2026-12-26'
    });
    expect(result.frames).toEqual([frame]);
  });

  it('idempotente: alreadyFinished devuelve los mismos marcos; vacío honesto', () => {
    const again = normalizeFinishResult({
      alreadyFinished: true,
      frames: [frame],
      newTomorrow: '2026-12-26'
    });
    expect(again).toMatchObject({ chapterFinished: true, alreadyFinished: true });
    expect(again.frames).toEqual([frame]);
    const empty = normalizeFinishResult({ chapterFinished: true, frames: [], newTomorrow: null });
    expect(empty).toMatchObject({
      chapterFinished: true,
      alreadyFinished: false,
      frames: [],
      newTomorrow: null
    });
  });

  it('no asume terminado si solo llegan marcos y no hay bandera; sin frames no hay vacío falso', () => {
    expect(normalizeFinishResult({ frames: [frame] }).chapterFinished).toBe(true);
    expect(normalizeFinishResult({}).chapterFinished).toBe(false);
    expect(normalizeFinishResult({ frames: [] })).toMatchObject({
      chapterFinished: false,
      frames: []
    });
  });

  it('vacío honesto y visibilidad', () => {
    expect(spotItEmpty(true, [])).toBe(true);
    expect(spotItEmpty(true, [frame])).toBe(false);
    expect(spotItEmpty(false, [])).toBe(false);
    expect(spotItVisible(true)).toBe(true);
    expect(spotItVisible(false)).toBe(false);
  });
});

describe('H-305 · data-* para QA', () => {
  it('label de función sin duplicar el prefijo Spot it', () => {
    expect(spotItFunctionLabel('this writer concedes a point before arguing')).toBe(
      'this writer concedes a point before arguing'
    );
    expect(spotItFunctionLabel('Spot it: this writer concedes a point before arguing')).toBe(
      'this writer concedes a point before arguing'
    );
    expect(spotItFunctionLabel('  spot it :  this writer adds a point ')).toBe('this writer adds a point');
  });

  it('frame/function/wave/noticed', () => {
    expect(spotItDataAttributes(frame)).toEqual({
      'data-frame-id': 'fr-contrast-whereas',
      'data-function': 'contrast',
      'data-wave': '1',
      'data-noticed': 'true'
    });
    expect(spotItDataAttributes({ ...frame, wave: 2, noticedAt: null })).toEqual({
      'data-frame-id': 'fr-contrast-whereas',
      'data-function': 'contrast',
      'data-wave': '2',
      'data-noticed': 'true'
    });
  });
});
