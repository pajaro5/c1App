/**
 * H-205 PR1 · Postbuild del service worker (`postbuild` de package.json).
 *
 * Tras `vite build`, inyecta en `build/client/sw.js` la lista de precache
 * (assets propios con hash, fuentes, iconos, manifest) y una versión derivada
 * del contenido de esos archivos. La plantilla es `static/sw.js`; en desarrollo
 * se sirve tal cual (versión `dev`, precache mínimo) y este script no se ejecuta.
 *
 * - No precachea `sw.js` ni mapas de fuente ni HTML (el shell offline se
 *   precachea en el `install` del propio SW).
 * - No hay dependencias nuevas (sin Workbox): la estrategia vive en `static/sw.js`.
 * - Si falta un marcador en la plantilla, falla el build (para no publicar un
 *   SW sin precache por error).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TEMPLATE = path.join(ROOT, 'static', 'sw.js');
const CLIENT_DIR = path.join(ROOT, 'build', 'client');
const OUTPUT = path.join(CLIENT_DIR, 'sw.js');
const VERSION_MARKER = "const BUILD_VERSION = /* __C1_BUILD_VERSION__ */ 'dev';";
const PRECACHE_MARKER = 'const PRECACHE_URLS = /* __C1_PRECACHE_URLS__ */ [];';

function fail(message) {
	console.error(`build-sw: ${message}`);
	process.exit(1);
}

if (!fs.existsSync(CLIENT_DIR)) {
	fail('no existe build/client; ejecuta `pnpm build` (vite build) antes.');
}
if (!fs.existsSync(TEMPLATE)) {
	fail('no existe static/sw.js (plantilla del service worker).');
}

const template = fs.readFileSync(TEMPLATE, 'utf8');
if (!template.includes(VERSION_MARKER) || !template.includes(PRECACHE_MARKER)) {
	fail('static/sw.js no contiene los marcadores de versión/precache esperados.');
}

/** Archivos públicos que se precachean (rutas URL desde la raíz). */
function collectPrecacheUrls() {
	const urls = [];
	const add = (relativeFile) => {
		const normalized = relativeFile.split(path.sep).join('/');
		urls.push(`/${normalized}`);
	};
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const absolute = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(absolute);
				continue;
			}
			if (!entry.isFile()) continue;
			const normalized = path.relative(CLIENT_DIR, absolute).split(path.sep).join('/');
			// No se precachean mapas ni variantes precomprimidas (.br/.gz): el SW
			// cachea el recurso original y el navegador lo descomprime si hace falta.
			if (
				normalized === 'sw.js' ||
				normalized.endsWith('.map') ||
				normalized.endsWith('.br') ||
				normalized.endsWith('.gz')
			) {
				continue;
			}
			add(normalized);
		}
	};
	// Assets propios con hash (JS, CSS, fuentes): todo `_app/immutable/**`.
	const immutable = path.join(CLIENT_DIR, '_app', 'immutable');
	if (fs.existsSync(immutable)) walk(immutable);
	// Iconos, manifest y favicon.
	const icons = path.join(CLIENT_DIR, 'icons');
	if (fs.existsSync(icons)) walk(icons);
	for (const name of ['favicon.svg', 'manifest.webmanifest']) {
		if (fs.existsSync(path.join(CLIENT_DIR, name))) add(name);
	}
	return Array.from(new Set(urls)).sort();
}

const urls = collectPrecacheUrls();
if (urls.length === 0) {
	fail('no se encontró ningún asset público en build/client para precachear.');
}
for (const url of urls) {
	if (url.startsWith('/api') || url.startsWith('/offline-shell') || url === '/sw.js') {
		fail(`URL no permitida en el precache: ${url}`);
	}
}

// Versión estable por contenido: cambia si cambia cualquier asset precacheado.
const overall = createHash('sha256');
for (const url of urls) {
	const file = path.join(CLIENT_DIR, url.replace(/^\//, ''));
	const content = fs.readFileSync(file);
	const fileHash = createHash('sha256').update(content).digest('hex');
	overall.update(`${url}:${fileHash}\n`);
}
const version = overall.digest('hex').slice(0, 12);

let output = template
	.replace(VERSION_MARKER, `const BUILD_VERSION = ${JSON.stringify(version)};`)
	.replace(
		PRECACHE_MARKER,
		`const PRECACHE_URLS = ${JSON.stringify(urls, null, 2).replace(/\n/g, '\n')};`
	);

fs.writeFileSync(OUTPUT, output, 'utf8');
// El plugin de compresión de SvelteKit/adapter-node genera sw.js.br/sw.js.gz a
// partir de la plantilla ANTES de este postbuild; si se quedaran, el servidor
// entregaría la versión antigua (sin precache/versión) a los navegadores que
// aceptan compresión. Se eliminan para servir siempre el sw.js inyectado.
for (const suffix of ['.br', '.gz', '.map']) {
	const stale = `${OUTPUT}${suffix}`;
	if (fs.existsSync(stale)) {
		fs.rmSync(stale, { force: true });
		console.log(`build-sw: eliminado ${path.relative(ROOT, stale)} (variante obsoleta)`);
	}
}
console.log(`build-sw: build/client/sw.js · version=${version} · ${urls.length} URLs en precache`);
