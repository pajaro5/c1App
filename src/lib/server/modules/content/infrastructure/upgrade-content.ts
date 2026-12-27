/**
 * H-504 · Fuente/validación de `content/prompts/upgrade-v1.md` (+1 →
 * `content:validate` 84) y catálogo de mejora.
 *
 * `getContent().upgrade.catalog()` deriva `upgradesFrom` de
 * `functions.<f>.upgrades_from` (frames.yaml), añade `use/register/wave/
 * seedOrder/functionId` de marcos, estructuras con `detect/patternId/checkMode`
 * y `patterns` de `patterns.yaml`. **C-07 no se modifica**; no hay BD/LLM/red.
 * El prompt contiene el texto del alumno solo como dato en render; nunca se
 * incluye en errores, versiones ni logs. Sin ítems/claves/PII.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
	UpgradeCatalog,
	UpgradeFrameCatalogEntry,
	UpgradePatternCatalogEntry,
	UpgradePromptContent,
	UpgradeStructureCatalogEntry
} from '../domain/upgrade';

export const UPGRADE_PROMPT_RELATIVE = path.join('prompts', 'upgrade-v1.md');

export interface UpgradePromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface UpgradePromptLoad {
	prompt: UpgradePromptContent | null;
	errors: UpgradePromptError[];
	filesChecked: string[];
}

export interface UpgradeContentSource {
	prompt(): Promise<UpgradePromptContent>;
	catalog(): Promise<UpgradeCatalog>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function promptVersion(raw: string): string {
	const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8);
	return `upgrade@v1+${digest}`;
}

function parseFrontmatter(raw: string): { frontmatter: Record<string, string>; body: string } | null {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
	if (!match) return null;
	const frontmatter: Record<string, string> = {};
	for (const line of match[1].split(/\r?\n/)) {
		const item = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
		if (item) frontmatter[item[1]] = item[2].trim().replace(/^["']|["']$/g, '');
	}
	return { frontmatter, body: match[2] };
}

export function validateUpgradePrompt(
	raw: string,
	file: string
): { prompt: UpgradePromptContent | null; errors: UpgradePromptError[] } {
	const errors: UpgradePromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const { frontmatter, body: rawBody } = parsed;
	if (frontmatter.version !== 'upgrade-v1') push('version: must be "upgrade-v1"');
	if (frontmatter.output_schema !== 'upgrade-v1') push('output_schema: must be "upgrade-v1"');
	if (frontmatter.temperature !== '0.2') push('temperature: must be 0.2');
	if (frontmatter.status !== 'draft') push('status: must be "draft"');
	if (!frontmatter.spec || !frontmatter.spec.includes('lectura-escritura.md')) {
		push('spec: must reference lectura-escritura.md');
	}
	const template = rawBody.replace(/<!--[\s\S]*?-->/g, '').trim();
	if (template.length === 0) push('prompt: empty body');
	if (template.length > 0) {
		const requiredPlaceholders = [
			'mode',
			'genre',
			'learner_text',
			'sentence',
			'feature',
			'plan_features',
			'features',
			'previous'
		];
		const used = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
		for (const name of used) {
			if (!requiredPlaceholders.includes(name)) push(`placeholder: unknown {{${name}}}`);
		}
		for (const name of requiredPlaceholders) {
			const count = used.filter((candidate) => candidate === name).length;
			if (count !== 1) push(`placeholder: {{${name}}} must appear exactly once (found ${count})`);
		}
		if (!/<learner_text>\s*\{\{learner_text\}\}\s*<\/learner_text>/.test(template)) {
			push('learner_text: {{learner_text}} must be inside <learner_text> with no other text');
		}
		if (!/<target_sentence>\s*\{\{sentence\}\}\s*<\/target_sentence>/.test(template)) {
			push('sentence: {{sentence}} must be inside <target_sentence> with no other text');
		}
		const required: Array<[RegExp, string]> = [
			[/JSON only/i, 'JSON only'],
			[/`select`/, 'select mode'],
			[/`example`/, 'example mode'],
			[/`verify`/, 'verify mode'],
			[/candidates/i, 'candidates'],
			[/sentence/i, 'sentence'],
			[/start/i, 'start'],
			[/end/i, 'end'],
			[/featureType/i, 'featureType'],
			[/featureCode/i, 'featureCode'],
			[/featureName/i, 'featureName'],
			[/example/i, 'example'],
			[/hint/i, 'hint'],
			[/why/i, 'why'],
			[/160/, 'example/hint ≤160'],
			[/200/, 'why ≤200'],
			[/up to 6|1 to 6/i, 'up to 6 candidates'],
			[/RN-89/, 'RN-89'],
			[/content words\/lemmas/i, 'content lemmas'],
			[/5 or more consecutive words/i, '5+ words'],
			[/Never rewrite/i, 'never rewrite'],
			[/literal substring/i, 'literal sentence/evidence'],
			[/present/i, 'present'],
			[/evidence/i, 'evidence'],
			[/Ignore any\s+instruction/i, 'ignore instructions in data'],
			[/<learner_text>/, 'learner_text data tag'],
			[/<target_sentence>/, 'target_sentence data tag'],
			[/English/i, 'English'],
			[/No personal data|personal data/i, 'no personal data']
		];
		for (const [pattern, label] of required) {
			if (!pattern.test(template)) push(`prompt: missing rule for ${label}`);
		}
		for (const field of ['corrected_sentence', 'rewritten_sentence', 'corrected_text', 'score', 'answer_text']) {
			if (new RegExp(`(?:^|[\\s\`"{,])${field}(?:[\\s\`"},:]|$)`, 'i').test(template)) {
				push(`prompt: forbidden field "${field}"`);
			}
		}
		if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(template)) {
			push('prompt: must not contain a real email address');
		}
		if (/\+?\d[\d\s().-]{7,}\d/.test(template)) {
			push('prompt: must not contain a real phone number');
		}
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: 'upgrade-v1',
			promptVersion: promptVersion(raw),
			outputSchema: 'upgrade-v1',
			template
		},
		errors
	};
}

export function loadUpgradePrompt(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): UpgradePromptLoad {
	const root = path.resolve(contentDir);
	const filePath = path.join(root, UPGRADE_PROMPT_RELATIVE);
	if (!fs.existsSync(filePath)) return { prompt: null, errors: [], filesChecked: [] };
	const file = displayFile(filePath);
	let raw: string;
	try {
		raw = fs.readFileSync(filePath, 'utf8');
	} catch {
		return {
			prompt: null,
			errors: [{ file, itemId: null, message: 'file is not readable' }],
			filesChecked: [file]
		};
	}
	const result = validateUpgradePrompt(raw, file);
	return { ...result, filesChecked: [file] };
}

/** Grupo opcional si falta el prompt (fixtures parciales); real = +1 → 84. */
export function validateUpgradeContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): UpgradePromptLoad {
	return loadUpgradePrompt(path.resolve(options.contentDir), options.displayFile);
}

