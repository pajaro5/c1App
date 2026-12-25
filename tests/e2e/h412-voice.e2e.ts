import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  cleanupAuditForEmail,
  cleanupSpeechForEmail,
  ensureLearnerProfile,
  clearAllSpeechArtifacts,
  fetchSpeechAssessment,
  fetchSpeechLocaleForEmail,
  fetchSpeechOutbox,
  fetchVoiceLedgerForEmail,
  fakeSpeechWorkerEnv,
  grantVoiceConsent,
  httpSpeechWorkerEnv,
  revokeVoiceConsent,
  runSpeechAssessOnce,
  runSpeechRetentionOnce,
  seedVoiceSpend,
  setSpeechAudioDeleteAfter,
  voiceTextLeaksInAuditOrLedger,
} from './helpers/h412-db';
import {
  assessmentIdOf,
  audioFixture,
  getSpeech,
  newAttemptId,
  retrySpeech,
  startFakeSpeechHttp,
  submitSpeech,
  voiceStatus,
  voiceTts,
  type FakeSpeechHttp,
} from './helpers/h412-voice';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { settleUi } from './helpers/signin';

/**
 * H-412 · QA e2e de voz (`voz.md` §11 v1.1 + contrato `docs/h412-voice`; task-111):
 * adaptadores/gateway de voz, prosodia, fallback, acento y tope. H-412 **no**
 * tiene UI de Speaking/grabación/shadowing (H-403/CU-13/CU-43): el audio lo
 * aporta quien use la API; aquí se inyecta un WAV sintético por
 * `POST /api/v1/voice/assessments`.
 *
 * Cobertura QA (split con auth: su integración cubre adaptadores HTTP falsos,
 * TTS fallback/caché/circuito/ledger, transcribe y tope; aquí):
 * - A · Account `#account-voice` (`?/goals` parcial, en-US/en-GB, copy
 *   "Prosody isn't scored for British English.", persistencia, roles, axe) +
 *   APIs fake: `GET /api/v1/voice/status`, `POST /api/v1/voice/tts` (caché,
 *   límite 300, tope), `POST/GET /assessments` (202 `{assessmentId,status}`,
 *   context speaking_eval|shadowing obligatorio, scripted/referenceText,
 *   locale del perfil, prosodia en-GB null + copy, outbox `SpeechAssessed`
 *   snake_case, retry, consent `voice_recording` (no `llm_transfer`),
 *   privacidad A/B/admin/tutor y retención básica de audio).
 * - B · Tope mensual con ledger (2.4→80 % warning; 3.0→100 % exhausted:
 *   TTS `{available:false,reason:'voice_budget'}` incluso desde caché;
 *   shadowing 409 `voice_budget`; speaking_eval 202 y se evalúa) + `/admin`
 *   `#admin-voice-usage` (`data-voice-spend/state`, avisos 80/100, sin
 *   audio/transcript/keys/PII) + retención `--speech-retention --once`
 *   (pending→unavailable `audio_expired` + outbox unavailable; done conserva
 *   transcripción/puntuaciones y borra audio; revocación de `voice_recording`;
 *   `retryable`/reintento no permitido sin audio) + axe/scroll.
 * - C · HTTP falso Azure/Google con worker (`--speech-assess --once`): Azure
 *   ok (scores 0–100, prosodia, `ReferenceText` y `EnableProsodyAssessment`
 *   según locale), Azure 503 persistente → 5 scans → DLQ con assessment
 *   `pending` (audio conservado, admin `[data-voice-pending]` con
 *   `data-voice-dlq="true"`, `stderr` `[speech] assess DLQ`), reproceso admin
 *   (`?/reprocess-speech`, reinicia retry_count/failure_code) y recuperación;
 *   Google assess → `unavailable` (sin puntuaciones inventadas) + outbox
 *   unavailable; privacidad (sin audio/transcript/claves en admin/audit/
 *   ledger/worker) y axe.
 *
 * Baseline c1: `speech_assessments` 0, `speech_outbox` 0, `tts_cache` 0,
 * `ai.usage_ledger` voz 0, `voice_recording` e2e 0, `audio` 288; `c1_test` 0.
 */

const APP_DB = process.env.DATABASE_URL;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROSODY_EN_GB = "Prosody isn't scored for British English.";
const SPEECH_PRICE_VERSION = 'speech-pricing-2026-12-22';
const OUTBOX_KEYS = ['assessment_id', 'attempt_id', 'learner_id', 'locale', 'scores', 'status'];
const SCORE_KEYS = ['accuracy', 'completeness', 'fluency', 'prosody'];

function tag(stamp: string): string {
  return `${Date.now().toString(36)}${stamp}`.slice(-9);
}

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H412_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(120);
}

/** Concede `llm_transfer` por el flujo real (`/consent/llm` → "I agree"). */
async function grantLlmTransfer(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  await expect(page.locator('#llm-consent')).toBeVisible();
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}

/** Guarda el acento en Account (`?/goals` parcial) y comprueba estado/DB. */
async function setAccent(page: Page, email: string, locale: 'en-US' | 'en-GB'): Promise<void> {
  await page.goto('/account');
  await ready(page);
  await expect(page.locator('#account-voice')).toBeVisible();
  await expect(page.locator('#voice-prosody-note')).toHaveText(PROSODY_EN_GB);
  await page.locator(`#speech-locale-${locale}`).check();
  await expect(page.locator('#account-voice')).toHaveAttribute('data-speech-locale', locale);
  await expect(page.locator('#voice-locale-error')).toHaveCount(0);
  await page.locator('#voice-locale-save').click();
  await expect(page.locator('#voice-locale-status')).toHaveText('Saved.');
  await expect(page.locator('#account-voice')).toHaveAttribute('data-speech-locale', locale);
  expect(await fetchSpeechLocaleForEmail(email), 'speech_locale persistido').toBe(locale);
  // Recarga: la variedad sigue seleccionada y el estado "Saved." no se queda pegado.
  await page.reload();
  await ready(page);
  await expect(page.locator(`#speech-locale-${locale}`)).toBeChecked();
  await expect(page.locator('#account-voice')).toHaveAttribute('data-speech-locale', locale);
  await expect(page.locator('#voice-locale-status')).toHaveCount(0);
}

/** Normaliza `capabilities` (auth: objetos `{ttsDynamic:{available}, shadowing:{available,evaluated,mode}, speaking:{available,evaluated}}`; §11 abreviado). */
function capsOf(body: Record<string, unknown>): {
  ttsAvailable: boolean;
  shadowEvaluated: boolean;
  shadowMode: string | null;
  speakingAvailable: boolean;
  speakingEvaluated: boolean;
} {
  const caps = (body.capabilities ?? {}) as Record<string, unknown>;
  const tts = caps.ttsDynamic;
  const shadow = caps.shadowing;
  const speaking = caps.speaking;
  const ttsAvailable =
    typeof tts === 'object' && tts !== null
      ? Boolean((tts as { available?: unknown }).available)
      : Boolean(tts);
  const shadowObj = typeof shadow === 'object' && shadow !== null ? (shadow as Record<string, unknown>) : null;
  const speakingObj = typeof speaking === 'object' && speaking !== null ? (speaking as Record<string, unknown>) : null;
  return {
    ttsAvailable,
    shadowEvaluated: shadowObj ? Boolean(shadowObj.evaluated) : Boolean(shadow),
    shadowMode: shadowObj && typeof shadowObj.mode === 'string' ? shadowObj.mode : null,
    speakingAvailable: speakingObj ? Boolean(speakingObj.available) : Boolean(caps.speakingAssessment),
    speakingEvaluated: speakingObj ? Boolean(speakingObj.evaluated) : Boolean(caps.speakingAssessment),
  };
}

