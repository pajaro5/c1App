/**
 * H-410 · lógica pura de Calibration en `/admin`: normalización del load/API,
 * umbrales §6.1, Low confidence (§6.2/§6.4), atributos data-* para QA,
 * decisión (motivo obligatorio al rechazar) y etiquetas.
 */
import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_THRESHOLDS,
  calibrationDataAttributes,
  calibrationLowConfidence,
  calibrationPasses,
  canDecideCalibration,
  criterionLabelKey,
  decisionReasonError,
  metricsPass,
  normalizeCalibrationView,
  triggerLabelKey,
  type CalibrationRunView,
  type CalibrationMetrics
} from '../../../src/lib/client/calibration';

const goodMetrics: CalibrationMetrics = {
  within1Pct: 88,
  exactPct: 60,
  meanBias: -0.2,
  kappa: 0.72,
  reliabilityPct: 95
};

function makeRun(overrides: Partial<CalibrationRunView> = {}): CalibrationRunView {
  return {
    id: 'run-1',
    createdAt: '2026-12-25T09:00:00.000Z',
    promptVersion: 'writing-v2-prompt',
    rubricVersion: 'writing-v2',
    anchorSetVersion: 'c04-2026-12',
    model: 'deepseek-flash',
    externalReference: { present: true, note: '13 Cambridge samples' },
    total: goodMetrics,
    criteria: [
      { code: 'content', metrics: goodMetrics },
      { code: 'organisation', metrics: goodMetrics }
    ],
    passes: true,
    lowConfidence: false,
    autoTrigger: { reason: 'prompt_changed', at: '2026-12-25T09:00:00.000Z' },
    ...overrides
  };
}

const load = {
  calibration: {
    state: 'pending',
    run: {
      id: 'run-1',
      createdAt: '2026-12-25T09:00:00.000Z',
      promptVersion: 'writing-v2-prompt',
      rubricVersion: 'writing-v2',
      anchorSetVersion: 'c04-2026-12',
      model: 'deepseek-flash',
      externalReference: { present: true, note: '13 Cambridge samples' },
      total: { within1Pct: 88, exactPct: 60, meanBias: -0.2, kappa: 0.72, reliabilityPct: 95 },
      criteria: [
        { code: 'content', within1Pct: 88, exactPct: 60, meanBias: -0.2 },
        { code: 'organisation', within1Pct: 88, exactPct: 60, meanBias: -0.2 }
      ],
      passes: true,
      lowConfidence: false,
      autoTrigger: { reason: 'prompt_changed', at: '2026-12-25T09:00:00.000Z' }
    },
    decision: null
  }
};

