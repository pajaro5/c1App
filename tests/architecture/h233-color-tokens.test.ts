import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { skillTone, skillToneClass } from '../../src/lib/skill-tone';

/**
 * #233 · QA estático de color y tokens (design-system v0.3 §2.1; WCAG 2.2 AA).
 *
 * - Los tokens `--color-*` y `--skill-*` documentados en `docs/ux/design-system.md`
 *   existen en `src/app.css` con el mismo valor.
 * - Ningún componente/ruta/cliente escribe colores sueltos (`#hex`, `rgb()`,
 *   `hsl()`, `oklch()`): solo `var(--color-…)`/`var(--skill-…)`. Excepciones
 *   documentadas: `src/app.css` (define los tokens), `static/legal.css` (hoja
 *   autónoma de `/legal` con sus propios tokens), `src/lib/server/auth/mail.ts`
 *   (HTML de correo, fuera de la UI) y `theme-color` del `<meta>` en
 *   `src/routes/+layout.svelte`, que debe valer exactamente `--color-primary`
 *   (un `<meta>` no admite `var()`).
 * - Contraste WCAG de los pares documentados: texto ≥4.5:1; borde de control
 *   ≥3:1; en cada destreza, texto encima del relleno y barra/texto sobre blanco
 *   ≥4.5:1 (el nombre de la destreza va siempre escrito; el color nunca es la
 *   única señal).
 * - `skill-tone.ts`: cada destreza del dominio se mapea a su tono (5) y una
 *   desconocida no recibe tono.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_CSS = path.join(REPO_ROOT, 'src/app.css');
const DESIGN = path.join(REPO_ROOT, 'docs/ux/design-system.md');

function read(file: string): string {
  return fs.readFileSync(file, 'utf8');
}

/** Tokens `--name: #hex;` de un CSS. */
function cssTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\b/g)) {
    tokens.set(match[1]!, match[2]!.toLowerCase());
  }
  return tokens;
}

/**
 * Pares `--token` → `#hex` de §2.1:
 * - tabla base: `| \`--color-x\` | \`#hex\` | uso | contraste |`
 * - tabla de destrezas: `| reading | #0060C4 | #FFFFFF | #0060C4 | #E6F1FD |`
 *   (columnas: relleno, -on, -strong, -soft; los nombres de token están en la
 *   cabecera, no en cada fila).
 */
function documentedTokens(markdown: string): Map<string, string> {
  const tokens = new Map<string, string>();
  const skills = new Set(['reading', 'uoe', 'writing', 'listening', 'speaking']);
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const name = /^`(--(?:color|skill)-[a-z0-9-]+)`$/.exec(cells[0] ?? '')?.[1];
    const value = /^`(#[0-9a-fA-F]{3,8})`$/.exec(cells[1] ?? '')?.[1];
    if (name && value) {
      tokens.set(name, value.toLowerCase());
      continue;
    }
    const skill = (cells[0] ?? '').replace(/`/g, '').trim();
    if (skills.has(skill) && cells.length >= 5) {
      const suffixes = ['', '-on', '-strong', '-soft'];
      suffixes.forEach((suffix, index) => {
        const hex = /^`?(#[0-9a-fA-F]{3,8})`?$/.exec(cells[index + 1] ?? '')?.[1];
        if (hex) tokens.set(`--skill-${skill}${suffix}`, hex.toLowerCase());
      });
    }
  }
  return tokens;
}

