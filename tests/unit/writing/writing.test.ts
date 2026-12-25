import { describe, expect, it } from 'vitest';
import {
  highlightSegments,
  normalizeWritingResult,
  normalizeWritingSubmit,
  quoteText,
  wordCountHint,
  writingResultAttrs,
  writingWordCount
} from '$lib/client/writing';

// H-411 · normalización de la UI de Writing (sin ítems/claves del banco; texto
// sintético de fixture). Las citas usan offsets UTF-16 sobre el texto original.
const ESSAY =
  'Studying abroad can help students become more independent. However, it is not the only way to learn a language. Students can also practise at home with books and films.';

function afterSelf(overrides: Record<string, unknown> = {}) {
  return {
    evaluationId: 'ev-1',
    attemptId: 'attempt-1',
    status: 'completed',
    consent: true,
    polling: false,
    text: ESSAY,
    task: {
      taskRef: 'PW-1',
      title: 'Writing · PW-1',
      prompt: 'Some people believe that studying abroad is the best way to learn a language.',
      minWords: 150,
      maxWords: 180
    },
    evaluation: {
      id: 'ev-1',
      attemptId: 'attempt-1',
      status: 'completed',
      selfAssessed: true,
      selfAssessment: {
        content: 4,
        communicative_achievement: 3,
        organisation: 4,
        language: 3
      },
      lowConfidence: true,
      lowConfidenceSource: 'both',
      sigma: 15,
      partial: true,
      runCount: 3,
      thirdRun: true,
      canRetry: false,
      canSelfAssess: false,
      feedback: {
        schemaVersion: 'writing-feedback-v1',
        strength: {
          criterion: 'content',
          quote: 'Studying abroad can help students become more independent.',
          note: 'You take a clear position and support it.',
          start: 0,
          end: 58
        },
        improvements: [
          {
            criterion: 'language',
            quote: 'Students can also practise at home with books and films.',
            suggestion: 'Try: Although studying abroad is valuable, students can also practise at home.',
            start: 112,
            end: 168
          }
        ],
        criteria: [
          {
            criterion: 'content',
            band: 4,
            shown: true,
            evidence: [
              {
                quote: 'Studying abroad can help students become more independent.',
                note: 'Clear position.',
                start: 0,
                end: 58
              }
            ],
            why: {
              band: 4,
              descriptor: 'Content is relevant and well developed.',
              nextStep: 'Add one more specific example.',
              reason: 'The argument is clear.',
              nextBand: 5,
              nextBandNextStep: 'Develop a fully convincing argument.',
              quotes: []
            }
          },
          {
            criterion: 'language',
            band: 3,
            shown: true,
            evidence: [
              {
                quote: 'However, it is not the only way to learn a language.',
                note: 'Good linking.',
                start: 59,
                end: 111
              }
            ],
            why: {
              band: 3,
              descriptor: 'Language is generally accurate.',
              nextStep: 'Vary sentence structures.',
              reason: 'Some repetition.',
              nextBand: 4,
              nextBandNextStep: 'Use a wider range accurately.',
              quotes: []
            }
          },
          {
            criterion: 'organisation',
            band: null,
            shown: false,
            evidence: [],
            why: null
          },
          {
            criterion: 'communicative_achievement',
            band: null,
            shown: false,
            evidence: [],
            why: null
          }
        ],
        selfAssessment: [
          { criterion: 'content', band: 4 },
          { criterion: 'communicative_achievement', band: 3 },
          { criterion: 'organisation', band: 4 },
          { criterion: 'language', band: 3 }
        ],
        lowConfidence: true,
        lowConfidenceSource: 'both',
        sigma: 15,
        labels: {
          aiEvaluation: 'AI evaluation · not an official score',
          lowConfidence: 'Low confidence'
        },
        partial: true,
        versions: {
          promptVersion: 'p',
          rubricVersion: 'r',
          anchorSetVersion: 'a',
          model: 'fake'
        }
      }
    },
    ...overrides
  };
}

function beforeSelf() {
  const base = afterSelf();
  return {
    ...base,
    evaluation: {
      ...base.evaluation,
      selfAssessed: false,
      selfAssessment: null,
      lowConfidence: null,
      lowConfidenceSource: null,
      sigma: null,
      partial: null,
      runCount: null,
      thirdRun: null,
      canRetry: false,
      canSelfAssess: true,
      feedback: null
    }
  };
}

