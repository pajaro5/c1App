/**
 * H-238 · Plan de pruebas de CI (estrategia equilibrada, docs/arquitectura.md §10.4).
 *
 * Decide qué jobs debe ejecutar un pull request:
 * - `docs`    : solo `docs/**` o `*.md` → ningún job (además `ci.yml` usa
 *               `paths-ignore` para no llegar a arrancar el workflow).
 * - `content` : solo `content/**` salvo `content/prompts/**` → `content:validate` + `pnpm test`.
 * - `code`    : `pnpm check` + `pnpm test` + e2e `@critical` + e2e de la historia
 *               (specs e2e tocados; si toca helpers, los specs que los importan).
 * - `full`    : suite completa (check + content:validate + test + e2e completo).
 *               Se fuerza con `workflow_dispatch`, `workflow_call` (deploy) o
 *               PR que toque migraciones, auth/identidad/sign-in/session,
 *               componentes compartidos, shell/layout, dependencias o
 *               configuración de pruebas/CI.
 *
 * `content/prompts/**` cuenta como código (nunca como `content`): su PR lleva
 * check + test + content:validate + e2e @critical; no fuerza la suite completa
 * por sí solo.
 *
 * Uso:
 *   node scripts/ci-plan.mjs --event pull_request --base <sha> --head HEAD \
 *     --github-output "$GITHUB_OUTPUT" --github-summary "$GITHUB_STEP_SUMMARY"
 *   node scripts/ci-plan.mjs --files <lista.txt> --root <repo> --json
 *
 * La lógica de clasificación es pura y se prueba con `--files`/`--root` en
 * `tests/unit/ci/ci-plan.test.ts` (sin depender de GitHub).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const PR_EVENT = 'pull_request';
const E2E_DIR = 'tests/e2e';
const E2E_SUFFIX = '.e2e.ts';

/**
 * Disparadores de suite completa en un PR. Cada uno tiene un id estable que se
 * publica en `reasons` y se documenta en docs/runbooks/ci.md.
 */
const FULL_TRIGGERS = [
	{
		id: 'migraciones',
		files: (f) => f.startsWith('drizzle/') || f === 'drizzle.config.ts',
	},
	{
		id: 'auth',
		files: (f) =>
			f.startsWith('src/lib/server/auth/') ||
			f.startsWith('src/lib/server/modules/identity/') ||
			f === 'src/lib/server/ports/identity.ts' ||
			f.startsWith('src/routes/sign-in/') ||
			f.startsWith('src/routes/auth/') ||
			f.startsWith('src/routes/api/auth/') ||
			f === 'src/hooks.server.ts' ||
			f === 'src/hooks.client.ts',
	},
	{
		id: 'session',
		files: (f) =>
			f === 'src/lib/server/offline-session.ts' ||
			f.startsWith('src/routes/api/v1/placement/session/') ||
			f.startsWith('src/routes/api/v1/sync/offline-session/'),
	},
	{
		id: 'componentes_compartidos',
		files: (f) => f.startsWith('src/lib/components/') || f.startsWith('src/lib/shared/'),
	},
	{
		id: 'shell_layout',
		files: (f) =>
			/^src\/routes\/(?:.+\/)?\+layout\./.test(f) ||
			f === 'src/routes/+error.svelte' ||
			/^src\/routes\/\+page\./.test(f) ||
			f === 'src/app.html' ||
			f === 'src/app.css',
	},
	{
		id: 'dependencias',
		files: (f) =>
			f === 'package.json' || f === 'pnpm-lock.yaml' || f === 'pnpm-workspace.yaml',
	},
	{
		id: 'config_pruebas_ci',
		files: (f) =>
			f === 'playwright.config.ts' ||
			f.startsWith('.github/workflows/') ||
			f === 'scripts/ci-plan.mjs' ||
			f === 'scripts/db-test-setup.mjs' ||
			f === 'vite.config.ts',
	},
];

function toPosix(file) {
	return file.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isPromptFile(file) {
	return file === 'content/prompts' || file.startsWith('content/prompts/');
}

/**
 * `docs/**` o markdown, PERO `content/prompts/**` son prompts versionados y
 * cuentan como código aunque sean `.md` (decisión de H-238 y §10.4).
 */
function isDocsFile(file) {
	return !isPromptFile(file) && (file.startsWith('docs/') || /\.md$/i.test(file));
}

function isContentFile(file) {
	return file === 'content' || file.startsWith('content/');
}

function walkFiles(rootAbs, dirAbs, out = []) {
	if (!fs.existsSync(dirAbs)) return out;
	for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
		const abs = path.join(dirAbs, entry.name);
		if (entry.isDirectory()) walkFiles(rootAbs, abs, out);
		else out.push(toPosix(path.relative(rootAbs, abs)));
	}
	return out;
}

