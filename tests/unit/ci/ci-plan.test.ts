import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * H-238 · Plan de pruebas de CI: casos de la clasificación de PR sin GitHub.
 *
 * Se ejecuta el CLI real `scripts/ci-plan.mjs` con `--files`/`--root` para
 * probar la misma lógica que usará `.github/workflows/ci.yml`:
 * docs-only (0 jobs), content-only (content:validate + test), código
 * (check + test + e2e @critical + e2e de la historia) y suite completa
 * (dispatch/deploy o PR de riesgo). Los fixtures de `tests/e2e` son mínimos y
 * no contienen ítems ni claves reales.
 */

interface Plan {
	event: string;
	mode: 'docs' | 'content' | 'code' | 'full';
	full_suite: boolean;
	run_check: boolean;
	run_content: boolean;
	run_test: boolean;
	run_e2e: boolean;
	e2e_mode: 'none' | 'partial' | 'full';
	e2e_critical: boolean;
	e2e_story_specs: string;
	changed_count: number;
	reasons: string[];
}

const SCRIPT = fileURLToPath(new URL('../../../scripts/ci-plan.mjs', import.meta.url));
const tempDirs: string[] = [];

function tempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-ci-plan-'));
	tempDirs.push(dir);
	return dir;
}

function writeFixture(root: string, files: Record<string, string>): void {
	for (const [relative, content] of Object.entries(files)) {
		const abs = path.join(root, relative);
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, content, 'utf8');
	}
}

function runPlan(
	files: string[],
	options: { root?: string; event?: string } = {},
): Plan {
	const root = options.root ?? tempDir();
	const list = path.join(root, '.changed-files.txt');
	fs.writeFileSync(list, files.join('\n'), 'utf8');
	const stdout = execFileSync(
		process.execPath,
		[
			SCRIPT,
			'--root',
			root,
			'--files',
			list,
			'--event',
			options.event ?? 'pull_request',
			'--json',
		],
		{ encoding: 'utf8' },
	);
	return JSON.parse(stdout) as Plan;
}

function specsOf(plan: Plan): string[] {
	return plan.e2e_story_specs ? plan.e2e_story_specs.split(' ') : [];
}