describe('H-411 · palabras y contador', () => {
  it('cuenta palabras y avisa por debajo/dentro/por encima de 150–180', () => {
    expect(writingWordCount('   ')).toBe(0);
    expect(writingWordCount('one two\nthree')).toBe(3);
    expect(wordCountHint('', 150, 180)).toEqual({ words: 0, hint: 'empty' });
    expect(wordCountHint('one two', 2, 3).hint).toBe('within');
    expect(wordCountHint('one', 2, 3).hint).toBe('below');
    expect(wordCountHint('one two three four', 2, 3).hint).toBe('above');
  });
});

describe('H-411 · entrega Writing', () => {
  it('normaliza la consigna PW-1, attemptId y consentimiento', () => {
    const view = normalizeWritingSubmit({
      task: {
        taskRef: 'PW-1',
        title: 'Writing · PW-1',
        prompt: 'A synthetic prompt',
        minWords: 150,
        maxWords: 180
      },
      attemptId: 'attempt-1',
      consent: false
    });
    expect(view.taskTitle).toBe('Writing · PW-1');
    expect(view.taskPrompt).toBe('A synthetic prompt');
    expect(view.minWords).toBe(150);
    expect(view.maxWords).toBe(180);
    expect(view.attemptId).toBe('attempt-1');
    expect(view.consent).toBe(false);
    expect(view.state).toBe('idle');
  });

  it('expone el error de la acción y no inventa texto', () => {
    const view = normalizeWritingSubmit({ task: { prompt: 'x' }, attemptId: 'a', consent: true }, 'invalid_text');
    expect(view.state).toBe('error');
    expect(view.error).toBe('invalid_text');
    expect(view.text).toBe('');
  });
});

describe('H-411 · ocultación antes de la autoevaluación', () => {
  it('no expone bandas, citas, strength, mejoras, why, lowConfidence ni σ', () => {
    const view = normalizeWritingResult(beforeSelf());
    expect(view.status).toBe('completed');
    expect(view.selfAssessed).toBe(false);
    expect(view.canSelfAssess).toBe(true);
    expect(view.feedback).toBeNull();
    expect(view.lowConfidence).toBe(false);
    expect(view.lowConfidenceSource).toBe('none');
    expect(view.sigma).toBeNull();
    expect(view.partial).toBe(false);
    expect(view.runCount).toBeNull();
    expect(view.thirdRun).toBe(false);
    expect(view.essayText).toBe(ESSAY);
    const attrs = writingResultAttrs(view);
    expect(attrs['data-low-confidence']).toBe('false');
    expect(attrs['data-low-confidence-source']).toBe('none');
    expect(attrs['data-sigma']).toBe('');
    expect(attrs['data-self-assessed']).toBe('false');
    expect(attrs['data-partial']).toBe('false');
    expect(JSON.stringify(view)).not.toContain('Clear position');
    expect(JSON.stringify(view)).not.toContain('Content is relevant');
    expect(JSON.stringify(view)).not.toContain('lowConfidence":true');
  });
});