/** Resuelve un import relativo de un fichero de `tests/e2e/` dentro de `tests/e2e/`. */
function resolveE2eImport(rootAbs, fromFile, specifier) {
	if (!specifier.startsWith('.')) return null;
	const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
	const noExt = base.endsWith('.js') ? base.slice(0, -3) : base;
	const candidates = [
		base,
		`${noExt}.ts`,
		`${noExt}.js`,
		`${noExt}.mjs`,
		`${noExt}.svelte`,
		`${base}/index.ts`,
		`${base}/index.js`,
	];
	for (const candidate of candidates) {
		if (!candidate.startsWith(`${E2E_DIR}/`)) continue;
		const abs = path.join(rootAbs, candidate);
		if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return candidate;
	}
	return null;
}

/**
 * Grafo de imports de `tests/e2e/`: specs (`*.e2e.ts`) y sus helpers/ficheros
 * de apoyo. Solo se parsean imports relativos que resuelven dentro de
 * `tests/e2e/`; los imports a `src/` o a paquetes no afectan al mapeo de specs
 * (un cambio en `src/lib/shared/**` ya fuerza suite completa).
 */
function buildE2eGraph(rootAbs) {
	const dirAbs = path.join(rootAbs, E2E_DIR);
	const files = walkFiles(rootAbs, dirAbs).filter((f) => !isDocsFile(f));
	const specs = files.filter((f) => f.endsWith(E2E_SUFFIX)).sort();
	const graph = new Map();
	for (const file of files) {
		if (!/\.(?:ts|js|mjs|svelte)$/.test(file)) continue;
		const text = fs.readFileSync(path.join(rootAbs, file), 'utf8');
		const imports = new Set();
		const patterns = [
			/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g,
			/export\s+\*\s+from\s+['"]([^'"]+)['"]/g,
		];
		for (const pattern of patterns) {
			for (const match of text.matchAll(pattern)) {
				const resolved = resolveE2eImport(rootAbs, file, match[1]);
				if (resolved) imports.add(resolved);
			}
		}
		graph.set(file, [...imports]);
	}
	return { specs, graph };
}

function transitiveImports(graph, start) {
	const seen = new Set();
	const stack = [start];
	while (stack.length > 0) {
		const current = stack.pop();
		if (seen.has(current)) continue;
		seen.add(current);
		for (const next of graph.get(current) ?? []) stack.push(next);
	}
	return seen;
}

/**
 * Specs e2e de la historia para un PR de código:
 * - specs `*.e2e.ts` tocados por el PR (si siguen existiendo);
 * - si toca un helper/apoyo de `tests/e2e/`, los specs que lo importan
 *   (transitivamente);
 * - si un apoyo tocado no lo importa ningún spec (o fue borrado), se ejecuta
 *   toda la suite e2e: es la opción conservadora y queda en `reasons`.
 */
function computeE2eStory(root, changedFiles) {
	const rootAbs = path.resolve(root);
	const { specs, graph } = buildE2eGraph(rootAbs);
	const e2eChanged = changedFiles.filter(
		(f) => f.startsWith(`${E2E_DIR}/`) && !isDocsFile(f)
	);
	if (e2eChanged.length === 0) {
		return { specs: [], fallbackAll: false, unmapped: [] };
	}
	const closures = new Map(specs.map((spec) => [spec, transitiveImports(graph, spec)]));
	const story = new Set();
	const unmapped = [];
	for (const file of e2eChanged) {
		if (file.endsWith(E2E_SUFFIX)) {
			// Spec tocado: si sigue existiendo se ejecuta; si se borró no hay nada
			// que lanzar (los @critical del resto se ejecutan igualmente).
			if (fs.existsSync(path.join(rootAbs, file))) story.add(file);
			continue;
		}
		const importers = specs.filter((spec) => closures.get(spec).has(file));
		if (importers.length > 0) {
			for (const spec of importers) story.add(spec);
		} else {
			unmapped.push(file);
		}
	}
	if (unmapped.length > 0) {
		return { specs: specs, fallbackAll: true, unmapped };
	}
	return { specs: [...story].sort(), fallbackAll: false, unmapped: [] };
}

/**
 * Clasifica una lista de ficheros cambiados. Función pura salvo la lectura del
 * grafo e2e cuando el PR es de código (para mapear helpers → specs).
 */