/** Fixture con cadena de helpers y specs; `tests/e2e/helpers/orphan.ts` no lo importa nadie. */
function e2eFixture(): string {
	const root = tempDir();
	writeFixture(root, {
		'tests/e2e/a.e2e.ts': "import { shared } from './helpers/shared';\nvoid shared;\n",
		'tests/e2e/b.e2e.ts': "import './helpers/other';\n",
		'tests/e2e/c.e2e.ts': "import { esm } from './helpers/esm.js';\nvoid esm;\n",
		'tests/e2e/helpers/shared.ts':
			"import { deep } from './deep';\nexport const shared = deep;\n",
		'tests/e2e/helpers/deep.ts': 'export const deep = 1;\n',
		'tests/e2e/helpers/other.ts': 'export const other = 1;\n',
		'tests/e2e/helpers/esm.ts': 'export const esm = 1;\n',
		'tests/e2e/helpers/orphan.ts': 'export const orphan = 1;\n',
	});
	return root;
}

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('H-238 · plan de pruebas de CI', () => {
	it('PR solo de docs o *.md: ningún job (modo docs)', () => {
		for (const files of [
			['docs/arquitectura.md', 'docs/mockups/pantalla.png'],
			['README.md'],
			['tests/e2e/README.md', 'docs/runbooks/ci.md'],
		]) {
			const plan = runPlan(files);
			expect(plan.mode, files.join(',')).toBe('docs');
			expect(plan.run_check).toBe(false);
			expect(plan.run_content).toBe(false);
			expect(plan.run_test).toBe(false);
			expect(plan.run_e2e).toBe(false);
			expect(plan.e2e_mode).toBe('none');
			expect(plan.full_suite).toBe(false);
			expect(plan.reasons).toContain('docs_only');
		}
	});

	it('PR solo content/ (salvo prompts): content:validate + tests, sin check ni e2e', () => {
		for (const files of [
			['content/items/a.yaml'],
			['content/items/a.yaml', 'content/grammar/b.md', 'docs/nota.md'],
		]) {
			const plan = runPlan(files);
			expect(plan.mode, files.join(',')).toBe('content');
			expect(plan.run_check).toBe(false);
			expect(plan.run_content).toBe(true);
			expect(plan.run_test).toBe(true);
			expect(plan.run_e2e).toBe(false);
			expect(plan.e2e_mode).toBe('none');
			expect(plan.full_suite).toBe(false);
			expect(plan.reasons).toContain('content_only');
		}
	});

	it('content/prompts cuenta como código, nunca como content-only', () => {
		for (const files of [
			['content/prompts/feedback.md'],
			['content/prompts/feedback.md', 'content/items/a.yaml', 'docs/nota.md'],
		]) {
			const plan = runPlan(files);
			expect(plan.mode, files.join(',')).toBe('code');
			expect(plan.run_check).toBe(true);
			expect(plan.run_test).toBe(true);
			expect(plan.run_content).toBe(true);
			expect(plan.run_e2e).toBe(true);
			expect(plan.e2e_mode).toBe('partial');
			expect(plan.e2e_critical).toBe(true);
			expect(plan.full_suite).toBe(false);
			expect(plan.reasons).toContain('content_prompts_como_codigo');
		}
	});

	it('PR de código ordinario: check + test + e2e @critical, sin content:validate ni suite completa', () => {
		const plan = runPlan(['src/lib/server/modules/learner/application/service.ts']);
		expect(plan.mode).toBe('code');
		expect(plan.run_check).toBe(true);
		expect(plan.run_content).toBe(false);
		expect(plan.run_test).toBe(true);
		expect(plan.run_e2e).toBe(true);
		expect(plan.e2e_mode).toBe('partial');
		expect(plan.e2e_critical).toBe(true);
		expect(plan.e2e_story_specs).toBe('');
		expect(plan.full_suite).toBe(false);
		expect(plan.reasons).toEqual(['code']);
	});

	it('PR de código con content/: añade content:validate sin convertirse en content-only', () => {
		const plan = runPlan(['src/lib/client/foo.ts', 'content/items/a.yaml']);
		expect(plan.mode).toBe('code');
		expect(plan.run_check).toBe(true);
		expect(plan.run_content).toBe(true);
		expect(plan.run_test).toBe(true);
		expect(plan.run_e2e).toBe(true);
		expect(plan.full_suite).toBe(false);
		expect(plan.reasons).toContain('content');
	});

	it('dispara suite completa con migraciones, auth/identidad/sign-in/session, componentes compartidos, shell/layout, dependencias y configuración de pruebas/CI', () => {
		const cases: Array<[string, string]> = [
			['drizzle/0031_foo.sql', 'migraciones'],
			['drizzle.config.ts', 'migraciones'],
			['src/lib/server/auth/auth.ts', 'auth'],
			['src/lib/server/modules/identity/application/service.ts', 'auth'],
			['src/lib/server/ports/identity.ts', 'auth'],
			['src/routes/sign-in/+page.svelte', 'auth'],
			['src/routes/auth/complete/+server.ts', 'auth'],
			['src/routes/api/auth/session/+server.ts', 'auth'],
			['src/hooks.server.ts', 'auth'],
			['src/lib/server/offline-session.ts', 'session'],
			['src/routes/api/v1/placement/session/+server.ts', 'session'],
			['src/routes/api/v1/sync/offline-session/+server.ts', 'session'],
			['src/lib/components/ui/Button.svelte', 'componentes_compartidos'],
			['src/lib/shared/fsrs/mapping.ts', 'componentes_compartidos'],
			['src/routes/+layout.svelte', 'shell_layout'],
			['src/routes/app/+layout.server.ts', 'shell_layout'],
			['src/routes/+error.svelte', 'shell_layout'],
			['src/routes/+page.svelte', 'shell_layout'],
			['src/app.html', 'shell_layout'],
			['src/app.css', 'shell_layout'],
			['package.json', 'dependencias'],
			['pnpm-lock.yaml', 'dependencias'],
			['pnpm-workspace.yaml', 'dependencias'],
			['playwright.config.ts', 'config_pruebas_ci'],
			['vite.config.ts', 'config_pruebas_ci'],
			['scripts/ci-plan.mjs', 'config_pruebas_ci'],
			['scripts/db-test-setup.mjs', 'config_pruebas_ci'],
			['.github/workflows/ci.yml', 'config_pruebas_ci'],
		];
		for (const [file, trigger] of cases) {
			const plan = runPlan([file]);
			expect(plan.mode, file).toBe('full');
			expect(plan.full_suite, file).toBe(true);
			expect(plan.run_check, file).toBe(true);
			expect(plan.run_content, file).toBe(true);
			expect(plan.run_test, file).toBe(true);
			expect(plan.run_e2e, file).toBe(true);
			expect(plan.e2e_mode, file).toBe('full');
			expect(plan.e2e_critical, file).toBe(false);
			expect(plan.e2e_story_specs, file).toBe('');
			expect(plan.reasons, file).toContain(`full:${trigger}`);
		}
	});

	it('los docs no ocultan un disparador de suite completa', () => {
		const plan = runPlan(['docs/nota.md', 'README.md', 'src/lib/components/ui/Button.svelte']);
		expect(plan.mode).toBe('full');
		expect(plan.reasons).toContain('full:componentes_compartidos');
	});

	it('spec e2e tocado: va a la historia (y se mantiene @critical aparte)', () => {
		const root = e2eFixture();
		const plan = runPlan(['tests/e2e/b.e2e.ts'], { root });
		expect(plan.mode).toBe('code');
		expect(plan.e2e_mode).toBe('partial');
		expect(plan.e2e_critical).toBe(true);
		expect(specsOf(plan)).toEqual(['tests/e2e/b.e2e.ts']);
		expect(plan.reasons).toContain('e2e_story:1');
	});

	it('helper tocado: incluye los specs que lo importan (directa y transitivamente)', () => {
		const root = e2eFixture();
		expect(specsOf(runPlan(['tests/e2e/helpers/deep.ts'], { root }))).toEqual([
			'tests/e2e/a.e2e.ts',
		]);
		expect(specsOf(runPlan(['tests/e2e/helpers/shared.ts'], { root }))).toEqual([
			'tests/e2e/a.e2e.ts',
		]);
		expect(specsOf(runPlan(['tests/e2e/helpers/other.ts'], { root }))).toEqual([
			'tests/e2e/b.e2e.ts',
		]);
		// Import con extensión .js que resuelve a un .ts.
		expect(specsOf(runPlan(['tests/e2e/helpers/esm.ts'], { root }))).toEqual([
			'tests/e2e/c.e2e.ts',
		]);
	});

	it('spec + helper tocados: une ambos conjuntos de specs', () => {
		const root = e2eFixture();
		const plan = runPlan(['tests/e2e/a.e2e.ts', 'tests/e2e/helpers/other.ts'], { root });
		expect(specsOf(plan)).toEqual(['tests/e2e/a.e2e.ts', 'tests/e2e/b.e2e.ts']);
	});

	it('apoyo de e2e sin importadores (o borrado): fallback conservador a toda la suite e2e', () => {
		const root = e2eFixture();
		for (const helper of ['tests/e2e/helpers/orphan.ts', 'tests/e2e/helpers/borrado.ts']) {
			const plan = runPlan([helper], { root });
			expect(plan.mode, helper).toBe('code');
			expect(plan.e2e_mode, helper).toBe('partial');
			expect(specsOf(plan), helper).toEqual([
				'tests/e2e/a.e2e.ts',
				'tests/e2e/b.e2e.ts',
				'tests/e2e/c.e2e.ts',
			]);
			expect(plan.reasons, helper).toContain('e2e_helper_sin_importadores');
		}
	});

	it('spec borrado: no se intenta ejecutar; el resto de la historia sigue', () => {
		const root = e2eFixture();
		const plan = runPlan(['tests/e2e/borrado.e2e.ts', 'tests/e2e/b.e2e.ts'], { root });
		expect(specsOf(plan)).toEqual(['tests/e2e/b.e2e.ts']);
	});

	it('workflow_dispatch y workflow_call ejecutan siempre la suite completa', () => {
		for (const event of ['workflow_dispatch', 'workflow_call']) {
			for (const files of [[], ['docs/nota.md'], ['content/items/a.yaml']]) {
				const plan = runPlan(files, { event });
				expect(plan.mode, `${event}:${files.join(',')}`).toBe('full');
				expect(plan.full_suite).toBe(true);
				expect(plan.run_check).toBe(true);
				expect(plan.run_content).toBe(true);
				expect(plan.run_test).toBe(true);
				expect(plan.run_e2e).toBe(true);
				expect(plan.e2e_mode).toBe('full');
				expect(plan.e2e_critical).toBe(false);
				expect(plan.reasons).toContain(`event:${event}`);
			}
		}
	});

	it('sin archivos cambiados no ejecuta jobs', () => {
		const plan = runPlan([]);
		expect(plan.mode).toBe('docs');
		expect(plan.run_check).toBe(false);
		expect(plan.run_test).toBe(false);
		expect(plan.run_e2e).toBe(false);
		expect(plan.reasons).toContain('sin_archivos');
	});

	it('escribe outputs para GitHub y un resumen legible', () => {
		const root = e2eFixture();
		const list = path.join(root, 'changed.txt');
		fs.writeFileSync(list, 'tests/e2e/helpers/other.ts\n', 'utf8');
		const outputFile = path.join(root, 'github-output.txt');
		const summaryFile = path.join(root, 'github-summary.md');
		execFileSync(
			process.execPath,
			[
				SCRIPT,
				'--root',
				root,
				'--files',
				list,
				'--event',
				'pull_request',
				'--github-output',
				outputFile,
				'--github-summary',
				summaryFile,
			],
			{ encoding: 'utf8' },
		);
		const outputs = Object.fromEntries(
			fs
				.readFileSync(outputFile, 'utf8')
				.trim()
				.split('\n')
				.map((line) => {
					const index = line.indexOf('=');
					return [line.slice(0, index), line.slice(index + 1)];
				}),
		);
		expect(outputs).toMatchObject({
			mode: 'code',
			full_suite: 'false',
			run_check: 'true',
			run_content: 'false',
			run_test: 'true',
			run_e2e: 'true',
			e2e_mode: 'partial',
			e2e_critical: 'true',
			e2e_story_specs: 'tests/e2e/b.e2e.ts',
			changed_count: '1',
			reasons: 'code,e2e_story:1',
		});
		const summary = fs.readFileSync(summaryFile, 'utf8');
		expect(summary).toContain('Plan de pruebas (H-238)');
		expect(summary).toContain('Modo:** `code`');
		expect(summary).toContain('tests/e2e/b.e2e.ts');
	});
});
