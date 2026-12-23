#!/usr/bin/env node
/**
 * H-002 · Test de arquitectura.
 *
 * Uso:
 *   node scripts/check-architecture.mjs [--root <dir>] [--config <archivo>] [src ...]
 *
 * Ejecuta dos comprobaciones y devuelve código de salida 1 si alguna falla,
 * imprimiendo el archivo y la regla rota:
 *
 * 1. dependency-cruiser con `.dependency-cruiser.cjs` (reglas de capas y de
 *    imports entre módulos). Las reglas viven en ese archivo.
 * 2. Escaneo propio de tablas: `schema.ts` es privado de su módulo y un
 *    módulo no consulta las tablas de otro ni siquiera con SQL crudo
 *    (`sql\`...\``, `sql.raw(...)`, `db.execute('...')`).
 *
 * `--root` permite ejecutar el mismo verificador sobre un árbol de fixtures
 * (lo usan `tests/architecture/*.test.ts`). No añade dependencias: usa
 * dependency-cruiser y TypeScript, que ya están en devDependencies.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MODULES_PREFIX = 'src/lib/server/modules';
const MODULE_FILE_RE = /^src\/lib\/server\/modules\/([^/]+)\//;
const CODE_EXTENSIONS = new Set(['.ts', '.js', '.mts', '.mjs', '.cts', '.cjs', '.svelte']);
const SQL_KEYWORDS = /\b(?:select|insert|update|delete|with|truncate|alter|create|drop|merge)\b/i;
const TABLE_POSITION_RE =
  /\b(?:from|join|into|update|table|references|truncate(?:\s+table)?)\s+(?:only\s+|if\s+not\s+exists\s+)?([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)?)/gi;
const QUALIFIED_REF_RE = /\b([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\b/g;

const RULE_TEXT = {
  'h002-schema-ownership':
    'cada módulo declara solo su propio schema; un schema pertenece a un único módulo.',
  'h002-no-cross-module-table':
    'un módulo no consulta las tablas de otro; usa su API de application o un evento del outbox.',
};

function parseArgs(argv) {
  const args = { root: process.cwd(), config: null, targets: [], help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') {
      const value = argv[i + 1];
      if (!value) throw new Error('Falta el valor de --root.');
      args.root = path.resolve(value);
      i += 1;
    } else if (arg === '--config') {
      const value = argv[i + 1];
      if (!value) throw new Error('Falta el valor de --config.');
      args.config = path.resolve(value);
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Opción desconocida: ${arg}`);
    } else {
      args.targets.push(arg);
    }
  }
  if (!args.config) args.config = path.join(args.root, '.dependency-cruiser.cjs');
  if (args.targets.length === 0) args.targets.push('src');
  return args;
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

/**
 * @param {string} dir
 * @param {(file: string) => boolean} [filter]
 * @returns {string[]}
 */
function walkFiles(dir, filter = () => true) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, filter));
    else if (entry.isFile() && filter(full)) out.push(full);
  }
  return out;
}

