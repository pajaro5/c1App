import { expect, test } from '@playwright/test';
import pg from 'pg';
import {
  deleteCalibrationRuns,
  deleteUsageLedger,
  fetchCalibrationRuns,
  fetchUsageLedger,
} from './helpers/h410-db';
import {
  loadWritingPromptAnchors,
  loadWritingTaskInstruction,
  lastJsonObject,
  makeExternalDir,
  makeExternalManifestDir,
  removeExternalDir,
  runCalibrate,
  startFakeDeepSeek,
  type CapturedRequest,
} from './helpers/h410-calibration';

/**
 * H-410 bis (#235) · QA e2e de `pnpm calibrate --external-dir` con
 * `manifest.json` real (consigna/género) + HTTP falso local.
 *
 * Contrato: `docs/runbooks/calibration.md` §4 (H-410 bis, docs-v0.8.57;
 * `322508c`); task-131/132/133/134. Manifest **sintético** (no servido; sin
 * textos ni consignas Cambridge; textos/consignas con tokens `H410BIS-*`):
 * 7 evaluables (essay, email_letter, report, review, proposal, essay2 con
 * `taskText` y 1 legacy essay+`taskRef:AT-E2`) + 6 sin consigna (handbook):
 * - `taskText` real (1–2000; vacío = ausente); `genre` real
 *   `essay|email_letter|report|review|proposal` (alias `email/letter`); sin
 *   default `AT-E2`; `taskRef` opcional/solo metadato si hay `taskText`.
 * - Sin `taskText`: legacy solo con `taskRef` explícito + essay/email_letter;
 *   report/review/proposal o sin `taskRef` → **skip** (0 LLM/0 métricas; sin
 *   fallback AT-E2). Si no queda evaluable → `external_invalid` (exit 2).
 *   `skipped` en run/CLI/`note`; `currentPassing=false` si `skipped>0`.
 * - Prompt: `{{task}}`=taskText real, `{{genre}}` real (report/review/proposal
 *   no→essay); anclas essay para report/review/proposal (`anchorGenre='essay'`,
 *   fallback), email_letter propias; **nunca** la consigna de AT-E2 (salvo
 *   legacy explícito); `taskText`/textos/refs no se guardan en run/ledger/
 *   output/note.
 * - `report.json` sin cambios (no LLM; `skipped=0`, `currentPassing=true` si
 *   pasa); external actual sin `--external-dir` sigue `current=false/
 *   currentPassing=false`; solo `external_reference`; ledger
 *   `purpose='external_reference'`.
 * - **c1**: solo lectura (runs reales 5 y audio 288 intactos); **no** se
 *   escribe c1; la CLI usa `TEST_DB` (c1_test local; si `TEST_DB===c1` con
 *   runs previos el test se skipea para no tocar c1). c1_test: se borran solo
 *   runs/ledger **creados** (línea base intacta).
 * - H-410 B no se ejecuta en local (escribe runs fake en c1; CI). H-307/
 *   H-401 bis no están en main; H-410 A se ejecuta en regresión (c1_test).
 */

const APP_DB = process.env.DATABASE_URL;
const TEST_DB = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const HTTP_FAKE_KEY = 'test-key-h410bis-not-real';
const NOW = '2026-05-02T15:00:00.000Z';
const NEXT = '2026-05-02T15:10:00.000Z';
const NEXT2 = '2026-05-02T15:20:00.000Z';

function realEnv(baseUrl: string): Record<string, string> {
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
    TEST_DATABASE_URL: TEST_DB!,
  };
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function promptText(request: CapturedRequest): string {
  const messages = Array.isArray(request.body.messages) ? request.body.messages : [];
  return messages
    .map((message) => {
      if (!message || typeof message !== 'object' || !('content' in message)) return '';
      const content = (message as { content?: unknown }).content;
      return typeof content === 'string' ? content : '';
    })
    .join('\n');
}

async function c1Snapshot(): Promise<{ runIds: string[]; audio: number }> {
  const client = new pg.Client({ connectionString: APP_DB });
  await client.connect();
  try {
    const runs = await client.query<{ id: string }>('select id from assessment.calibration_runs order by id');
    const audio = await client.query<{ n: string }>(
      "select count(*)::text as n from content.encounter_cards where audio_key is not null",
    );
    return { runIds: runs.rows.map((row) => row.id), audio: Number(audio.rows[0]?.n ?? 0) };
  } finally {
    await client.end();
  }
}

test.describe.configure({ mode: 'serial' });

