import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface PackageJson {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
}

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as PackageJson;
const scripts = pkg.scripts ?? {};
const devDependencies = pkg.devDependencies ?? {};

describe('H-002 · wiring de scripts', () => {
  it('`pnpm check` cubre tipos, lint y arquitectura', () => {
    const check = scripts.check ?? '';
    expect(check, 'falta el script check').not.toBe('');
    expect(check).toContain('svelte-kit sync');
    expect(check).toContain('svelte-check');
    expect(check).toMatch(/eslint/);
    expect(check, 'check debe ejecutar el test de arquitectura').toMatch(/pnpm (?:run )?arch/);
  });

  it('`pnpm arch` ejecuta el verificador de H-002', () => {
    expect(scripts.arch).toBe('node scripts/check-architecture.mjs');
  });

  it('los tests de arquitectura y e2e tienen script propio', () => {
    expect(scripts['test:arch']).toMatch(/vitest run tests\/architecture/);
    expect(scripts['test:e2e']).toMatch(/playwright test/);
    expect(scripts.test).toMatch(/vitest run/);
  });

  it('las devDependencies necesarias están declaradas', () => {
    for (const dependency of [
      'dependency-cruiser',
      '@playwright/test',
      '@axe-core/playwright',
      'vitest',
      'typescript',
    ]) {
      expect(devDependencies, `falta ${dependency} en devDependencies`).toHaveProperty(dependency);
    }
  });
});
