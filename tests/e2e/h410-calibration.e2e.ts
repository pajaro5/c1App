import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  cleanupCalibrationAuditForEmail,
  clearCalibrationRuns,
  clearUsageLedger,
  deleteCalibrationRuns,
  fetchCalibrationAuditForEmail,
  fetchCalibrationRuns,
  type CalibrationRunRow,
} from './helpers/h410-db';
import {
  lastJsonObject,
  loadWritingCalibrationAnchors,
  makeExternalDir,
  removeExternalDir,
  runCalibrate,
  startFakeDeepSeek,
} from './helpers/h410-calibration';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { settleUi } from './helpers/signin';

/**
 * H-410 · QA e2e de `pnpm calibrate` (Writing 32: 24 anclas de calibración +
 * 8 de prompt; 4 criterios) y la puerta **Calibration** de `/admin`.
 *
 * Contratos: `llm.md` §1–7, `evaluacion.md` §6 (6.1–6.4), `reparto-papeles.md`
 * §5, backlog H-410 (card #211, CU-25), decisiones lead (04): calibración
 * H-410 = Writing 32; `run.passes` = §6.1 (within1 ≥80 %, **exacto ≥50 %** y
 * |sesgo| ≤0,5 en total y cada criterio); `externalReference` = {present,
 * current, currentPassing, referenceRubric, note}; `lowConfidence =
 * state!=='approved' || !run.passes || !externalReference.currentPassing`;
 * `external-check-2026-12-23` (Claude/writing-v1) → present=true, current=false,
 * currentPassing=false; **aprobación admin no exime**. `--external-dir` con
 * `report.json` fake/test permite `currentPassing=true` y, con admin aprobando,
 * `lowConfidence=false`; sin `--external-dir` o sin `DEEPSEEK_API_KEY` real,
 * Low confidence.
 *
 * - **A (CLI, BD c1_test)**: `--help`; args inválidos → exit 2; `AI_MODE=real`
 *   sin variables → exit 2 **sin tocar BD**; `AI_MODE=fake` (`LLM_FAKE_PROFILE=
 *   pass|fail`): pass → run `passed=true` (métricas 100/100/0), `decision=
 *   pending`, `autoTrigger.manual`, `external present/currentPassing false`;
 *   up-to-date (sin escribir); `--force` nuevo run; `--now` +31 días →
 *   `monthly`; fail → `passed=false`; `--external-dir` report pass → 
 *   `currentPassing=true`; report fail → `currentPassing=false`; report con
 *   modelo no vigente / carpeta inválida → exit 2 sin run; **HTTP falso**
 *   (`AI_MODE=real` + key/base/model falsos): 24 peticiones `POST
 *   /chat/completions` con `Bearer`, `temperature:0.2`,
 *   `response_format:{type:'json_object'}`, `stream:false`, sin clave en
 *   salida; run `model=deepseek-flash` `passed=true`; 503 una vez → reintento y
 *   éxito; 503 persistente → exit 1 sin run; JSON inválido una vez → reintento
 *   y éxito; persistente → exit 1 sin run; `--external-dir` con modelo
 *   `deepseek-flash` passing → `currentPassing=true`.
 * - **B (/admin, c1)**: vacío + Low confidence; rol learner/tutor sin sección;
 *   run fake pass sin external → `pending`, `data-passes=true`,
 *   `data-external-reference=true`, `data-external-passing=false`,
 *   `data-low-confidence=true`; métricas/criterios/versiones/fecha/trigger;
 *   aprobar (cancel/Escape/teclado, motivo opcional) → gate `approved`,
 *   Low confidence **sigue true**, auditoría `assessment.calibration_decided`
 *   sin PII/motivo; 409 `already_decided`; rechazar sin motivo → 400
 *   `reason_required`; rechazar con motivo → `rejected`, motivo visible en
 *   `/admin` pero **no** en auditoría; `--external-dir` passing + approve →
 *   `lowConfidence=false` y desaparece el aviso; nuevo run → `pending` +
 *   Low confidence; `--now` mensual → `data-trigger="monthly"`; axe/teclado/
 *   scroll 320–1920; sin claves/textos de anclas/PII en HTML/`__data.json`/
 *   auditoría.
 *
 * Sin clave DeepSeek real ni textos de anclas copiados: el HTTP falso lee C-04
 * en runtime; el report externo es sintético (`predicted`/`reference`).
 */

const APP_DB = process.env.DATABASE_URL;
// Local: c1_test (si existe); CI e2e: solo hay c1 → la CLI usa c1 y se limpia.
const TEST_DB = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const BASE_FAKE_ENV: Record<string, string> = {
  AI_MODE: 'fake',
  LLM_FAKE_PROFILE: 'pass',
  LLM_PROVIDER: '',
  DEEPSEEK_API_KEY: '',
  DEEPSEEK_BASE_URL: '',
  LLM_MODEL: '',
};
const HTTP_FAKE_KEY = 'test-key-h410-not-real';
const NOW = '2026-03-02T15:00:00.000Z';
const NOW_PLUS_1H = '2026-03-02T16:00:00.000Z';
const NOW_PLUS_2H = '2026-03-02T17:00:00.000Z';
const NEXT_MONTH = '2026-04-02T15:00:00.000Z';

const createdEmails: string[] = [];

async function account(role: 'learner' | 'admin' | 'tutor', label: string): Promise<string> {
  const email = await createInvitedAccount(role, label);
  createdEmails.push(email);
  return email;
}

function appEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { ...BASE_FAKE_ENV, DATABASE_URL: APP_DB!, ...extra };
}

function testEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { ...BASE_FAKE_ENV, DATABASE_URL: TEST_DB!, ...extra };
}

