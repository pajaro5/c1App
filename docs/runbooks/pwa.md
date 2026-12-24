# Runbook · PWA, service worker y cabeceras (H-205 PR1 + PR3)

Qué hay que saber para operar la PWA instalable, el service worker (`/sw.js`) y
las cabeceras de seguridad. Implementa `docs/specs/pwa-seguridad.md` §2–§6
(ADR-040). **Alcance PR1**: manifest/iconos, precache, shell offline genérico,
NetworkOnly de datos, CacheFirst de `/content/**`, CSP/no-store y actualización
controlada. **Alcance PR3** (§5): `/offline-shell` pasa a ser el bootstrapper de
la app local desde IndexedDB (Today, práctica, progreso, cuenta) cuando hay
sesión local válida; el shell genérico se mantiene para consolas/auth o sin
sesión. La sincronización push/pull y la base local por usuario son de PR2
(`sync.md`, `h205-sync-*.e2e.ts`); el detalle de la sesión offline/cola/cierre
en cliente está en §5.

## 1. PWA instalable

| Pieza | Dónde | Notas |
|---|---|---|
| Manifest | `static/manifest.webmanifest` | `name`/`short_name` **C1 Advanced**, `id: /`, `start_url: /app/today`, `scope: /`, `display: standalone`, `theme_color: #0f6e6e`, `background_color: #ffffff`. |
| Iconos | `static/icons/icon-192.png`, `icon-512.png`, `maskable-512.png` (zona segura), `apple-touch-icon.png` (180) | Marca de la app (cuadrado teal `#0f6e6e` con “C1” blanco, como `favicon.svg`). Generados con Chromium/Playwright a tamaño exacto. |
| Enlaces | `<svelte:head>` del layout raíz (`src/routes/+layout.svelte`, ui-dev) | `<link rel="manifest">`, `<meta name="theme-color" content="#0f6e6e">`, `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`. No duplicar en `app.html`. |
| `start_url` | `/app/today` | Un admin/tutor que instale la PWA aterriza en `/app/today` y las guardas le redirigen a su consola/sign-in. |

Instalación: el navegador la ofrece si el manifest, los iconos 192/512, el SW
con scope `/` y HTTPS (o `localhost`) están presentes. En iOS la Web Push solo
funciona con la PWA instalada (aviso de ui en Today; H-208).

## 2. Service worker (`/sw.js`, scope `/`)

Plantilla versionada en `static/sw.js`. En desarrollo se sirve tal cual
(`BUILD_VERSION = 'dev'`, precache mínimo). En build, `scripts/build-sw.mjs`
(postbuild de `pnpm build`) inyecta:

- **Precache**: todos los assets de `build/client/_app/immutable/**` (JS, CSS,
  fuentes), `static/icons/**`, `favicon.svg` y `manifest.webmanifest`. **No**
  precachea `sw.js`, `.map`, `.br`/`.gz` (el SW cachea el recurso original).
- **Versión**: hash SHA-256 (12 hex) del contenido de lo precacheado.
- Escribe `build/client/sw.js` y **borra** `sw.js.br`/`sw.js.gz`/`sw.js.map` que
  el adaptador haya podido generar antes a partir de la plantilla (si no, un
  navegador que acepta compresión recibiría el SW viejo sin precache/versión).
- Falla el build si falta la plantilla, un marcador o el precache queda vacío.

| Recurso | Estrategia |
|---|---|
| Navegación de aprendiz (`/`, `/app/**`, `/account`, `/sign-in*`, `/offline-shell`) | **NetworkFirst** con 3 s; el HTML **no se guarda**; sin red/timeout → shell precacheado `/offline-shell` (estático, sin datos). |
| Navegación `/tutor/**`, `/admin/**`, `/auth/**` | **NetworkOnly**; sin red → shell genérico (`/offline-shell`, copy "This area needs a connection."). |
| `/api/**` (y fetch a `/tutor`, `/admin`, `/auth`) | **NetworkOnly**, nunca en caché (el handler devuelve el control al navegador). |
| `/content/**` (audio/fichas públicas con hash) | **CacheFirst** en `c1app-content-v1`, máx. **300** entradas y **30 días** (cabecera `x-c1-cached-at`); peticiones `Range` no se cachean en PR1. **No hay ruta `/content` todavía**: la estrategia queda lista para cuando exista. |
| `/_app/**`, `/icons/**`, `favicon.svg`, `manifest.webmanifest` | **CacheFirst** (precache en build; en dev se cachean en runtime bajo `c1app-precache-dev`). |
| `POST`/`PUT`/`PATCH`/`DELETE` y terceros | No se interceptan. |
| Push | Se conservan `push` y `notificationclick` de H-208 (payload `{title, body, url}`, icono/badge `favicon.svg`, click abre `/app/today` o `url`). |