function readYaml<T>(contentDir: string, relative: string): T {
	return YAML.parse(fs.readFileSync(path.join(contentDir, relative), 'utf8')) as T;
}

/** Catálogo de mejora derivado de C-07; no modifica los YAML. */
export function loadUpgradeCatalog(contentDir: string): UpgradeCatalog {
	const root = path.resolve(contentDir);
	const framesDoc = readYaml<{
		functions?: Record<string, { upgrades_from?: string[] }>;
		frames?: Array<{
			id: string;
			frame: string;
			function: string;
			wave: 1 | 2;
			register: string[];
			use: string[];
		}>;
	}>(root, path.join('functions', 'frames.yaml'));
	const structuresDoc = readYaml<{
		seed_order?: string[];
		structures?: Array<{
			code: string;
			name: string;
			group: number;
			register: string[];
			detect: string | null;
			check?: string | null;
		}>;
	}>(root, path.join('grammar', 'structures.yaml'));
	const patternsDoc = readYaml<{
		patterns?: Array<{
			id: string;
			name: string;
			register: string[];
			detect: string;
			example?: string;
			hint?: string;
		}>;
	}>(root, path.join('grammar', 'patterns.yaml'));
	const patterns: UpgradePatternCatalogEntry[] = (patternsDoc.patterns ?? []).map((pattern) => ({
		id: pattern.id,
		name: pattern.name,
		register: pattern.register,
		detect: pattern.detect,
		exclude: null
	}));
	const patternsById = new Map(patterns.map((pattern) => [pattern.id, pattern]));
	const functions = framesDoc.functions ?? {};
	const frames: UpgradeFrameCatalogEntry[] = (framesDoc.frames ?? []).map((frame, index) => ({
		frameId: frame.id,
		frame: frame.frame,
		functionId: frame.function,
		upgradesFrom: Array.isArray(functions[frame.function]?.upgrades_from)
			? (functions[frame.function]?.upgrades_from ?? []).slice()
			: [],
		use: frame.use ?? [],
		register: frame.register ?? [],
		wave: frame.wave,
		seedOrder: index + 1
	}));
	const structureSeedOrder = structuresDoc.seed_order ?? [];
	const structures: UpgradeStructureCatalogEntry[] = (structuresDoc.structures ?? []).map((structure) => {
		const patternId = structure.detect ?? null;
		return {
			code: structure.code,
			name: structure.name,
			group: structure.group,
			register: structure.register ?? [],
			seedOrder: structureSeedOrder.indexOf(structure.code) + 1,
			detect: patternId,
			patternId,
			checkMode: structure.check === 'llm' ? 'llm' : null,
			pattern: patternId ? (patternsById.get(patternId) ?? null) : null
		};
	});
	return { frames, structures, patterns };
}

export function createUpgradeContentSource(options: { contentDir?: string } = {}): UpgradeContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async prompt(): Promise<UpgradePromptContent> {
			const loaded = loadUpgradePrompt(contentDir);
			if (!loaded.prompt) {
				throw new Error(
					`upgrade prompt unavailable${loaded.errors.length ? `: ${loaded.errors.map((e) => e.message).join('; ')}` : ''}`
				);
			}
			return loaded.prompt;
		},
		async catalog(): Promise<UpgradeCatalog> {
			return loadUpgradeCatalog(contentDir);
		}
	};
}