function lineAt(text, offset) {
  let line = 1;
  const end = Math.min(Math.max(offset, 0), text.length);
  for (let i = 0; i < end; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

function resolveDependencyCruiserBin() {
  let mainPath;
  try {
    // dependency-cruiser es solo ESM ("exports" sin condición "require"):
    // import.meta.resolve lo resuelve con las condiciones de import.
    const resolved = import.meta.resolve('dependency-cruiser');
    mainPath = resolved.startsWith('file:') ? fileURLToPath(resolved) : resolved;
  } catch {
    throw new Error(
      'No se encuentra dependency-cruiser. Ejecuta `pnpm install` (es devDependency; ver package.json).',
    );
  }
  const packageDir = path.resolve(path.dirname(mainPath), '..', '..');
  const bin = path.join(packageDir, 'bin', 'dependency-cruiser.mjs');
  if (!fs.existsSync(bin)) {
    throw new Error(`No se encuentra el binario de dependency-cruiser en ${bin}.`);
  }
  return bin;
}

/**
 * Ejecuta dependency-cruiser y devuelve sus infracciones de severidad error.
 * El reporter JSON sale con código 0 aunque haya infracciones: el exit code
 * lo decide este script a partir de `summary.violations`.
 */
/**
 * `pnpm arch` puede ejecutarse suelto, antes del primer `svelte-kit sync`.
 * Si el tsconfig raíz extiende `.svelte-kit/tsconfig.json` y aún no existe,
 * lo generamos (es el mismo paso que hace `pnpm check` antes de svelte-check).
 */
function ensureSvelteKitTsconfig(root) {
  const rootTsconfig = path.join(root, 'tsconfig.json');
  const generated = path.join(root, '.svelte-kit', 'tsconfig.json');
  if (!fs.existsSync(rootTsconfig) || fs.existsSync(generated)) return;
  const raw = fs.readFileSync(rootTsconfig, 'utf8');
  if (!raw.includes('.svelte-kit/tsconfig.json')) return;
  const svelteKitBin = path.join(root, 'node_modules', '@sveltejs', 'kit', 'svelte-kit.js');
  if (!fs.existsSync(svelteKitBin)) return;
  const result = spawnSync(process.execPath, [svelteKitBin, 'sync'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    console.error(
      `Aviso: no se pudo ejecutar \`svelte-kit sync\` para generar .svelte-kit/tsconfig.json.\n${result.stderr ?? ''}`,
    );
  }
}

function runDependencyCruiser(root, configPath, targets) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`No existe la configuración de arquitectura: ${configPath}`);
  }
  const bin = resolveDependencyCruiserBin();
  const result = spawnSync(
    process.execPath,
    [bin, '--config', configPath, '--output-type', 'json', '--no-progress', ...targets],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    },
  );
  const output = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.error) {
    throw new Error(`No se pudo ejecutar dependency-cruiser: ${result.error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error(
      `dependency-cruiser no devolvió JSON válido (código ${result.status}).\n${stderr || output}`,
    );
  }
  // Si `$lib` no resuelve (p. ej. un tsconfig sin baseUrl/paths), las reglas
  // que comparan rutas resueltas darían un falso verde. Mejor fallar claro.
  const unresolvedLib = [];
  for (const module of parsed.modules ?? []) {
    for (const dependency of module.dependencies ?? []) {
      const specifier = dependency.module ?? '';
      if (specifier !== '$lib' && !specifier.startsWith('$lib/')) continue;
      const resolved = dependency.resolved ?? '';
      if (!resolved || resolved === specifier || resolved.startsWith('$lib')) {
        unresolvedLib.push(`${module.source} -> ${specifier}`);
      }
    }
  }
  if (unresolvedLib.length > 0) {
    throw new Error(
      `dependency-cruiser no pudo resolver ${unresolvedLib.length} import(s) con $lib; las reglas de arquitectura no serían fiables:\n  ${unresolvedLib
        .slice(0, 5)
        .join('\n  ')}\nRevisa \`tests/architecture/tsconfig.arch.json\` (baseUrl + paths de $lib).`,
    );
  }
  const summary = parsed.summary ?? {};
  const usedRules = summary.ruleSetUsed?.forbidden ?? [];
  const comments = new Map(usedRules.map((rule) => [rule.name, rule.comment ?? '']));
  const violations = (summary.violations ?? [])
    .filter((violation) => (violation.rule?.severity ?? 'error') === 'error')
    .map((violation) => ({
      rule: violation.rule?.name ?? 'regla-desconocida',
      file: violation.from,
      to: violation.to,
      target: violation.unresolvedTo ?? violation.to,
      comment: comments.get(violation.rule?.name) ?? '',
    }));
  const typeScript = (parsed.environment?.transpilersFound ?? []).find(
    (transpiler) => transpiler.name === 'typescript',
  );
  const totalCruised = summary.totalCruised ?? 0;
  if (totalCruised > 0 && typeScript && typeScript.available === false) {
    throw new Error(
      'dependency-cruiser no pudo analizar TypeScript (instala `typescript` y ejecuta `pnpm install`).',
    );
  }
  if (totalCruised === 0) {
    throw new Error(
      `dependency-cruiser no analizó ningún archivo (targets: ${targets.join(', ')}; root: ${root}).`,
    );
  }
  return { violations, totalCruised };
}

