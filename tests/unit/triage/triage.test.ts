/**
 * H-303 · Lógica pura del triage en el Reader: opciones/razones, acción al
 * confirmar/cambiar, selector de acepción (CU-30b), propuesta de chunk,
 * RN-14 (solo la captura recién confirmada), re-triage con historial y
 * capturas pendientes de sync.
 */
import { describe, expect, it } from 'vitest';
import {
  TRIAGE_REASONS,
  TRIAGE_VALUES,
  chunkAction,
  chunkProposalPending,
  chunkProposalVisible,
  isTriageReason,
  isTriageValue,
  normalizeSenseCandidates,
  overloadVisible,
  retriageNoteVisible,
  senseChoiceAction,
  senseSelectorVisible,
  triageChoiceAction,
  triageDataAttributes,
  triageLabelKey,
  triagePending,
  triageReasonKey,
  triageReasonVisible,
  type TriageCaptureState
} from '../../../src/lib/client/triage';

const base: TriageCaptureState = {
  id: 'capture-1',
  triageSuggested: null,
  triageFinal: null,
  triageReason: null,
  triageRulesVersion: null,
  senseCandidates: null,
  senseId: null,
  learnerItemId: null,
  proposedChunk: null,
  chunkAccepted: null,
  overloadWarning: false,
  chapterHighValueCount: 0,
  status: 'new'
};

const candidates = [
  { senseId: 'sense-a', definition: 'to stop trying' },
  { senseId: 'sense-b', definition: 'to surrender something' }
];

describe('H-303 · valores y copy', () => {
  it('valores y razones estables; claves i18n', () => {
    expect(TRIAGE_VALUES).toEqual(['high_value', 'low_frequency', 'book_only']);
    expect(TRIAGE_REASONS).toEqual([
      'core_list',
      'useful_chunk',
      'common_exam',
      'less_common',
      'book_specific',
      'rare_word'
    ]);
    for (const value of TRIAGE_VALUES) {
      expect(isTriageValue(value)).toBe(true);
      expect(triageLabelKey(value)).toBe(`options.${value}`);
    }
    for (const reason of TRIAGE_REASONS) {
      expect(isTriageReason(reason)).toBe(true);
      expect(triageReasonKey(reason)).toBe(`reasons.${reason}`);
    }
    expect(isTriageValue('rare')).toBe(false);
    expect(isTriageReason('rare')).toBe(false);
    expect(triageReasonKey('otra')).toBeNull();
    expect(triageLabelKey('book_only')).toBe('options.book_only');
  });

  it('candidatas: filtra inválidas y duplica por senseId', () => {
    const result = normalizeSenseCandidates([
      { senseId: ' a ', definition: ' one ' },
      { senseId: 'a', definition: 'duplicate' },
      { senseId: '', definition: 'no id' },
      { senseId: 'b', definition: '' },
      { senseId: 'c', definition: 'three' }
    ]);
    expect(result).toEqual([
      { senseId: 'a', definition: 'one' },
      { senseId: 'c', definition: 'three' }
    ]);
    expect(normalizeSenseCandidates(null)).toEqual([]);
  });
});