function buildPlan({ event, files, root }) {
	const changed = [...new Set(files.map(toPosix).filter(Boolean))].sort();
	const base = {
		event,
		changed_count: changed.length,
		changed_files: changed,
		triggers: [],
	};
	if (event !== PR_EVENT) {
		return {
			...base,
			mode: 'full',
			full_suite: true,
			run_check: true,
			run_content: true,
			run_test: true,
			run_e2e: true,
			e2e_mode: 'full',
			e2e_critical: false,
			story_specs: [],
			reasons: [`event:${event}`],
		};
	}
	if (changed.length === 0) {
		return {
			...base,
			mode: 'docs',
			full_suite: false,
			run_check: false,
			run_content: false,
			run_test: false,
			run_e2e: false,
			e2e_mode: 'none',
			e2e_critical: false,
			story_specs: [],
			reasons: ['sin_archivos'],
		};
	}
	if (changed.every(isDocsFile)) {
		return {
			...base,
			mode: 'docs',
			full_suite: false,
			run_check: false,
			run_content: false,
			run_test: false,
			run_e2e: false,
			e2e_mode: 'none',
			e2e_critical: false,
			story_specs: [],
			reasons: ['docs_only'],
		};
	}
	const nonDocs = changed.filter((f) => !isDocsFile(f));
	const triggers = FULL_TRIGGERS.map((trigger) => ({
		id: trigger.id,
		files: changed.filter((f) => trigger.files(f)),
	})).filter((trigger) => trigger.files.length > 0);
	if (triggers.length > 0) {
		return {
			...base,
			mode: 'full',
			full_suite: true,
			run_check: true,
			run_content: true,
			run_test: true,
			run_e2e: true,
			e2e_mode: 'full',
			e2e_critical: false,
			story_specs: [],
			reasons: triggers.map((trigger) => `full:${trigger.id}`),
			triggers,
		};
	}
	const contentOnly =
		nonDocs.every(isContentFile) && nonDocs.every((f) => !isPromptFile(f));
	if (contentOnly) {
		return {
			...base,
			mode: 'content',
			full_suite: false,
			run_check: false,
			run_content: true,
			run_test: true,
			run_e2e: false,
			e2e_mode: 'none',
			e2e_critical: false,
			story_specs: [],
			reasons: ['content_only'],
		};
	}
	// Código: `content/prompts/**` y cualquier otro fichero no-docs que no sea
	// content-only llegan aquí (sean código de app, tests, scripts o prompts).
	const contentTouched = nonDocs.some(isContentFile);
	const promptsTouched = nonDocs.some(isPromptFile);
	const story = computeE2eStory(root, changed);
	const reasons = ['code'];
	if (contentTouched) reasons.push('content');
	if (promptsTouched) reasons.push('content_prompts_como_codigo');
	if (story.fallbackAll) reasons.push('e2e_helper_sin_importadores');
	if (story.specs.length > 0) reasons.push(`e2e_story:${story.specs.length}`);
	return {
		...base,
		mode: 'code',
		full_suite: false,
		run_check: true,
		run_content: contentTouched,
		run_test: true,
		run_e2e: true,
		e2e_mode: 'partial',
		e2e_critical: true,
		story_specs: story.specs,
		story_fallback_all: story.fallbackAll,
		story_unmapped: story.unmapped,
		reasons,
	};
}

function planForJson(plan) {
	return {
		event: plan.event,
		mode: plan.mode,
		full_suite: plan.full_suite,
		run_check: plan.run_check,
		run_content: plan.run_content,
		run_test: plan.run_test,
		run_e2e: plan.run_e2e,
		e2e_mode: plan.e2e_mode,
		e2e_critical: plan.e2e_critical,
		e2e_story_specs: plan.story_specs.join(' '),
		changed_count: plan.changed_count,
		reasons: plan.reasons,
		triggers: plan.triggers,
		changed_files: plan.changed_files,
	};
}

function githubOutputs(plan) {
	return {
		mode: plan.mode,
		full_suite: String(plan.full_suite),
		run_check: String(plan.run_check),
		run_content: String(plan.run_content),
		run_test: String(plan.run_test),
		run_e2e: String(plan.run_e2e),
		e2e_mode: plan.e2e_mode,
		e2e_critical: String(plan.e2e_critical),
		e2e_story_specs: plan.story_specs.join(' '),
		changed_count: String(plan.changed_count),
		reasons: plan.reasons.join(','),
	};
}

