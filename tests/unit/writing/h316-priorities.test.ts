import { describe, expect, it } from 'vitest';
import { deriveWritingPriorities } from '../../../src/lib/server/writing-priorities';

type Criterion = 'content' | 'communicative_achievement' | 'organisation' | 'language';

function criterion(
  code: Criterion,
  band: number | null,
  opts: { reason?: string; nextStep?: string | null; quote?: string } = {}
) {
  const quote = opts.quote ?? `Quote for ${code}`;
  const why =
    band === null
      ? null
      : {
          band,
          describedBand: band,
          descriptor: `Descriptor ${code}`,
          nextStep: opts.nextStep === undefined ? `Next step for ${code}` : opts.nextStep,
          nextBand: band < 5 ? band + 1 : null,
          quotes: [{ quote, note: 'note', start: 0, end: quote.length }],
          reason: opts.reason ?? `Reason for ${code}`
        };
  return {
    criterion: code,
    band,
    shown: band !== null,
    why,
    evidence: why ? why.quotes : []
  };
}

function feedback(
  criteria: ReturnType<typeof criterion>[],
  improvements: Array<{ criterion: string; quote: string; suggestion: string }> = []
) {
  return {
    criteria,
    improvements: improvements.map((entry, index) => ({
      ...entry,
      start: index,
      end: index + 1
    }))
  };
}

describe('H-316 · prioridades del resultado', () => {
  it('ordena por criterio más bajo y devuelve 3 con cita, qué, cómo y ejemplo solo si existe', () => {
    const priorities = deriveWritingPriorities(
      feedback(
        [
          criterion('content', 3, { quote: 'I think the plan is expensive.' }),
          criterion('communicative_achievement', 4, {
            quote: 'It is important that we act now.'
          }),
          criterion('organisation', 2, { quote: 'The library is quiet, but the market is busy.' }),
          criterion('language', 5, { quote: 'The old library has been improved.' })
        ],
        [
          {
            criterion: 'content',
            quote: 'I think the plan is expensive.',
            suggestion: 'What is more, the proposal would cost a lot.'
          },
          {
            criterion: 'language',
            quote: 'The old library has been improved.',
            suggestion: 'It was the library that changed the town.'
          }
        ]
      )
    );

    expect(priorities.map((p) => p.criterion)).toEqual([
      'organisation',
      'content',
      'communicative_achievement'
    ]);
    expect(priorities[0]).toMatchObject({
      criterion: 'organisation',
      quote: 'The library is quiet, but the market is busy.',
      what: 'Reason for organisation',
      how: 'Next step for organisation',
      example: null
    });
    expect(priorities[1]).toMatchObject({
      criterion: 'content',
      quote: 'I think the plan is expensive.',
      what: 'Reason for content',
      how: 'Next step for content',
      example: 'What is more, the proposal would cost a lot.'
    });
    // La banda 5 no tiene siguiente paso: no se inventa prioridad ni ejemplo.
    expect(priorities.some((p) => p.criterion === 'language')).toBe(false);
    expect(priorities.every((p) => (p.quote?.length ?? 0) <= 161)).toBe(true);
  });

  it('no inventa ejemplo, qué ni cómo: omite criterios sin datos suficientes', () => {
    const priorities = deriveWritingPriorities(
      feedback(
        [
          criterion('content', 2, { reason: '', nextStep: null }),
          criterion('organisation', 3, { nextStep: null }),
          criterion('language', 1, { quote: 'The library is quiet.' })
        ],
        []
      )
    );
    expect(priorities.map((p) => p.criterion)).toEqual(['language']);
    expect(priorities[0]).toMatchObject({
      criterion: 'language',
      quote: 'The library is quiet.',
      example: null
    });
  });

  it('empata por orden canónico y devuelve como máximo 3; una cita larga se acorta', () => {
    const longQuote = `${'The market square is busy '.repeat(12)}because families meet there.`;
    const priorities = deriveWritingPriorities(
      feedback([
        criterion('language', 2),
        criterion('organisation', 2),
        criterion('content', 2, { quote: longQuote }),
        criterion('communicative_achievement', 2)
      ])
    );
    expect(priorities).toHaveLength(3);
    expect(priorities.map((p) => p.criterion)).toEqual([
      'content',
      'communicative_achievement',
      'organisation'
    ]);
    expect(priorities[0]!.quote.endsWith('…')).toBe(true);
    expect(priorities[0]!.quote.length).toBeLessThanOrEqual(161);
    expect(longQuote).toContain(priorities[0]!.quote.slice(0, -1).trim());
    expect(priorities[1]!.example).toBeNull();
  });

  it('sin criterios o sin feedback devuelve una lista vacía', () => {
    expect(deriveWritingPriorities({ criteria: [], improvements: [] })).toEqual([]);
  });
});