describe('H-303 · confirmar/cambiar triage', () => {
  it('high sin candidatas (no PHaVE) confirma sin sentido', () => {
    expect(triageChoiceAction('high_value', base)).toEqual({
      kind: 'send',
      fields: { triageFinal: 'high_value', senseId: null }
    });
  });

  it('high con una candidata manda su senseId (sin marcarla en UI)', () => {
    const capture = { ...base, triageSuggested: 'high_value', senseCandidates: [candidates[0]!] };
    expect(triageChoiceAction('high_value', capture)).toEqual({
      kind: 'send',
      fields: { triageFinal: 'high_value', senseId: 'sense-a' }
    });
  });

  it('high con varias candidatas abre el selector y no fija triage_final', () => {
    const capture = { ...base, triageSuggested: 'high_value', senseCandidates: candidates };
    expect(triageChoiceAction('high_value', capture)).toEqual({ kind: 'open-senses' });
    expect(senseChoiceAction('sense-b', capture)).toEqual({
      kind: 'send',
      fields: { triageFinal: 'high_value', senseId: 'sense-b' }
    });
    expect(senseChoiceAction('sense-desconocida', capture)).toBeNull();
  });

  it('si ya tenía una acepción elegida, volver a high la reutiliza', () => {
    const capture = {
      ...base,
      triageSuggested: 'high_value',
      triageFinal: 'low_frequency',
      senseCandidates: candidates,
      senseId: 'sense-a'
    };
    expect(triageChoiceAction('high_value', capture)).toEqual({
      kind: 'send',
      fields: { triageFinal: 'high_value', senseId: 'sense-a' }
    });
  });

  it('low/book envían sin sentido y limpian senseId', () => {
    for (const value of ['low_frequency', 'book_only'] as const) {
      expect(triageChoiceAction(value, { ...base, senseId: 'sense-a' })).toEqual({
        kind: 'send',
        fields: { triageFinal: value, senseId: null }
      });
    }
  });

  it('un toque confirma la sugerencia; otro la cambia (misma acción)', () => {
    const suggested = {
      ...base,
      triageSuggested: 'high_value',
      triageReason: 'common_exam',
      triageFinal: null
    };
    expect(triageChoiceAction('high_value', suggested).kind).toBe('send');
    expect(triageChoiceAction('book_only', suggested)).toEqual({
      kind: 'send',
      fields: { triageFinal: 'book_only', senseId: null }
    });
  });
});

describe('H-303 · selector de acepción (CU-30b)', () => {
  it('solo con varias candidatas y sin elegir; se abre si final high', () => {
    expect(senseSelectorVisible({ ...base, senseCandidates: candidates }, false)).toBe(false);
    expect(senseSelectorVisible({ ...base, senseCandidates: candidates }, true)).toBe(true);
    expect(
      senseSelectorVisible({ ...base, senseCandidates: candidates, triageFinal: 'high_value' }, false)
    ).toBe(true);
    expect(
      senseSelectorVisible(
        { ...base, senseCandidates: candidates, triageFinal: 'high_value', senseId: 'sense-a' },
        false
      )
    ).toBe(false);
    expect(senseSelectorVisible({ ...base, senseCandidates: [candidates[0]!] }, true)).toBe(false);
  });
});

describe('H-303 · propuesta de chunk', () => {
  it('visible solo si hay propuesta y aún no se decidió; pending idem', () => {
    const proposed = { ...base, proposedChunk: 'give up the plan', chunkAccepted: null };
    expect(chunkProposalVisible(proposed)).toBe(true);
    expect(chunkProposalPending(proposed)).toBe(true);
    expect(chunkProposalVisible({ ...proposed, chunkAccepted: true })).toBe(false);
    expect(chunkProposalVisible({ ...proposed, chunkAccepted: false })).toBe(false);
    expect(chunkProposalPending({ ...proposed, chunkAccepted: false })).toBe(false);
    expect(chunkProposalVisible({ ...base, proposedChunk: null, chunkAccepted: null })).toBe(false);
    expect(chunkProposalVisible({ ...base, proposedChunk: '', chunkAccepted: null })).toBe(false);
  });

  it('aceptar/rechazar envían chunkAccepted sin tocar la selección', () => {
    expect(chunkAction(true)).toEqual({ kind: 'send', fields: { chunkAccepted: true } });
    expect(chunkAction(false)).toEqual({ kind: 'send', fields: { chunkAccepted: false } });
  });
});