function summaryMarkdown(plan) {
	const lines = [];
	lines.push('### Plan de pruebas (H-238)');
	lines.push('');
	lines.push(`- **Evento:** \`${plan.event}\``);
	lines.push(`- **Modo:** \`${plan.mode}\``);
	lines.push(`- **Archivos cambiados:** ${plan.changed_count}`);
	lines.push(
		`- **Jobs:** check=\`${plan.run_check}\` · content:validate=\`${plan.run_content}\` · tests=\`${plan.run_test}\` · e2e=\`${plan.e2e_mode}\``
	);
	if (plan.reasons.length > 0) lines.push(`- **Motivos:** ${plan.reasons.join(', ')}`);
	if (plan.triggers.length > 0) {
		for (const trigger of plan.triggers) {
			lines.push(
				`  - suite completa por \`${trigger.id}\`: ${trigger.files.map((f) => `\`${f}\``).join(', ')}`
			);
		}
	}
	if (plan.e2e_critical) lines.push('- **e2e @critical:** sí');
	if (plan.story_specs.length > 0) {
		lines.push(`- **e2e de la historia (${plan.story_specs.length}):**`);
		for (const spec of plan.story_specs) lines.push(`  - \`${spec}\``);
	}
	if (plan.story_fallback_all) {
		lines.push('- **Aviso:** un apoyo de e2e sin importadores ejecuta toda la suite e2e.');
	}
	lines.push('');
	return `${lines.join('\n')}\n`;
}

function readChangedFiles(opts) {
	if (opts.files) {
		return fs
			.readFileSync(opts.files, 'utf8')
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
	}
	if (opts.event !== PR_EVENT) return [];
	const base = opts.base || 'origin/main';
	const output = execFileSync('git', ['diff', '--name-only', `${base}...${opts.head}`], {
		cwd: path.resolve(opts.root),
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	return output
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
}

function parseArgs(argv) {
	const opts = {
		event: PR_EVENT,
		base: '',
		head: 'HEAD',
		files: '',
		root: process.cwd(),
		githubOutput: '',
		githubSummary: '',
		json: false,
		help: false,
	};
	const value = (flag, index) => {
		if (index + 1 >= argv.length) throw new Error(`falta valor para ${flag}`);
		return argv[index + 1];
	};
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		switch (arg) {
			case '--event':
				opts.event = value(arg, i);
				i += 1;
				break;
			case '--base':
				opts.base = value(arg, i);
				i += 1;
				break;
			case '--head':
				opts.head = value(arg, i);
				i += 1;
				break;
			case '--files':
				opts.files = value(arg, i);
				i += 1;
				break;
			case '--root':
				opts.root = value(arg, i);
				i += 1;
				break;
			case '--github-output':
				opts.githubOutput = value(arg, i);
				i += 1;
				break;
			case '--github-summary':
				opts.githubSummary = value(arg, i);
				i += 1;
				break;
			case '--json':
				opts.json = true;
				break;
			case '--help':
			case '-h':
				opts.help = true;
				break;
			default:
				throw new Error(`opción desconocida: ${arg}`);
		}
	}
	return opts;
}

function helpText() {
	return [
		'Uso: node scripts/ci-plan.mjs [opciones]',
		'  --event <evento>           pull_request (por defecto), workflow_dispatch o workflow_call',
		'  --base <sha|ref>           base del diff (por defecto origin/main; solo PR)',
		'  --head <ref>               head del diff (por defecto HEAD; solo PR)',
		'  --files <fichero>          lista de ficheros cambiados (uno por línea; evita git; para tests)',
		'  --root <dir>               raíz del repo (por defecto cwd)',
		'  --github-output <fichero>  escribe mode/run_*/e2e_story_specs/... en $GITHUB_OUTPUT',
		'  --github-summary <fichero> añade un resumen Markdown a $GITHUB_STEP_SUMMARY',
		'  --json                     salida JSON (para tests)',
		'  -h, --help                 esta ayuda',
	].join('\n');
}

function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help) {
		console.log(helpText());
		return;
	}
	const files = readChangedFiles(opts);
	const plan = buildPlan({ event: opts.event, files, root: opts.root });
	if (opts.githubOutput) {
		const lines = Object.entries(githubOutputs(plan)).map(([key, val]) => `${key}=${val}`);
		fs.appendFileSync(opts.githubOutput, `${lines.join('\n')}\n`);
	}
	if (opts.githubSummary) {
		fs.appendFileSync(opts.githubSummary, summaryMarkdown(plan));
	}
	if (opts.json) {
		console.log(JSON.stringify(planForJson(plan), null, 2));
		return;
	}
	const outputs = githubOutputs(plan);
	console.log(
		`[ci-plan] evento=${plan.event} modo=${plan.mode} archivos=${outputs.changed_count} ` +
			`check=${outputs.run_check} content:validate=${outputs.run_content} tests=${outputs.run_test} ` +
			`e2e=${plan.e2e_mode} critical=${outputs.e2e_critical}`
	);
	if (plan.reasons.length > 0) console.log(`[ci-plan] motivos: ${plan.reasons.join(', ')}`);
	if (plan.story_specs.length > 0) {
		console.log(`[ci-plan] e2e de la historia: ${plan.story_specs.join(' ')}`);
	}
}

try {
	main();
} catch (error) {
	console.error(`ci-plan: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