function realEnv(baseUrl: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    AI_MODE: 'real',
    LLM_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: HTTP_FAKE_KEY,
    DEEPSEEK_BASE_URL: baseUrl,
    LLM_MODEL: 'deepseek-flash',
    LLM_RETRY_BASE_MS: '1',
    LLM_TIMEOUT_RUBRIC_MS: '5000',
    LLM_TIMEOUT_SHORT_MS: '2000',
    DATABASE_URL: TEST_DB!,
    ...extra,
  };
}

async function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H410_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
}

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(150);
}

function totalMetrics(run: CalibrationRunRow): {
  within1Pct: number;
  exactPct: number;
  meanBias: number;
  kappa: number | null;
  reliabilityPct: number | null;
  n: number;
} {
  const metrics = run.metrics as {
    total?: { within1Pct: number; exactPct: number; meanBias: number; kappa: number | null; reliabilityPct: number | null; n: number };
  };
  if (!metrics.total) throw new Error('run.metrics.total ausente');
  return metrics.total;
}

function criteriaMetrics(run: CalibrationRunRow): Array<{
  code: string;
  within1Pct: number;
  exactPct: number;
  meanBias: number;
  n: number;
}> {
  const metrics = run.metrics as {
    criteria?: Array<{ code: string; within1Pct: number; exactPct: number; meanBias: number; n: number }>;
  };
  return metrics.criteria ?? [];
}

const WRITING_CRITERIA = [
  'communicative_achievement',
  'content',
  'language',
  'organisation',
].sort();

function externalReferenceOf(run: CalibrationRunRow): {
  present?: boolean;
  current?: boolean;
  currentPassing?: boolean;
  referenceRubric?: string | null;
  note?: string | null;
} {
  return run.externalReference as {
    present?: boolean;
    current?: boolean;
    currentPassing?: boolean;
    referenceRubric?: string | null;
    note?: string | null;
  };
}

/** POST a una acción de página de `/admin` (SvelteKit) con Origin/JSON. */
async function postAdminAction(
  page: Page,
  action: 'approveCalibration' | 'rejectCalibration',
  form: Record<string, string>,
) {
  const origin = new URL(page.url()).origin;
  return page.request.post(`/admin?/${action}`, {
    form,
    headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
  });
}

