/**
 * H-205 PR3 · Núcleo offline (sin Dexie/Playwright): calificación con
 * `grading`/`outcomes`, pending evaluation, mutaciones de outbox, cierre y
 * límites de 7/3 días.
 */
import { describe, expect, it } from 'vitest';
import {
  BACKUP_NOTICE_DAYS,
  OFFLINE_DAY_MS,
  buildOfflineAttemptMutation,
  buildOfflineCloseData,
  buildOfflineFirstEncounterMutation,
  buildOfflineSessionCompletedMutation,
  emptyOfflineState,
  gradeOfflineTurn,
  isBackupOverdue,
  isOfflineExpired,
  nextOfflineTurn,
  normalizeFillResponse,
  offlineTurnKey,
  parseOfflineBundle,
  type OfflineActivityTurn,
  type OfflineEncounterTurn,
  type OfflineGrade,
  type OfflineItemPatch,
  type OfflineLocalState,
  type OfflineOutcome,
  type OfflineSessionBundle
} from '../../../src/lib/client/offline-core';

const PATCH: OfflineItemPatch = {
  masteryState: 'recognized',
  receptiveFsrs: { dueAt: '2026-12-29T12:00:00.000Z', stability: 2 },
  productiveFsrs: null,
  advanceDays: ['2026-12-24'],
  consecutiveAgain: { receptive: 0, productive: 0 },
  version: 4
};

function outcome(grade: OfflineGrade, overrides: Partial<OfflineOutcome> = {}): OfflineOutcome {
  const correct = grade !== 'again';
  return {
    attemptResult: {
      correct,
      latencyMs: 0,
      hintsUsed: 0,
      secondAttempt: grade === 'hard',
      minorErrorAccepted: false
    },
    feedback: {
      correct,
      outcome: grade,
      expected: 'give up',
      explanation: 'give up = stop trying',
      state: correct ? 'recognized' : 'noticed',
      movedUp: correct
    },
    item: correct ? PATCH : { ...PATCH, masteryState: 'noticed', version: 2 },
    movedUp: correct,
    ...overrides
  };
}

function activityTurn(overrides: Partial<OfflineActivityTurn> = {}): OfflineActivityTurn {
  return {
    kind: 'activity',
    turnId: 'activity-1',
    label: 'give up',
    learnerItemId: 'item-1',
    activityType: 'multiple_choice',
    family: 'recognition',
    track: 'receptive',
    examPart: 'RUE1',
    subskillCodes: ['RUE1.PHRV'],
    attemptNumber: 1,
    pendingEvaluation: false,
    pending: false,
    alsoReviewReceptive: false,
    activity: {
      id: 'activity-1',
      learnerItemId: 'item-1',
      kind: 'multiple_choice',
      family: 'recognition',
      state: 'noticed',
      attemptNumber: 1,
      examTarget: { examPart: 'RUE1', subskills: ['RUE1.PHRV'] },
      examLabel: 'Use of English · Part 1',
      instruction: 'Choose the word that best fits the gap.',
      prompt: 'Choose the best definition.',
      context: 'She decided to ____ smoking.',
      definition: null,
      hint: null,
      chunks: null,
      options: ['stop trying', 'start again', 'look for', 'give back'],
      gaps: null
    },
    grading: { kind: 'multiple_choice', correctIndex: 0 },
    outcomes: { again: outcome('again'), hard: outcome('hard'), good: outcome('good') },
    ...overrides
  };
}

function encounterTurn(): OfflineEncounterTurn {
  return {
    kind: 'first_encounter',
    learnerItemId: 'item-fe',
    senseId: 'sense-1',
    label: 'give up',
    pendingEvaluation: false,
    firstEncounter: {
      learnerItemId: 'item-fe',
      senseId: 'sense-1',
      cardId: 'PHV-001-1',
      form: 'give up',
      status: 'validated',
      nowYou: {
        sentence: 'She decided to ____ smoking.',
        gap: 'full',
        acceptedLemmas: ['give up']
      }
    },
    itemAfter: {
      masteryState: 'noticed',
      receptiveFsrs: { dueAt: '2026-12-25T12:00:00.000Z' },
      productiveFsrs: null,
      advanceDays: [],
      consecutiveAgain: { receptive: 0, productive: 0 },
      version: 2
    }
  };
}