**Cachés**: `c1app-precache-<versión>` (el `activate` borra las versiones
anteriores) y `c1app-content-v1` (se conserva entre builds). Ninguna guarda
HTML autenticado ni respuestas `/api`; el test de qa lo inspecciona con
`CacheStorage`.

**Actualización (spec §6)**: no hay `skipWaiting()` automático. Un SW nuevo con
otro activo queda en `waiting`; la app muestra "Update ready · Restart" y, al
aceptar fuera de una sesión de práctica, manda `{type:'SKIP_WAITING'}`; el SW
hace `skipWaiting()`, `activate` limpia el precache viejo y hace
`clients.claim()`; la app recarga en `controllerchange`. La primera instalación
(no hay SW activo) la activa el navegador sola. Mensajes de diagnóstico:
`{type:'GET_VERSION'}` → `{type:'SW_VERSION', version, precacheCache}` y
`{type:'GET_CACHE_NAMES'}` → `{type:'SW_CACHE_NAMES', names}`.

**Dev vs build**: en `pnpm dev` el SW no cachea `/src/**`, `/@vite/**`,
`/@fs/**` ni `/node_modules/**` (HMR y tests). Por eso, sin red, el shell
`/offline-shell` se ve con su HTML SSR (texto y enlace "Try again"), pero sus
módulos JS de Vite no cargan y el navegador puede registrar errores de fetch de
módulos; en build el shell se hidrata offline con el precache (verificado). Los
e2e de qa corren contra `pnpm dev`: no deben exigir hidratación offline ni cero
errores de consola en offline; sí el texto del shell y la ausencia de datos.

## 3. Cabeceras: CSP y `Cache-Control`