describe('H-303 · razón, pendiente, RN-14 y re-triage', () => {
  it('la razón solo se muestra si la sugerencia sigue siendo la referencia', () => {
    const suggested = {
      ...base,
      triageSuggested: 'high_value',
      triageReason: 'useful_chunk',
      triageFinal: null
    };
    expect(triageReasonVisible(suggested)).toBe(true);
    expect(triageReasonVisible({ ...suggested, triageFinal: 'high_value' })).toBe(true);
    expect(triageReasonVisible({ ...suggested, triageFinal: 'low_frequency' })).toBe(false);
    expect(triageReasonVisible({ ...base, triageReason: 'rare_word' })).toBe(true);
    expect(triageReasonVisible({ ...base, triageReason: null })).toBe(false);
  });

  it('pendiente de sync hasta que hay sugerencia/final o estado', () => {
    expect(triagePending(base)).toBe(true);
    expect(triagePending({ ...base, triageSuggested: 'high_value' })).toBe(false);
    expect(triagePending({ ...base, triageFinal: 'book_only' })).toBe(false);
    expect(triagePending({ ...base, status: 'triaged' })).toBe(false);
    expect(triagePending({ ...base, status: 'resolved' })).toBe(false);
  });

  it('RN-14 solo en la captura recién confirmada high con overloadWarning (o count>15)', () => {
    const confirmed = {
      ...base,
      id: 'capture-16',
      triageFinal: 'high_value',
      overloadWarning: true,
      chapterHighValueCount: 16
    };
    expect(overloadVisible(confirmed, 'capture-16')).toBe(true);
    expect(overloadVisible(confirmed, 'capture-15')).toBe(false);
    expect(overloadVisible({ ...confirmed, overloadWarning: false }, 'capture-16')).toBe(true);
    expect(
      overloadVisible({ ...confirmed, overloadWarning: false, chapterHighValueCount: 15 }, 'capture-16')
    ).toBe(false);
    expect(overloadVisible({ ...confirmed, triageFinal: 'book_only' }, 'capture-16')).toBe(false);
    expect(
      overloadVisible({ ...base, id: 'x', triageFinal: 'high_value', overloadWarning: true }, null)
    ).toBe(false);
  });

  it('re-triage con historial: aviso solo si final low/book y queda learnerItemId', () => {
    const lowWithItem = {
      ...base,
      triageFinal: 'low_frequency',
      learnerItemId: 'item-1'
    };
    expect(retriageNoteVisible(lowWithItem)).toBe(true);
    expect(retriageNoteVisible({ ...lowWithItem, triageFinal: 'book_only' })).toBe(true);
    expect(retriageNoteVisible({ ...lowWithItem, triageFinal: 'high_value' })).toBe(false);
    expect(retriageNoteVisible({ ...lowWithItem, learnerItemId: null })).toBe(false);
    expect(retriageNoteVisible({ ...base, triageFinal: 'low_frequency', learnerItemId: null })).toBe(false);
  });

  it('data-* de la tarjeta para QA (contrato H-303)', () => {
    expect(triageDataAttributes(base)).toEqual({
      'data-triage-suggested': '',
      'data-triage-final': '',
      'data-reason': '',
      'data-rules-version': '',
      'data-sense-id': '',
      'data-learner-item': '',
      'data-chunk-accepted': '',
      'data-proposed-chunk': ''
    });
    expect(
      triageDataAttributes({
        ...base,
        triageSuggested: 'high_value',
        triageFinal: 'book_only',
        triageReason: 'useful_chunk',
        triageRulesVersion: 'triage-v1',
        senseId: null,
        learnerItemId: 'item-1',
        chunkAccepted: false,
        proposedChunk: 'give up the plan'
      })
    ).toEqual({
      'data-triage-suggested': 'high_value',
      'data-triage-final': 'book_only',
      'data-reason': 'useful_chunk',
      'data-rules-version': 'triage-v1',
      'data-sense-id': '',
      'data-learner-item': 'item-1',
      'data-chunk-accepted': 'false',
      'data-proposed-chunk': 'give up the plan'
    });
    expect(
      triageDataAttributes({ ...base, senseId: 'sense-a', chunkAccepted: true, proposedChunk: 'x' })[
        'data-chunk-accepted'
      ]
    ).toBe('true');
  });
});
