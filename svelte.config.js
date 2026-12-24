import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/**
 * CSP de `docs/specs/pwa-seguridad.md` §5 (modo nonce de SvelteKit).
 *
 * `style-src-attr 'unsafe-inline'`: la app usa unos pocos atributos `style=`
 * (el wrapper `display: contents` de `app.html`, la barra de progreso y la
 * página de resultado). Svelte no añade nonce a atributos `style`; sin esta
 * directiva el CSP estricto los bloquearía y rompería el layout. Los elementos
 * `<style>`/CSS y `script-src` siguen con nonce/self. Ver docs/runbooks/pwa.md.
 *
 * @type {import('@sveltejs/kit').Config}
 */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter(),
		/**
		 * H-205: rutas absolutas para los assets (`/_app/...`). El shell offline
		 * precacheado se sirve como fallback en CUALQUIER URL de navegación
		 * (`/app/today`, `/admin`, …); con rutas relativas (por defecto), sus
		 * scripts/CSS se resolverían contra `/app/` o `/admin/` y no cargarían.
		 */
		paths: { relative: false },
		csp: {
			mode: 'nonce',
			directives: {
				'default-src': ['self'],
				'script-src': ['self'],
				'style-src': ['self'],
				'style-src-attr': ['unsafe-inline'],
				'img-src': ['self', 'data:', 'blob:'],
				'media-src': ['self', 'blob:'],
				'connect-src': ['self'],
				'worker-src': ['self'],
				'frame-ancestors': ['none'],
				'base-uri': ['self'],
				'form-action': ['self']
			}
		}
	}
};

export default config;