const bundle: OfflineSessionBundle = {
  localDay: '2026-12-24',
  session: { state: 'in_progress', targetMinutes: 18, capMinutes: 22, startedAt: '2026-12-24T12:00:00.000Z' },
  turns: [activityTurn(), encounterTurn()],
  pendingEvaluation: 0,
  today: null
};

describe('H-205 PR3 · calificación offline', () => {
  it('multiple choice correcta → good; aplica outcome, feedback y facts', () => {
    const result = gradeOfflineTurn(activityTurn(), { response: '0', latencyMs: 1200 });
    expect(result.pending).toBe(false);
    expect(result.facts).toMatchObject({ correct: true, latencyMs: 1200, hintsUsed: 0, secondAttempt: false });
    expect(result.grade).toBe('good');
    expect(result.outcome?.item).toEqual(PATCH);
    expect(result.feedback).toMatchObject({ correct: true, outcome: 'good', expected: 'give up', state: 'recognized', movedUp: true });
  });

  it('multiple choice incorrecta → again y feedback incorrecto', () => {
    const result = gradeOfflineTurn(activityTurn(), { response: '2', latencyMs: 600 });
    expect(result.pending).toBe(false);
    expect(result.grade).toBe('again');
    expect(result.facts.correct).toBe(false);
    expect(result.outcome?.movedUp).toBe(false);
    expect(result.feedback).toMatchObject({ correct: false, expected: 'give up' });
  });

  it('segundo intento / error menor / lentitud eligen la nota con mapAttemptToGrade', () => {
    const second = gradeOfflineTurn(activityTurn({ attemptNumber: 2 }), { response: '0' });
    expect(second.facts.secondAttempt).toBe(true);
    expect(second.grade).toBe('hard');
    expect(second.outcome?.item).toEqual(PATCH);

    const slow = gradeOfflineTurn(activityTurn(), { response: '0', latencyMs: 99_000 });
    expect(slow.grade).toBe('hard');

    const fill = activityTurn({
      activityType: 'fill_blanks',
      family: 'cued_recall',
      grading: { kind: 'fill_blanks', exact: ['give up'], minor: ['giveup'] },
      outcomes: {
        again: outcome('again'),
        hard: outcome('hard'),
        good: outcome('good')
      },
      activity: { ...activityTurn().activity, kind: 'fill_blanks', family: 'cued_recall' }
    });
    const minor = gradeOfflineTurn(fill, { response: ' GIVEUP ' });
    expect(minor.facts).toMatchObject({ correct: true, minorErrorAccepted: true });
    expect(minor.grade).toBe('hard');
  });

  it('drag words compara índices de chunks; fill normaliza comillas/mayúsculas/puntuación', () => {
    const drag = activityTurn({
      activityType: 'drag_words',
      family: 'cued_recall',
      grading: { kind: 'drag_words', correctIndices: [2, 0, 1] },
      activity: { ...activityTurn().activity, kind: 'drag_words', family: 'cued_recall' }
    });
    expect(gradeOfflineTurn(drag, { response: '[2,0,1]' }).facts.correct).toBe(true);
    expect(gradeOfflineTurn(drag, { response: '[0,2,1]' }).facts.correct).toBe(false);
    expect(gradeOfflineTurn(drag, { response: 'no-json' }).facts.correct).toBe(false);

    const fill = activityTurn({
      activityType: 'fill_blanks',
      family: 'cued_recall',
      grading: { kind: 'fill_blanks', exact: ["don't give up"], minor: [] },
      activity: { ...activityTurn().activity, kind: 'fill_blanks', family: 'cued_recall' }
    });
    expect(gradeOfflineTurn(fill, { response: 'Don’t give up.' }).facts.correct).toBe(true);
    expect(normalizeFillResponse('  “Don’t   give up.” ')).toBe('"don\'t give up."');
  });

  it('pending evaluation (producción abierta): no califica, no toca estado y feedback pending', () => {
    const pending = activityTurn({
      turnId: 'pending-1',
      activityType: 'write_definition',
      family: 'production',
      track: 'productive',
      pendingEvaluation: true,
      pending: true,
      grading: null,
      outcomes: null,
      activity: { ...activityTurn().activity, kind: 'write_definition', family: 'production' }
    });
    const result = gradeOfflineTurn(pending, { response: 'to stop doing something', latencyMs: 4000 });
    expect(result.pending).toBe(true);
    expect(result.grade).toBeNull();
    expect(result.outcome).toBeNull();
    expect(result.feedback).toEqual({
      correct: undefined,
      expected: null,
      explanation: null,
      movedUp: false,
      pendingEvaluation: true
    });
  });

  it('sin outcomes cae a feedback mínimo con los hechos', () => {
    const result = gradeOfflineTurn(
      activityTurn({ outcomes: null, grading: { kind: 'multiple_choice', correctIndex: 1 } }),
      { response: '1' }
    );
    expect(result.pending).toBe(false);
    expect(result.grade).toBe('good');
    expect(result.outcome).toBeNull();
    expect(result.feedback).toMatchObject({ correct: true, movedUp: false });
  });
});