describe('H-410 · normalización del load/API', () => {
  it('lee el load {calibration} con métricas/versiones/trigger/decisión', () => {
    const view = normalizeCalibrationView(load);
    expect(view.state).toBe('pending');
    expect(view.error).toBeNull();
    expect(view.run).toMatchObject({
      id: 'run-1',
      promptVersion: 'writing-v2-prompt',
      rubricVersion: 'writing-v2',
      anchorSetVersion: 'c04-2026-12',
      model: 'deepseek-flash',
      passes: true,
      lowConfidence: false
    });
    expect(view.run?.total).toEqual(goodMetrics);
    expect(view.run?.criteria.map((c) => c.code)).toEqual(['content', 'organisation']);
    expect(view.run?.externalReference).toEqual({
      present: true,
      current: true,
      currentPassing: true,
      referenceRubric: null,
      note: '13 Cambridge samples'
    });
    expect(view.run?.autoTrigger).toEqual({
      reason: 'prompt_changed',
      at: '2026-12-25T09:00:00.000Z'
    });
  });

  it('acepta fracciones 0–1 y porcentajes, criteria como objeto y aliases', () => {
    const view = normalizeCalibrationView({
      status: 'pending',
      latest: {
        run_id: 'r2',
        ran_at: '2026-12-25T10:00:00.000Z',
        prompt_version: 'p',
        rubric_version: 'r',
        anchor_set_version: 'a',
        model_id: 'm',
        overall: { within1: 0.8, exact: 0.5, bias: 0.1, kappa: 0.6, reliability: 0.9 },
        byCriterion: {
          content: { within1: 0.75, exact: 0.5, bias: -0.2 },
          language: { within1: 0.85, exact: 0.6, bias: 0.2 }
        },
        external: true,
        auto_trigger: { code: 'monthly', triggeredAt: '2026-12-25T10:00:00.000Z' }
      }
    });
    expect(view.run?.total).toEqual({
      within1Pct: 80,
      exactPct: 50,
      meanBias: 0.1,
      kappa: 0.6,
      reliabilityPct: 90
    });
    expect(view.run?.criteria).toEqual([
      { code: 'content', metrics: { within1Pct: 75, exactPct: 50, meanBias: -0.2, kappa: null, reliabilityPct: null } },
      { code: 'language', metrics: { within1Pct: 85, exactPct: 60, meanBias: 0.2, kappa: null, reliabilityPct: null } }
    ]);
    expect(view.run?.externalReference).toEqual({
      present: true,
      current: true,
      currentPassing: true,
      referenceRubric: null,
      note: null
    });
    expect(view.run?.autoTrigger).toEqual({ reason: 'monthly', at: '2026-12-25T10:00:00.000Z' });
    expect(view.run?.passes).toBe(false);
  });

  it('estado vacío sin corrida, error y decisión', () => {
    expect(normalizeCalibrationView({ calibration: { state: 'empty', run: null } })).toMatchObject({
      state: 'empty',
      run: null,
      decision: null
    });
    expect(normalizeCalibrationView({ state: 'pending' }).state).toBe('empty');
    const errored = normalizeCalibrationView({ calibration: { error: 'calibration_load_failed' } });
    expect(errored.error).toBe('calibration_load_failed');
    expect(errored.run).toBeNull();
    const decided = normalizeCalibrationView({
      state: 'approved',
      run: load.calibration.run,
      decision: {
        decision: 'approved',
        decidedAt: '2026-12-25T11:00:00.000Z',
        reason: 'Looks good',
        decidedBy: 'admin'
      }
    });
    expect(decided.decision).toEqual({
      decision: 'approved',
      decidedAt: '2026-12-25T11:00:00.000Z',
      reason: 'Looks good',
      decidedBy: 'admin'
    });
  });

  it('trigger desconocido → unknown; sin trigger → null', () => {
    const run = { ...load.calibration.run, autoTrigger: { reason: 'something_else' } };
    expect(normalizeCalibrationView({ calibration: { state: 'pending', run } }).run?.autoTrigger?.reason).toBe(
      'unknown'
    );
    const run2 = { ...load.calibration.run };
    delete (run2 as Record<string, unknown>).autoTrigger;
    expect(normalizeCalibrationView({ calibration: { state: 'pending', run: run2 } }).run?.autoTrigger).toBeNull();
  });
});

describe('H-410 · umbrales y Low confidence', () => {
  it('metricsPass: ±1 ≥80, exacto ≥50, sesgo −0,5..+0,5, fiabilidad ≥90', () => {
    expect(metricsPass(goodMetrics)).toBe(true);
    expect(metricsPass({ ...goodMetrics, within1Pct: 79.9 })).toBe(false);
    expect(metricsPass({ ...goodMetrics, exactPct: 49 })).toBe(false);
    expect(metricsPass({ ...goodMetrics, meanBias: 0.51 })).toBe(false);
    expect(metricsPass({ ...goodMetrics, meanBias: -0.51 })).toBe(false);
    expect(metricsPass({ ...goodMetrics, reliabilityPct: 89 })).toBe(false);
    expect(metricsPass({ ...goodMetrics, within1Pct: 80, meanBias: 0.5 })).toBe(true);
    expect(metricsPass({ ...goodMetrics, exactPct: null, kappa: null, reliabilityPct: null })).toBe(true);
  });

  it('calibrationPasses: passes del servidor manda; sin flag se calcula con total+criterios+externa', () => {
    expect(calibrationPasses(makeRun())).toBe(true);
    expect(calibrationPasses(makeRun({ passes: false }))).toBe(false);
    // `passes` es el resultado de la corrida (puede ser true sin referencia
    // externa): la falta de referencia se refleja en Low confidence, no aquí.
    expect(calibrationPasses(makeRun({ externalReference: { present: false, note: null } }))).toBe(true);
    const computed = normalizeCalibrationView({
      calibration: {
        state: 'pending',
        run: {
          ...load.calibration.run,
          passes: undefined,
          criteria: [
            { code: 'content', within1Pct: 88, exactPct: 60, meanBias: -0.2 },
            { code: 'language', within1Pct: 70, exactPct: 60, meanBias: -0.2 }
          ]
        }
      }
    });
    expect(computed.run?.passes).toBe(false);
    expect(calibrationPasses(computed.run!)).toBe(false);
  });

  it('Low confidence: puerta no aprobada, corrida que no pasa o sin referencia externa', () => {
    const run = makeRun();
    expect(calibrationLowConfidence('pending', run)).toBe(true);
    expect(calibrationLowConfidence('rejected', run)).toBe(true);
    expect(calibrationLowConfidence('empty', null)).toBe(true);
    expect(calibrationLowConfidence('approved', run)).toBe(false);
    expect(calibrationLowConfidence('approved', makeRun({ passes: false }))).toBe(true);
    expect(
      calibrationLowConfidence('approved', makeRun({ externalReference: { present: false, note: null } }))
    ).toBe(true);
    expect(calibrationLowConfidence('approved', makeRun({ lowConfidence: true }))).toBe(true);
  });
});

