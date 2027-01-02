/** H-810 · prompts exercise-generation-v1 / exercise-validation-v1 (versionados). */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GENERATION_PROMPT_VERSION, VALIDATION_PROMPT_VERSION } from '../domain/generated-exercise';

export interface GeneratedPrompt {
	version: string;
	outputSchema: string;
	temperature: number;
	status: string;
	template: string;
	promptVersion: string;
}
const CACHE = new Map<string, GeneratedPrompt | null>();
function loadOne(file: string, expected: string): GeneratedPrompt | null {
	if (CACHE.has(file)) return CACHE.get(file) ?? null;
	const full = path.resolve(process.cwd(), 'content/prompts', file);
	let result: GeneratedPrompt | null = null;
	try {
		const raw = fs.readFileSync(full, 'utf8');
		const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
		if (match) {
			const meta = match[1] ?? '';
			const template = (match[2] ?? '').trim();
			const get = (key: string) => new RegExp('^' + key + ':\\s*(.+)$', 'm').exec(meta)?.[1]?.trim() ?? '';
			const version = get('version');
			if (version === expected && template.length > 50) {
				const hash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8);
				result = { version, outputSchema: get('output_schema'), temperature: Number(get('temperature') || 0.2), status: get('status'), template, promptVersion: `${expected}@v1+${hash}` };
			}
		}
	} catch { result = null; }
	CACHE.set(file, result);
	return result;
}
export function loadExerciseGenerationPrompt(): GeneratedPrompt | null {
	return loadOne('exercise-generation-v1.md', GENERATION_PROMPT_VERSION);
}
export function loadExerciseValidationPrompt(): GeneratedPrompt | null {
	return loadOne('exercise-validation-v1.md', VALIDATION_PROMPT_VERSION);
}
export function validateExerciseGenerationPrompt(raw: string, file: string): { errors: Array<{ file: string; itemId: null; message: string }> } {
	const errors: Array<{ file: string; itemId: null; message: string }> = [];
	const push = (message: string) => errors.push({ file, itemId: null, message });
	if (!/^---/.test(raw)) push('frontmatter');
	for (const key of ['version', 'output_schema', 'temperature', 'status', 'spec']) if (!new RegExp('^' + key + ':\\s*\\S', 'm').test(raw)) push('missing ' + key);
	if (!raw.includes('{{kind}}') || !raw.includes('{{part}}') || !raw.includes('{{seed}}')) push('placeholders');
	if (!raw.includes('JSON')) push('json');
	if (!raw.includes('original') || !raw.includes('C1')) push('rules');
	return { errors };
}
export function validateExerciseValidationPrompt(raw: string, file: string): { errors: Array<{ file: string; itemId: null; message: string }> } {
	const errors: Array<{ file: string; itemId: null; message: string }> = [];
	const push = (message: string) => errors.push({ file, itemId: null, message });
	if (!/^---/.test(raw)) push('frontmatter');
	for (const key of ['version', 'output_schema', 'temperature', 'status', 'spec']) if (!new RegExp('^' + key + ':\\s*\\S', 'm').test(raw)) push('key');
	if (!raw.includes('{{kind}}') || !raw.includes('{{part}}') || !raw.includes('{{exercise}}')) push('placeholders');
	if (!raw.includes('valid') || !raw.includes('ambiguous_answer') || !raw.includes('evidence')) push('rules');
	return { errors };
}