function isSchemaFile(relativePath) {
  const base = path.posix.basename(relativePath);
  return /^schema(?:\.[cm]?[jt]s|\.sql)?$/i.test(base) || /\/schema\//.test(relativePath);
}

/**
 * Declaraciones de tablas y schemas en un archivo de schema Drizzle.
 * @returns {{ schemas: string[], tables: Array<{ schema: string, table: string }> }}
 */
function parseTsSchema(text) {
  const schemas = [];
  const tables = [];
  const schemaVars = new Map();
  const pgSchemaRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*pgSchema\(\s*['"]([A-Za-z_]\w*)['"]\s*\)/g;
  for (const match of text.matchAll(pgSchemaRe)) {
    schemaVars.set(match[1], match[2]);
  }
  for (const match of text.matchAll(/pgSchema\(\s*['"]([A-Za-z_]\w*)['"]\s*\)/g)) {
    schemas.push(match[1]);
  }
  for (const match of text.matchAll(/pgSchema\(\s*['"]([A-Za-z_]\w*)['"]\s*\)\s*\.table\(\s*['"]([A-Za-z_]\w*)['"]/g)) {
    tables.push({ schema: match[1], table: match[2] });
  }
  for (const [varName, schema] of schemaVars) {
    const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\s*\\.table\\(\\s*['"]([A-Za-z_]\\w*)['"]`, 'g');
    for (const match of text.matchAll(re)) tables.push({ schema, table: match[1] });
  }
  // `identitySchema.table(...)` importado de otro archivo: el nombre del schema
  // suele ser el prefijo del identificador.
  for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*)[Ss]chema\s*\.table\(\s*['"]([A-Za-z_]\w*)['"]/g)) {
    const schema = match[1];
    if (![...schemaVars.values()].includes(schema)) tables.push({ schema, table: match[2] });
  }
  const pgTableRe = /\bpgTable\(\s*['"](?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)['"]/g;
  for (const match of text.matchAll(pgTableRe)) {
    tables.push({ schema: match[1] ?? 'public', table: match[2] });
  }
  return { schemas, tables };
}

/**
 * Tablas y schemas declarados en migraciones SQL.
 * @returns {{ schemas: string[], tables: Array<{ schema: string, table: string }> }}
 */
function parseSqlSchema(text) {
  const schemas = [];
  const tables = [];
  const normalized = text.replace(/"/g, '');
  for (const match of normalized.matchAll(/\bcreate\s+schema\s+(?:if\s+not\s+exists\s+)?([A-Za-z_]\w*)/gi)) {
    schemas.push(match[1]);
  }
  for (const match of normalized.matchAll(
    /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:only\s+)?(?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)/gi,
  )) {
    tables.push({ schema: match[1] ?? 'public', table: match[2] });
  }
  for (const match of normalized.matchAll(/\balter\s+table\s+(?:only\s+)?(?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)/gi)) {
    if (match[1]) tables.push({ schema: match[1], table: match[2] });
  }
  return { schemas, tables };
}

/**
 * Reúne la propiedad de tablas y schemas: schemas de módulos y migraciones,
 * y tablas declaradas en `schema.ts` o creadas en `drizzle/**\/*.sql`.
 */
function collectOwnership(root) {
  const modulesDir = path.join(root, MODULES_PREFIX);
  const moduleDirs = new Set(
    fs.existsSync(modulesDir)
      ? fs
          .readdirSync(modulesDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      : [],
  );

  /** @type {Map<string, Set<string>>} */
  const schemaDeclarations = new Map();
  /** @type {Map<string, Set<string>>} */
  const tableOwners = new Map();
  /** @type {Map<string, Set<string>>} */
  const tablesBySchema = new Map();

  const addSchemaDeclaration = (schema, moduleName) => {
    if (schema === 'public') return;
    if (!schemaDeclarations.has(schema)) schemaDeclarations.set(schema, new Set());
    schemaDeclarations.get(schema).add(moduleName);
  };
  const addTable = (schema, table, moduleName) => {
    if (!tablesBySchema.has(schema)) tablesBySchema.set(schema, new Set());
    tablesBySchema.get(schema).add(table);
    if (schema === 'public') return;
    if (!tableOwners.has(table)) tableOwners.set(table, new Set());
    tableOwners.get(table).add(moduleName);
  };

  // 1) Archivos schema.ts de cada módulo.
  for (const moduleName of moduleDirs) {
    const moduleRoot = path.join(modulesDir, moduleName);
    for (const file of walkFiles(moduleRoot, (f) => CODE_EXTENSIONS.has(path.extname(f)))) {
      const relative = toPosix(path.relative(root, file));
      if (!isSchemaFile(relative)) continue;
      const parsed = parseTsSchema(fs.readFileSync(file, 'utf8'));
      for (const schema of parsed.schemas) addSchemaDeclaration(schema, moduleName);
      for (const { schema, table } of parsed.tables) addTable(schema, table, moduleName);
    }
  }

  // 2) Migraciones SQL (drizzle/ y drizzle/custom/).
  const migrationsDir = path.join(root, 'drizzle');
  for (const file of walkFiles(migrationsDir, (f) => f.toLowerCase().endsWith('.sql'))) {
    const parsed = parseSqlSchema(fs.readFileSync(file, 'utf8'));
    for (const schema of parsed.schemas) {
      if (moduleDirs.has(schema)) addSchemaDeclaration(schema, schema);
    }
    for (const { schema, table } of parsed.tables) {
      if (schema === 'public') addTable(schema, table, null);
      else if (moduleDirs.has(schema)) addTable(schema, table, schema);
    }
  }

  // 3) Propietario efectivo de cada schema.
  /** @type {Map<string, string>} */
  const schemaOwners = new Map();
  for (const moduleName of moduleDirs) schemaOwners.set(moduleName, moduleName);
  for (const [schema, declarers] of schemaDeclarations) {
    if (schemaOwners.has(schema)) continue;
    if (declarers.size === 1) schemaOwners.set(schema, [...declarers][0]);
  }

  // 4) Infracciones de propiedad de schemas.
  const ownershipViolations = [];
  for (const [schema, declarers] of schemaDeclarations) {
    if (declarers.size > 1) {
      const sorted = [...declarers].sort();
      for (const moduleName of sorted) {
        if (moduleName === schema && moduleDirs.has(schema)) continue;
        if (!moduleDirs.has(schema) && moduleName === sorted[0]) continue;
        ownershipViolations.push({
          rule: 'h002-schema-ownership',
          moduleName,
          schema,
          declarers: sorted,
          detail: `el schema '${schema}' lo declaran varios módulos (${sorted.join(', ')}); cada schema pertenece a un único módulo.`,
        });
      }
    } else if (moduleDirs.has(schema)) {
      const [declarer] = declarers;
      if (declarer !== schema) {
        ownershipViolations.push({
          rule: 'h002-schema-ownership',
          moduleName: declarer,
          schema,
          declarers: [declarer],
          detail: `el módulo '${declarer}' declara el schema '${schema}', que pertenece al módulo '${schema}'.`,
        });
      }
    }
  }

  return { moduleDirs, schemaOwners, tableOwners, tablesBySchema, ownershipViolations };
}

/**
 * Extrae los textos SQL de un archivo TS/JS/Svelte usando el AST de TypeScript.
 * Reconoce `sql\`...\``, `sql.raw(\`...\`)`, `sql.raw('...')` y los strings de
 * `db.execute('...')` / `pool.query('...')` que parecen SQL.
 * @returns {Array<{ text: string, offset: number }>}
 */
function extractSqlSnippets(ts, text, isSvelte) {
  const blocks = [];
  if (isSvelte) {
    const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    for (const match of text.matchAll(scriptRe)) {
      const start = match.index + match[0].indexOf('>') + 1;
      blocks.push({ text: match[1], start });
    }
  } else {
    blocks.push({ text, start: 0 });
  }
  const snippets = [];
  for (const block of blocks) {
    const sourceFile = ts.createSourceFile(
      'archivo.ts',
      block.text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const push = (sqlText, localOffset) => {
      if (!sqlText.trim()) return;
      snippets.push({ text: sqlText, offset: block.start + localOffset });
    };
    const visit = (node) => {
      if (ts.isTaggedTemplateExpression(node)) {
        const tag = node.tag;
        const isSqlIdentifier = ts.isIdentifier(tag) && tag.text === 'sql';
        const isSqlMember =
          ts.isPropertyAccessExpression(tag) &&
          ts.isIdentifier(tag.expression) &&
          tag.expression.text === 'sql';
        if (isSqlIdentifier || isSqlMember) {
          const templateText = node.template.getText(sourceFile);
          if (templateText.startsWith('`') && templateText.endsWith('`')) {
            push(templateText.slice(1, -1), node.template.getStart(sourceFile) + 1);
          }
        }
      } else if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (ts.isPropertyAccessExpression(callee) && node.arguments.length > 0) {
          const method = callee.name.text;
          const receiver = callee.expression;
          const isSqlRaw =
            ts.isIdentifier(receiver) && receiver.text === 'sql' && method === 'raw';
          const isExecute =
            (method === 'execute' || method === 'query') &&
            (ts.isIdentifier(receiver) || ts.isPropertyAccessExpression(receiver));
          if (isSqlRaw || isExecute) {
            const arg = node.arguments[0];
            if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
              const value = arg.getText(sourceFile);
              let inner = value;
              if (
                (value.startsWith("'") && value.endsWith("'")) ||
                (value.startsWith('"') && value.endsWith('"')) ||
                (value.startsWith('`') && value.endsWith('`'))
              ) {
                inner = value.slice(1, -1);
              }
              if (isSqlRaw || SQL_KEYWORDS.test(inner)) {
                push(inner, arg.getStart(sourceFile) + 1);
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return snippets;
}

/**
 * Busca referencias a tablas de otros módulos en un texto SQL.
 * @returns {Array<{ tableRef: string, owners: string[], index: number }>}
 */
function findCrossModuleTables(sqlText, currentModule, ownership, moduleDirs) {
  const normalized = sqlText.replace(/"/g, '');
  const found = new Map();
  const ownerOfSchema = (schema) => {
    if (ownership.schemaOwners.has(schema)) return ownership.schemaOwners.get(schema);
    return moduleDirs.has(schema) ? schema : null;
  };
  const consider = (token, index) => {
    const parts = token.split('.').map((part) => part.trim()).filter(Boolean);
    if (parts.length === 2) {
      const [schema, table] = parts;
      const owner = ownerOfSchema(schema);
      if (!owner || owner === currentModule) return;
      found.set(`${schema}.${table}`, {
        tableRef: `${schema}.${table}`,
        owners: [owner],
        index,
      });
      return;
    }
    if (parts.length !== 1) return;
    const [table] = parts;
    const owners = ownership.tableOwners.get(table);
    if (!owners || owners.size === 0) return;
    const others = [...owners].filter((owner) => owner !== currentModule).sort();
    if (others.length === 0) return;
    found.set(table, { tableRef: table, owners: [...owners].sort(), index });
  };
  for (const match of normalized.matchAll(TABLE_POSITION_RE)) {
    consider(match[1], match.index ?? 0);
  }
  for (const match of normalized.matchAll(QUALIFIED_REF_RE)) {
    const schema = match[1];
    const table = match[2];
    const known = ownership.tablesBySchema.get(schema);
    if (!known || !known.has(table)) continue;
    consider(`${schema}.${table}`, match.index ?? 0);
  }
  return [...found.values()];
}

function scanModuleTables(root, ownership) {
  const violations = [];
  const modulesDir = path.join(root, MODULES_PREFIX);
  for (const moduleName of [...ownership.moduleDirs].sort()) {
    const moduleRoot = path.join(modulesDir, moduleName);
    for (const file of walkFiles(moduleRoot, (f) => CODE_EXTENSIONS.has(path.extname(f)))) {
      const relative = toPosix(path.relative(root, file));
      const text = fs.readFileSync(file, 'utf8');
      const isSvelte = file.endsWith('.svelte');
      let snippets;
      try {
        snippets = extractSqlSnippets(ts, text, isSvelte);
      } catch (error) {
        throw new Error(`No se pudo analizar ${relative}: ${error.message}`);
      }
      const seen = new Set();
      for (const snippet of snippets) {
        for (const hit of findCrossModuleTables(
          snippet.text,
          moduleName,
          ownership,
          ownership.moduleDirs,
        )) {
          const line = lineAt(text, snippet.offset + hit.index);
          const key = `${line}:${hit.tableRef}`;
          if (seen.has(key)) continue;
          seen.add(key);
          violations.push({
            rule: 'h002-no-cross-module-table',
            file: `${relative}:${line}`,
            detail: `consulta la tabla '${hit.tableRef}' (dueña: ${hit.owners.join(', ')}); un módulo no consulta tablas de otro.`,
          });
        }
      }
    }
  }
  return violations;
}

let ts;
try {
  const mod = await import('typescript');
  ts = mod.default ?? mod;
} catch {
  throw new Error(
    'No se encuentra TypeScript. Ejecuta `pnpm install` (es devDependency; lo necesita el escaneo de SQL).',
  );
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Uso: node scripts/check-architecture.mjs [--root <dir>] [--config <archivo>] [src ...]');
    return 0;
  }
  const { root, config, targets } = args;
  if (!fs.existsSync(path.join(root, 'src'))) {
    console.error(`No existe ${path.join(root, 'src')}. Ejecuta el comando desde la raíz del repositorio.`);
    return 2;
  }
  ensureSvelteKitTsconfig(root);
  const dependencyResult = runDependencyCruiser(root, config, targets);
  const ownership = collectOwnership(root);
  const ownershipViolations = ownership.ownershipViolations.map((violation) => {
    const file = path.posix.join(MODULES_PREFIX, violation.moduleName, 'infrastructure', 'schema.ts');
    return {
      rule: violation.rule,
      file,
      detail: violation.detail,
    };
  });
  const tableViolations = scanModuleTables(root, ownership);
  const customViolations = [...ownershipViolations, ...tableViolations];

  if (dependencyResult.violations.length === 0 && customViolations.length === 0) {
    console.log(
      `OK · Arquitectura H-002: ${dependencyResult.totalCruised} archivos analizados, 0 infracciones.`,
    );
    return 0;
  }

  const lines = [];
  lines.push('H-002 · Test de arquitectura: infracciones encontradas');
  lines.push('');
  for (const violation of dependencyResult.violations) {
    lines.push(`  [${violation.rule}] ${violation.file}`);
    lines.push(`      importa ${violation.target}`);
    if (violation.comment) lines.push(`      Regla: ${violation.comment}`);
    lines.push('');
  }
  for (const violation of customViolations) {
    lines.push(`  [${violation.rule}] ${violation.file}`);
    lines.push(`      ${violation.detail}`);
    lines.push(`      Regla: ${RULE_TEXT[violation.rule] ?? ''}`);
    lines.push('');
  }
  const total = dependencyResult.violations.length + customViolations.length;
  lines.push(`x ${total} infracción(es) de arquitectura (H-002).`);
  lines.push('Revisa CLAUDE.md (Estructura y reglas de dependencias) y docs/arquitectura.md §8.');
  console.error(lines.join('\n'));
  return 1;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`H-002 · Error ejecutando el test de arquitectura:\n${error?.message ?? error}`);
  process.exitCode = 2;
}