- **CSP** (`kit.csp`, modo `nonce`, en `svelte.config.js`): `default-src 'self';
  script-src 'self' 'nonce-…'; style-src 'self' [nonce si SvelteKit inyecta
  `<style>`]; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:;
  media-src 'self' blob:; connect-src 'self'; worker-src 'self'; frame-ancestors
  'none'; base-uri 'self'; form-action 'self'`.
  - **`style-src-attr 'unsafe-inline'`** (aprobado por el lead, anotado en
    #202): la app usa atributos `style=` puntuales (`<div style="display:
    contents">` en `app.html`, `ProgressBar` y la página de resultado). Svelte
    no pone nonce en atributos `style`; sin esta directiva el CSP estricto los
    bloquea y rompe el layout. `<style>`/CSS y los scripts siguen con
    `self`/nonce. Si en el futuro se convierten esos `style=` a clases, se puede
    quitar la directiva.
  - En desarrollo SvelteKit añade `'unsafe-inline'` a `style-src` (necesario
    para su HMR); en producción no.
- **Rutas absolutas**: `kit.paths.relative = false` en `svelte.config.js`. El
  shell offline precacheado se sirve como fallback en cualquier URL
  (`/app/today`, `/admin`, …); con rutas relativas sus `_app/...` se resolverían
  contra `/app/` o `/admin/` y no cargarían. Verificado en build.
- **`Cache-Control: no-store`** en respuestas con datos (HTML/API/redirects):
  - `src/hooks.server.ts` (`noStoreResponse`, primer handle): `/`,
    `/sign-in*`, `/app*`, `/account*`, `/admin*`, `/tutor*`, `/api*`, `/auth*`.
    Clona cabeceras para no romper respuestas con cabeceras inmutables (Auth.js)
    y conservar `Set-Cookie`; a los `redirect()` lanzados por las guardas les
    añade `no-store` si no llevan cookies.
  - **Caddy** repite `no-store` por ruta (`/`, `/sign-in*`, `/app*`,
    `/account*`, `/admin*`, `/tutor*`, `/api*`, `/auth*`), lo que cubre también
    redirecciones de Auth.js con `Set-Cookie` (p. ej. `/app/today` sin sesión) y
    `/auth/**`. En desarrollo esas redirecciones concretas pueden no llevar
    `no-store` (se prefiere conservar la cookie de Auth.js); en producción
    Caddy lo garantiza.
  - **Caveat en dev (403/404 de página de las guardas):** cuando una guarda
    lanza `error()` para una página (p. ej. `GET /admin` con rol learner → 403
    `admin.console.access`, o `/tutor`), SvelteKit renderiza la página de error
    **fuera** de los hooks y ese 403/404 **no** lleva `Cache-Control: no-store`
    en desarrollo (el hook solo puede añadirlo a las respuestas que pasan por
    `resolve()` y a los `redirect()` que captura). No es una fuga de datos (es
    la página de error, sin datos de usuario) y `no-store` no es exigible ahí
    en dev; **en producción Caddy lo añade por ruta** (`/admin*`, `/tutor*`) a
    cualquier respuesta, incluidos esos 403/404 (verificado con Caddy delante
    del build para 303/redirects y cabeceras por ruta). Los e2e de datos no
    deben exigirlo en dev; el smoke lo cubre contra Caddy.
  - Quedan **cacheables** (sin `no-store`): `/_app/**`, `static/icons/**`,
    `favicon.svg`, `/manifest.webmanifest`, `/offline-shell`, `/content/**`
    (público) y `/sw.js`, que se sirve con **`Cache-Control: no-cache`** (Caddy
    en producción; Vite ya lo hace en dev) para detectar versiones nuevas.
  - `/api/health` sigue respondiendo 200 (no-store no rompe el smoke).
- **Otras cabeceras** de §5 siguen en Caddy: HSTS, `X-Content-Type-Options`,
  `Referrer-Policy`, `Permissions-Policy`; el smoke
  (`scripts/smoke/headers.smoke.spec.ts`) comprueba ahora también CSP,
  `no-store`, `sw.js` y manifest.

## 4. Verificación local (2026-12-24, infra-dev)

- `pnpm build` OK; `build/client/sw.js` con versión inyectada y **142 URLs** de
  precache (sin `.map`/`.br`/`.gz`; sin `/api`); `sw.js.br/.gz` eliminados.
  `src/worker.ts` sigue fuera del bundle; `reminder-job` compartido sin pg-boss.
- **Build servido con `node build`** (puerto 4173, BD de desarrollo):
  - `/sign-in`: CSP con `script-src 'self' 'nonce-…'`, `style-src-attr
    'unsafe-inline'`, `frame-ancestors 'none'`, `Cache-Control: no-store`; sin
    errores CSP ni de página; `display: contents` del wrapper aplicado.
  - SW: primera instalación activa y controla (`active/controller`), versión
    inyectada, `c1app-precache-<versión>` con 143 entradas (142 + `/offline-shell`).
  - Sin red: `/app/today` y `/admin` muestran el shell `offline-shell` ("You're
    offline" / "This area needs a connection."), sin formulario de sign-in ni
    datos; `/api/health` offline falla (no se sirve de caché); `CacheStorage` no
    contiene `/api` ni HTML autenticado (solo el precache y `/offline-shell`).
    Con red, `/app/today` sin sesión → 303 a `/sign-in` (con `Set-Cookie` de
    Auth.js); en producción Caddy añade `no-store`. Los 303 con cookie de
    Auth.js y los 403/404 de página de las guardas no llevan `no-store` en dev;
    con Caddy delante en producción sí (ver §3).
  - **Actualización**: servidor de prueba con SW v1 → v2: el v2 queda
    `waiting` (`installed`); `{type:'SKIP_WAITING'}` lo activa, dispara
    `controllerchange`, borra el precache v1 y `GET_VERSION` responde v2.
- **Dev (`pnpm dev` en 5174)**: CSP con nonce (dev añade `unsafe-inline` a
  `style-src`), `no-store`, `/sw.js` `no-cache`; el layout registra el SW
  (activo, `c1app-precache-dev` con 7 entradas, sin `/src` ni `/@vite`);
  `/app/today` offline muestra el shell (SSR). Los módulos de Vite no se
  cachean a propósito.
- **Corrida final de QA en solitario (H-205 PR1):** `pnpm check` (svelte-check
  0/0, eslint 0, arch **171/0**), `content:validate` **20**, `pnpm test`
  **728/728** (64 archivos, 0 skipped, 217 s) y `pnpm test:e2e` **31 tests en 13
  archivos → 30 passed + 1 skipped** (~10,0 min; el skip es `@smoke` sin
  `E2E_STORAGE_STATE`; `pwa.e2e.ts` **5/5**, `reminder.e2e.ts` **3/3**, resto de
  regresiones verde). `pwa.e2e.ts` cubre con el SW real: registro `/sw.js`,
  `GET_VERSION`/`GET_CACHE_NAMES`, limpieza de `c1app-precache-old` conservando
  `c1app-content-v1`, handlers push y `PushManager`, no-store/CSP, offline
  `/app/today` → `/offline-shell`, `/api` NetworkOnly sin datos, POST no
  interceptado, CacheFirst `/content/**` (fixture temporal, tope 300, TTL 30
  días), aviso iOS, `#network-status` y banner update/`Restart` con SW fake.
  `c1` quedó con 288 fichas C-08 `unreviewed` y 0 usuarios e2e; el fixture
  temporal `static/content` se borró (no queda fixture). El smoke de cabeceras
  actualizado se ejecuta contra Caddy en el deploy real (pendiente de
  credenciales); CI real de la rama en el PR #54 (run 51623417009, success:
  3/3 jobs).
- `caddy validate` OK con las nuevas cabeceras.
- **No verificado**: instalación real en iOS/Android, push real a través de este
  SW (H-208 cubre el payload con stubs), entrega offline hidratada en dev,
  `/content/**` real (no hay ruta todavía; audio H-210), OAuth de Google con
  esta CSP, y el despliegue real al Droplet con Caddy (sin credenciales). El
  arranque local offline de PR3 y el shell genérico sí están verificados en
  build (§5.3); los 7 días/3 días se simulan en e2e (no espera real de días);
  la sincronización PR2 se detalla en `sync.md`/`h205-sync-*.e2e.ts`.

## 5. H-205 PR3 · arranque offline de la app local desde IndexedDB

La app offline **no** usa HTML con datos ni copias de `/api`: el SW sigue
sirviendo el HTML público y data-free de `/offline-shell` (precacheado) y la
app local se hidrata desde el precache de `_app/immutable` y lee los datos de
**IndexedDB** (`c1app-meta` + `c1app-<id>`, Dexie de PR2).

### 5.1 Contrato con ui/auth

- **Fallback del SW (sin cambio de estrategia)**: toda navegación de aprendiz
  (`/app/today`, `/app/practice`, `/app/progress`, `/account`, `/app`, `/`) sin
  red recibe el HTML precacheado de `/offline-shell`; `/admin`, `/tutor`,
  `/auth*` también (el shell pinta "This area needs a connection."). El SW no
  cachea el HTML de las rutas con datos ni `/api`.
- **Mapa de rutas locales** (ui, según `location.pathname` + sesión local):
  - local si hay sesión local de aprendiz válida (`c1app-meta` `user:<id>` role
    `learner` + DB `c1app-<id>`; ≤7 días o solo lectura si expiró):
    `/app/today`, `/app/practice`, `/app/progress`, `/account`, `/app` (→
    Today) y `/` (→ Today);
  - genérico: `/admin`, `/tutor`, `/auth*`, `/sign-in*`, `/offline-shell`
    directo, `/app/placement/*`, `/account` si la meta dice tutor/admin, sin
    sesión, revocada o ruta desconocida.
- La app local **no llama a `/api` ni a `__data.json`** para pintar; lee Dexie
  (`getLastUserId`/`getUserMeta`/cachés de PR2: cola, fichas, plan, intentos,
  encuentros). Los enlaces entre vistas usan **recarga completa**
  (`data-sveltekit-reload` o `location.assign`) para que el SW vuelva a servir
  `/offline-shell` en la URL nueva; no hay navegación cliente de SvelteKit a
  `/app/*` en modo offline.
- El bundle de sesión offline y `session.completed`/pending evaluation son de
  auth (PR3): `GET /api/v1/sync/offline-session`, `POST /api/v1/sync/push` y
  `GET /api/v1/sync/pull` son **NetworkOnly** (no los cachea el SW); el cliente
  los guarda en Dexie y empuja la cola al volver la red. Límites de 7 días,
  aviso de 3 días, `Connect to keep practising.`, `session_expired` (conserva
  cola) y `session_revoked` (borra base y vuelve a sign-in) los gestiona el
  cliente con `c1app-meta` (`offlineUntil`/`lastValidatedAt`); el SW no
  interpreta sesiones.
- `/content/**` (audio/fichas públicas) sigue **CacheFirst** (300 entradas/30
  días); en PR3 no hay ruta `/content` real (el audio es H-210). `/api`,
  `/tutor`, `/admin`, `/auth` siguen NetworkOnly; POST no se intercepta.
- Push H-208, `no-store` (hook + Caddy), CSP y actualización
  (`waiting`/`SKIP_WAITING`/`GET_VERSION`) no cambian.

### 5.2 Cambios en el SW (PR3)

- Comentarios/contrato de PR3 y **precache obligatorio de `/offline-shell`**:
  `install` hace `allSettled` de todo el precache; si `/offline-shell` falla,
  el `install` **falla** (el navegador reintenta y no se activa un SW sin shell
  local). El resto de assets sigue tolerante (se reintentan en runtime).
- `_app/immutable` precacheado incluye los chunks del shell y de la app local;
  `scripts/build-sw.mjs` sigue inyectando versión y precache (sin cambios de
  formato). `/offline-shell` se precachea en `install` (no está en
  `PRECACHE_URLS`).
- Las cachés siguen siendo `c1app-precache-<versión>` (se borran las viejas al
  activar) y `c1app-content-v1` (se conserva). Sin caché de HTML de datos, sin
  `/api` y sin `POST`.

### 5.3 Verificación en build (2026-12-24)

Verificado por **qa** (e2e build-only, `E2E_OFFLINE_BUILD=1`) y por **infra-dev**
con un harness real contra el mismo `build/` (`node build` en 4173 con
`AUTH_URL`/`ORIGIN`/`AUTH_TRUST_HOST` al mismo origen; login real + bloque 1 +
sync, cuenta e2e única, sin tocar `c1_test`):

- **Build**: `pnpm build` → `build/client/sw.js` **versión `3624e6bdc707`**,
  **146 URLs** en `PRECACHE_URLS` + `/offline-shell` en `install` (147 entradas
  en `c1app-precache-3624e6bdc707`), sin `sw.js.br/.gz`; `src/worker.ts` fuera
  del bundle; 16 chunks de rutas en `_app/immutable` (incluidos los del shell
  local y `Offline*`). (`9b01f9108cc9` fue el build previo; el e2e de qa y el
  harness corrieron sobre `3624e6bdc707`.)
- **SW/cachés**: instala con `/offline-shell` obligatorio, activo y
  controlando tras reload; `CacheStorage` solo `c1app-precache-3624e6bdc707`
  (147 entradas; `hasApi:false`; único HTML no-asset: `/offline-shell`); sin
  `c1app-content-v1` porque no se pidió `/content` (audio H-210; CacheFirst
  sigue listo).
- **Harness infra (offline real)**: marker `data-offline-bundle=2026-12-24` y
  bases `c1app-<id>` + `c1app-meta`; tras `setOffline(true)`:
  - `/app/today` → **Today local** ("Continue today's session", 13 ítems);
  - `/app/practice` → **Practice local** ("Question 1 of 13", Check/Pause);
  - `/app/progress` → **Progress local** (Repertoire/Captured/Noticed 13/…);
  - `/account` → **Account local** (Sync/estado + Sign out);
  - `/` → redirige a `/app/today` local; `/admin` y `/offline-shell` directo →
    shell genérico ("This area needs a connection.");
  - `/api/health` offline → `fetch failed`; ningún `/api` en `CacheStorage`; sin
    HTML con datos (solo `/offline-shell`).
  - Vuelta online → `/app/today` real (Today con plan). Consola offline: solo
    `ERR_INTERNET_DISCONNECTED` del fetch de `/api`; **sin `pageerror`**.
- **e2e de qa (`h205-offline.e2e.ts`, 3 tests build-only): 3/3 verde** contra
  el build `3624e6bdc707` (32,1 / 31,9 / 31,0 s): offline Today→Practice (7 fill
  + 4 FE)→cierre→sync→Today, 3/7 días, Progress/Account, cierre offline con
  `pendingRevoke`, A/B, axe 0 y overflow 320–1920. En local (pre-merge) los 3 se
  saltan en dev/CI: `pnpm test:e2e` 47 tests / 18 archivos → 43 passed + 4
  skipped; en el **CI del PR #58**: **48 tests → 44 passed + 4 skipped** (3
  build-only + `@smoke`).
