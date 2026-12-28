import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [sveltekit()],
	// H-308: pdf.js se importa dinámicamente al elegir un PDF; preoptimizarlo
	// evita que Vite recargue la página a mitad del flujo en dev/e2e.
	optimizeDeps: { include: ['pdfjs-dist'] },
	server: {
		watch: {
			ignored: [
				'**/..ui-check*',
				'**/.ui-check*',
				'**/*.tmpdir/**',
				// Los helpers de tests crean directorios ocultos `.foo.tmpdir` dentro de tests/;
				// Vite no los excluía y un EBUSY tumbaba el servidor de desarrollo.
				'**/.*.tmpdir/**',
				'**/*tmpdir*/**',
				'**/test-results/**',
				'**/playwright-report/**'
			]
		}
	},
	test: {
		include: ['tests/{unit,integration,architecture}/**/*.test.ts'],
		exclude: ['tests/e2e/**', 'node_modules/**'],
		// Las pruebas de integración truncan tablas de su módulo; en serie evitan
		// carreras entre archivos de content/learner/assessment (R1 en adelante).
		fileParallelism: false,
		// La importación completa de PHaVE y los flujos de integración superan los 5 s.
		testTimeout: 30_000
	}
});