describe('H-410 · data-* para QA y decisión', () => {
  it('atributos de la sección (puerta, passes, low confidence, externa, trigger, run)', () => {
    const view = normalizeCalibrationView(load);
    expect(calibrationDataAttributes(view)).toEqual({
      'data-calibration-gate': 'pending',
      'data-state': 'pending',
      'data-passes': 'true',
      'data-low-confidence': 'true',
      'data-current': 'true',
      'data-external-reference': 'true',
      'data-external-passing': 'true',
      'data-trigger': 'prompt_changed',
      'data-run-id': 'run-1'
    });
    const approved = normalizeCalibrationView({
      calibration: { state: 'approved', run: load.calibration.run, decision: { decision: 'approved' } }
    });
    expect(calibrationDataAttributes(approved)['data-low-confidence']).toBe('false');
    const empty = normalizeCalibrationView({ state: 'empty' });
    expect(calibrationDataAttributes(empty)).toMatchObject({
      'data-calibration-gate': 'empty',
      'data-passes': 'false',
      'data-low-confidence': 'true',
      'data-external-reference': 'false',
      'data-trigger': ''
    });
  });

  it('solo se decide con puerta pending y corrida; motivo obligatorio al rechazar', () => {
    expect(canDecideCalibration(normalizeCalibrationView(load))).toBe(true);
    expect(canDecideCalibration(normalizeCalibrationView({ state: 'approved', run: load.calibration.run }))).toBe(false);
    expect(canDecideCalibration(normalizeCalibrationView({ state: 'empty' }))).toBe(false);
    expect(canDecideCalibration(normalizeCalibrationView({ calibration: { error: 'x' } }))).toBe(false);
    expect(decisionReasonError('rejected', '')).toBe('reject_reason_required');
    expect(decisionReasonError('rejected', '   ')).toBe('reject_reason_required');
    expect(decisionReasonError('rejected', 'Not enough evidence')).toBeNull();
    expect(decisionReasonError('approved', '')).toBeNull();
    expect(decisionReasonError('approved', 'x'.repeat(501))).toBe('reason_too_long');
    expect(decisionReasonError('rejected', 'x'.repeat(501))).toBe('reason_too_long');
  });

  it('claves de copy de criterios y disparadores', () => {
    expect(criterionLabelKey('content')).toBe('content');
    expect(criterionLabelKey('communicative_achievement')).toBe('communicativeAchievement');
    expect(criterionLabelKey('organisation')).toBe('organisation');
    expect(criterionLabelKey('language')).toBe('language');
    expect(criterionLabelKey('invented')).toBe('');
    expect(triggerLabelKey('prompt_changed')).toBe('promptChanged');
    expect(triggerLabelKey('monthly')).toBe('monthly');
    expect(triggerLabelKey('unknown')).toBe('unknown');
    expect(CALIBRATION_THRESHOLDS.within1Pct).toBe(80);
  });
});
