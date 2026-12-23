import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [sveltekit()],
	server: {
		watch: {
			ignored: ['**/..ui-check*', '**/.ui-check*', '**/*.tmpdir/**', '**/test-results/**', '**/playwright-report/**']
		}
	},
	test: {
		include: ['tests/{unit,integration,architecture}/**/*.test.ts'],
		exclude: ['tests/e2e/**', 'node_modules/**'],
		// Las pruebas de integración truncan tablas de su módulo; en serie evitan
		// carreras entre archivos de content/learner/assessment (R1 en adelante).
		fileParallelism: false
	}
});