- **Sesión offline (auth, read-only)**: `GET /api/v1/sync/offline-session` no
  crea sesión ni siembra `captured` (usa `findPracticeSession` + `computeQueue`
  read-only): con plan y sin sesión → 200 con `session.startedAt:null`; 404
  solo sin plan; `session.completed` crea+cierra `planning.practice_sessions`
  del día local; ui pide el bundle solo en `/app/today` y `/app/practice`
  (`refreshOfflineBundle`). Límites: FE offline solo con `captured` existentes;
  audio offline solo si `/content` está cacheado (H-210).
- **Notas de la corrida**: en build con SW/sync `networkidle` no siempre se
  alcanza (colgaba en `/app/placement/vocab`); qa acotó la espera en
  `tests/e2e/helpers/{placement,signin}.ts` solo con `E2E_OFFLINE_BUILD=1` (en
  dev sigue igual); no es un fallo del SW. `c1` limpio al cerrar (0 usuarios
  e2e, 288 fichas C-08, `audio_set` 0; la cuenta del harness se limpió).
- **CI real del PR #58**: run **51671105680** (commit `c4ab16df`), **success**
  en Check, Tests y E2E; `pnpm test` **822/822** (75 archivos) y
  `pnpm test:e2e` **48 → 44 passed + 4 skipped**. En local (pre-merge):
  `pnpm check` 191/0 (svelte-check 0/0, eslint 0, arch 191/0), `pnpm test`
  804/804 (auth, antes del ajuste read-only), `content:validate` 20 (sin
  cambios). El smoke de cabeceras contra Caddy sigue pendiente de deploy.