describe('H-411 · feedback tras autoevaluar', () => {
  it('mapea strength (nota+cita), mejoras, bandas, why, self y low confidence', () => {
    const view = normalizeWritingResult(afterSelf());
    expect(view.selfAssessed).toBe(true);
    expect(view.feedback).not.toBeNull();
    expect(view.feedback?.strength?.text).toBe('You take a clear position and support it.');
    expect(view.feedback?.strength?.quotes[0]).toEqual({
      start: 0,
      end: 58,
      text: 'Studying abroad can help students become more independent.'
    });
    expect(view.feedback?.improvements).toHaveLength(1);
    expect(view.feedback?.improvements[0]?.quotes[0]?.start).toBe(112);
    expect(view.feedback?.improvements[0]?.text).toContain('Although studying abroad');
    const content = view.feedback?.criteria.find((criterion) => criterion.code === 'content');
    expect(content?.band).toBe(4);
    expect(content?.descriptor).toBe('Content is relevant and well developed.');
    expect(content?.reason).toBe('The argument is clear.');
    expect(content?.nextStep).toBe('Add one more specific example.');
    expect(content?.nextBand).toBe(5);
    expect(content?.nextBandNextStep).toBe('Develop a fully convincing argument.');
    expect(content?.selfBand).toBe(4);
    const organisation = view.feedback?.criteria.find((criterion) => criterion.code === 'organisation');
    expect(organisation?.band).toBeNull();
    expect(organisation?.quotes).toEqual([]);
    expect(view.lowConfidence).toBe(true);
    expect(view.lowConfidenceSource).toBe('both');
    expect(view.sigma).toBe(15);
    expect(view.partial).toBe(true);
    expect(view.runCount).toBe(3);
    expect(view.thirdRun).toBe(true);
    expect(view.canSelfAssess).toBe(false);
    const attrs = writingResultAttrs(view);
    expect(attrs['data-low-confidence']).toBe('true');
    expect(attrs['data-low-confidence-source']).toBe('both');
    expect(attrs['data-sigma']).toBe('15');
    expect(attrs['data-partial']).toBe('true');
    expect(attrs['data-self-assessed']).toBe('true');
    expect(attrs['data-run-count']).toBe('3');
    expect(attrs['data-third-run']).toBe('true');
    expect(attrs['data-status']).toBe('completed');
  });

  it('RN-10: sin evidencia válida no hay banda aunque el servidor la mande', () => {
    const data = afterSelf();
    const feedback = data.evaluation.feedback as {
      criteria: Array<Record<string, unknown>>;
    };
    feedback.criteria[0] = {
      criterion: 'content',
      band: 5,
      shown: true,
      evidence: [],
      why: { descriptor: 'x' }
    };
    const view = normalizeWritingResult(data);
    const content = view.feedback?.criteria.find((criterion) => criterion.code === 'content');
    expect(content?.band).toBeNull();
    expect(content?.quotes).toEqual([]);
    expect(view.partial).toBe(true);
  });

  it('recorta a 2 mejoras y descarta strength/mejoras inválidas', () => {
    const data = afterSelf();
    const feedback = data.evaluation.feedback as {
      improvements: Array<Record<string, unknown>>;
      strength: unknown;
    };
    feedback.improvements = [
      { suggestion: 'One improvement.', quote: 'However, it is not the only way to learn a language.', start: 59, end: 111 },
      { suggestion: 'Two improvement.', quote: 'However, it is not the only way to learn a language.', start: 59, end: 111 },
      { suggestion: 'Three improvement.', quote: 'However, it is not the only way to learn a language.', start: 59, end: 111 },
      { suggestion: 'Not a valid suggestion', quote: 'Missing quote', start: 999, end: 1000 }
    ];
    feedback.strength = null;
    const view = normalizeWritingResult(data);
    expect(view.feedback?.strength).toBeNull();
    expect(view.feedback?.improvements).toHaveLength(2);
    expect(view.feedback?.improvements.map((entry) => entry.text)).toEqual([
      'One improvement.',
      'Two improvement.'
    ]);
    expect(view.partial).toBe(true);
  });

  it('no low confidence → σ 10 y sin aviso; conserva citas normalizadas sin offsets', () => {
    const data = afterSelf();
    const evaluation = data.evaluation as Record<string, unknown>;
    evaluation.lowConfidence = false;
    evaluation.lowConfidenceSource = null;
    evaluation.sigma = 10;
    const feedback = evaluation.feedback as {
      strength: Record<string, unknown>;
      criteria: Array<Record<string, unknown>>;
    };
    feedback.strength = {
      criterion: 'content',
      quote: 'Studying abroad can help students become more independent.',
      note: 'Good.',
      start: 0,
      end: 58
    };
    feedback.criteria[0] = {
      criterion: 'content',
      band: 4,
      shown: true,
      evidence: [
        {
          quote: 'Studying abroad can help students become more independent.',
          note: 'No offsets: se localiza la primera aparición.',
          start: null,
          end: null
        }
      ],
      why: { descriptor: 'd', reason: 'r', nextStep: 'n' }
    };
    const view = normalizeWritingResult(data);
    expect(view.lowConfidence).toBe(false);
    expect(view.lowConfidenceSource).toBe('none');
    expect(view.sigma).toBe(10);
    expect(writingResultAttrs(view)['data-sigma']).toBe('10');
    const content = view.feedback?.criteria.find((criterion) => criterion.code === 'content');
    expect(content?.quotes).toEqual([
      {
        start: 0,
        end: 58,
        text: 'Studying abroad can help students become more independent.'
      }
    ]);
  });
});