test('H-410 bis · manifest taskText/género reales (HTTP falso): prompt con consigna de la muestra y sin AT-E2, 7 evaluables + 6 skip, anclas essay fallback, report.json/external actual, ledger external_reference y c1 intacta', async () => {
  test.setTimeout(600_000);
  expect(TEST_DB, 'TEST_DATABASE_URL o DATABASE_URL').toBeTruthy();
  expect(APP_DB, 'DATABASE_URL').toBeTruthy();

  const runsBaseline = await fetchCalibrationRuns('test');
  const ledgerBaseline = await fetchUsageLedger('test');
  // H-410 bis escribe runs de calibración en la BD de test. Si no hay c1_test
  // (el job E2E de CI usa c1), se omite para no tocar c1; la cobertura de
  // integración de este flujo vive en Tests (c1_test).
  test.skip(
    TEST_DB === APP_DB,
    'H-410 bis: E2E requiere TEST_DATABASE_URL (c1_test); no escribe en c1',
  );
  // c1 es solo lectura: su baseline varía entre local (audio 288 / runs reales)
  // y CI (c1 recién migrada); se compara antes/después, sin exigir valores fijos.
  const c1Before = await c1Snapshot();

  const dirs: string[] = [];
  const fake = await startFakeDeepSeek({ mode: 'pass' });
  const baselineRunIds = new Set(runsBaseline.map((run) => run.id));
  const baselineLedgerIds = new Set(ledgerBaseline.map((row) => row.id));
  try {
    // ---------- External actual sin --external-dir: current=false/currentPassing=false ----------
    const noDir = await runCalibrate(['--force', `--now=${NOW}`], realEnv(fake.url));
    expect(noDir.status, 'sin --external-dir exit 0').toBe(0);
    expect(fake.requests.length, '24 anclas (HTTP falso)').toBe(24);
    const noDirRuns = await fetchCalibrationRuns('test');
    const noDirRun = noDirRuns.find((run) => !baselineRunIds.has(run.id));
    expect(noDirRun, 'run sin external').toBeTruthy();
    expect(noDirRun!.passed, '§6.1 pasa con HTTP falso').toBe(true);
    expect(noDirRun!.externalReference, 'external actual current=false/passing=false').toMatchObject({
      present: true,
      current: false,
      currentPassing: false,
    });
    const noDirSummary = lastJsonObject(noDir.output);
    expect(noDirSummary?.lowConfidence, 'sin external vigente → Low confidence').toBe(true);

    // ---------- Manifest sintético: 7 evaluables + 6 sin consigna (skip) ----------
    const TASK = (label: string): string => `H410BIS-TASK-${label} Write the requested text for this synthetic sample.`;
    const TEXT = (label: string): string =>
      `H410BIS-TEXT-${label} This is a synthetic sample written only for automated QA checks.`;
    const SKIP_TEXT = (label: string): string =>
      `H410BIS-SKIPTEXT-${label} Synthetic handbook sample without a task instruction.`;

    const evaluable = [
      {
        ref: 'synthetic-essay-1',
        genre: 'essay',
        taskText: TASK('ESSAY1'),
        text: TEXT('ESSAY1'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-email-1',
        genre: 'email/letter',
        taskText: TASK('EMAIL1'),
        text: TEXT('EMAIL1'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-report-1',
        genre: 'report',
        taskRef: 'AT-E2',
        taskText: TASK('REPORT1'),
        text: TEXT('REPORT1'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-review-1',
        genre: 'review',
        taskText: TASK('REVIEW1'),
        text: TEXT('REVIEW1'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-proposal-1',
        genre: 'proposal',
        taskText: TASK('PROPOSAL1'),
        text: TEXT('PROPOSAL1'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-essay-2',
        genre: 'essay',
        taskRef: 'AT-E2',
        taskText: TASK('ESSAY2'),
        text: TEXT('ESSAY2'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-legacy-at-e2',
        genre: 'essay',
        taskRef: 'AT-E2',
        text: TEXT('LEGACY'),
        bands: [4, 4, 4, 4],
      },
    ];
    const skippedSamples = [
      { ref: 'synthetic-handbook-1', genre: 'essay', text: SKIP_TEXT('1'), bands: [4, 4, 4, 4] },
      {
        ref: 'synthetic-handbook-2',
        genre: 'email_letter',
        taskText: '   ',
        text: SKIP_TEXT('2'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-handbook-3',
        genre: 'report',
        taskRef: 'AT-E2',
        text: SKIP_TEXT('3'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-handbook-4',
        genre: 'review',
        taskRef: 'AT-E2',
        text: SKIP_TEXT('4'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-handbook-5',
        genre: 'proposal',
        text: SKIP_TEXT('5'),
        bands: [4, 4, 4, 4],
      },
      {
        ref: 'synthetic-handbook-6',
        genre: 'essay',
        taskText: '   ',
        text: SKIP_TEXT('6'),
        bands: [4, 4, 4, 4],
      },
    ];
    const manifest = {
      rubricVersion: 'writing-v2',
      model: 'deepseek-flash',
      samples: [...evaluable, ...skippedSamples],
    };
    const manifestDir = makeExternalManifestDir(manifest);
    dirs.push(manifestDir);

    const beforeManifestRequests = fake.requests.length;
    const manifestRun = await runCalibrate(
      ['--force', `--now=${NEXT}`, `--external-dir=${manifestDir}`],
      realEnv(fake.url),
    );
    expect(manifestRun.status, 'manifest evaluable exit 0').toBe(0);
    const manifestRequests = fake.requests.slice(beforeManifestRequests);
    // `calibrate` hace siempre las 24 anclas internas (§6.1) + las externas del manifest.
    expect(manifestRequests.length, '24 anclas + 7 externas (6 skip sin LLM)').toBe(31);
    const externalRequests = manifestRequests.filter((request) => {
      const prompt = promptText(request);
      return prompt.includes('H410BIS-TASK') || prompt.includes('H410BIS-TEXT-LEGACY');
    });
    expect(externalRequests.length, '7 peticiones externas (7 evaluables)').toBe(7);

    const atE2Instructions = loadWritingTaskInstruction('AT-E2');
    expect(atE2Instructions, 'consigna AT-E2 de content (runtime)').toBeTruthy();
    const atE2Probe = normalize(atE2Instructions!).slice(0, 80);
    const essayAnchors = loadWritingPromptAnchors('essay');
    const emailAnchors = loadWritingPromptAnchors('email_letter');
    expect(essayAnchors.length, '4 anclas prompt essay').toBe(4);
    expect(emailAnchors.length, '4 anclas prompt email_letter').toBe(4);
    const essayProbes = essayAnchors.map((anchor) => normalize(anchor.text).slice(0, 60));
    const emailProbes = emailAnchors.map((anchor) => normalize(anchor.text).slice(0, 60));

    const prompts = externalRequests.map((request) => promptText(request));
    const findPrompt = (token: string): string[] => prompts.filter((prompt) => prompt.includes(token));
    const expectOne = (token: string, message: string): string => {
      const found = findPrompt(token);
      expect(found.length, `${message}: exactamente 1 petición con ${token}`).toBe(1);
      return found[0]!;
    };

    for (const sample of evaluable.filter((item) => 'taskText' in item)) {
      const taskText = sample.taskText;
      if (typeof taskText !== 'string' || taskText.trim().length === 0) {
        throw new Error(`sample ${sample.ref} sin taskText`);
      }
      const expectedGenre = sample.genre === 'email/letter' ? 'email_letter' : sample.genre;
      const prompt = expectOne(taskText, `prompt de ${sample.ref}`);
      expect(prompt, `${sample.ref}: consigna real en prompt`).toContain(taskText);
      expect(prompt, `${sample.ref}: género real en prompt`).toContain(`Genre: ${expectedGenre}`);
      expect(prompt, `${sample.ref}: sin consigna AT-E2`).not.toContain(atE2Probe);
      expect(prompt, `${sample.ref}: sin AT-E2 como consigna/metadato`).not.toContain('AT-E2');
      const promptNorm = normalize(prompt);
      expect(promptNorm, `${sample.ref}: sin consigna AT-E2 (normalizado)`).not.toContain(atE2Probe);
      if (expectedGenre === 'email_letter') {
        for (const probe of emailProbes) expect(promptNorm, `${sample.ref}: ancla email`).toContain(probe);
        for (const probe of essayProbes) expect(promptNorm, `${sample.ref}: sin ancla essay`).not.toContain(probe);
      } else {
        for (const probe of essayProbes) expect(promptNorm, `${sample.ref}: ancla essay`).toContain(probe);
        for (const probe of emailProbes) expect(promptNorm, `${sample.ref}: sin ancla email`).not.toContain(probe);
      }
    }

    // Legacy explícito: sin taskText, taskRef AT-E2 + essay → usa la consigna de content.
    const legacyPrompt = expectOne('H410BIS-TEXT-LEGACY', 'prompt legacy');
    expect(normalize(legacyPrompt), 'legacy: consigna de AT-E2 de content').toContain(atE2Probe);
    expect(legacyPrompt, 'legacy: género essay').toContain('Genre: essay');
    for (const probe of essayProbes) expect(normalize(legacyPrompt), 'legacy: anclas essay').toContain(probe);

    // 6 sin consigna: ni su texto ni su ref aparecen en prompts/LLM.
    for (const sample of skippedSamples) {
      const textToken = sample.text;
      expect(
        prompts.some((prompt) => prompt.includes(textToken)),
        `${sample.ref}: omitida, sin LLM`,
      ).toBe(false);
      expect(
        prompts.some((prompt) => prompt.includes(sample.ref)),
        `${sample.ref}: ref no viaja al prompt`,
      ).toBe(false);
    }

    // ---------- Run/CLI/DB: skipped=6, legacyTaskRef, anchorGenre, currentPassing=false ----------
    const afterManifestRuns = await fetchCalibrationRuns('test');
    const createdAfterManifest = afterManifestRuns.filter((run) => !baselineRunIds.has(run.id));
    expect(createdAfterManifest, '2 runs nuevos (noDir + manifest)').toHaveLength(2);
    const manifestStored = createdAfterManifest.find((run) => run.id !== noDirRun!.id);
    expect(manifestStored, 'run del manifest').toBeTruthy();
    expect(manifestStored!.passed, '§6.1 del manifest pasa (4s)').toBe(true);
    expect(manifestStored!.externalReference, 'external del manifest').toMatchObject({
      present: true,
      current: true,
      currentPassing: false,
      skipped: 6,
      legacyTaskRef: ['AT-E2'],
      anchorGenre: 'essay',
      source: 'local-dir',
      referenceRubric: 'writing-v2',
    });
    const storedExternal = manifestStored!.externalReference as Record<string, unknown>;
    expect(storedExternal.summary, 'summary de las 7 evaluables pasa').toMatchObject({ passed: true });
    const note = typeof storedExternal.note === 'string' ? storedExternal.note : '';
    expect(note, 'note: skipped 6').toContain('skipped 6');
    expect(note, 'note: legacy taskRef').toContain('legacy taskRef used: AT-E2');
    expect(note, 'note: anclas essay fallback').toContain('essay prompt anchors fallback');
    const storedText = JSON.stringify(manifestStored);
    for (const token of [
      'H410BIS-TASK',
      'H410BIS-TEXT',
      'H410BIS-SKIPTEXT',
      'synthetic-essay-1',
      'synthetic-report-1',
      'synthetic-handbook',
    ]) {
      expect(storedText, `run no guarda ${token}`).not.toContain(token);
    }
    expect(note, 'note sin refs/textos omitidos').not.toContain('synthetic-handbook');
    expect(note, 'note sin textos').not.toContain('H410BIS');

    const manifestSummary = lastJsonObject(manifestRun.output);
    expect(manifestSummary, 'resumen CLI manifest').toMatchObject({
      status: 'ran',
      passed: true,
      extPassed: false,
      lowConfidence: true,
    });
    expect(manifestSummary?.externalReference, 'resumen CLI external').toMatchObject({
      present: true,
      current: true,
      currentPassing: false,
      skipped: 6,
      legacyTaskRef: ['AT-E2'],
      anchorGenre: 'essay',
      referenceRubric: 'writing-v2',
    });
    for (const token of ['H410BIS-TASK', 'H410BIS-TEXT', 'H410BIS-SKIPTEXT', 'synthetic-handbook']) {
      expect(manifestRun.output, `salida sin ${token}`).not.toContain(token);
    }
    expect(manifestRun.output, 'salida sin clave').not.toContain(HTTP_FAKE_KEY);
    expect(manifestRun.output, 'salida sin Bearer').not.toMatch(/Bearer\s/);
    expect(manifestRun.output, 'salida sin PII').not.toContain('@example.test');

    // ---------- Ledger: 7 externas (noDir: 24 calibration); purpose external_reference ----------
    const ledgerAfterManifest = await fetchUsageLedger('test');
    const createdLedger = ledgerAfterManifest.filter((row) => !baselineLedgerIds.has(row.id));
    // noDir 24 + manifest 24 internas + 7 externas = 48 calibration + 7 external_reference.
    expect(createdLedger, '48 calibration + 7 external_reference').toHaveLength(55);
    const externalLedger = createdLedger.filter((row) => row.purpose === 'external_reference');
    expect(externalLedger, '7 filas external_reference').toHaveLength(7);
    expect(createdLedger.filter((row) => row.purpose === 'calibration'), '48 calibration').toHaveLength(48);
    for (const row of externalLedger) {
      expect(row.status, 'ledger ok').toBe('ok');
      expect(row.provider, 'ledger provider').toBe('deepseek');
      expect(row.model, 'ledger model').toBe('deepseek-flash');
      expect(row.promptVersion, 'ledger prompt writing-eval v1').toMatch(/^writing-eval@v1/);
      expect(row.learnerId, 'external sin learner').toBeNull();
      expect(row.attempts, 'sin reintentos').toBe(1);
    }

    // ---------- report.json compatible (sin LLM; skipped=0; currentPassing=true) ----------
    const reportDir = makeExternalDir({ model: 'deepseek-flash', passing: true });
    dirs.push(reportDir);
    const beforeReportRequests = fake.requests.length;
    const reportRun = await runCalibrate(
      ['--force', `--now=${NEXT2}`, `--external-dir=${reportDir}`],
      realEnv(fake.url),
    );
    expect(reportRun.status, 'report.json compatible exit 0').toBe(0);
    const reportRequests = fake.requests.slice(beforeReportRequests);
    // report.json no evalúa muestras externas (solo las 24 anclas internas de §6.1).
    expect(reportRequests.length, 'report: solo 24 anclas internas').toBe(24);
    expect(
      reportRequests.filter((request) => {
        const prompt = promptText(request);
        return prompt.includes('H410BIS-TASK') || prompt.includes('H410BIS-TEXT-LEGACY');
      }).length,
      'report.json no llama a muestras externas',
    ).toBe(0);
    const afterReportRuns = await fetchCalibrationRuns('test');
    const createdAfterReport = afterReportRuns.filter((run) => !baselineRunIds.has(run.id));
    expect(createdAfterReport, '3 runs nuevos (noDir + manifest + report)').toHaveLength(3);
    const reportStored = createdAfterReport.find(
      (run) => run.id !== noDirRun!.id && run.id !== manifestStored!.id,
    );
    expect(reportStored, 'run report').toBeTruthy();
    expect(reportStored!.externalReference).toMatchObject({
      present: true,
      current: true,
      currentPassing: true,
      skipped: 0,
      legacyTaskRef: null,
      anchorGenre: null,
      source: 'local-dir',
      referenceRubric: 'writing-v2',
    });
    const reportSummary = lastJsonObject(reportRun.output);
    expect(reportSummary, 'resumen CLI report').toMatchObject({
      status: 'ran',
      passed: true,
      extPassed: true,
      lowConfidence: false,
    });
    const ledgerAfterReport = (await fetchUsageLedger('test')).filter(
      (row) => !baselineLedgerIds.has(row.id),
    );
    // report: 24 anclas internas (calibration), 0 externas; total 72 calibration + 7 external.
    expect(ledgerAfterReport, 'report añade 24 calibration, 0 externas').toHaveLength(79);
    expect(
      ledgerAfterReport.filter((row) => row.purpose === 'external_reference'),
      'report no añade external_reference',
    ).toHaveLength(7);
    expect(
      ledgerAfterReport.filter((row) => row.purpose === 'calibration'),
      '72 calibration',
    ).toHaveLength(72);

    // ---------- Inválidos: solo skip / genre desconocido / taskText >2000 → exit 2 sin LLM ni run ----------
    const beforeInvalidRuns = (await fetchCalibrationRuns('test')).length;
    const beforeInvalidRequests = fake.requests.length;
    const beforeInvalidLedger = (await fetchUsageLedger('test')).length;
    const externalPromptsBeforeInvalid = fake.requests.filter((request) => {
      const prompt = promptText(request);
      return prompt.includes('H410BIS-TASK') || prompt.includes('H410BIS-TEXT-LEGACY');
    }).length;
    const invalidDirs: Array<{ dir: string; pattern: RegExp }> = [];
    const onlySkip = makeExternalManifestDir({
      rubricVersion: 'writing-v2',
      model: 'deepseek-flash',
      samples: [
        { ref: 'only-skip-1', genre: 'report', taskRef: 'AT-E2', text: SKIP_TEXT('A'), bands: [4, 4, 4, 4] },
        { ref: 'only-skip-2', genre: 'essay', text: SKIP_TEXT('B'), bands: [4, 4, 4, 4] },
      ],
    });
    dirs.push(onlySkip);
    invalidDirs.push({ dir: onlySkip, pattern: /extern|evaluable|muestras|inv/i });
    const badGenre = makeExternalManifestDir({
      rubricVersion: 'writing-v2',
      model: 'deepseek-flash',
      samples: [
        {
          ref: 'bad-genre',
          genre: 'long_turn',
          taskText: TASK('BAD'),
          text: TEXT('BAD'),
          bands: [4, 4, 4, 4],
        },
      ],
    });
    dirs.push(badGenre);
    invalidDirs.push({ dir: badGenre, pattern: /genre|gÃ©nero|inv/i });
    const longTask = makeExternalManifestDir({
      rubricVersion: 'writing-v2',
      model: 'deepseek-flash',
      samples: [
        {
          ref: 'long-task',
          genre: 'essay',
          taskText: 'x'.repeat(2001),
          text: TEXT('LONG'),
          bands: [4, 4, 4, 4],
        },
      ],
    });
    dirs.push(longTask);
    invalidDirs.push({ dir: longTask, pattern: /taskText|2000|inv/i });
    let invalidNow = NOW;
    for (const { dir, pattern } of invalidDirs) {
      invalidNow = new Date(Date.parse(invalidNow) + 3_600_000).toISOString();
      const invalid = await runCalibrate(
        ['--force', `--now=${invalidNow}`, `--external-dir=${dir}`],
        realEnv(fake.url),
      );
      expect(invalid.status, `manifest inválido exit 2 (${dir})`).toBe(2);
      expect(invalid.output, `external_invalid (${dir})`).toMatch(pattern);
      expect(invalid.output, 'sin texto de muestra en error').not.toContain('H410BIS');
      expect(invalid.output, 'sin key en error').not.toContain(HTTP_FAKE_KEY);
    }
    // Fail-fast (product, docs §4): un `externalDir` inválido se valida ANTES
    // de §6.1 → exit 2 con 0 llamadas (internas y externas), 0 ledger, 0 run.
    expect(fake.requests.length, 'inválidos: 0 llamadas LLM (ni 24 internas)').toBe(
      beforeInvalidRequests,
    );
    expect(
      fake.requests.filter((request) => {
        const prompt = promptText(request);
        return prompt.includes('H410BIS-TASK') || prompt.includes('H410BIS-TEXT-LEGACY');
      }).length,
      'inválidos: 0 llamadas externas',
    ).toBe(externalPromptsBeforeInvalid);
    expect((await fetchCalibrationRuns('test')).length, 'inválidos no crean run').toBe(beforeInvalidRuns);
    const ledgerAfterInvalid = await fetchUsageLedger('test');
    expect(ledgerAfterInvalid.length, 'inválidos: 0 ledger').toBe(beforeInvalidLedger);
    expect(
      ledgerAfterInvalid.filter((row) => row.purpose === 'external_reference'),
      'inválidos: 0 ledger external_reference',
    ).toHaveLength(7);
    for (const token of ['H410BIS-TASK', 'H410BIS-TEXT', 'H410BIS-SKIPTEXT', 'synthetic-handbook']) {
      const allOutput = [noDir.output, manifestRun.output, reportRun.output].join('\n');
      expect(allOutput, `ninguna salida guarda ${token}`).not.toContain(token);
    }

    // ---------- c1 intacta (solo lectura): baseline antes == después ----------
    const c1After = await c1Snapshot();
    expect(c1After.runIds, 'c1 runs reales intactos').toEqual(c1Before.runIds);
    expect(c1After.audio, 'c1 audio intacto').toBe(c1Before.audio);
  } finally {
    await fake.close().catch(() => undefined);
    for (const dir of dirs) removeExternalDir(dir);
    // c1_test: se borran SOLO los runs/ledger creados (línea base intacta).
    const currentRuns = await fetchCalibrationRuns('test').catch(() => []);
    const created = currentRuns.filter((run) => !baselineRunIds.has(run.id)).map((run) => run.id);
    await deleteCalibrationRuns('test', created).catch(() => undefined);
    const currentLedger = await fetchUsageLedger('test').catch(() => []);
    const createdLedger = currentLedger
      .filter((row) => !baselineLedgerIds.has(row.id))
      .map((row) => row.id);
    await deleteUsageLedger('test', createdLedger).catch(() => undefined);
  }
});