function actionFailureStatus(response: { status(): number }, body: unknown): number | null {
  if (body && typeof body === 'object' && 'status' in body) {
    const status = (body as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return null;
}

async function expectActionFailure(
  response: { status(): number; text(): Promise<string> },
  expected: number,
  code: string,
): Promise<void> {
  const text = await response.text();
  const parsed = (() => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  })();
  const status = response.status();
  const bodyStatus = actionFailureStatus(response, parsed);
  expect(
    status === expected || bodyStatus === expected,
    `acción: HTTP ${status} / body.status ${String(bodyStatus)} (esperado ${expected}): ${text.slice(0, 200)}`,
  ).toBe(true);
  expect(text, `código ${code}`).toContain(code);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-410 · LLM/calibración: pnpm calibrate (fake/HTTP falso) y puerta Calibration de /admin', () => {
  test('A: pnpm calibrate — trigger/up-to-date/force/monthly, fake pass/fail, report externo, HTTP falso (Bearer/body/reintentos), exit 2/1 y sin claves/PII', async () => {
    test.setTimeout(600_000);
    expect(TEST_DB, 'TEST_DATABASE_URL o DATABASE_URL').toBeTruthy();
    const baseline = await fetchCalibrationRuns('test');
    const baselineIds = new Set(baseline.map((run) => run.id));
    await clearCalibrationRuns('test');
    // Cada run nuevo usa un `--now` creciente distinto: `latest()` desempata
    // por `run_at` y un mismo instante dejaría el orden al azar del uuid.
    let afterMonth = Date.parse(NEXT_MONTH);
    const nextNow = (): string => new Date((afterMonth += 3600_000)).toISOString();
    try {
      // --- --help y argumentos inválidos ---
      const help = await runCalibrate(['--help'], {});
      expect(help.status, '--help exit 0').toBe(0);
      expect(help.stdout, 'ayuda').toContain('pnpm calibrate');
      expect(help.stdout).toContain('--external-dir');
      expect(help.stdout).toContain('--now');
      const badNow = await runCalibrate(['--now=no-es-una-fecha'], testEnv());
      expect(badNow.status, '--now inválido → exit 2').toBe(2);
      expect(badNow.output).toMatch(/--now|fecha ISO/i);

      // --- AI_MODE=real sin variables → exit 2 SIN tocar BD ---
      const missingEnv: Record<string, string> = {
        AI_MODE: 'real',
        LLM_PROVIDER: 'deepseek',
        DEEPSEEK_API_KEY: '',
        DEEPSEEK_BASE_URL: '',
        LLM_MODEL: '',
        DATABASE_URL: TEST_DB!,
      };
      const missing = await runCalibrate(['--force'], missingEnv);
      expect(missing.status, 'real sin variables → exit 2').toBe(2);
      expect(missing.output).toMatch(/DEEPSEEK_API_KEY|LLM_PROVIDER|LLM_MODEL|DEEPSEEK_BASE_URL|AI_MODE|config/i);
      expect(await fetchCalibrationRuns('test'), 'exit 2 no escribe').toHaveLength(0);

      // --- fake pass: run §6.1, sin external vigente → Low confidence ---
      const pass = await runCalibrate(['--force', `--now=${NOW}`], testEnv());
      expect(pass.status, 'fake pass exit 0').toBe(0);
      let runs = await fetchCalibrationRuns('test');
      expect(runs, '1 run').toHaveLength(1);
      const fakePass = runs[0]!;
      expect(fakePass).toMatchObject({
        model: 'fake',
        rubricVersion: 'writing-v2',
        anchorSetVersion: 'anchors-writing-v1',
        passed: true,
        decision: 'pending',
      });
      expect(fakePass.promptVersion, 'prompt_version writing-eval@v1+sha8').toMatch(
        /^writing-eval@v1\+[0-9a-f]{8}$/,
      );
      const passTotal = totalMetrics(fakePass);
      expect(passTotal.within1Pct, 'within1 100 %').toBe(100);
      expect(passTotal.exactPct, 'exacto 100 %').toBe(100);
      expect(passTotal.meanBias, 'sesgo 0').toBe(0);
      expect(passTotal.reliabilityPct, 'fiabilidad null (1 pasada)').toBeNull();
      expect(passTotal.n, 'pool 24 anclas × 4 criterios').toBe(96);
      expect(criteriaMetrics(fakePass).map((c) => c.code).sort(), '4 criterios Writing').toEqual(
        WRITING_CRITERIA,
      );
      for (const criterion of criteriaMetrics(fakePass)) {
        expect(criterion.within1Pct, `${criterion.code} within1`).toBe(100);
        expect(criterion.exactPct, `${criterion.code} exacto`).toBe(100);
        expect(criterion.meanBias, `${criterion.code} sesgo`).toBe(0);
      }
      expect(fakePass.autoTrigger, 'primer run/force → manual').toMatchObject({ reason: 'manual' });
      expect(externalReferenceOf(fakePass), 'external Claude/writing-v1 no vigente').toMatchObject({
        present: true,
        current: false,
        currentPassing: false,
      });
      const passSummary = lastJsonObject(pass.output);
      expect(passSummary, 'resumen JSON del CLI').toBeTruthy();
      expect(passSummary).toMatchObject({
        status: 'ran',
        passed: true,
        extPassed: false,
        lowConfidence: true,
        decision: 'pending',
      });
      expect(pass.output, 'salida sin claves').not.toMatch(/DEEPSEEK_API_KEY|Bearer\s|test-key/);
      expect(pass.output, 'salida sin ids/textos de anclas').not.toMatch(/ANC-W[12]-|Dear Ms|Cars are part/);

      // --- up-to-date: sin cambios ni mes vencido → exit 0 sin escribir ---
      const upToDate = await runCalibrate([`--now=${NOW}`], testEnv());
      expect(upToDate.status, 'up-to-date exit 0').toBe(0);
      expect(upToDate.output, 'up_to_date').toMatch(/up_to_date|al d[ií]a/i);
      expect(await fetchCalibrationRuns('test'), 'up-to-date no escribe').toHaveLength(1);
      const upSummary = lastJsonObject(upToDate.output);
      expect(upSummary?.status, 'status up_to_date').toBe('up_to_date');

      // --- --force → nuevo run manual (decision pending) ---
      const forced = await runCalibrate(['--force', `--now=${NOW_PLUS_1H}`], testEnv());
      expect(forced.status, 'force exit 0').toBe(0);
      runs = await fetchCalibrationRuns('test');
      expect(runs, 'force añade run').toHaveLength(2);
      expect(runs[1]!.autoTrigger, 'force → manual').toMatchObject({ reason: 'manual' });
      expect(runs[1]!.decision, 'run nuevo pending').toBe('pending');

      // --- ≥30 días sin cambios → monthly ---
      const monthly = await runCalibrate([`--now=${NEXT_MONTH}`], testEnv());
      expect(monthly.status, 'monthly exit 0').toBe(0);
      runs = await fetchCalibrationRuns('test');
      expect(runs, 'monthly añade run').toHaveLength(3);
      expect(runs[2]!.autoTrigger, 'monthly').toMatchObject({ reason: 'monthly' });
      expect(runs[2]!.passed, 'monthly pasa §6.1').toBe(true);

      // --- fake fail → run guardado passed=false, exit 0, pending ---
      const failRun = await runCalibrate(
        ['--force', `--now=${nextNow()}`],
        testEnv({ LLM_FAKE_PROFILE: 'fail' }),
      );
      expect(failRun.status, 'fake fail exit 0').toBe(0);
      runs = await fetchCalibrationRuns('test');
      expect(runs, 'run fail guardado').toHaveLength(4);
      const fakeFail = runs[3]!;
      expect(fakeFail.passed, 'fail passed=false').toBe(false);
      expect(fakeFail.decision, 'fail pending').toBe('pending');
      const failTotal = totalMetrics(fakeFail);
      // El fake `fail` baja 2 bandas; alguna ancla en 1 queda en 0 (diff −1),
      // así que within1 no es exactamente 0 pero sí muy por debajo de 80.
      expect(failTotal.within1Pct, 'fail: within1 < 80 %').toBeLessThan(80);
      expect(failTotal.exactPct, 'fail: exacto < 50 %').toBeLessThan(50);
      expect(failTotal.meanBias, 'fail: sesgo < −0,5').toBeLessThan(-0.5);
      for (const criterion of criteriaMetrics(fakeFail)) {
        expect(criterion.within1Pct, `${criterion.code} fail within1`).toBeLessThan(80);
        expect(criterion.exactPct, `${criterion.code} fail exacto`).toBeLessThan(50);
        expect(criterion.meanBias, `${criterion.code} fail sesgo`).toBeLessThan(-0.5);
      }
      const failSummary = lastJsonObject(failRun.output);
      expect(failSummary?.passed, 'resumen fail').toBe(false);
      expect(failSummary?.lowConfidence, 'fail → lowConfidence').toBe(true);

      // --- --external-dir report.json (fake/test, sin textos) ---
      const extPassDir = makeExternalDir({ model: 'fake', passing: true });
      try {
        const extPass = await runCalibrate(
          ['--force', `--now=${nextNow()}`, `--external-dir=${extPassDir}`],
          testEnv(),
        );
        expect(extPass.status, 'external pass exit 0').toBe(0);
        runs = await fetchCalibrationRuns('test');
        expect(runs, 'external pass añade run').toHaveLength(5);
        const externalPassing = runs[4]!;
        expect(externalPassing.passed, '§6.1 pasa').toBe(true);
        expect(externalReferenceOf(externalPassing), '§6.4 currentPassing').toMatchObject({
          present: true,
          current: true,
          currentPassing: true,
        });
        const extSummary = lastJsonObject(extPass.output);
        expect(extSummary, 'resumen external pass').toMatchObject({
          status: 'ran',
          passed: true,
          extPassed: true,
          lowConfidence: false,
        });
        expect(extPass.output, 'resumen no copia bandas por ancla').not.toContain('ANC-W');
      } finally {
        removeExternalDir(extPassDir);
      }

      const extFailDir = makeExternalDir({ model: 'fake', passing: false });
      try {
        const extFail = await runCalibrate(
          ['--force', `--now=${nextNow()}`, `--external-dir=${extFailDir}`],
          testEnv(),
        );
        expect(extFail.status, 'external fail (válido, no pasa) exit 0').toBe(0);
        runs = await fetchCalibrationRuns('test');
        const externalFailing = runs[runs.length - 1]!;
        expect(externalFailing.passed, '§6.1 sigue pasando').toBe(true);
        expect(externalReferenceOf(externalFailing), '§6.4 no pasa').toMatchObject({
          present: true,
          currentPassing: false,
        });
      } finally {
        removeExternalDir(extFailDir);
      }

      const extMismatchDir = makeExternalDir({ model: 'deepseek-flash', passing: true });
      try {
        const before = await fetchCalibrationRuns('test');
        const mismatch = await runCalibrate(
          ['--force', `--now=${nextNow()}`, `--external-dir=${extMismatchDir}`],
          testEnv(),
        );
        expect(mismatch.status, 'report con modelo no vigente → exit 2').toBe(2);
        expect(mismatch.output).toMatch(/model|modelo|external|inválid|vigente/i);
        expect(await fetchCalibrationRuns('test'), 'external inválido no escribe').toHaveLength(
          before.length,
        );
      } finally {
        removeExternalDir(extMismatchDir);
      }

      // --- HTTP falso (DeepSeek): peticiones, Bearer, body, bandas del ancla ---
      const fake = await startFakeDeepSeek({ mode: 'pass' });
      try {
        const before = await fetchCalibrationRuns('test');
        const httpRun = await runCalibrate(['--force', `--now=${nextNow()}`], realEnv(fake.url));
        expect(httpRun.status, 'HTTP falso pass exit 0').toBe(0);
        runs = await fetchCalibrationRuns('test');
        expect(runs, 'HTTP pass añade run').toHaveLength(before.length + 1);
        const httpPassing = runs[runs.length - 1]!;
        expect(httpPassing.model, 'modelo LLM_MODEL').toBe('deepseek-flash');
        expect(httpPassing.passed, 'HTTP pass §6.1').toBe(true);
        const httpTotal = totalMetrics(httpPassing);
        expect(httpTotal.within1Pct, 'HTTP pass within1').toBe(100);
        expect(httpTotal.exactPct, 'HTTP pass exacto').toBe(100);
        expect(httpTotal.meanBias, 'HTTP pass sesgo').toBe(0);
        expect(externalReferenceOf(httpPassing), 'sin external vigente').toMatchObject({
          present: true,
          current: false,
          currentPassing: false,
        });
        expect(fake.requests, '24 anclas de calibración (1 petición cada una)').toHaveLength(24);
        for (const request of fake.requests) {
          expect(request.method, 'POST').toBe('POST');
          expect(request.url, 'ruta OpenAI-compatible').toMatch(/\/chat\/completions$/);
          expect(String(request.headers.authorization ?? ''), 'Bearer con la clave falsa').toBe(
            `Bearer ${HTTP_FAKE_KEY}`,
          );
          expect(String(request.headers['content-type'] ?? ''), 'content-type JSON').toContain(
            'application/json',
          );
          expect(request.body.model, 'model del body').toBe('deepseek-flash');
          expect(request.body.temperature, 'temperature 0.2').toBe(0.2);
          expect(request.body.response_format, 'response_format json_object').toEqual({
            type: 'json_object',
          });
          expect(request.body.stream, 'stream false').toBe(false);
          const messages = request.body.messages as Array<{ role?: string; content?: string }>;
          expect(Array.isArray(messages), 'messages array').toBe(true);
          expect(messages.length, 'system + user').toBeGreaterThanOrEqual(2);
          expect(messages.some((message) => message.role === 'user'), 'mensaje user').toBe(true);
        }
        expect(httpRun.output, 'salida sin la clave').not.toContain(HTTP_FAKE_KEY);
        expect(httpRun.output, 'salida sin Bearer').not.toMatch(/Bearer\s/);
        expect(httpRun.output, 'sin emails de PII').not.toContain('@example.test');
      } finally {
        await fake.close();
      }

      // --- HTTP falso fail (bandas −2) → run passed=false, exit 0 ---
      const fakeFailServer = await startFakeDeepSeek({ mode: 'fail' });
      try {
        const httpFail = await runCalibrate(['--force', `--now=${nextNow()}`], realEnv(fakeFailServer.url));
        expect(httpFail.status, 'HTTP fail exit 0').toBe(0);
        runs = await fetchCalibrationRuns('test');
        const httpFailing = runs[runs.length - 1]!;
        expect(httpFailing.passed, 'HTTP fail passed=false').toBe(false);
        expect(totalMetrics(httpFailing).within1Pct, 'HTTP fail within1 < 80 %').toBeLessThan(80);
      } finally {
        await fakeFailServer.close();
      }

      // --- Reintentos: 503 una vez → éxito; 503 persistente → exit 1 sin run ---
      const flaky = await startFakeDeepSeek({ mode: '503-once' });
      try {
        const before = await fetchCalibrationRuns('test');
        const flakyRun = await runCalibrate(['--force', `--now=${nextNow()}`], realEnv(flaky.url));
        expect(flakyRun.status, '503 una vez → reintento y exit 0').toBe(0);
        expect(flaky.requests.length, '25 peticiones (1 reintento)').toBe(25);
        runs = await fetchCalibrationRuns('test');
        expect(runs, 'run tras reintento').toHaveLength(before.length + 1);
        expect(runs[runs.length - 1]!.passed, 'run tras reintento pasa').toBe(true);
      } finally {
        await flaky.close();
      }

      const down = await startFakeDeepSeek({ mode: 'always-503' });
      try {
        const before = await fetchCalibrationRuns('test');
        const downRun = await runCalibrate(['--force', `--now=${nextNow()}`], realEnv(down.url));
        expect(downRun.status, '503 persistente → exit 1').toBe(1);
        expect(down.requests.length, '3 intentos (2 reintentos)').toBe(3);
        expect(await fetchCalibrationRuns('test'), 'fallo LLM no guarda run').toHaveLength(
          before.length,
        );
        expect(downRun.output).not.toContain(HTTP_FAKE_KEY);
      } finally {
        await down.close();
      }

      const badJson = await startFakeDeepSeek({ mode: 'bad-json-once' });
      try {
        const before = await fetchCalibrationRuns('test');
        const badOnce = await runCalibrate(['--force', `--now=${nextNow()}`], realEnv(badJson.url));
        expect(badOnce.status, 'JSON inválido una vez → reintento y exit 0').toBe(0);
        expect(badJson.requests.length, '25 peticiones (1 reintento JSON)').toBe(25);
        runs = await fetchCalibrationRuns('test');
        expect(runs, 'run tras JSON inválido reintentado').toHaveLength(before.length + 1);
      } finally {
        await badJson.close();
      }

      const badJsonAlways = await startFakeDeepSeek({ mode: 'bad-json' });
      try {
        const before = await fetchCalibrationRuns('test');
        const badRun = await runCalibrate(['--force', `--now=${nextNow()}`], realEnv(badJsonAlways.url));
        expect(badRun.status, 'JSON inválido persistente → exit 1').toBe(1);
        expect(badJsonAlways.requests.length, 'reintento JSON (≥2 intentos)').toBeGreaterThanOrEqual(2);
        expect(await fetchCalibrationRuns('test'), 'JSON inválido no guarda run').toHaveLength(
          before.length,
        );
      } finally {
        await badJsonAlways.close();
      }

      // --- HTTP falso + --external-dir (modelo deepseek-flash) → currentPassing ---
      const external = await startFakeDeepSeek({ mode: 'pass' });
      const deepseekReport = makeExternalDir({ model: 'deepseek-flash', passing: true });
      try {
        const both = await runCalibrate(
          ['--force', `--now=${nextNow()}`, `--external-dir=${deepseekReport}`],
          realEnv(external.url),
        );
        expect(both.status, 'HTTP + external pass exit 0').toBe(0);
        runs = await fetchCalibrationRuns('test');
        const bothRun = runs[runs.length - 1]!;
        expect(bothRun.model, 'deepseek-flash').toBe('deepseek-flash');
        expect(bothRun.passed, 'both §6.1').toBe(true);
        expect(externalReferenceOf(bothRun), 'both §6.4').toMatchObject({
          present: true,
          current: true,
          currentPassing: true,
        });
        const bothSummary = lastJsonObject(both.output);
        expect(bothSummary, 'resumen both').toMatchObject({
          status: 'ran',
          passed: true,
          extPassed: true,
          lowConfidence: false,
        });
      } finally {
        removeExternalDir(deepseekReport);
        await external.close();
      }
    } finally {
      // c1_test debe quedar en baseline 0 (no restauramos filas previas: baseline esperado 0).
      const current = await fetchCalibrationRuns('test');
      const created = current.filter((run) => !baselineIds.has(run.id)).map((run) => run.id);
      await deleteCalibrationRuns('test', created);
      if (baseline.length === 0) await clearCalibrationRuns('test');
      // La CLI (fake/HTTP) deja filas en ai.usage_ledger (baseline 0).
      await clearUsageLedger('test');
    }
  });

  test('B: /admin Calibration — vacío/Low confidence, run pending, aprobar/rechazar (motivo, 409), external passing → lowConfidence=false, roles/audit/axe/teclado', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const baseline = await fetchCalibrationRuns('app');
    const baselineIds = new Set(baseline.map((run) => run.id));
    const contexts: BrowserContext[] = [];
    const contextAdmin = await browser.newContext();
    contexts.push(contextAdmin);
    const pageAdmin = await contextAdmin.newPage();
    const contextLearner = await browser.newContext();
    contexts.push(contextLearner);
    const pageLearner = await contextLearner.newPage();
    const contextTutor = await browser.newContext();
    contexts.push(contextTutor);
    const pageTutor = await contextTutor.newPage();
    const emailAdmin = await account('admin', 'h410-calibration-admin');
    const emailLearner = await account('learner', 'h410-calibration-learner');
    const emailTutor = await account('tutor', 'h410-calibration-tutor');
    const anchors = loadWritingCalibrationAnchors();
    expect(anchors.length, '24 anclas Writing de calibración (C-04)').toBe(24);
    const anchorProbe = anchors[0]!.text.replace(/\s+/g, ' ').trim().slice(0, 60);
    const rejectReason = 'Review the writing rubric before enabling bands.';
    try {
      await signInWithMagicLink(pageAdmin, emailAdmin);
      await expect(pageAdmin).toHaveURL(/\/admin$/);
      await ready(pageAdmin);

      // --- Vacío: sin run → Low confidence, sin métricas/botones ---
      const section = pageAdmin.locator('#admin-calibration');
      await expect(section, 'sección Calibration').toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-title')).toHaveText('Calibration');
      await expect(section).toHaveAttribute('data-calibration-gate', 'empty');
      await expect(section).toHaveAttribute('data-state', 'empty');
      await expect(section).toHaveAttribute('data-passes', 'false');
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      await expect(section).toHaveAttribute('data-external-reference', 'false');
      await expect(section).toHaveAttribute('data-external-passing', 'false');
      await expect(pageAdmin.locator('#admin-calibration-empty')).toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-empty')).toHaveAttribute('data-empty', 'true');
      await expect(pageAdmin.locator('#admin-calibration-low-confidence')).toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-metrics')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-criteria')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-approve')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-reject')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-gate')).toHaveCount(0);
      await setViewport(pageAdmin, 1280);
      await expectNoAxeViolations(pageAdmin, 'H-410 calibración vacía @1280');
      await setViewport(pageAdmin, 390);
      await expectNoAxeViolations(pageAdmin, 'H-410 calibración vacía @390');
      await maybeShot(pageAdmin, 'h410-calibration-empty-390');
      await setViewport(pageAdmin, 1280);

      // --- Roles: learner/tutor no ven Calibration ni pueden decidir ---
      for (const [page, email, role] of [
        [pageLearner, emailLearner, 'learner'],
        [pageTutor, emailTutor, 'tutor'],
      ] as const) {
        await signInWithMagicLink(page, email);
        await ready(page);
        const response = await page.request.get('/admin');
        expect(response.status(), `${role} /admin no 200`).not.toBe(200);
        const html = await response.text();
        expect(html, `${role} sin sección Calibration`).not.toContain('admin-calibration');
        const data = await page.request.get('/admin/__data.json');
        expect(data.status(), `${role} /admin data no 200`).not.toBe(200);
        const dataText = await data.text();
        expect(dataText, `${role} data sin Calibration`).not.toContain('calibration');
        const deniedApprove = await postAdminAction(page, 'approveCalibration', {});
        expect(deniedApprove.status(), `${role} approve denegado`).not.toBe(200);
        expect(await deniedApprove.text()).not.toContain('calibration_decided');
      }

      // --- Run fake pass (sin external DeepSeek) → pending + Low confidence ---
      const firstRun = await runCalibrate(['--force', `--now=${NOW}`], appEnv());
      expect(firstRun.status, 'calibrate fake pass en c1').toBe(0);
      await pageAdmin.goto('/admin');
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'pending');
      await expect(section).toHaveAttribute('data-state', 'pending');
      await expect(section).toHaveAttribute('data-passes', 'true');
      await expect(section).toHaveAttribute('data-current', 'true');
      await expect(section).toHaveAttribute('data-external-reference', 'true');
      await expect(section).toHaveAttribute('data-external-passing', 'false');
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      await expect(section).toHaveAttribute('data-trigger', 'manual');
      const runId = (await section.getAttribute('data-run-id')) ?? '';
      expect(runId, 'data-run-id').not.toBe('');
      await expect(pageAdmin.locator('#admin-calibration-gate')).toHaveAttribute('data-state', 'pending');
      await expect(pageAdmin.locator('#admin-calibration-low-confidence')).toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-recalibrate')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-empty')).toHaveCount(0);
      // Métricas y criterios (data-* sin depender de copy)
      await expect(
        pageAdmin.locator('#admin-calibration-metrics li.calibration-metric[data-metric="within1"]'),
      ).toHaveAttribute('data-value', '100');
      await expect(
        pageAdmin.locator('#admin-calibration-metrics li.calibration-metric[data-metric="exact"]'),
      ).toHaveAttribute('data-value', '100');
      await expect(
        pageAdmin.locator('#admin-calibration-metrics li.calibration-metric[data-metric="bias"]'),
      ).toHaveAttribute('data-value', '0');
      await expect(pageAdmin.locator('#admin-calibration-metrics li.calibration-metric')).toHaveCount(5);
      expect(
        await pageAdmin
          .locator('#admin-calibration-criteria li.calibration-criterion')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-criterion'))),
        '4 criterios Writing',
      ).toEqual(expect.arrayContaining([...WRITING_CRITERIA]));
      await expect(pageAdmin.locator('#admin-calibration-criteria li.calibration-criterion')).toHaveCount(4);
      for (const criterion of WRITING_CRITERIA) {
        const row = pageAdmin.locator(`#admin-calibration-criteria li.calibration-criterion[data-criterion="${criterion}"]`);
        await expect(row).toHaveAttribute('data-within1', '100');
        await expect(row).toHaveAttribute('data-exact', '100');
        await expect(row).toHaveAttribute('data-bias', '0');
        await expect(row).toHaveAttribute('data-pass', 'true');
      }
      for (const version of ['prompt', 'rubric', 'anchors', 'model']) {
        await expect(
          pageAdmin.locator(`#admin-calibration-versions [data-version="${version}"] dd`),
        ).not.toBeEmpty();
      }
      await expect(pageAdmin.locator('#admin-calibration-versions [data-version="model"] dd')).toHaveText('fake');
      await expect(pageAdmin.locator('#admin-calibration-trigger')).toHaveAttribute('data-reason', 'manual');
      await expect(pageAdmin.locator('#admin-calibration-date time')).toHaveAttribute('data-iso', /T/);
      await expect(pageAdmin.locator('#admin-calibration-external')).toHaveAttribute('data-present', 'true');
      // Privacidad de la sección/calibración: sin clave, sin textos de ancla, sin
      // datos de learner en las métricas/decisiones. (`/admin` lista usuarios por
      // diseño: el email del learner no es PII filtrada por H-410; la auditoría
      // de calibración sí se comprueba sin emails.)
      const adminHtml = await pageAdmin.content();
      for (const forbidden of [HTTP_FAKE_KEY, 'DEEPSEEK_API_KEY', 'Bearer ', anchorProbe, 'qah410']) {
        expect(adminHtml, `HTML admin sin ${forbidden.slice(0, 18)}`).not.toContain(forbidden);
      }
      const adminData = await (await pageAdmin.request.get('/admin/__data.json')).text();
      for (const forbidden of [HTTP_FAKE_KEY, 'DEEPSEEK_API_KEY', anchorProbe, 'qah410']) {
        expect(adminData, `data admin sin ${forbidden.slice(0, 18)}`).not.toContain(forbidden);
      }
      await expect(pageAdmin.locator('#admin-calibration-approve')).toBeEnabled();
      await expect(pageAdmin.locator('#admin-calibration-reject')).toBeEnabled();
      await expect(pageAdmin.locator('#admin-calibration-decision')).toHaveCount(0);

      // --- Rechazo directo sin motivo → 400 reason_required, sin decisión ni auditoría ---
      const noReason = await postAdminAction(pageAdmin, 'rejectCalibration', { reason: '' });
      await expectActionFailure(noReason, 400, 'reason_required');
      expect(await fetchCalibrationAuditForEmail(emailAdmin), 'sin auditoría si falla').toHaveLength(0);
      await pageAdmin.reload();
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'pending');

      // --- Aprobar por teclado: Enter abre confirmación, foco, Escape cancela, cancelar botón ---
      await pageAdmin.locator('#admin-calibration-approve').focus();
      await pageAdmin.keyboard.press('Enter');
      const confirm = pageAdmin.locator('#admin-calibration-confirm');
      await expect(confirm).toBeVisible();
      await expect(confirm).toHaveAttribute('data-decision', 'approved');
      await expect(pageAdmin.locator('#admin-calibration-confirm-title')).toBeFocused();
      await pageAdmin.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-approve')).toBeFocused();
      await pageAdmin.locator('#admin-calibration-approve').click();
      await expect(confirm).toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-confirm-title')).toBeFocused();
      await pageAdmin.locator('#admin-calibration-confirm-cancel').click();
      await expect(confirm).toHaveCount(0);
      await pageAdmin.locator('#admin-calibration-approve').click();
      await expect(confirm).toBeVisible();
      // Sin motivo (opcional al aprobar) → éxito, gate approved, Low confidence SIGUE true
      await pageAdmin.locator('#admin-calibration-confirm-submit').click();
      await expect(pageAdmin).toHaveURL(/\/admin#admin-calibration$/);
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'approved');
      await expect(section).toHaveAttribute('data-state', 'approved');
      await expect(section).toHaveAttribute('data-passes', 'true');
      await expect(section).toHaveAttribute('data-external-passing', 'false');
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      await expect(pageAdmin.locator('#admin-calibration-low-confidence')).toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-decision')).toHaveAttribute('data-decision', 'approved');
      await expect(pageAdmin.locator('#admin-calibration-status')).toContainText(/approved/i);
      await expect(pageAdmin.locator('#admin-calibration-approve')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-reject')).toHaveCount(0);
      await pageAdmin.reload();
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'approved');
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      // Auditoría: solo run/decisión/versiones/reason_present, sin motivo/PII/textos
      let audit = await fetchCalibrationAuditForEmail(emailAdmin);
      expect(audit, '1 fila de auditoría').toHaveLength(1);
      expect(audit[0]!.action).toBe('assessment.calibration_decided');
      expect(audit[0]!.details, 'auditoría approve').toMatchObject({
        decision: 'approved',
        reason_present: false,
      });
      const auditText = JSON.stringify(audit);
      expect(auditText, 'auditoría sin PII/clave/textos/motivo').not.toContain(emailAdmin);
      expect(auditText).not.toContain(emailLearner);
      expect(auditText).not.toContain(anchorProbe);
      expect(auditText).not.toContain(HTTP_FAKE_KEY);
      // 409 already_decided (acción directa)
      const already = await postAdminAction(pageAdmin, 'approveCalibration', { reason: '' });
      await expectActionFailure(already, 409, 'already_decided');

      // --- Nuevo run → pending otra vez; rechazar sin motivo (cliente) y con motivo ---
      const secondRun = await runCalibrate(['--force', `--now=${NOW_PLUS_1H}`], appEnv());
      expect(secondRun.status, 'segundo calibrate').toBe(0);
      await pageAdmin.goto('/admin');
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'pending');
      await expect(pageAdmin.locator('#admin-calibration-decision')).toHaveCount(0);
      await pageAdmin.locator('#admin-calibration-reject').click();
      await expect(confirm).toBeVisible();
      await expect(confirm).toHaveAttribute('data-decision', 'rejected');
      await expect(pageAdmin.locator('#admin-calibration-confirm-title')).toBeFocused();
      await pageAdmin.locator('#admin-calibration-confirm-submit').click();
      const reasonError = pageAdmin.locator('#admin-calibration-reason-error');
      await expect(reasonError).toBeVisible();
      await expect(reasonError).toHaveAttribute('role', 'alert');
      await expect(confirm).toBeVisible();
      await expect(pageAdmin.locator('#admin-calibration-reason')).toHaveAttribute('aria-invalid', 'true');
      expect(await fetchCalibrationAuditForEmail(emailAdmin), 'sin auditoría si falta motivo').toHaveLength(1);
      await pageAdmin.locator('#admin-calibration-reason').fill(rejectReason);
      await pageAdmin.locator('#admin-calibration-confirm-submit').click();
      await expect(pageAdmin).toHaveURL(/\/admin#admin-calibration$/);
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'rejected');
      await expect(pageAdmin.locator('#admin-calibration-decision')).toHaveAttribute('data-decision', 'rejected');
      await expect(pageAdmin.locator('#admin-calibration-decision')).toContainText(rejectReason);
      await expect(pageAdmin.locator('#admin-calibration-status')).toContainText(/rejected/i);
      await expect(pageAdmin.locator('#admin-calibration-approve')).toHaveCount(0);
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      audit = await fetchCalibrationAuditForEmail(emailAdmin);
      expect(audit, '2 filas de auditoría').toHaveLength(2);
      expect(audit[1]!.details, 'auditoría reject').toMatchObject({
        decision: 'rejected',
        reason_present: true,
      });
      const auditText2 = JSON.stringify(audit);
      expect(auditText2, 'auditoría sin el texto del motivo').not.toContain(rejectReason);
      expect(auditText2, 'auditoría sin PII/textos/clave').not.toContain(anchorProbe);
      expect(auditText2).not.toContain(emailAdmin);
      expect(auditText2).not.toContain(emailLearner);
      expect(auditText2).not.toContain(HTTP_FAKE_KEY);

      // --- lowConfidence=false: fake pass + --external-dir passing + admin aprueba ---
      const passingReport = makeExternalDir({ model: 'fake', passing: true });
      try {
        const externalRun = await runCalibrate(
          ['--force', `--now=${NOW_PLUS_2H}`, `--external-dir=${passingReport}`],
          appEnv(),
        );
        expect(externalRun.status, 'calibrate con external passing').toBe(0);
      } finally {
        removeExternalDir(passingReport);
      }
      await pageAdmin.goto('/admin');
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'pending');
      await expect(section).toHaveAttribute('data-passes', 'true');
      await expect(section).toHaveAttribute('data-external-reference', 'true');
      await expect(section).toHaveAttribute('data-external-passing', 'true');
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      await pageAdmin.locator('#admin-calibration-approve').click();
      await expect(confirm).toBeVisible();
      await pageAdmin.locator('#admin-calibration-confirm-submit').click();
      await expect(pageAdmin).toHaveURL(/\/admin#admin-calibration$/);
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-calibration-gate', 'approved');
      await expect(section).toHaveAttribute('data-passes', 'true');
      await expect(section).toHaveAttribute('data-external-passing', 'true');
      await expect(section).toHaveAttribute('data-low-confidence', 'false');
      await expect(pageAdmin.locator('#admin-calibration-low-confidence')).toHaveCount(0);
      await expect(pageAdmin.locator('#admin-calibration-decision')).toHaveAttribute('data-decision', 'approved');
      audit = await fetchCalibrationAuditForEmail(emailAdmin);
      expect(audit, '3 filas de auditoría').toHaveLength(3);
      await pageAdmin.reload();
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-low-confidence', 'false');
      await expect(pageAdmin.locator('#admin-calibration-low-confidence')).toHaveCount(0);

      // --- --now +31 días → monthly (nuevo run → pending, Low confidence) ---
      const monthly = await runCalibrate([`--now=${NEXT_MONTH}`], appEnv());
      expect(monthly.status, 'monthly en c1').toBe(0);
      await pageAdmin.goto('/admin');
      await ready(pageAdmin);
      await expect(section).toHaveAttribute('data-trigger', 'monthly');
      await expect(section).toHaveAttribute('data-calibration-gate', 'pending');
      await expect(section).toHaveAttribute('data-low-confidence', 'true');
      await expect(pageAdmin.locator('#admin-calibration-low-confidence')).toBeVisible();

      // --- Axe/teclado/scroll en estado con métricas + Low confidence + botones ---
      await setViewport(pageAdmin, 1280);
      await expectNoAxeViolations(pageAdmin, 'H-410 calibración pending @1280');
      await maybeShot(pageAdmin, 'h410-calibration-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(pageAdmin, width, `H-410 calibración @${width}`);
      }
      await setViewport(pageAdmin, 390);
      await expectNoAxeViolations(pageAdmin, 'H-410 calibración pending @390');
      await maybeShot(pageAdmin, 'h410-calibration-390');
      await setViewport(pageAdmin, 1920);
      await expectNoAxeViolations(pageAdmin, 'H-410 calibración pending @1920');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      const current = await fetchCalibrationRuns('app');
      const created = current.filter((run) => !baselineIds.has(run.id)).map((run) => run.id);
      await deleteCalibrationRuns('app', created).catch(() => undefined);
      await cleanupCalibrationAuditForEmail(emailAdmin).catch(() => undefined);
      // c1 baseline: sin filas de uso de la CLI/HTTP falso de calibración.
      await clearUsageLedger('app').catch(() => undefined);
    }
  });
});

test.afterAll(async () => {
  for (const email of createdEmails) {
    await cleanupCalibrationAuditForEmail(email).catch(() => undefined);
  }
  await cleanupE2eAccounts();
});