describe('H-205 PR3 · mutaciones offline', () => {
  it('attempt.recorded determinista lleva hechos y alsoReviewReceptive', () => {
    const turn = activityTurn({ alsoReviewReceptive: true });
    const graded = gradeOfflineTurn(turn, { response: '0', latencyMs: 900 });
    const mutation = buildOfflineAttemptMutation(turn, {
      attemptId: 'attempt-1',
      response: '0',
      occurredAt: '2026-12-24T12:00:05.000Z',
      facts: graded.facts,
      pending: false
    });
    expect(mutation.type).toBe('attempt.recorded');
    expect(mutation.occurredAt).toBe('2026-12-24T12:00:05.000Z');
    expect(mutation.payload).toEqual({
      attempt: {
        id: 'attempt-1',
        learner_item_id: 'item-1',
        activity_type: 'multiple_choice',
        family: 'recognition',
        exam_part: 'RUE1',
        subskill_codes: ['RUE1.PHRV'],
        response: '0',
        result: {
          correct: true,
          hintsUsed: 0,
          latencyMs: 900,
          alsoReviewReceptive: true
        },
        occurred_at: '2026-12-24T12:00:05.000Z'
      }
    });
  });

  it('attempt.recorded pending manda result null', () => {
    const turn = activityTurn({
      activityType: 'write_definition',
      family: 'production',
      pendingEvaluation: true,
      pending: true,
      grading: null,
      outcomes: null,
      activity: { ...activityTurn().activity, kind: 'write_definition', family: 'production' }
    });
    const graded = gradeOfflineTurn(turn, { response: 'my definition' });
    const mutation = buildOfflineAttemptMutation(turn, {
      attemptId: 'attempt-p',
      response: 'my definition',
      occurredAt: '2026-12-24T12:01:00.000Z',
      facts: graded.facts,
      pending: graded.pending
    });
    const payload = mutation.payload as { attempt: { result: unknown; activity_type: string } };
    expect(payload.attempt.result).toBeNull();
    expect(payload.attempt.activity_type).toBe('write_definition');
  });

  it('first_encounter.completed y session.completed con sus campos', () => {
    const fe = buildOfflineFirstEncounterMutation(encounterTurn(), {
      attemptId: 'fe-attempt-1',
      answer: 'give up',
      attempts: 2,
      copied: true,
      latencyMs: 7000,
      personalSentence: 'I gave up sugar.',
      occurredAt: '2026-12-24T12:02:00.000Z'
    });
    expect(fe).toEqual({
      type: 'first_encounter.completed',
      occurredAt: '2026-12-24T12:02:00.000Z',
      payload: {
        attempt_id: 'fe-attempt-1',
        learner_item_id: 'item-fe',
        now_you: 'give up',
        now_you_attempts: 2,
        copied: true,
        occurred_at: '2026-12-24T12:02:00.000Z',
        latency_ms: 7000,
        personal_sentence: 'I gave up sugar.'
      }
    });
    const close = buildOfflineSessionCompletedMutation({
      sessionId: 'session-1',
      startedAt: '2026-12-24T12:00:00.000Z',
      endedAt: '2026-12-24T12:10:00.000Z',
      chunkForTomorrow: 'item-1'
    });
    expect(close).toEqual({
      type: 'session.completed',
      occurredAt: '2026-12-24T12:10:00.000Z',
      payload: {
        session_id: 'session-1',
        started_at: '2026-12-24T12:00:00.000Z',
        ended_at: '2026-12-24T12:10:00.000Z',
        chunk_for_tomorrow: 'item-1'
      }
    });
  });

  it('sin chunk o sin movedUp: sesión completada con chunk null', () => {
    const close = buildOfflineSessionCompletedMutation({
      sessionId: 'session-1',
      startedAt: '2026-12-24T12:00:00.000Z',
      endedAt: '2026-12-24T12:10:00.000Z',
      chunkForTomorrow: null
    });
    expect((close.payload as { chunk_for_tomorrow: unknown }).chunk_for_tomorrow).toBeNull();
  });
});

