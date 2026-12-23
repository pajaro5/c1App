/**
 * H-002 · Test de arquitectura (dependency-cruiser).
 *
 * Reglas de dependencias de `CLAUDE.md` y `docs/arquitectura.md` §8:
 * - `domain` no importa nada externo (solo su propio `domain`).
 * - `application` usa `domain` y puertos; no importa `infrastructure` ni `db`.
 * - `infrastructure` implementa puertos y acceso a datos; un módulo nunca
 *   importa la `infrastructure` (ni el `domain`) de otro módulo.
 * - Un módulo nunca consulta las tablas de otro: su `schema.ts` es privado.
 *   El SQL crudo se vigila además en `scripts/check-architecture.mjs`.
 * - Las rutas solo llaman a `application` (más `auth` y `shared`).
 * - `shared` corre en cliente y servidor: no importa código de servidor.
 *
 * Cada regla falla con severidad `error` y `scripts/check-architecture.mjs`
 * imprime el archivo y el nombre de la regla rota. No añadas excepciones sin
 * una decisión documentada (ADR).
 *
 * El archivo se puede copiar a un directorio de fixtures: allí no existe
 * `tests/architecture/tsconfig.arch.json` y se usa el `tsconfig.json` del
 * fixture. En el repo se usa `tsconfig.arch.json`, un tsconfig propio con
 * `baseUrl` + `paths` para `$lib`: el `.svelte-kit/tsconfig.json` de SvelteKit 2
 * no tiene `baseUrl` y dependency-cruiser deja `$lib/...` sin resolver.
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
const fs = require('node:fs');
const path = require('node:path');

const ARCH_TSCONFIG = 'tests/architecture/tsconfig.arch.json';
const tsConfigFile = fs.existsSync(path.join(__dirname, ARCH_TSCONFIG))
  ? ARCH_TSCONFIG
  : 'tsconfig.json';

module.exports = {
  forbidden: [
    {
      name: 'h002-domain-isolated',
      comment:
        'domain no importa nada externo: solo archivos de su propio domain (ni npm, ni otras capas, ni otros módulos, ni shared).',
      severity: 'error',
      from: { path: '^src/lib/server/modules/([^/]+)/domain/' },
      to: { pathNot: '^src/lib/server/modules/$1/domain/' },
    },
    {
      name: 'h002-no-cross-module-infrastructure',
      comment:
        'un módulo no importa la capa infrastructure de otro; usa su API de application o un evento del outbox.',
      severity: 'error',
      from: { path: '^src/lib/server/modules/([^/]+)/' },
      to: {
        path: '^src/lib/server/modules/[^/]+/infrastructure/',
        pathNot: '^src/lib/server/modules/$1/infrastructure/',
      },
    },
    {
      name: 'h002-no-cross-module-domain',
      comment:
        'un módulo no importa el domain de otro; usa su API de application o un evento del outbox.',
      severity: 'error',
      from: { path: '^src/lib/server/modules/([^/]+)/' },
      to: {
        path: '^src/lib/server/modules/[^/]+/domain/',
        pathNot: '^src/lib/server/modules/$1/domain/',
      },
    },
    {
      name: 'h002-no-cross-module-schema',
      comment:
        'un módulo no importa el schema.ts de otro (ni un schema compartido en db/); las tablas son privadas de su módulo.',
      severity: 'error',
      from: { path: '^src/lib/server/modules/([^/]+)/' },
      to: {
        path: '^src/lib/server/(?:modules/[^/]+/.*schema[^/]*\\.(?:ts|js|mjs|cjs)|db/.*schema[^/]*\\.(?:ts|js|mjs|cjs))$',
        pathNot: '^src/lib/server/modules/$1/',
      },
    },
    {
      name: 'h002-application-no-infrastructure',
      comment:
        'application usa domain y puertos; no importa infrastructure (ni propia ni de otro), adapters ni db.',
      severity: 'error',
      from: { path: '^src/lib/server/modules/[^/]+/application/' },
      to: { path: '^src/lib/server/(?:modules/[^/]+/infrastructure/|adapters/|db/)' },
    },
    {
      name: 'h002-routes-only-application',
      comment:
        'las rutas solo llaman a application (y a auth/shared); no importan infrastructure, domain, adapters, db ni ports. Excepción: /api/health es una sonda operativa que comprueba la conexión a la BD (no toca tablas de dominio).',
      severity: 'error',
      // /api/health es la única ruta que puede hablar con el pool de BD para
      // comprobar que la base de datos responde; no es una ruta de caso de uso.
      from: { path: '^src/routes/', pathNot: '^src/routes/api/health(?:/|$)' },
      to: {
        path: '^src/lib/server/(?:modules/[^/]+/(?:infrastructure|domain)/|adapters/|db/|ports/)',
      },
    },
    {
      name: 'h002-shared-no-server',
      comment:
        'shared corre en cliente y servidor: no importa server, client, components ni rutas.',
      severity: 'error',
      from: { path: '^src/lib/shared/' },
      to: { path: '^src/(?:lib/(?:server|client|components)|routes)/' },
    },
    {
      name: 'h002-ports-no-implementation',
      comment:
        'los puertos son interfaces: no importan infrastructure, adapters, db ni rutas.',
      severity: 'error',
      from: { path: '^src/lib/server/ports/' },
      to: {
        path: '^(?:src/lib/server/(?:modules/[^/]+/infrastructure/|adapters/|db/)|src/routes/)',
      },
    },
    {
      name: 'h002-adapters-no-module-infrastructure',
      comment:
        'los adapters implementan puertos; no acceden a la infrastructure de un módulo.',
      severity: 'error',
      from: { path: '^src/lib/server/adapters/' },
      to: { path: '^src/lib/server/modules/[^/]+/infrastructure/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Incluye imports `import type`: una dependencia de tipos entre capas también acopla.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: tsConfigFile },
    // Las reglas son de código de servidor: las rutas `.svelte` no se analizan
    // (dependency-cruiser las transpila con el compilador de Svelte, que puede
    // fallar por un error de plantilla ajeno a la arquitectura). Los
    // `+page.server.ts`/`+server.ts` sí se analizan.
    exclude: { path: '(?:^|/)node_modules/|\\.svelte$' },
  },
};
