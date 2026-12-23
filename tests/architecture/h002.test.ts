import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ALLOWED_FILES,
  CLEAN_FIXTURE,
  EXPECTED_VIOLATIONS,
  FIXTURE_MIGRATION_SQL,
  FIXTURE_TSCONFIG,
  VIOLATING_FIXTURE,
} from './fixtures';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHECK_SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-architecture.mjs');
const ARCH_CONFIG = path.join(REPO_ROOT, '.dependency-cruiser.cjs');

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface CheckResult {
  status: number | null;
  output: string;
}

function writeFixture(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-h002-'));
  tempDirs.push(root);
  fs.writeFileSync(path.join(root, '.dependency-cruiser.cjs'), fs.readFileSync(ARCH_CONFIG, 'utf8'));
  fs.writeFileSync(path.join(root, 'tsconfig.json'), FIXTURE_TSCONFIG);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true }));
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const migration = path.join(root, 'drizzle', '0000_init.sql');
  fs.mkdirSync(path.dirname(migration), { recursive: true });
  fs.writeFileSync(migration, FIXTURE_MIGRATION_SQL);
  return root;
}

function runCheck(root: string): CheckResult {
  const result = spawnSync(process.execPath, [CHECK_SCRIPT, '--root', root], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
  };
}

// dependency-cruiser + TypeScript tardan unos segundos por árbol; el timeout
// por defecto de Vitest (5 s) no alcanza en Windows.
const ARCH_TIMEOUT_MS = 120_000;

describe('H-002 · test de arquitectura (fixtures)', () => {
  it('un árbol que respeta las reglas pasa sin infracciones', () => {
    const root = writeFixture(CLEAN_FIXTURE);
    const result = runCheck(root);
    expect(result.status, `salida:\n${result.output}`).toBe(0);
    expect(result.output).toContain('Arquitectura H-002');
    expect(result.output).toContain('0 infracciones');
  }, ARCH_TIMEOUT_MS);

  it('falla y nombra archivo y regla por cada dependencia o tabla prohibida (H-002)', () => {
    const root = writeFixture(VIOLATING_FIXTURE);
    const result = runCheck(root);

    expect(result.status, `salida:\n${result.output}`).toBe(1);
    expect(result.output).toContain('infracciones encontradas');

    for (const { rule, file } of EXPECTED_VIOLATIONS) {
      expect(
        result.output,
        `falta la infracción [${rule}] ${file}\n\nsalida:\n${result.output}`,
      ).toContain(`[${rule}] ${file}`);
    }

    // Los archivos válidos conviven con los malos y no deben generar ruido.
    for (const file of ALLOWED_FILES) {
      expect(
        result.output,
        `no debía marcar ${file}\n\nsalida:\n${result.output}`,
      ).not.toContain(file);
    }
  }, ARCH_TIMEOUT_MS);

  it('si `$lib` no resuelve, falla en vez de dar un falso verde', () => {
    const root = writeFixture(CLEAN_FIXTURE);
    // tsconfig sin paths: dependency-cruiser deja `$lib/...` sin resolver.
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true } }),
    );
    const result = runCheck(root);
    expect(result.status, `salida:\n${result.output}`).toBe(2);
    expect(result.output).toContain('no pudo resolver');
    expect(result.output).toContain('$lib');
  }, ARCH_TIMEOUT_MS);

  it('el escenario de H-002 (learner importa content/infrastructure) falla con archivo y regla', () => {
    const root = writeFixture({
      ...CLEAN_FIXTURE,
      'src/lib/server/modules/learner/infrastructure/leak.ts': `import { examItems } from '../../content/infrastructure/schema';\nexport const items = examItems;\n`,
    });
    const result = runCheck(root);

    expect(result.status, `salida:\n${result.output}`).toBe(1);
    expect(result.output).toContain(
      '[h002-no-cross-module-infrastructure] src/lib/server/modules/learner/infrastructure/leak.ts',
    );
    expect(result.output).toContain('Regla: un módulo no importa la capa infrastructure de otro');
  }, ARCH_TIMEOUT_MS);
});

describe('H-002 · el repositorio cumple la arquitectura', () => {
  it('`pnpm arch` sobre el código real no encuentra infracciones', () => {
    const result = runCheck(REPO_ROOT);
    expect(result.status, `salida:\n${result.output}`).toBe(0);
    expect(result.output).toContain('Arquitectura H-002');
  }, ARCH_TIMEOUT_MS);
});