describe('H-411 · estados asíncronos', () => {
  it('pending: canRetry y sin feedback/autoevaluación', () => {
    const view = normalizeWritingResult({
      evaluationId: 'ev-2',
      attemptId: 'attempt-2',
      status: 'pending',
      consent: true,
      polling: false,
      text: ESSAY,
      task: { prompt: 'x' },
      evaluation: {
        id: 'ev-2',
        status: 'pending',
        selfAssessed: false,
        selfAssessment: null,
        canRetry: true,
        canSelfAssess: false,
        feedback: null,
        lowConfidence: null,
        sigma: null
      }
    });
    expect(view.status).toBe('pending');
    expect(view.polling).toBe(false);
    expect(view.canRetry).toBe(true);
    expect(view.feedback).toBeNull();
    expect(view.canSelfAssess).toBe(false);
    expect(writingResultAttrs(view)['data-self-assessed']).toBe('false');
    expect(writingResultAttrs(view)['data-low-confidence']).toBe('false');
  });

  it('not_authorized sin consentimiento no reintenta; con consentimiento sí', () => {
    const base = {
      evaluationId: 'ev-3',
      attemptId: 'attempt-3',
      status: 'not_authorized',
      polling: false,
      text: ESSAY,
      task: { prompt: 'x' },
      evaluation: {
        id: 'ev-3',
        status: 'not_authorized',
        selfAssessed: false,
        selfAssessment: null,
        canSelfAssess: false,
        feedback: null
      }
    };
    const noConsent = normalizeWritingResult({ ...base, consent: false, evaluation: { ...base.evaluation, canRetry: false } });
    expect(noConsent.canRetry).toBe(false);
    const consent = normalizeWritingResult({ ...base, consent: true, evaluation: { ...base.evaluation, canRetry: true } });
    expect(consent.canRetry).toBe(true);
    expect(consent.feedback).toBeNull();
  });

  it('queued/running: polling y estados; changed se muestra completo', () => {
    const queued = normalizeWritingResult({
      evaluationId: 'ev-4',
      attemptId: 'attempt-4',
      status: 'queued',
      consent: true,
      polling: true,
      text: ESSAY,
      task: { prompt: 'x' },
      evaluation: { id: 'ev-4', status: 'queued', selfAssessed: false, selfAssessment: null, feedback: null }
    });
    expect(queued.polling).toBe(true);
    expect(queued.canSelfAssess).toBe(false);
    expect(queued.feedback).toBeNull();
    expect(writingResultAttrs(queued)['data-status']).toBe('queued');
    const changedData = afterSelf();
    (changedData as Record<string, unknown>).status = 'changed';
    (changedData.evaluation as Record<string, unknown>).status = 'changed';
    const changed = normalizeWritingResult(changedData);
    expect(changed.status).toBe('changed');
    expect(changed.feedback).not.toBeNull();
    expect(changed.canSelfAssess).toBe(false);
  });

  it('vacío/error sin feedback', () => {
    expect(normalizeWritingResult({}).status).toBe('empty');
    const error = normalizeWritingResult({ error: 'not_found' });
    expect(error.status).toBe('error');
    expect(error.error).toBe('not_found');
    expect(error.feedback).toBeNull();
  });
});

describe('H-411 · resaltado de citas', () => {
  it('separa el texto en segmentos y marca los tramos por offsets', () => {
    const quotes = [
      { start: 0, end: 15, text: 'Studying abroad' },
      { start: 25, end: 33, text: 'students' }
    ];
    const segments = highlightSegments('Studying abroad can help students learn', quotes);
    expect(segments.map((segment) => segment.text).join('')).toBe('Studying abroad can help students learn');
    expect(segments.filter((segment) => segment.quote).map((segment) => segment.text)).toEqual([
      'Studying abroad',
      'students'
    ]);
    expect(segments[0]?.quote?.start).toBe(0);
    expect(quoteText('abcdef', { start: 1, end: 4, text: 'ignored' })).toBe('bcd');
    expect(quoteText('', { start: 1, end: 4, text: 'fallback' })).toBe('fallback');
    expect(highlightSegments('abc', [{ start: 5, end: 9, text: 'x' }])).toEqual([{ text: 'abc', quote: null }]);
  });
});