## 6. Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| El navegador no detecta el SW nuevo | Se sirvió `sw.js` cacheado o una variante `.br/.gz` antigua | `pnpm build` debe ejecutar `postbuild` (build-sw); comprueba que `build/client/sw.js` tiene `BUILD_VERSION = "<hash>"` y que no hay `sw.js.br/.gz`. En producción Caddy fija `no-cache` para `/sw.js`. |
| Offline se ve el shell pero sin estilos/JS | En `pnpm dev` los módulos de Vite no se cachean; en build faltó precache | Prueba en build (`node build`): `CacheStorage` debe tener `c1app-precache-<versión>` con los `_app/...`. Revisa el log de `install` (`[sw] precache parcial`). |
| El precache falla parcialmente | `/offline-shell` no responde 200 (ruta ausente/error) | **El `install` falla si `/offline-shell` no se puede precachear** (PR3: no se activa un SW sin shell local); el resto de assets sí es tolerante. Corrige la ruta y reconstruye/actualiza el SW. |
| La app no carga estilos o hay errores CSP | Se añadió un `<script>`/`<style>` inline sin nonce o un atributo `style` no cubierto | Revisa la consola; `style-src-attr 'unsafe-inline'` cubre atributos `style=`. Para `<style>` inline, SvelteKit añade nonce si lo detecta; evita scripts inline. |
| Un `redirect()` con `Set-Cookie` no lleva `no-store` en dev | La cookie de Auth.js se conserva; en producción Caddy lo añade | No es un fallo de seguridad de datos (la redirección no lleva datos); si necesitas comprobarlo, usa el smoke contra Caddy. |
| Offline `/app/today` (u otra ruta de aprendiz) muestra el shell genérico aunque haya sesión | Sin `c1app-meta`/`c1app-<id>` válidos, sesión expirada (>7 días), rol no learner, o se está en **dev** (el shell local no hidrata: sus módulos Vite no se cachean) | Revisa `c1app-meta` (`user:<id>`, `role`, `offlineUntil`) y que la base `c1app-<id>` exista; prueba en **build** (`pnpm build` + `node build`). `/offline-shell` directo siempre es genérico. |
| Al pulsar un enlace offline aparece error de `__data.json`/navegación | La app local usó navegación cliente de SvelteKit (pide datos a `/api`/`__data.json`, NetworkOnly) | La app local debe usar recarga completa (`data-sveltekit-reload`/`location.assign`) o estado local; el SW solo sirve el shell en navegaciones, no datos. |
| El SW no se instala y no hay offline | `install` no pudo precachear `/offline-shell` (PR3 lo exige) | Comprueba que `/offline-shell` responde 200 sin sesión; reconstruye/actualiza el SW; revisa la consola/`registration.installing` del navegador. |
| `/content/**` no se cachea | No hay ruta `/content` todavía; además las peticiones con `Range` no se cachean | Llega con los assets públicos; la estrategia ya está en `static/sw.js` (`c1app-content-v1`, 300/30 días). |
| Tras cambiar `static/sw.js` no hay banner de actualización | Se está en primera instalación (no hay SW activo) o el SW es idéntico | El banner solo aparece si la registration tiene un `waiting`; fuerza `registration.update()` o un build distinto. |
| Un test e2e offline en dev ve errores de módulos | Los módulos de Vite no se cachean en dev (a propósito) | En dev valida texto del shell y ausencia de datos; la hidratación offline se valida en build. |
