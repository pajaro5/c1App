import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

export default defineConfig(
	includeIgnoreFile(gitignorePath),
	{
		// `static/**`: assets y service worker (JS de navegador fuera del proyecto TS).
		ignores: [
			'docs/**',
			'scripts/**/*.mjs',
			'static/**',
			'*.cjs',
			'eslint.config.js',
			'svelte.config.js'
		]
	},
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	svelte.configs.recommended,
	{
		languageOptions: {
			parserOptions: { projectService: true },
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// typescript-eslint strongly recommend that you do not use the no-undef lint rule on TypeScript projects.
			// see: https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
			"no-undef": 'off',
			// SvelteKit exige lanzar redirect()/error(), que no son instancias de Error.
			'@typescript-eslint/only-throw-error': 'off',
			// Auth.js/SvelteKit declaran callbacks async sin await; no es un defecto.
			'@typescript-eslint/require-await': 'off',
			'preserve-caught-error': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	},
	{
		files: ['tests/**/*.ts'],
		rules: { '@typescript-eslint/no-unnecessary-type-assertion': 'off' }
	},
	{
		// Override or add rule settings here, such as:
		// 'svelte/button-has-type': 'error'
		rules: {}
	}
);