describe('H-205 PR3 · estado local, cierre y límites', () => {
  it('nextOfflineTurn salta los turnos respondidos y respeta el orden', () => {
    const state = { ...emptyOfflineState('2026-12-24'), answeredTurnIds: [offlineTurnKey(bundle.turns![0]!)] };
    expect(nextOfflineTurn(bundle, state)?.kind).toBe('first_encounter');
    const all = { ...state, answeredTurnIds: bundle.turns!.map(offlineTurnKey) };
    expect(nextOfflineTurn(bundle, all)).toBeNull();
  });

  it('buildOfflineCloseData une movedUp, choices y pending', () => {
    const state: OfflineLocalState = {
      ...emptyOfflineState('2026-12-24'),
      startedAt: '2026-12-24T12:00:00.000Z',
      closedAt: '2026-12-24T12:10:00.000Z',
      movedUp: [{ itemId: 'item-1', label: 'give up', from: 'noticed', to: 'recognized' }],
      pendingTurnIds: ['turn:pending-1']
    };
    const close = buildOfflineCloseData(state, bundle, { pendingEvaluation: 1 });
    expect(close.minutes).toBe(10);
    expect(close.movedUp).toEqual([
      { itemId: 'item-1', label: 'give up', from: 'noticed', to: 'recognized' }
    ]);
    expect(close.chunkChoices).toEqual([{ id: 'item-1', label: 'give up' }]);
    expect(close.pendingEvaluation).toBe(1);
  });

  it('isOfflineExpired a los 7 días y aviso a los 3 días', () => {
    const now = 1_800_000_000_000;
    const meta = { offlineUntil: now + 1, lastValidatedAt: now - 2 * OFFLINE_DAY_MS };
    expect(isOfflineExpired(meta, now)).toBe(false);
    expect(isOfflineExpired({ offlineUntil: now - 1 }, now)).toBe(true);
    expect(isOfflineExpired({}, now)).toBe(true);
    expect(isBackupOverdue(meta, now)).toBe(false);
    expect(isBackupOverdue({ lastValidatedAt: now - BACKUP_NOTICE_DAYS * OFFLINE_DAY_MS }, now)).toBe(true);
    expect(isBackupOverdue({}, now)).toBe(false);
  });

  it('parseOfflineBundle acepta el bundle válido y rechaza lo inválido', () => {
    const parsed = parseOfflineBundle({
      localDay: '2026-12-24',
      serverTime: '2026-12-24T12:00:00.000Z',
      contentVersion: 'docs-v0.8.43',
      session: { state: 'in_progress', targetMinutes: 18, capMinutes: 22, startedAt: '2026-12-24T12:00:00.000Z' },
      turns: [activityTurn(), encounterTurn()],
      encounters: [encounterTurn().firstEncounter],
      counts: { reviews: 1, firstEncounters: 1 },
      today: null
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.turns).toHaveLength(2);
    expect(parsed?.session?.state).toBe('in_progress');
    expect(parsed?.counts?.reviews).toBe(1);
    expect(parseOfflineBundle(null)).toBeNull();
    expect(parseOfflineBundle({ localDay: '2026-12-24' })).toBeNull();
    expect(parseOfflineBundle({ localDay: '2026-12-24', turns: [{ kind: 'nope' }] })).toBeNull();
  });
});
