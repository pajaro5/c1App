#!/usr/bin/env node
/**
 * R-05 (auditoría #232) · Consistencia CU ↔ H entre `docs/backlog-mvp.md` y
 * `docs/casos-de-uso.md`.
 *
 * Solo lee documentación; no toca BD ni código de la app. Uso:
 *   node scripts/check-docs-cu-h.mjs
 *
 * Comprueba:
 * 1. Cada H citado en §4.1 existe en el backlog.
 * 2. Cada H del backlog que declara `- CU:` aparece en §4.1 con su release.
 * 3. Cada H sin CU está en la lista "Historias sin CU" de §4.1.
 * 4. Cada CU citado en el backlog aparece en §4.1 y en el catálogo (§4).
 * 5. Cada CU de §4.1 existe en el catálogo (salvo filas tachadas/obsoletas).
 * 6. La release de §4.1 coincide con la iteración del backlog.
 *
 * Sale con código 1 y lista de errores si algo no cuadra. No es un test de
 * aplicación; el lead decide si lo añade a `package.json` como `docs:check`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

const backlog = read('docs/backlog-mvp.md');
const casos = read('docs/casos-de-uso.md');

const RELEASE_BY_ITER = { 0: 'R0', 1: 'R1', 2: 'R1', 3: 'R2', 4: 'R2', 5: 'R2', 6: 'R3', 7: 'R4', 8: 'R5' };

const errors = [];
const err = (msg) => errors.push(msg);

// --- Backlog: H → { cu: [CU...], release } ---
const backlogH = new Map();
{
  let iter = null;
  const lines = backlog.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const it = lines[i].match(/^### Iteración (\d+) · /);
    if (it) {
      iter = Number(it[1]);
      continue;
    }
    const h = lines[i].match(/^\*\*(H-\d+) · /);
    if (!h || iter === null) continue;
    let cuLine = '';
    for (let j = i + 1; j < Math.min(i + 16, lines.length); j += 1) {
      if (/^\*\*H-\d+/.test(lines[j]) || /^### /.test(lines[j])) break;
      if (/^- CU:/.test(lines[j])) {
        cuLine = lines[j].replace(/^- CU:\s*/, '');
        break;
      }
    }
    const cus = [...cuLine.matchAll(/CU-(\d+[a-z]?)(?:\s*\*[a-z])?/g)].map((m) => `CU-${m[1]}`);
    // H-103 cita "S6" (no CU); H-208/H-210/H-410/H-412/H-614 no tienen CU.
    backlogH.set(h[1], { cus: [...new Set(cus)], release: RELEASE_BY_ITER[iter] });
  }
}

// --- Catálogo (§4): CUs declarados ---
const catalogSection = casos.slice(casos.indexOf('## 4. Catálogo de casos de uso'), casos.indexOf('## 5. Especificaciones'));
const catalogCus = new Set();
for (const line of catalogSection.split('\n')) {
  if (!line.startsWith('| CU-')) continue;
  const first = line.split('|')[1] ?? '';
  for (const m of first.matchAll(/CU-(\d+[a-z]?)/g)) catalogCus.add(`CU-${m[1]}`);
  // "CU-24 / 24a / 24b", "CU-15 / 15b", "CU-02b": expandir sufijos del mismo prefijo.
  const base = first.match(/CU-(\d+)/);
  if (base) {
    for (const m of first.matchAll(/\/\s*(?:CU-)?\s*(\d+[a-z]?)/g)) {
      catalogCus.add(`CU-${base[1]}${m[1].replace(/^\d+/, '')}`);
    }
  }
}

// --- §4.1 tabla ---
const start41 = casos.indexOf('### 4.1 Correspondencia con el backlog');
const end41 = casos.indexOf('## 5.', start41);
if (start41 < 0 || end41 < 0) {
  console.error('No se encuentra §4.1 en docs/casos-de-uso.md');
  process.exit(1);
}
const sec41 = casos.slice(start41, end41);
const rows = [];
for (const line of sec41.split('\n')) {
  if (!line.startsWith('|')) continue;
  const cells = line.split('|').slice(1, -1).map((c) => c.trim());
  if (cells.length < 4 || !/^CU-/.test(cells[0])) continue;
  rows.push({ rawCu: cells[0], cuText: cells[0].replace(/\\/g, ''), hText: cells[1], screen: cells[2], release: cells[3] });
}

const tableHs = new Map(); // H → {cus, releaseText}
const tableCus = new Set();
for (const row of rows) {
  const obsolete = row.rawCu.includes('~~');
  const cus = obsolete ? [] : (row.cuText.match(/CU-\d+[a-z]?/g) ?? []);
  for (const c of cus) tableCus.add(c);
  const hs = row.hText.match(/H-\d+/g) ?? [];
  for (const h of hs) {
    if (!tableHs.has(h)) tableHs.set(h, { cus: [], release: row.release });
    tableHs.get(h).cus.push(...cus);
  }
}

// 1. H de §4.1 existe en backlog.
for (const h of tableHs.keys()) {
  if (!backlogH.has(h)) err(`§4.1 cita ${h}, que no existe en el backlog (H-601/H-607 no deben aparecer)`);
}

// 2/3. Todo H del backlog con CU está en §4.1; sin CU está en "Historias sin CU".
const noCuLine = (casos.match(/\*\*Historias sin CU\*\*[^\n]*\n?/g) ?? []).join('\n');
const tableHText = sec41;
for (const [h, info] of backlogH) {
  if (info.cus.length === 0) {
    if (!tableHText.includes(h)) err(`${h} no tiene CU y no aparece en "Historias sin CU" de §4.1`);
    continue;
  }
  if (!tableHs.has(h)) {
    err(`${h} declara CU (${info.cus.join(', ')}) y no aparece en la tabla §4.1`);
    continue;
  }
  const actual = tableHs.get(h);
  for (const cu of info.cus) {
    if (!actual.cus.includes(cu)) err(`${h}: §4.1 no le asigna ${cu} (backlog: ${info.cus.join(', ')})`);
  }
  if (!actual.release.includes(info.release)) {
    err(`${h}: release de §4.1 ("${actual.release}") no incluye ${info.release} (iteración del backlog)`);
  }
}

// 4. CU del backlog aparece en §4.1.
for (const [h, info] of backlogH) {
  for (const cu of info.cus) {
    if (!tableCus.has(cu)) err(`${cu} (en ${h}) no aparece en §4.1`);
  }
}

// 5. CU de §4.1 existe en el catálogo (ignorando filas obsoletas y CUs R5/R6 sin historia).
const obsoleteCus = new Set(['CU-49', 'CU-50', 'CU-52', 'CU-54', 'CU-55', 'CU-58']);
for (const cu of tableCus) {
  if (obsoleteCus.has(cu)) continue;
  if (!catalogCus.has(cu)) err(`${cu} de §4.1 no está en el catálogo §4`);
}

// 6. CUs del backlog que no están en el catálogo.
for (const info of backlogH.values()) {
  for (const cu of info.cus) {
    if (!catalogCus.has(cu) && !obsoleteCus.has(cu)) err(`${cu} del backlog no está en el catálogo §4`);
  }
}

if (errors.length > 0) {
  console.error(`✗ check-docs-cu-h: ${errors.length} problema(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `✓ check-docs-cu-h: ${backlogH.size} H y ${tableCus.size} CU consistentes ` +
    `(§4.1: ${rows.length} filas; catálogo: ${catalogCus.size} CU; sin CU: ${[...backlogH.values()].filter((i) => i.cus.length === 0).length} H)`
);