function luminance(hex: string): number {
  const full =
    hex.length === 4
      ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
      : hex.toLowerCase();
  const channels = [1, 3, 5].map((index) => parseInt(full.slice(index, index + 2), 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const RAW_COLOR = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\(|hsla?\(|oklch\(/g;

describe('#233 · tokens de color, contraste y sin colores sueltos', () => {
  it('los tokens --color-* y --skill-* de design-system v0.3 están en app.css con el mismo valor', () => {
    const css = read(APP_CSS);
    const tokens = cssTokens(css);
    const documented = documentedTokens(read(DESIGN));
    // La tabla §2.1 debe aportar los tokens base y las 5 destrezas (4 cada una).
    for (const base of [
      '--color-text',
      '--color-text-muted',
      '--color-bg',
      '--color-surface-alt',
      '--color-primary',
      '--color-primary-strong',
      '--color-primary-soft',
      '--color-exam',
      '--color-exam-soft',
      '--color-border-control',
      '--color-danger',
      '--color-success',
    ]) {
      expect(documented.has(base), `docs documenta ${base}`).toBe(true);
    }
    for (const skill of ['reading', 'uoe', 'writing', 'listening', 'speaking']) {
      for (const suffix of ['', '-on', '-strong', '-soft']) {
        expect(documented.has(`--skill-${skill}${suffix}`), `docs documenta --skill-${skill}${suffix}`).toBe(
          true,
        );
      }
    }
    for (const [name, value] of documented) {
      expect(tokens.get(name), `${name} en app.css`).toBe(value);
    }
    // Tokens de escritorio (no son colores): shell 80rem, sidebar 14rem, rail
    // 20rem, admin 16rem (design-system v0.3 §4.1/§4.2/§4.4).
    const layoutToken = (name: string): string | undefined =>
      new RegExp(`--${name}\\s*:\\s*([^;]+);`).exec(css)?.[1]?.trim();
    expect(layoutToken('dashboard-max')).toBe('80rem');
    expect(layoutToken('sidebar-learner')).toBe('14rem');
    expect(layoutToken('rail-width')).toBe('20rem');
    expect(layoutToken('sidebar-width')).toBe('16rem');
  });

  it('contraste WCAG de los pares documentados (texto ≥4.5, borde de control ≥3, destrezas ≥4.5)', () => {
    const tokens = cssTokens(read(APP_CSS));
    const value = (name: string): string => {
      const found = tokens.get(name);
      if (!found) throw new Error(`Token ${name} no definido en app.css`);
      return found;
    };
    const textPairs: Array<[string, string, number]> = [
      ['--color-text', '--color-bg', 4.5],
      ['--color-text', '--color-surface-alt', 4.5],
      ['--color-text-muted', '--color-bg', 4.5],
      ['--color-text-muted', '--color-surface-alt', 4.5],
      ['--color-primary', '--color-bg', 4.5],
      ['--color-primary-strong', '--color-bg', 4.5],
      ['--color-primary-strong', '--color-primary-soft', 4.5],
      ['--color-exam', '--color-exam-soft', 4.5],
      ['--color-danger', '--color-bg', 4.5],
      ['--color-success', '--color-bg', 4.5],
    ];
    for (const [fg, bg, min] of textPairs) {
      const ratio = contrast(value(fg), value(bg));
      expect(ratio, `${fg} sobre ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
    }
    // Borde que identifica un control (WCAG 1.4.11): ≥3:1 sobre blanco.
    const border = contrast(value('--color-border-control'), value('--color-bg'));
    expect(border, `--color-border-control sobre bg = ${border.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
    // Cada destreza: texto sobre el relleno y barra/texto sobre blanco.
    for (const skill of ['reading', 'uoe', 'writing', 'listening', 'speaking']) {
      const onFill = contrast(value(`--skill-${skill}-on`), value(`--skill-${skill}`));
      expect(onFill, `${skill}: texto sobre relleno = ${onFill.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      const strongOnWhite = contrast(value(`--skill-${skill}-strong`), value('--color-bg'));
      expect(
        strongOnWhite,
        `${skill}: strong sobre blanco = ${strongOnWhite.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('ningún componente/ruta/cliente escribe colores sueltos (solo tokens de app.css; excepciones documentadas)', () => {
    const tokens = cssTokens(read(APP_CSS));
    const files = [
      ...walk(path.join(REPO_ROOT, 'src/lib/components')),
      ...walk(path.join(REPO_ROOT, 'src/routes')),
      ...walk(path.join(REPO_ROOT, 'src/lib/client')),
      ...walk(path.join(REPO_ROOT, 'src/lib/shared')),
    ].filter((file) => /\.(svelte|ts|css)$/.test(file));
    const offenders: string[] = [];
    for (const file of files) {
      const relative = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      let source = read(file);
      // `theme-color` no admite var(): debe ser exactamente --color-primary.
      if (relative === 'src/routes/+layout.svelte') {
        const theme = /<meta\s+name="theme-color"\s+content="(#[0-9a-fA-F]{3,8})"/.exec(source)?.[1];
        expect(theme?.toLowerCase(), 'theme-color = --color-primary').toBe(
          tokens.get('--color-primary'),
        );
        source = source.replace(/<meta\s+name="theme-color"[^>]*\/>/g, '');
      }
      const matches = stripComments(source).match(RAW_COLOR);
      if (matches) offenders.push(`${relative}: ${[...new Set(matches)].join(', ')}`);
    }
    expect(offenders, 'colores sueltos fuera de app.css (usar var(--color-…)/var(--skill-…))').toEqual(
      [],
    );
    // Los colores por destreza solo se aplican con `--skill-*`/tone-* (app.css).
    const appCss = read(APP_CSS);
    for (const skill of ['reading', 'uoe', 'writing', 'listening', 'speaking']) {
      expect(appCss, `tone-${skill} define --skill-accent`).toMatch(
        new RegExp(`\\.tone-${skill}\\s*\\{[^}]*--skill-accent`),
      );
    }
    // El único HTML de correo con color queda fuera de la UI (servidor).
    expect(read(path.join(REPO_ROOT, 'src/lib/server/auth/mail.ts'))).toContain('#16181D');
  });

  it('skill-tone: 5 destrezas con su tono; desconocidas sin color', () => {
    expect(skillTone('reading')).toBe('reading');
    expect(skillTone('use_of_english')).toBe('uoe');
    expect(skillTone('uoe')).toBe('uoe');
    expect(skillTone('writing')).toBe('writing');
    expect(skillTone('listening')).toBe('listening');
    expect(skillTone('speaking')).toBe('speaking');
    expect(skillTone('other')).toBeNull();
    expect(skillTone(null)).toBeNull();
    expect(skillToneClass('use_of_english')).toBe('tone-uoe');
    expect(skillToneClass('nope')).toBe('');
  });
});