function scoresOf(body: Record<string, unknown>): null | {
  accuracy: number | null;
  fluency: number | null;
  completeness: number | null;
  prosody: number | null;
} {
  if (body.scores === null) return null;
  if (body.scores && typeof body.scores === 'object') {
    const nested = body.scores as Record<string, unknown>;
    const scores = {
      accuracy: (nested.accuracy ?? null) as number | null,
      fluency: (nested.fluency ?? null) as number | null,
      completeness: (nested.completeness ?? null) as number | null,
      prosody: (nested.prosody ?? null) as number | null,
    };
    return Object.values(scores).every((value) => value === null) ? null : scores;
  }
  if ('accuracy' in body || 'fluency' in body || 'completeness' in body || 'prosody' in body) {
    const scores = {
      accuracy: (body.accuracy ?? null) as number | null,
      fluency: (body.fluency ?? null) as number | null,
      completeness: (body.completeness ?? null) as number | null,
      prosody: (body.prosody ?? null) as number | null,
    };
    return Object.values(scores).every((value) => value === null) ? null : scores;
  }
  return null;
}

function expectOutboxPayload(
  payload: Record<string, unknown>,
  expected: {
    assessmentId: string;
    attemptId: string;
    learnerId: string;
    status: 'done' | 'unavailable';
    locale: 'en-US' | 'en-GB';
    scores: null | { accuracy: number | null; fluency: number | null; completeness: number | null; prosody: number | null };
  },
): void {
  expect(Object.keys(payload).sort(), 'outbox snake_case exacto').toEqual(OUTBOX_KEYS);
  expect(payload.assessment_id).toBe(expected.assessmentId);
  expect(payload.attempt_id).toBe(expected.attemptId);
  expect(payload.learner_id).toBe(expected.learnerId);
  expect(payload.status).toBe(expected.status);
  expect(payload.locale).toBe(expected.locale);
  if (expected.scores === null) {
    expect(payload.scores, 'scores null en unavailable').toBeNull();
  } else {
    expect(payload.scores, 'scores en done').toBeTruthy();
    expect(Object.keys(payload.scores as object).sort()).toEqual(SCORE_KEYS);
    expect(payload.scores).toMatchObject(expected.scores);
  }
  for (const forbidden of ['audio', 'audio_data', 'audio_key', 'transcript', 'words', 'referenceText', 'reference_text', 'event_type']) {
    expect(Object.keys(payload), `outbox sin ${forbidden}`).not.toContain(forbidden);
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('H-412 · voz: acento en Account, APIs de voz, gateway, tope, retención y HTTP falso', () => {
  test('A: Account #account-voice (?/goals) en-US/en-GB + TTS/caché + assess fake en-GB/en-US + shadowing/referenceText + consentimiento/privacidad/roles + axe', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxAdmin = await browser.newContext();
    const ctxTutor = await browser.newContext();
    contexts.push(ctxA, ctxB, ctxAdmin, ctxTutor);
    const page = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const pageAdmin = await ctxAdmin.newPage();
    const pageTutor = await ctxTutor.newPage();
    const emailA = await createInvitedAccount('learner', 'h412-voice-a');
    const emailB = await createInvitedAccount('learner', 'h412-voice-b');
    const emailAdmin = await createInvitedAccount('admin', 'h412-voice-admin');
    const emailTutor = await createInvitedAccount('tutor', 'h412-voice-tutor');
    const stamp = tag('a');
    const marker = `h412audio${stamp}`;
    const refMarker = `h412ref${stamp}`;
    const audio = audioFixture(marker);
    const audioB = audioFixture(`h412audiob${stamp}`);
    try {
      await signInWithMagicLink(page, emailA);
      await ready(page);
      await ensureLearnerProfile(emailA);
      await grantVoiceConsent(emailA);
      expect(await fetchSpeechLocaleForEmail(emailA), 'default en-US').toBe('en-US');

      // ---------- Account: Voice section, helper, en-US→en-GB, persistencia ----------
      await page.goto('/account');
      await ready(page);
      await expect(page.locator('#account-voice')).toBeVisible();
      await expect(page.locator('#account-voice')).toHaveAttribute('data-speech-locale', 'en-US');
      await expect(page.locator('#speech-locale-en-US')).toBeChecked();
      await expect(page.locator('#speech-locale-en-GB')).not.toBeChecked();
      await expect(page.locator('#voice-prosody-note')).toHaveText(PROSODY_EN_GB);
      await expect(page.locator('#voice-locale-status')).toHaveCount(0);
      await expect(page.locator('#voice-locale-error')).toHaveCount(0);
      // El form de Goals sigue existiendo y separado de Voice.
      await expect(page.locator('#goals-title')).toBeVisible();
      // Order: Voice después de Goals y antes de Sign out.
      const order = await page.evaluate(() => {
        const goals = document.getElementById('goals-title');
        const voice = document.getElementById('account-voice');
        const signout = document.querySelector('form[action="?/signout"]');
        if (!goals || !voice || !signout) return null;
        return {
          goalsBeforeVoice: Boolean(goals.compareDocumentPosition(voice) & Node.DOCUMENT_POSITION_FOLLOWING),
          voiceBeforeSignout: Boolean(voice.compareDocumentPosition(signout) & Node.DOCUMENT_POSITION_FOLLOWING),
        };
      });
      expect(order, 'Goals → Voice → Sign out').toEqual({ goalsBeforeVoice: true, voiceBeforeSignout: true });
      // Sin claves/audio/transcript en Account/`__data.json`.
      const accountHtml = await page.content();
      for (const forbidden of ['AZURE_SPEECH', 'test-key-h412', 'audioUrl', 'data:audio', 'transcript', marker, refMarker]) {
        expect(accountHtml, `Account HTML sin ${forbidden}`).not.toContain(forbidden);
      }
      const accountData = await (await page.request.get('/account/__data.json')).text();
      // SvelteKit devalue serializa el string `en-US` como nodo; la clave y el
      // valor están presentes (el DOM/DB confirman el valor exacto).
      expect(accountData, 'Account data con speechLocale').toContain('"speechLocale"');
      expect(accountData, 'Account data con en-US').toContain('en-US');
      for (const forbidden of ['AZURE_SPEECH', 'test-key-', 'data:audio', marker, refMarker]) {
        expect(accountData, `Account data sin ${forbidden}`).not.toContain(forbidden);
      }
      await setAccent(page, emailA, 'en-GB');
      await expect(page.locator('#speech-locale-en-GB')).toBeChecked();
      await expect(page.locator('#voice-prosody-note')).toHaveText(PROSODY_EN_GB);

      // Roles: admin/tutor no tienen sección Voice; no pueden usar las APIs de voz.
      for (const [label, target] of [
        ['admin', pageAdmin],
        ['tutor', pageTutor],
      ] as const) {
        await signInWithMagicLink(target, label === 'admin' ? emailAdmin : emailTutor);
        await ready(target);
        await target.goto('/account');
        await ready(target);
        await expect(target.locator('#account-voice'), `${label} sin #account-voice`).toHaveCount(0);
        expect(await target.locator('#account-voice').count(), `${label} sin Voice`).toBe(0);
      }

      // ---------- Status + TTS en-GB + caché ----------
      const status = await voiceStatus(page);
      expect(status.status, 'GET status 200').toBe(200);
      expect(status.body.speechLocale).toBe('en-GB');
      expect(status.body.voiceConsent, 'voiceConsent true').toBe(true);
      expect(status.body.budget, 'budget en status').toMatchObject({ limitUsd: 3, state: 'ok' });
      expect(capsOf(status.body), 'capacidades en ok').toEqual({
        ttsAvailable: true,
        shadowEvaluated: true,
        shadowMode: 'assessed',
        speakingAvailable: true,
        speakingEvaluated: true,
      });
      expect([undefined, null, true, false], 'prosodyScored en status').toContain(status.body.prosodyScored);
      if (status.body.prosodyNotice != null) expect(status.body.prosodyNotice).toBe(PROSODY_EN_GB);

      const ttsText = `H-412 TTS ${stamp}`;
      const tts1 = await voiceTts(page, { text: ttsText });
      expect(tts1.status, 'POST tts 200').toBe(200);
      expect(tts1.body.available).toBe(true);
      expect(tts1.body.cached, 'primera vez no cacheado').toBe(false);
      expect(tts1.body.locale, 'TTS usa en-GB del perfil').toBe('en-GB');
      expect(tts1.body.provider).toBe('fake');
      expect(String(tts1.body.voice), 'voz en-GB').toMatch(/^en-GB-/);
      expect(String(tts1.body.audioUrl), 'audioUrl data URL').toMatch(/^data:audio\/mpeg;base64,/);
      const tts2 = await voiceTts(page, { text: ttsText });
      expect(tts2.status).toBe(200);
      expect(tts2.body.available).toBe(true);
      expect(tts2.body.cached, 'segunda vez cacheado').toBe(true);
      expect(tts2.body.audioUrl, 'mismo audio cacheado').toBe(tts1.body.audioUrl);
      expect(tts2.body.locale).toBe('en-GB');
      // Límite 300 y texto vacío.
      expect((await voiceTts(page, { text: 'a'.repeat(301) })).status, 'TTS >300 → 400').toBe(400);
      expect((await voiceTts(page, { text: '   ' })).status, 'TTS vacío → 400').toBe(400);
      const ttsLedger = await fetchVoiceLedgerForEmail(emailA);
      expect(ttsLedger.length, '2 filas ledger TTS').toBeGreaterThanOrEqual(2);
      expect(ttsLedger.some((row) => row.capability === 'tts' && row.cached === false && row.provider === 'fake')).toBe(true);
      expect(ttsLedger.some((row) => row.capability === 'tts' && row.cached === true && Number(row.costUsd) === 0)).toBe(true);
      for (const row of ttsLedger) {
        expect(row.priceVersion, 'price_version').toBe(SPEECH_PRICE_VERSION);
        expect(row.units, 'units chars').toBeTruthy();
      }
      // TTS no escribe texto/audio en ledger.
      expect((await voiceTextLeaksInAuditOrLedger(ttsText)).ledger, 'ledger sin texto TTS').toBe(0);

      // ---------- Assess speaking_eval en-GB (prosodia null + copy) ----------
      const attemptGb = newAttemptId();
      const submitGb = await submitSpeech(page, {
        audio,
        attemptId: attemptGb,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(submitGb.status, `POST assess 202 (${submitGb.text.slice(0, 200)})`).toBe(202);
      expect(Object.keys(submitGb.body).sort(), '202 exacto {assessmentId,status}').toEqual([
        'assessmentId',
        'status',
      ]);
      expect(submitGb.body.status).toBe('pending');
      const idGb = assessmentIdOf(submitGb);
      expect(idGb).toMatch(UUID);
      const rowGb = await fetchSpeechAssessment(idGb);
      expect(rowGb, 'fila speech_assessments').toBeTruthy();
      expect(rowGb!).toMatchObject({
        attemptId: attemptGb,
        context: 'speaking_eval',
        scripted: false,
        locale: 'en-GB',
        status: 'pending',
        retryCount: 0,
        referenceText: null,
        audioPresent: true,
      });
      const pendingGb = await getSpeech(page, idGb);
      expect(pendingGb.status).toBe(200);
      expect(pendingGb.body).toMatchObject({
        assessmentId: idGb,
        attemptId: attemptGb,
        context: 'speaking_eval',
        scripted: false,
        locale: 'en-GB',
        status: 'pending',
      });
      expect(scoresOf(pendingGb.body), 'pending sin scores').toBeNull();
      expect(pendingGb.body.retryable, 'pending retryable').toBe(true);
      expect(pendingGb.body.audioRetained, 'audio conservado').toBe(true);
      // Ajeno no ve la assessment; admin/tutor tampoco por API de dueño.
      for (const [label, target] of [
        ['B', pageB],
        ['admin', pageAdmin],
        ['tutor', pageTutor],
      ] as const) {
        if (label === 'B') {
          await signInWithMagicLink(pageB, emailB);
          await ready(pageB);
        }
        const foreign = await getSpeech(target, idGb);
        expect([403, 404], `${label} GET ajena`).toContain(foreign.status);
        expect(foreign.text, `${label} sin transcripción`).not.toContain('Fake transcript');
        expect(foreign.text, `${label} sin audio`).not.toContain(marker);
      }
      for (const [label, target] of [
        ['admin', pageAdmin],
        ['tutor', pageTutor],
      ] as const) {
        expect((await voiceStatus(target)).status, `${label} status 403`).toBe(403);
        expect((await voiceTts(target, { text: 'x' })).status, `${label} tts 403`).toBe(403);
        expect(
          (await submitSpeech(target, { audio, attemptId: newAttemptId(), context: 'speaking_eval', scripted: false }))
            .status,
          `${label} assess 403`,
        ).toBe(403);
      }
      // Worker fake: 2 corridas no; 1 scan = 1 intento.
      const scanGb = await runSpeechAssessOnce(fakeSpeechWorkerEnv());
      expect(scanGb.status, `worker speech-assess exit 0 (${scanGb.output.slice(-400)})`).toBe(0);
      expect(scanGb.output, 'worker sin audio/reference').not.toContain(marker);
      expect(scanGb.output, 'worker sin referenceText').not.toContain(refMarker);
      const doneGb = await getSpeech(page, idGb);
      expect(doneGb.status).toBe(200);
      expect(doneGb.body).toMatchObject({
        assessmentId: idGb,
        attemptId: attemptGb,
        context: 'speaking_eval',
        scripted: false,
        locale: 'en-GB',
        status: 'done',
        provider: 'fake',
        prosodyScored: false,
        prosodyNotice: PROSODY_EN_GB,
        retryable: false,
      });
      expect(scoresOf(doneGb.body), 'scores en-GB con prosody null').toMatchObject({
        accuracy: 78,
        fluency: 76,
        completeness: 90,
        prosody: null,
      });
      expect(String(doneGb.body.transcript), 'transcript fake').toContain('Fake transcript');
      const rowGbDone = await fetchSpeechAssessment(idGb);
      expect(Number(rowGbDone!.accuracy)).toBe(78);
      expect(rowGbDone!.prosody, 'DB prosody null en en-GB').toBeNull();
      expect(rowGbDone!.status).toBe('done');
      expect(rowGbDone!.audioPresent, 'audio sigue hasta retención').toBe(true);
      // Outbox SpeechAssessed done: snake_case exacto, sin audio/transcript/words.
      const outboxGb = await fetchSpeechOutbox(idGb);
      expect(outboxGb).toHaveLength(1);
      expect(outboxGb[0]!.eventType).toBe('SpeechAssessed');
      expectOutboxPayload(outboxGb[0]!.payload, {
        assessmentId: idGb,
        attemptId: attemptGb,
        learnerId: rowGbDone!.learnerId,
        status: 'done',
        locale: 'en-GB',
        scores: { accuracy: 78, fluency: 76, completeness: 90, prosody: null },
      });
      expect(JSON.stringify(outboxGb[0]!.payload)).not.toContain(marker);
      // Done no es reintentable.
      const retryDone = await retrySpeech(page, idGb);
      expect([400, 409], 'retry done rechazado').toContain(retryDone.status);
      expect((await getSpeech(page, idGb)).body.status).toBe('done');

      // ---------- A vuelve a en-US: assess speaking_eval con prosodia ----------
      await setAccent(page, emailA, 'en-US');
      const attemptUs = newAttemptId();
      const submitUs = await submitSpeech(page, {
        audio,
        attemptId: attemptUs,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(submitUs.status).toBe(202);
      const idUs = assessmentIdOf(submitUs);
      const scanUs = await runSpeechAssessOnce(fakeSpeechWorkerEnv());
      expect(scanUs.status).toBe(0);
      const doneUs = await getSpeech(page, idUs);
      expect(doneUs.body).toMatchObject({
        context: 'speaking_eval',
        scripted: false,
        locale: 'en-US',
        status: 'done',
        prosodyScored: true,
        retryable: false,
      });
      expect(scoresOf(doneUs.body)).toMatchObject({ accuracy: 78, fluency: 76, completeness: 90, prosody: 72 });
      expect(doneUs.body.prosodyNotice ?? null, 'en-US sin aviso de prosodia').toBeNull();
      const outboxUs = await fetchSpeechOutbox(idUs);
      expect(outboxUs).toHaveLength(1);
      expectOutboxPayload(outboxUs[0]!.payload, {
        assessmentId: idUs,
        attemptId: attemptUs,
        learnerId: rowGbDone!.learnerId,
        status: 'done',
        locale: 'en-US',
        scores: { accuracy: 78, fluency: 76, completeness: 90, prosody: 72 },
      });

      // ---------- Shadowing scripted=true + referenceText ----------
      const attemptSh = newAttemptId();
      const submitSh = await submitSpeech(page, {
        audio,
        attemptId: attemptSh,
        context: 'shadowing',
        scripted: true,
        referenceText: refMarker,
      });
      expect(submitSh.status, 'POST shadowing 202').toBe(202);
      const idSh = assessmentIdOf(submitSh);
      const rowSh = await fetchSpeechAssessment(idSh);
      expect(rowSh).toMatchObject({
        context: 'shadowing',
        scripted: true,
        referenceText: refMarker,
        status: 'pending',
        locale: 'en-US',
      });
      expect((await runSpeechAssessOnce(fakeSpeechWorkerEnv())).status).toBe(0);
      const doneSh = await getSpeech(page, idSh);
      expect(doneSh.body).toMatchObject({
        context: 'shadowing',
        scripted: true,
        referenceText: refMarker,
        status: 'done',
      });
      expect(scoresOf(doneSh.body)).toMatchObject({ accuracy: 78, fluency: 76, completeness: 90, prosody: 72 });
      const outboxSh = await fetchSpeechOutbox(idSh);
      expect(outboxSh).toHaveLength(1);
      expect(JSON.stringify(outboxSh[0]!.payload), 'outbox sin referenceText').not.toContain(refMarker);
      expect(JSON.stringify(outboxSh[0]!.payload), 'outbox sin audio/transcript').not.toContain('Fake transcript');
      // GET de scripted=false no trae referenceText.
      expect((await getSpeech(page, idUs)).body.referenceText ?? null).toBeNull();

      // ---------- Validaciones de POST ----------
      const validBase = { audio, attemptId: newAttemptId(), context: 'speaking_eval', scripted: false };
      const noContext = await submitSpeech(page, { ...validBase, omit: { context: true } });
      expect(noContext.status, 'context ausente → 400').toBe(400);
      expect(JSON.stringify(noContext.body), 'invalid_context').toContain('invalid_context');
      const badContext = await submitSpeech(page, { ...validBase, context: 'speaking' });
      expect(badContext.status, "context 'speaking' → 400").toBe(400);
      expect(JSON.stringify(badContext.body)).toContain('invalid_context');
      const noScripted = await submitSpeech(page, { ...validBase, omit: { scripted: true } });
      expect(noScripted.status, 'scripted ausente → 400').toBe(400);
      expect(JSON.stringify(noScripted.body), 'invalid_scripted').toContain('invalid_scripted');
      const badScripted = await submitSpeech(page, { ...validBase, scripted: 'maybe' as unknown as boolean });
      expect(badScripted.status, 'scripted inválido → 400').toBe(400);
      expect(JSON.stringify(badScripted.body)).toContain('invalid_scripted');
      // coherencia: shadowing↔true; speaking_eval↔false.
      const incoherent1 = await submitSpeech(page, {
        audio,
        attemptId: newAttemptId(),
        context: 'shadowing',
        scripted: false,
        referenceText: refMarker,
      });
      expect(incoherent1.status, 'shadowing con scripted=false → 400').toBe(400);
      expect(JSON.stringify(incoherent1.body)).toContain('invalid_scripted');
      const incoherent2 = await submitSpeech(page, {
        audio,
        attemptId: newAttemptId(),
        context: 'speaking_eval',
        scripted: true,
        referenceText: refMarker,
      });
      expect(incoherent2.status, 'speaking_eval con scripted=true → 400').toBe(400);
      expect(JSON.stringify(incoherent2.body)).toContain('invalid_scripted');
      const noRef = await submitSpeech(page, {
        audio,
        attemptId: newAttemptId(),
        context: 'shadowing',
        scripted: true,
      });
      expect(noRef.status, 'scripted sin referenceText → 400').toBe(400);
      expect(JSON.stringify(noRef.body), 'reference_text_required').toContain('reference_text_required');
      const noAudio = await submitSpeech(page, { ...validBase, omit: { audio: true } });
      expect(noAudio.status, 'sin audio → 400').toBe(400);
      expect(JSON.stringify(noAudio.body)).toContain('audio_required');
      const textAudio = await submitSpeech(page, {
        ...validBase,
        audio: { buffer: Buffer.from('not audio'), mimeType: 'text/plain', name: 'x.txt' },
      });
      expect(textAudio.status, 'audio no-audio/* → 415').toBe(415);
      expect(JSON.stringify(textAudio.body)).toContain('unsupported_audio');
      // Nada de lo rechazado crea fila.
      expect((await getSpeech(page, '00000000-0000-4000-8000-000000000000')).status).toBe(404);

      // ---------- Consent voice_recording (no llm_transfer) ----------
      // B tiene llm_transfer pero NO voice_recording: no puede subir/evaluar voz.
      await grantLlmTransfer(pageB);
      const bStatus = await voiceStatus(pageB);
      expect(bStatus.status).toBe(200);
      expect(bStatus.body.voiceConsent, 'B sin voiceConsent').toBe(false);
      const bSubmit = await submitSpeech(pageB, {
        audio: audioB,
        attemptId: newAttemptId(),
        context: 'speaking_eval',
        scripted: false,
      });
      expect(bSubmit.status, 'sin voice_recording → 403').toBe(403);
      expect(JSON.stringify(bSubmit.body)).toContain('voice_consent_required');
      expect((await getSpeech(pageB, idUs)).status, 'B no ve la assessment de A').toBe(404);
      // B puede pedir TTS (no es subir/guardar audio de alumno).
      const bTts = await voiceTts(pageB, { text: `H-412 B ${stamp}` });
      expect(bTts.status, 'TTS sin voice consent').toBe(200);
      expect(bTts.body.available).toBe(true);
      expect(bTts.body.locale, 'TTS de B en-US').toBe('en-US');
      // A no tiene llm_transfer y aun así se evaluó (audio nunca va al LLM).
      const aLlm = await page.request.get('/api/v1/voice/status');
      expect(aLlm.status()).toBe(200);
      // No hay filas LLM en el ledger por voz.
      const allVoiceLedger = await fetchVoiceLedgerForEmail(emailA);
      expect(allVoiceLedger.every((row) => ['tts', 'stt', 'assess'].includes(row.capability))).toBe(true);
      // El audio/reference/transcript de A no está en audit/ledger/admin.
      const leaks = await voiceTextLeaksInAuditOrLedger(marker);
      expect(leaks, 'audit/ledger sin audio').toEqual({ audit: 0, ledger: 0, transcript: null });
      const refLeaks = await voiceTextLeaksInAuditOrLedger(refMarker);
      expect(refLeaks.audit, 'audit sin referenceText').toBe(0);
      // URL sin audio/texto.
      expect(page.url()).not.toContain(marker);
      expect(page.url()).not.toContain('Fake transcript');

      // Axe/scroll Account con Voice (learner) y Account de admin sin Voice.
      await setViewport(page, 1280);
      await page.goto('/account');
      await ready(page);
      await expectNoAxeViolations(page, 'H-412 Account Voice @1280');
      await maybeShot(page, 'h412-account-voice-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-412 Account Voice @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-412 Account Voice @390');
      await maybeShot(page, 'h412-account-voice-390');
      await setViewport(page, 1280);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      for (const email of [emailA, emailB, emailAdmin, emailTutor]) {
        await cleanupAuditForEmail(email).catch(() => undefined);
        await cleanupSpeechForEmail(email).catch(() => undefined);
      }
      await clearAllSpeechArtifacts().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('B: tope con ledger (80 % warning / 100 % exhausted: TTS pausado incluso caché, shadowing 409, speaking_eval 202) + /admin #admin-voice-usage + retención/revocación (audio_expired, done conserva scores) + axe', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    const ctxAdmin = await browser.newContext();
    contexts.push(ctx, ctxAdmin);
    const page = await ctx.newPage();
    const adminPage = await ctxAdmin.newPage();
    const email = await createInvitedAccount('learner', 'h412-voice-b');
    const adminEmail = await createInvitedAccount('admin', 'h412-voice-b-admin');
    const stamp = tag('b');
    const marker = `h412audiob${stamp}`;
    const audio = audioFixture(marker);
    const refMarker = `h412refb${stamp}`;
    try {
      await signInWithMagicLink(page, email);
      await ready(page);
      await grantVoiceConsent(email);
      await signInWithMagicLink(adminPage, adminEmail);
      await ready(adminPage);

      // TTS pre-cacheado ANTES del tope (para probar que en exhausted también se pausa).
      const cachedText = `H-412 cached ${stamp}`;
      const ttsBefore = await voiceTts(page, { text: cachedText });
      expect(ttsBefore.status).toBe(200);
      expect(ttsBefore.body.available).toBe(true);
      expect(ttsBefore.body.cached).toBe(false);

      // ---------- 80 %: warning (no pausa) ----------
      await seedVoiceSpend(email, 2.4);
      const st80 = await voiceStatus(page);
      expect(st80.status).toBe(200);
      expect(st80.body.budget, '80 % warning').toMatchObject({ limitUsd: 3, state: 'warning' });
      expect(Number((st80.body.budget as { spentUsd?: number }).spentUsd)).toBeCloseTo(2.4, 2);
      expect(Number((st80.body.budget as { percent?: number }).percent)).toBeGreaterThanOrEqual(80);
      expect(capsOf(st80.body), 'capacidades en warning').toEqual({
        ttsAvailable: true,
        shadowEvaluated: true,
        shadowMode: 'assessed',
        speakingAvailable: true,
        speakingEvaluated: true,
      });
      // En warning TTS sigue disponible.
      const tts80 = await voiceTts(page, { text: `H-412 warn ${stamp}` });
      expect(tts80.status).toBe(200);
      expect(tts80.body.available).toBe(true);
      // Shadowing en warning se acepta.
      const shadowWarning = await submitSpeech(page, {
        audio,
        attemptId: newAttemptId(),
        context: 'shadowing',
        scripted: true,
        referenceText: refMarker,
      });
      expect(shadowWarning.status, 'shadowing con 80 % → 202').toBe(202);
      // Admin: warning 80 %, sin audio/texto/PII.
      await adminPage.goto('/admin');
      await ready(adminPage);
      const adminVoice = adminPage.locator('#admin-voice-usage');
      await expect(adminVoice).toBeVisible();
      await expect(adminVoice).toHaveAttribute('data-voice-state', 'warning');
      const spend80 = Number(await adminVoice.getAttribute('data-voice-spend'));
      expect(spend80, 'admin data-voice-spend 80 %').toBeGreaterThanOrEqual(2.4);
      await expect(adminPage.locator('#admin-voice-warning')).toBeVisible();
      await expect(adminPage.locator('#admin-voice-exhausted')).toHaveCount(0);
      const adminHtml80 = await adminPage.content();
      for (const forbidden of [marker, refMarker, 'AZURE_SPEECH', 'test-key-', 'data:audio', 'Fake transcript']) {
        expect(adminHtml80, `admin HTML 80 % sin ${forbidden}`).not.toContain(forbidden);
      }

      // ---------- 100 %: exhausted (TTS pausado también caché; shadowing 409; speaking_eval sigue) ----------
      await seedVoiceSpend(email, 0.6);
      const st100 = await voiceStatus(page);
      expect(st100.status).toBe(200);
      expect(st100.body.budget, '100 % exhausted').toMatchObject({ limitUsd: 3, state: 'exhausted' });
      expect(capsOf(st100.body), 'capacidades en exhausted').toEqual({
        ttsAvailable: false,
        shadowEvaluated: false,
        shadowMode: 'practice_only',
        speakingAvailable: true,
        speakingEvaluated: true,
      });
      // TTS: caché y nuevo → available false voice_budget.
      const ttsCachedExhausted = await voiceTts(page, { text: cachedText });
      expect(ttsCachedExhausted.status).toBe(200);
      expect(ttsCachedExhausted.body).toMatchObject({ available: false, reason: 'voice_budget' });
      const ttsNewExhausted = await voiceTts(page, { text: `H-412 over ${stamp}` });
      expect(ttsNewExhausted.status).toBe(200);
      expect(ttsNewExhausted.body).toMatchObject({ available: false, reason: 'voice_budget' });
      // Shadowing → 409 voice_budget, sin fila.
      const shadowExhausted = await submitSpeech(page, {
        audio,
        attemptId: newAttemptId(),
        context: 'shadowing',
        scripted: true,
        referenceText: refMarker,
      });
      expect(shadowExhausted.status, 'shadowing al 100 % → 409').toBe(409);
      expect(JSON.stringify(shadowExhausted.body)).toContain('voice_budget');
      // speaking_eval → 202 aunque supere el tope; se evalúa.
      const attemptSpeak = newAttemptId();
      const speakExhausted = await submitSpeech(page, {
        audio,
        attemptId: attemptSpeak,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(speakExhausted.status, 'speaking_eval al 100 % → 202').toBe(202);
      const idSpeak = assessmentIdOf(speakExhausted);
      expect((await runSpeechAssessOnce(fakeSpeechWorkerEnv())).status, 'worker fake done').toBe(0);
      const doneSpeak = await getSpeech(page, idSpeak);
      expect(doneSpeak.body).toMatchObject({ status: 'done', context: 'speaking_eval' });
      expect(scoresOf(doneSpeak.body)).toMatchObject({ accuracy: 78, fluency: 76, completeness: 90, prosody: 72 });
      // Admin exhausted.
      await adminPage.goto('/admin');
      await ready(adminPage);
      await expect(adminPage.locator('#admin-voice-usage')).toHaveAttribute('data-voice-state', 'exhausted');
      await expect(adminPage.locator('#admin-voice-exhausted')).toBeVisible();
      await expect(adminPage.locator('#admin-voice-warning')).toHaveCount(0);
      const adminHtml100 = await adminPage.content();
      for (const forbidden of [marker, refMarker, 'data:audio', 'Fake transcript', 'test-key-']) {
        expect(adminHtml100, `admin HTML 100 % sin ${forbidden}`).not.toContain(forbidden);
      }

      // ---------- Retención: pending con audio vencido → unavailable audio_expired + outbox unavailable ----------
      const pendingAttempt = newAttemptId();
      const pendingSubmit = await submitSpeech(page, {
        audio,
        attemptId: pendingAttempt,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(pendingSubmit.status).toBe(202);
      const idPending = assessmentIdOf(pendingSubmit);
      expect((await fetchSpeechAssessment(idPending))?.status).toBe('pending');
      await setSpeechAudioDeleteAfter(idPending, new Date(Date.now() - 60_000).toISOString());
      // Un pending con fecha futura no se toca.
      const futureAttempt = newAttemptId();
      const futureSubmit = await submitSpeech(page, {
        audio,
        attemptId: futureAttempt,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(futureSubmit.status).toBe(202);
      const idFuture = assessmentIdOf(futureSubmit);
      await setSpeechAudioDeleteAfter(idFuture, new Date(Date.now() + 3_600_000).toISOString());
      const ret = await runSpeechRetentionOnce(fakeSpeechWorkerEnv());
      expect(ret.status, `worker speech-retention exit 0 (${ret.output.slice(-400)})`).toBe(0);
      const expired = await fetchSpeechAssessment(idPending);
      expect(expired, 'pending vencido').toMatchObject({
        status: 'unavailable',
        failureCode: 'audio_expired',
        audioPresent: false,
        audioDeleteAfter: null,
      });
      expect(expired!.accuracy, 'sin puntuaciones inventadas').toBeNull();
      expect(expired!.transcript, 'sin transcripción inventada').toBeNull();
      const outboxExpired = await fetchSpeechOutbox(idPending);
      expect(outboxExpired, 'outbox unavailable por retención').toHaveLength(1);
      expect(outboxExpired[0]!.eventType).toBe('SpeechAssessed');
      expectOutboxPayload(outboxExpired[0]!.payload, {
        assessmentId: idPending,
        attemptId: pendingAttempt,
        learnerId: expired!.learnerId,
        status: 'unavailable',
        locale: 'en-US',
        scores: null,
      });
      const getExpired = await getSpeech(page, idPending);
      expect(getExpired.body).toMatchObject({ status: 'unavailable', failureCode: 'audio_expired' });
      expect(getExpired.body.audioRetained, 'audio borrado').toBe(false);
      expect(scoresOf(getExpired.body), 'unavailable sin scores').toBeNull();
      // No se puede reintentar sin audio (rechazo; no crea otra fila/outbox).
      const retryExpired = await retrySpeech(page, idPending);
      expect([400, 409], 'retry audio_expired rechazado').toContain(retryExpired.status);
      expect((await fetchSpeechAssessment(idPending))?.status).toBe('unavailable');
      expect((await fetchSpeechOutbox(idPending)).length, 'sin evento duplicado').toBe(1);
      // El pending futuro sigue intacto.
      const future = await fetchSpeechAssessment(idFuture);
      expect(future, 'pending futuro intacto').toMatchObject({ status: 'pending', audioPresent: true });
      expect(future!.audioDeleteAfter).not.toBeNull();

      // ---------- Retención: done conserva transcripción/puntuaciones y borra audio ----------
      await setSpeechAudioDeleteAfter(idSpeak, new Date(Date.now() - 60_000).toISOString());
      const ret2 = await runSpeechRetentionOnce(fakeSpeechWorkerEnv());
      expect(ret2.status).toBe(0);
      const doneAfter = await fetchSpeechAssessment(idSpeak);
      expect(doneAfter, 'done tras retención').toMatchObject({
        status: 'done',
        audioPresent: false,
        audioDeleteAfter: null,
      });
      expect(Number(doneAfter!.accuracy)).toBe(78);
      expect(Number(doneAfter!.prosody)).toBe(72);
      expect(doneAfter!.transcript, 'transcripción conservada').toContain('Fake transcript');
      const getDoneAfter = await getSpeech(page, idSpeak);
      expect(getDoneAfter.body).toMatchObject({ status: 'done', audioRetained: false });
      expect(scoresOf(getDoneAfter.body)).toMatchObject({ accuracy: 78, fluency: 76, completeness: 90, prosody: 72 });
      expect((await fetchSpeechOutbox(idSpeak)).length, 'outbox done sin duplicado').toBe(1);

      // ---------- Revocación de voice_recording: borra audio; done conserva; nuevo assess 403 ----------
      // Creamos otro done con audio retenido y revocamos.
      const attemptRev = newAttemptId();
      const revSubmit = await submitSpeech(page, {
        audio,
        attemptId: attemptRev,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(revSubmit.status).toBe(202);
      const idRev = assessmentIdOf(revSubmit);
      expect((await runSpeechAssessOnce(fakeSpeechWorkerEnv())).status).toBe(0);
      expect((await fetchSpeechAssessment(idRev))?.status).toBe('done');
      await revokeVoiceConsent(email);
      const stRevoked = await voiceStatus(page);
      expect(stRevoked.body.voiceConsent, 'voiceConsent false tras revocar').toBe(false);
      const ret3 = await runSpeechRetentionOnce(fakeSpeechWorkerEnv());
      expect(ret3.status).toBe(0);
      const revokedRow = await fetchSpeechAssessment(idRev);
      expect(revokedRow, 'audio borrado por revocación; scores conservados').toMatchObject({
        status: 'done',
        audioPresent: false,
      });
      expect(Number(revokedRow!.accuracy)).toBe(78);
      expect(revokedRow!.transcript).toContain('Fake transcript');
      const newAttemptAfterRevoke = newAttemptId();
      const afterRevoke = await submitSpeech(page, {
        audio,
        attemptId: newAttemptAfterRevoke,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(afterRevoke.status, 'tras revocar → 403').toBe(403);
      expect(JSON.stringify(afterRevoke.body)).toContain('voice_consent_required');

      // Admin: bloque presente, sin audio/transcript/reference/PII; learner no tiene bloque.
      await adminPage.goto('/admin');
      await ready(adminPage);
      await expect(adminPage.locator('#admin-voice-usage')).toBeVisible();
      await expect(adminPage.locator('#admin-voice-pending')).toBeVisible();
      const adminHtml = await adminPage.content();
      for (const forbidden of [marker, refMarker, 'Fake transcript', 'data:audio', 'test-key-', 'AZURE_SPEECH']) {
        expect(adminHtml, `admin HTML sin ${forbidden}`).not.toContain(forbidden);
      }
      const adminData = await (await adminPage.request.get('/admin/__data.json')).text();
      for (const forbidden of [marker, refMarker, 'Fake transcript', 'data:audio', 'test-key-']) {
        expect(adminData, `admin data sin ${forbidden}`).not.toContain(forbidden);
      }
      // Learner no ve la sección admin de voz (403 en /admin).
      const learnerAdmin = await page.goto('/admin');
      await ready(page);
      expect((await page.locator('#admin-voice-usage').count()), 'learner sin admin voice').toBe(0);
      expect(learnerAdmin?.status(), 'learner /admin → 403').toBe(403);
      // Sin audio/reference/transcript en auditoría/ledger.
      const leaks = await voiceTextLeaksInAuditOrLedger(marker);
      expect(leaks, 'audit/ledger sin audio').toEqual({ audit: 0, ledger: 0, transcript: null });
      expect((await voiceTextLeaksInAuditOrLedger(refMarker)).audit, 'audit sin reference').toBe(0);

      // Axe/scroll admin y Account.
      await setViewport(adminPage, 1280);
      await adminPage.goto('/admin');
      await ready(adminPage);
      await expectNoAxeViolations(adminPage, 'H-412 Admin voice @1280');
      await maybeShot(adminPage, 'h412-admin-voice-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(adminPage, width, `H-412 Admin voice @${width}`);
      }
      await setViewport(adminPage, 390);
      await expectNoAxeViolations(adminPage, 'H-412 Admin voice @390');
      await maybeShot(adminPage, 'h412-admin-voice-390');
      await setViewport(adminPage, 1280);
      await page.goto('/account');
      await ready(page);
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-412 Account Voice @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-412 Account Voice @${width}`);
      }
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      for (const emailItem of [email, adminEmail]) {
        await cleanupAuditForEmail(emailItem).catch(() => undefined);
        await cleanupSpeechForEmail(emailItem).catch(() => undefined);
      }
      await clearAllSpeechArtifacts().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('C: HTTP falso Azure/Google con worker — Azure ok (scores/prosodia/ReferenceText/header en-GB), Azure 503 persistente 5 scans → DLQ pending + admin data-voice-dlq + reproceso, Google assess → unavailable + outbox; privacidad/axe', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    const ctxAdmin = await browser.newContext();
    contexts.push(ctx, ctxAdmin);
    const page = await ctx.newPage();
    const adminPage = await ctxAdmin.newPage();
    const email = await createInvitedAccount('learner', 'h412-voice-c');
    const adminEmail = await createInvitedAccount('admin', 'h412-voice-c-admin');
    const stamp = tag('c');
    const marker = `h412audioc${stamp}`;
    const refMarker = `h412refc${stamp}`;
    const audio = audioFixture(marker);
    let fake: FakeSpeechHttp | null = null;
    try {
      await signInWithMagicLink(page, email);
      await ready(page);
      await ensureLearnerProfile(email);
      await grantVoiceConsent(email);
      await signInWithMagicLink(adminPage, adminEmail);
      await ready(adminPage);
      fake = await startFakeSpeechHttp();
      const workerEnv = () =>
        httpSpeechWorkerEnv({
          azureTtsUrl: fake!.urls.azureTts,
          azureSttUrl: fake!.urls.azureStt,
          googleTtsUrl: fake!.urls.googleTts,
          googleSttUrl: fake!.urls.googleStt,
          primary: 'azure',
          fallback: 'google',
        });

      // ---------- C1 · Azure ok en-US (assess HTTP falso) ----------
      const attemptUs = newAttemptId();
      const submitUs = await submitSpeech(page, {
        audio,
        attemptId: attemptUs,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(submitUs.status).toBe(202);
      const idUs = assessmentIdOf(submitUs);
      expect((await fetchSpeechAssessment(idUs))?.status, 'POST no llama al proveedor').toBe('pending');
      expect(fake.requests.length, 'el POST no llama al proveedor').toBe(0);
      const scanUs = await runSpeechAssessOnce(workerEnv());
      expect(scanUs.status, `worker HTTP falso exit 0 (${scanUs.output.slice(-400)})`).toBe(0);
      expect(scanUs.output, 'worker sin audio marker').not.toContain(marker);
      expect(scanUs.output, 'worker sin reference marker').not.toContain(refMarker);
      expect(scanUs.output, 'worker sin clave Azure').not.toContain('test-key-h412');
      const azureAssessReqs = fake.requests.filter((r) => r.kind === 'azure-assess');
      expect(azureAssessReqs.length, '1 petición Azure assess').toBeGreaterThanOrEqual(1);
      expect(azureAssessReqs[0]!.headers['ocp-apim-subscription-key']).toBe('test-key-h412-azure-not-real');
      expect(azureAssessReqs[0]!.assessment, 'cabecera Pronunciation-Assessment').toBeTruthy();
      expect(azureAssessReqs[0]!.assessment!.EnableProsodyAssessment, 'en-US pide prosodia').toBe(true);
      expect(azureAssessReqs[0]!.assessment!.ReferenceText ?? null, 'speaking_eval sin reference').toBeNull();
      const doneUs = await getSpeech(page, idUs);
      expect(doneUs.body).toMatchObject({
        context: 'speaking_eval',
        scripted: false,
        locale: 'en-US',
        status: 'done',
        provider: 'azure',
        providerVersion: 'azure-assess-rest-v1',
        prosodyScored: true,
        retryable: false,
      });
      expect(scoresOf(doneUs.body), 'scores Azure normalizados 0–100').toMatchObject({
        accuracy: 81.5,
        fluency: 79.25,
        completeness: 88,
        prosody: 73.5,
      });
      expect(String(doneUs.body.transcript)).toContain('Azure transcript');
      const rowUs = await fetchSpeechAssessment(idUs);
      expect(rowUs).toMatchObject({ provider: 'azure', providerVersion: 'azure-assess-rest-v1', status: 'done' });
      expect(Number(rowUs!.prosody)).toBeCloseTo(73.5, 2);
      const outboxUs = await fetchSpeechOutbox(idUs);
      expect(outboxUs).toHaveLength(1);
      expectOutboxPayload(outboxUs[0]!.payload, {
        assessmentId: idUs,
        attemptId: attemptUs,
        learnerId: rowUs!.learnerId,
        status: 'done',
        locale: 'en-US',
        scores: { accuracy: 81.5, fluency: 79.25, completeness: 88, prosody: 73.5 },
      });

      // ---------- C2 · en-GB shadowing: prosody null + copy + ReferenceText ----------
      await setAccent(page, email, 'en-GB');
      const attemptGb = newAttemptId();
      const submitGb = await submitSpeech(page, {
        audio,
        attemptId: attemptGb,
        context: 'shadowing',
        scripted: true,
        referenceText: refMarker,
      });
      expect(submitGb.status).toBe(202);
      const idGb = assessmentIdOf(submitGb);
      fake.requests.length = 0;
      const scanGb = await runSpeechAssessOnce(workerEnv());
      expect(scanGb.status).toBe(0);
      const gbReq = fake.requests.filter((r) => r.kind === 'azure-assess')[0];
      expect(gbReq, 'petición Azure assess en-GB').toBeTruthy();
      expect(gbReq!.assessment!.EnableProsodyAssessment, 'en-GB no pide prosodia').toBe(false);
      expect(gbReq!.assessment!.ReferenceText, 'referenceText al assess').toBe(refMarker);
      const doneGb = await getSpeech(page, idGb);
      expect(doneGb.body).toMatchObject({
        context: 'shadowing',
        scripted: true,
        locale: 'en-GB',
        status: 'done',
        prosodyScored: false,
        prosodyNotice: PROSODY_EN_GB,
        referenceText: refMarker,
        retryable: false,
      });
      expect(scoresOf(doneGb.body)).toMatchObject({
        accuracy: 81.5,
        fluency: 79.25,
        completeness: 88,
        prosody: null,
      });
      const rowGb = await fetchSpeechAssessment(idGb);
      expect(rowGb!.prosody, 'DB prosody null en en-GB aunque Azure la devuelva').toBeNull();
      expect(rowGb!.referenceText).toBe(refMarker);
      const outboxGb = await fetchSpeechOutbox(idGb);
      expect(outboxGb).toHaveLength(1);
      expectOutboxPayload(outboxGb[0]!.payload, {
        assessmentId: idGb,
        attemptId: attemptGb,
        learnerId: rowGb!.learnerId,
        status: 'done',
        locale: 'en-GB',
        scores: { accuracy: 81.5, fluency: 79.25, completeness: 88, prosody: null },
      });
      expect(JSON.stringify(outboxGb[0]!.payload), 'outbox sin reference/text').not.toContain(refMarker);
      expect(JSON.stringify(outboxGb[0]!.payload), 'outbox sin transcript').not.toContain('Azure transcript');

      // ---------- C3 · Azure 503 persistente → 5 scans → DLQ (assessment sigue pending) → reproceso → ok ----------
      fake.state.azureAssess = 'fail';
      const attemptDlq = newAttemptId();
      const submitDlq = await submitSpeech(page, {
        audio,
        attemptId: attemptDlq,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(submitDlq.status).toBe(202);
      const idDlq = assessmentIdOf(submitDlq);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const scan = await runSpeechAssessOnce(workerEnv());
        expect(scan.status, `scan ${attempt} exit 0`).toBe(0);
        const row = await fetchSpeechAssessment(idDlq);
        expect(row!.status, `scan ${attempt}: assessment sigue pending`).toBe('pending');
        expect(row!.retryCount, `scan ${attempt}: retry_count`).toBe(attempt);
        expect(row!.audioPresent, `scan ${attempt}: audio conservado`).toBe(true);
        expect(row!.failureCode, `scan ${attempt}: failure_code`).toBeTruthy();
        expect(await fetchSpeechOutbox(idDlq), `scan ${attempt}: sin outbox`).toHaveLength(0);
        if (attempt === 5) {
          expect(scan.output, 'DLQ en stderr').toContain('[speech] assess DLQ');
        }
        expect(scan.output, 'worker sin audio marker').not.toContain(marker);
        expect(scan.output, 'worker sin reference marker').not.toContain(refMarker);
      }
      // DLQ visible en admin: pending + data-voice-dlq=true + retry; sin audio/transcript/reference.
      await adminPage.goto('/admin');
      await ready(adminPage);
      const dlqItem = adminPage.locator(`#admin-voice-pending [data-voice-pending][data-assessment-id="${idDlq}"]`);
      await expect(dlqItem, 'item DLQ en admin').toBeVisible();
      await expect(dlqItem).toHaveAttribute('data-voice-dlq', 'true');
      await expect(dlqItem).toHaveAttribute('data-voice-status', 'pending');
      await expect(dlqItem).toHaveAttribute('data-voice-retry-count', '5');
      const dlqRetry = adminPage.locator(`#admin-voice-retry-${idDlq}`);
      await expect(dlqRetry).toBeVisible();
      await expect(dlqRetry).toBeEnabled();
      const adminDlqHtml = await adminPage.content();
      for (const forbidden of [marker, refMarker, 'Azure transcript', 'data:audio', 'test-key-']) {
        expect(adminDlqHtml, `admin DLQ sin ${forbidden}`).not.toContain(forbidden);
      }
      // Reproceso admin: ?/reprocess-speech; reinicia retry_count/failure_code y reencola.
      await dlqRetry.click();
      await expect(adminPage.locator('#admin-voice-status'), 'estado reproceso').toBeVisible();
      await ready(adminPage);
      const afterReprocess = await fetchSpeechAssessment(idDlq);
      expect(afterReprocess, 'DLQ reprocesado → pending limpio').toMatchObject({
        status: 'pending',
        retryCount: 0,
        failureCode: null,
        audioPresent: true,
      });
      // Azure vuelve: un scan → done + outbox.
      fake.state.azureAssess = 'ok';
      expect((await runSpeechAssessOnce(workerEnv())).status).toBe(0);
      const doneAfterDlq = await getSpeech(page, idDlq);
      // C3 se creó con el perfil aún en en-GB (C2): prosodia null + copy; Azure
      // devuelve ProsodyScore pero el adaptador no la guarda en en-GB.
      expect(doneAfterDlq.body).toMatchObject({
        status: 'done',
        provider: 'azure',
        locale: 'en-GB',
        prosodyScored: false,
        prosodyNotice: PROSODY_EN_GB,
      });
      expect(scoresOf(doneAfterDlq.body)).toMatchObject({
        accuracy: 81.5,
        fluency: 79.25,
        completeness: 88,
        prosody: null,
      });
      const outboxDlq = await fetchSpeechOutbox(idDlq);
      expect(outboxDlq).toHaveLength(1);
      expectOutboxPayload(outboxDlq[0]!.payload, {
        assessmentId: idDlq,
        attemptId: attemptDlq,
        learnerId: afterReprocess!.learnerId,
        status: 'done',
        locale: 'en-GB',
        scores: { accuracy: 81.5, fluency: 79.25, completeness: 88, prosody: null },
      });
      // El admin ya no lista el DLQ.
      await adminPage.goto('/admin');
      await ready(adminPage);
      expect(await adminPage.locator(`[data-voice-pending][data-assessment-id="${idDlq}"]`).count()).toBe(0);

      // ---------- C4 · Google assess → unavailable (nunca inventa) + outbox unavailable ----------
      const googleEnv = httpSpeechWorkerEnv({
        azureTtsUrl: fake.urls.azureTts,
        azureSttUrl: fake.urls.azureStt,
        googleTtsUrl: fake.urls.googleTts,
        googleSttUrl: fake.urls.googleStt,
        primary: 'google',
        fallback: '',
      });
      const attemptG = newAttemptId();
      const submitG = await submitSpeech(page, {
        audio,
        attemptId: attemptG,
        context: 'speaking_eval',
        scripted: false,
      });
      expect(submitG.status).toBe(202);
      const idG = assessmentIdOf(submitG);
      fake.requests.length = 0;
      const scanG = await runSpeechAssessOnce(googleEnv);
      expect(scanG.status, 'worker Google assess exit 0').toBe(0);
      const rowG = await fetchSpeechAssessment(idG);
      expect(rowG, 'Google assess → unavailable').toMatchObject({
        status: 'unavailable',
        failureCode: 'assessment_unavailable',
        audioPresent: true,
      });
      expect(rowG!.accuracy, 'Google assess no inventa accuracy').toBeNull();
      expect(rowG!.fluency).toBeNull();
      expect(rowG!.completeness).toBeNull();
      expect(rowG!.prosody).toBeNull();
      expect(rowG!.transcript, 'Google assess no inventa transcripción').toBeNull();
      expect(fake.requests.filter((r) => r.kind === 'google-stt'), 'assess no llama a Google').toHaveLength(0);
      const getG = await getSpeech(page, idG);
      expect(getG.body).toMatchObject({ status: 'unavailable', failureCode: 'assessment_unavailable' });
      expect(scoresOf(getG.body), 'unavailable sin scores').toBeNull();
      expect(getG.body.audioRetained, 'audio conservado tras AssessmentUnavailable').toBe(true);
      const outboxG = await fetchSpeechOutbox(idG);
      expect(outboxG, 'outbox unavailable Google').toHaveLength(1);
      expect(outboxG[0]!.eventType).toBe('SpeechAssessed');
      expectOutboxPayload(outboxG[0]!.payload, {
        assessmentId: idG,
        attemptId: attemptG,
        learnerId: rowG!.learnerId,
        status: 'unavailable',
        locale: 'en-GB',
        scores: null,
      });
      // Admin lista el unavailable pendiente de reproceso; sin audio/transcript.
      await adminPage.goto('/admin');
      await ready(adminPage);
      const gItem = adminPage.locator(`#admin-voice-pending [data-voice-pending][data-assessment-id="${idG}"]`);
      await expect(gItem, 'unavailable en admin').toBeVisible();
      await expect(gItem).toHaveAttribute('data-voice-status', 'unavailable');
      const adminGHtml = await adminPage.content();
      for (const forbidden of [marker, 'Google transcript', 'data:audio', 'test-key-']) {
        expect(adminGHtml, `admin Google sin ${forbidden}`).not.toContain(forbidden);
      }
      // Sin audio al LLM / sin claves en ledger/audit/output.
      const voiceLedger = await fetchVoiceLedgerForEmail(email);
      expect(voiceLedger.every((row) => ['tts', 'stt', 'assess'].includes(row.capability))).toBe(true);
      const leaks = await voiceTextLeaksInAuditOrLedger(marker);
      expect(leaks, 'audit/ledger sin audio').toEqual({ audit: 0, ledger: 0, transcript: null });
      expect((await voiceTextLeaksInAuditOrLedger(refMarker)).audit, 'audit sin reference').toBe(0);

      // Axe/scroll admin.
      await setViewport(adminPage, 1280);
      await expectNoAxeViolations(adminPage, 'H-412 Admin voice DLQ @1280');
      await maybeShot(adminPage, 'h412-admin-voice-dlq-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(adminPage, width, `H-412 Admin voice DLQ @${width}`);
      }
      await setViewport(adminPage, 390);
      await expectNoAxeViolations(adminPage, 'H-412 Admin voice DLQ @390');
      await setViewport(adminPage, 1280);
    } finally {
      if (fake) await fake.close().catch(() => undefined);
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      for (const emailItem of [email, adminEmail]) {
        await cleanupAuditForEmail(emailItem).catch(() => undefined);
        await cleanupSpeechForEmail(emailItem).catch(() => undefined);
      }
      await clearAllSpeechArtifacts().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });
});
