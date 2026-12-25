# Design system mínimo, navegación y accesibilidad (P0-29)

**Autor:** Claude (arquitecto) · **Fecha:** 2026-12-22 · **Estado:** v0.2 (2026-12-24), alcance R0 + R1.1; añade la política de escritorio (§4.4), consentimientos/legal (H-306) y admin web; quita el tutor humano (ADR-041)
**Fuente:** los mockups de `docs/mockups/` (incl. `Desktop`, `ConsentLegal`, `PlacementBlock2`) + WCAG 2.2 AA. Contrastes calculados con la fórmula de WCAG.
**Decisión de escritorio:** #225 (task-69, 2026-12-24), a raíz de la captura de `/consent/privacy` a 1280 de Pablo. **Sustituye al stopgap** de H-306 (auth + `wide="reading"`, 40 rem): ese ancho era provisional, no la política.

Este documento manda sobre los mockups cuando no coinciden: los mockups son ilustraciones, esto es la especificación.

---

## 1. Principios

1. **Una decisión por pantalla** (propuesta §10). Un botón primario por vista.
2. **La interfaz está en inglés** (D4). Sin texto en español, ni siquiera en errores.
3. **Accesible desde el primer componente:** WCAG 2.2 AA no se "agrega" al final.
4. **El estado nunca se comunica solo con color:** siempre texto o icono además del color.
5. **Móvil primero para el aprendiz** (390 de ancho de referencia, funciona a 320) **y escritorio cuando hay sitio**: en PC el aprendiz aprovecha el ancho en dashboards, consentimientos y legal, sin estirar el texto de lectura (política en §4.4). El **admin** es consola web (1280 de referencia); no hay tutor humano (ADR-041).

---

## 2. Tokens

Se implementan como variables CSS en `src/app.css` (`--color-…`, `--space-…`) y no se escriben colores ni medidas sueltas en los componentes.

### 2.1 Color

| Token | Valor | Uso | Contraste |
|---|---|---|---|
| `--color-text` | `#16181D` | Texto principal | 17,8:1 sobre blanco |
| `--color-text-muted` | `#555B66` | Texto secundario, metadatos | 6,8:1 sobre blanco; 6,4:1 sobre `surface-alt` |
| `--color-bg` | `#FFFFFF` | Fondo | — |
| `--color-surface-alt` | `#F6F7F8` | Fondo de secciones y tarjetas | — |
| `--color-primary` | `#0F6E6E` | Botón primario, enlaces, foco | 6,0:1 (texto blanco encima: 6,0:1) |
| `--color-primary-strong` | `#0A4F4F` | Hover y pulsado del primario; texto sobre `primary-soft` | 9,4:1 con blanco; 8,1:1 sobre `primary-soft` |
| `--color-primary-soft` | `#E2F1F1` | Fondo de chips y selección | — |
| `--color-exam` | `#8A4500` | Etiqueta ámbar de parte del examen (ADR-012) | 7,2:1 sobre blanco; 6,4:1 sobre `exam-soft` |
| `--color-exam-soft` | `#FDF0E1` | Fondo de la etiqueta de examen | — |
| `--color-border` | `#E3E6EA` | Divisores decorativos | Decorativo, sin requisito |
| `--color-border-control` | `#767E89` | **Borde de campos, casillas y controles** | 4,1:1 (WCAG 1.4.11 pide 3:1) |
| `--color-danger` | `#B3261E` | Errores | 6,5:1 |
| `--color-success` | `#1E6B3A` | Confirmaciones | 6,5:1 |

**Corrección a los mockups:** varios campos usan bordes `#C9CFD6` o `#C9CED6` (1,6:1). No cumplen 1.4.11. En la app, todo borde que identifica un control usa `--color-border-control`.

### 2.2 Tipografía

- **Inter** para la interfaz y **Source Serif 4** para el texto de lectura (Reader, pasajes). Las dos tienen licencia OFL y se sirven **desde la propia app** (paquetes `@fontsource`), sin Google Fonts ni otro CDN: es privacidad y funciona sin conexión.
- Tamaños en `rem` (base 16 px) para que respeten el tamaño de texto del sistema.

| Token | Tamaño | Uso |
|---|---|---|
| `--text-xs` | 0,75 rem (12 px) | Metadatos y etiquetas. **Mínimo absoluto**: nada por debajo de 12 px |
| `--text-sm` | 0,875 rem (14 px) | Texto secundario |
| `--text-md` | 1 rem (16 px) | Cuerpo y campos de formulario (16 px evita el zoom automático de iOS) |
| `--text-lg` | 1,125 rem (18 px) | Texto de lectura y títulos de tarjeta |
| `--text-xl` | 1,5 rem (24 px) | Título de pantalla |
| `--text-2xl` | 1,75 rem (28 px) | Cifras destacadas |

**Corrección a los mockups:** 21 textos de los mockups usan 11 px. En la app pasan a 12 px.

### 2.3 Espaciado, radios y elevación

- Espaciado en escala de 4: `--space-1` = 4 px … `--space-8` = 32 px. Margen lateral en móvil: 16 px.
- Radios: `--radius-sm` 6 px (chips, etiquetas), `--radius-md` 10 px (botones, campos), `--radius-lg` 14 px (tarjetas, hojas).
- Una sola sombra (`--shadow-card`) para tarjetas elevadas. La jerarquía se marca con espacio y tipo, no con sombras.

### 2.4 Movimiento

- Transiciones de 150 a 200 ms. Con `prefers-reduced-motion: reduce`, se quitan las animaciones que no transmiten información.

---

## 3. Componentes base (R0 y R1)

Viven en `src/lib/components/ui/`. Cada uno con su historia de Playwright para teclado y lector de pantalla.

| Componente | Reglas | Lo usa primero |
|---|---|---|
| `Button` | `<button>` real; variantes `primary`, `secondary`, `ghost`; alto mínimo 44 px; estado `loading` con `aria-busy` y sin perder el texto | `SignIn` |
| `Link` | `<a>` real; subrayado en texto corrido | `SignIn` |
| `TextField` | `<label>` visible siempre (no solo *placeholder*); error debajo, unido con `aria-describedby`; `autocomplete` correcto (`email`, `one-time-code`) | `SignIn` |
| `CodeInput` | **Un solo campo** de 6 dígitos con `inputmode="numeric"` y `autocomplete="one-time-code"`, no seis casillas: así funciona el pegado y el autocompletado del sistema | `SignIn` (CU-01, 4b) |
| `Alert` | Mensajes de estado con `role="status"` (informativo) o `role="alert"` (error); icono más texto | `SignIn` |
| `ExamTag` | Etiqueta ámbar "Paper · Part" en toda actividad (ADR-012) | R1 |
| `ProgressBar` | `role="progressbar"` con `aria-valuenow` y texto visible ("3 of 12") | R1 |
| `Card`, `Sheet` (hoja inferior), `Dialog` | `Dialog` con foco atrapado, `Esc` cierra y el foco vuelve al disparador | R1 |
| `AppShell` | Barra superior, contenido, barra inferior (aprendiz) o lateral (admin). Variantes `auth`, `focus`, `learner`, `admin`; en `focus`/`learner` el ancho de escritorio se elige con `wide` (`wide`, `form`, `reading`, `account`, **`dashboard`**). La matriz de rutas está en §4.4 | R0 |
| `TOC` (navegación de secciones) | Solo en consentimiento de privacidad (H-306): `<nav aria-label="On this page">` con enlaces a `h2` con `id`; en móvil va dentro de `<details>` (sin JS); en escritorio es una barra lateral sticky. Objetivos ≥44 px | H-306 |

---

## 4. Arquitectura de información y navegación

### 4.1 Aprendiz (móvil y escritorio)

- **Barra inferior con 5 destinos**, en este orden: **Today · Read · Practice · Write · Progress** (como en los mockups).
- **Cuenta y ajustes:** no van en la barra inferior. Se abren desde **Account**, arriba a la derecha de **Today** y de **Progress**: en R1.1 es un enlace de texto *Account* (como en `Today`/`Progress`); si se usa un icono de perfil, lleva `aria-label="Account"`. Allí están: *My data* (evaluación con IA, exportar, borrar; mockup 20), *Privacy & consents*, preferencias (tamaño de texto, recordatorios) y *Sign out*.
- **Escritorio (≥64 rem):** el aprendiz no se queda en la columna de 40 rem en dashboards, consentimientos ni legal; Today y Progress usan 64 rem con dos columnas (o rejilla de 2), Account ya usa 64 rem, y la privacidad usa 72 rem con TOC lateral. Las actividades y la lectura mantienen la columna de lectura. Detalle y matriz por ruta en §4.4.
- **Dentro de una actividad o sesión** (práctica, evaluación, escritura): la barra inferior se oculta para dar foco. La barra superior tiene **Back** a la izquierda, que vuelve al destino de origen, y **Pause** cuando hay progreso que guardar. Pause guarda y vuelve a Today, sin preguntas; salir nunca pierde trabajo (CU-02 \*a).
- Primera vez: tras CU-01, el aprendiz entra a la evaluación inicial (CU-02) y no ve la barra inferior hasta terminar el bloque 1.

### 4.2 Admin (web)

- **No hay tutor humano** (ADR-041); las pantallas `Tutor*` están obsoletas.
- **Admin:** consola web con `AppShell variant="admin"` y sidebar de 16 rem (`--sidebar-width`) desde 64 rem; el contenido mide como máximo 64 rem (`--dashboard-max`). **`/admin` deja de usar `variant="auth"`** (la columna de 26 rem era solo R0).
- Sidebar R1.1: *Overview* (`/admin`), *Reported cards* (ancla `#reported-title` del H-207 bis), *Account* (`/account`); Curador: *Content* (`/admin/content`). H-005 dejó las **acciones de servidor** de cuentas e invitaciones, pero **no hay historia de UI** de *Accounts*/*Invitations* en el backlog R1.1: no se pintan en la sidebar hasta que exista esa historia; entonces se añadirán como entradas propias.
- Por debajo de 64 rem la sidebar se convierte en una fila de navegación superior (con scroll horizontal propio si hiciera falta, nunca en la página); el contenido sigue en una columna. Probado 320–1920.
- Cada rol ve solo su navegación. La autorización real está en el servidor (H-005); ocultar un enlace no es control de acceso.

### 4.3 Rutas de R0

| Ruta | Quién | Pantalla |
|---|---|---|
| `/sign-in` | Público | `SignIn`: correo, Google si está configurado, código |
| `/sign-in/check-email` | Público | "Check your email" con el campo de código |
| `/` | Con sesión | Redirige a la entrada del rol (CU-01, paso 5) |
| `/account` | Con sesión | Cuenta y *Sign out* |
| `/admin` | Admin | Consola mínima (invitaciones) |

**Enlaces contradichos en los mockups (P0-29):** los mockups enlazan entre sí de forma ilustrativa. Para la app, mandan esta sección y la §4.1 de casos de uso (CU → historia → pantalla).

### 4.4 Escritorio: política de anchos y composición

**Decisión (2026-12-24, #225/task-69).** La app es móvil primero, pero no solo móvil: en PC el aprendiz tiene layout de escritorio donde aporta (dashboards, consentimientos, legal) y las actividades mantienen una columna de lectura cómoda. **Ninguna página usa `variant="auth"` sin justificar**; a partir de esta política solo la usan SignIn/check-email y el shell de sin conexión.

**Breakpoints (CSS no admite `var()` en `@media`):** `< 48rem` móvil · `48–63.99rem` tablet · `≥ 64rem` escritorio (referencia 1280; se prueba 1920). Se verifican 320, 390, 768, 1024, 1280 y 1920.

**Tokens de ancho (`src/app.css`):**

| Token | Valor | Uso |
|---|---|---|
| `--auth-max` | 26 rem | SignIn, check-email, offline-shell (decisión única; justificado abajo) |
| `--content-max` | 40 rem | Columna de lectura y actividades; **nunca** se estira el texto por encima |
| `--form-max` | 56 rem | Perfil, resultado de placement, formularios anchos |
| `--dashboard-max` *(nuevo)* | 64 rem | Today, Progress, Reader (R2) y contenido de admin |
| `--account-max` | 64 rem | Account (rejilla de 2 columnas; se conserva) |
| `--wide-max` | 72 rem | Hub `/app`, consentimiento de privacidad (H-306) |
| `--sidebar-width` | 16 rem | Sidebar de admin (≥64 rem) |
| `--rail-width` *(nuevo)* | 20 rem | Columna lateral de Today/Reader (enlaces, TOC, notas) |
| `--toc-width` *(nuevo)* | 18 rem | TOC sticky de privacidad en escritorio |
| `--legal-max`, `--legal-measure`, `--legal-toc` | 58 / 40 / 16 rem | Solo en `/legal.css` (documento autónomo; no usa `app.css`); 40 + 16 + gap 32 px = 58 rem exactos |

`AppShell`: se añade `wide="dashboard"` (64 rem) a la unión de `wide` y `.shell--learner.shell--wide-dashboard`; `focus`+`wide="wide"` y `focus`+`wide="reading"` ya existen. No hace falta una variante nueva de `AppShell`: consentimiento usa `focus`+`wide="wide"`; legal no usa `AppShell`; admin usa la variante `admin` existente con `sidebar`.

**Matriz por ruta (R1.1):**

| Pantalla / rutas | `variant` | `wide` | ≥64 rem | <64 rem |
|---|---|---|---|---|
| Hub `/app` | `focus` | `wide` (72) | Columna del hub (existente) | 26→40 rem (focus) |
| **Today** `/app/today` | `learner` | **`dashboard`** (64) | Intro/alertas a todo el ancho; rejilla **main 40 rem + rail 20 rem**, gap 32 px. Main: sesión, recordatorio (H-208), tareas guiadas/vacío. Rail: enlaces *View your repertoire*, *View your starting point* (y futuros). El DOM mantiene main antes que rail | Una columna (40 rem); mismo orden |
| **Progress** `/app/progress` | `learner` | **`dashboard`** (64) | Rejilla de estados en **2 columnas** (`repeat(2, minmax(0, 1fr))`, gap 12 px); título y vacío a todo el ancho | Una columna |
| Account `/account` | `learner` | `account` (64) | Rejilla existente: datos/sign out 18 rem + metas `1fr`; reminder, reset, Security, Privacy & consents a todo el ancho | Una columna |
| Perfil `/app/placement/profile`, Resultado `/app/placement/result` | `focus` | `form` (56) | Formulario/rejilla de 2 columnas (existente) | Una columna (26→40) |
| Práctica `/app/practice`, Review, FirstEncounter, Stage 1 `/app/placement/stage1`, Vocab `/app/placement/vocab`, **Stage 2 `/app/placement/stage2`**, **Listening `/app/placement/listening`** (R2, H-401) | `focus` | `reading` (40) | **Se mantiene la columna de lectura/actividad de 40 rem**, centrada; el espacio libre es intencional (foco, medida de línea, teclado). No se añaden columnas | Una columna (26→40) |
| Writing reducido `/app/placement/writing` (R2, H-402) | `focus` | `reading` (40) | Enunciado + editor + timer en 40 rem; el texto del ensayo nunca supera la medida de lectura | Una columna |
| Reader `/app/read/...` (R2, H-302; **ruta provisional**, se concreta al implementar H-302) | **`learner`** (no `focus`) | `dashboard` (64) | **Cuerpo 40 rem + rail 20 rem** (preguntas/notas); el cuerpo nunca se estira; si no hay rail, 40 rem centrado. La regla existente `.shell--learner.shell--wide-dashboard` lo cubre | Una columna; rail debajo |
| Consentimiento de privacidad `/consent/privacy` | `focus` | `wide` (72) | **Main 40 rem + aside sticky 18 rem** (TOC + decisión), gap 32 px; rejilla interior **60 rem centrada** dentro del shell de 72 rem (sin hueco muerto a un lado); ver §4.4.1 | Una columna; TOC en `<details>`; decisión al final (aside estático) |
| Consentimiento LLM `/consent/llm` | `focus` | `reading` (40) | Una columna de lectura de 40 rem, centrada; sin TOC | Una columna (26→40) |
| Legal `/legal/[...doc]` | — (HTML autónomo) | — | `/legal.css`: **cuerpo 40 rem + TOC 16 rem**, contenedor **58 rem** (40 + 16 + gap 32 px, sin hueco muerto); ver §4.4.2 | Una columna; TOC arriba en 1 columna |
| Admin `/admin` (y `/admin/content`) | **`admin`** + `sidebar` | — | Sidebar 16 rem + contenido **máx 64 rem**; a 1280 el ancho útil es **60 rem** (1280 − 256 − 64 de padding); a ≥1440 llega a 64 rem. Nunca `auth` | Sidebar como fila superior; contenido en columna |
| SignIn `/sign-in`, `/sign-in/check-email`, `/offline-shell` | `auth` | — | **26 rem justificado**: una sola decisión (correo/código) o un solo aviso con reintento; sin contenido de lectura ni rail; centrado sobre `surface-alt`; ensanchar no añade información | 26 rem |

**Regla de lectura:** ningún párrafo de texto corrido supera `--content-max` (40 rem) aunque su tarjeta/contenedor sea más ancho; en Today/Reader/privacidad el contenedor crece con una columna lateral, no estirando el texto.

#### 4.4.1 Consentimiento de privacidad y LLM (H-306, #226/task-70)

**`/consent/privacy` (aviso obligatorio, ~9 secciones).**
- **Shell:** `AppShell variant="focus" wide="wide"` (72 rem ≥64; 26→40 por debajo). Fondo `surface-alt`, topbar con marca y **Sign out** a la derecha (`#privacy-signout`, `Button variant="ghost"`), disponible sin recorrer el aviso (móvil y escritorio). No hay barra inferior.
- **Composición y DOM implementable (revisado tras #226; sin JS y sin ids duplicados):** el DOM de producción es **`main` y luego `aside`**. `main` contiene: (1) un TOC **solo móvil** dentro de `<details>` ("Contents") al principio, (2) el contenido (secciones con `id="privacy-section-1…"`, `scroll-margin-block-start: var(--space-8)`). `aside` contiene: (1) un TOC **solo escritorio** (`<nav aria-label="On this page">`, enlaces de 44 px) y (2) el **panel de decisión** (checkbox "I have read and accept the privacy notice." + `Button` primario "I accept and continue"). El TOC se renderiza **dos veces** (detalle nativo móvil y nav de escritorio), **una sola visible**: `display:none` en el breakpoint contrario; los enlaces del TOC solo llevan `href="#privacy-section-N"` y los `id` viven **una vez** en las secciones de `main`; no hay `id` de checkbox/form duplicado. No hay `{@html}` ni scripts.
  - **≥64:** `.privacy__layout` = `main 40 rem + aside 18 rem`, gap 32 px, `align-items:start`; **ancho interior 60 rem centrado** en el shell de 72 rem (`max-inline-size:60rem; margin-inline:auto`), sin 12 rem muertos a la derecha. `aside` es sticky (`position:sticky; top:var(--space-8)`; `max-block-size: calc(100dvh - 2*var(--space-8)); overflow:auto`): TOC escritorio + enlace legal + decisión, siempre visible. El TOC móvil (`<details>`) está oculto.
  - **<64:** `main` y `aside` se apilan en una columna (40 rem desde 48 rem); `aside` deja de ser sticky y queda **al final**, con la decisión y el enlace legal; el TOC de escritorio está oculto y se usa el `<details>` de `main` (resumen ≥44 px, nativo). Sign out sigue en la topbar. 320/390 sin scroll horizontal.
  - **Consecuencia para ui-dev:** no se mueve un `aside` a `main` con CSS ni se envuelve el TOC en `<details>` por breakpoint; son dos TOC y una sola columna/aside con `display:none`. El texto "same DOM, solo CSS" queda sustituido por esto.
- **Estados:** `notice === null` → Alert de carga/error con reintento, sin checkbox ni submit; error de validación → Alert `role="alert"` junto al checkbox, foco al checkbox, `aria-describedby`; pendiente → botón `loading`, checkbox deshabilitado; éxito → 303 a la landing del rol. El checkbox nunca se marca por defecto. No hay "Rechazar" en el aviso obligatorio: la alternativa es **Sign out**.
- **Copy:** el vigente de `consent.privacy` + `estados-y-copy.md`; el aviso legal en español es un enlace `target="_blank" rel="noopener noreferrer"` con `aria-label` que avisa de pestaña nueva.

**`/consent/llm` (decisión de IA).**
- **Shell:** `AppShell variant="focus" wide="reading"` (40 rem ≥64; 26→40 por debajo), una columna, sin TOC ni aside: es una decisión corta de 5 párrafos. Título, versión, párrafos, enlace legal (nueva pestaña), Alert de error y decisiones al final.
- **Decisiones:** "I agree" (primario) y "Not now" (secundario) en una fila que envuelve en móvil; ambos ≥44 px. Concedido: título de estado, texto, fecha, enlace legal y "Continue" (enlace primario) a `returnTo`. `Not now` no crea fila y vuelve a `returnTo`.
- **Estados:** error genérico con Alert y foco al botón de aceptar; pendiente con `loading`; sin consentimiento no hay banda ni llamada al LLM (lo garantiza el servidor, H-306). Sin "Rechazar" persistente: "Not now" es la negativa.

**Account → Privacy & consents** sigue dentro de `/account` (learner `wide="account"`, 64 rem), a todo el ancho, sin cambios de ancho; el aviso y el LLM no se abren como modal.

#### 4.4.2 Versión legal `/legal/[...doc]`

- **Decisión:** `/legal` **no usa `AppShell` ni la CSP nonce de la app**: se sirve como **documento HTML autónomo con su propia hoja externa `/legal.css`** (mismo origen, `style-src 'self'`), **sin scripts, sin estilos inline, sin fuentes ni recursos externos**. Así es imprimible, enlazable y legible fuera de la interfaz de estudio, y sigue siendo compatible con la CSP estricta. (Alternativa descartada: meterlo en `AppShell reading`; añadiría JS/idioma de app y rompería la lectura legal aislada.)
- **HTML:** `<html lang="es|en">`, `<meta viewport>`, `<link rel="stylesheet" href="/legal.css">`, `<main class="legal">`; cabecera con enlace "C1 Advanced" a `/` (volver), título, aviso de borrador si existe; `<nav class="legal__toc" aria-label="Contenido">` generado de los `h2` (ids `legal-section-1…`, enlaces de 44 px); secciones `h2`/`p`; `<footer>` con versión/fecha si está en el documento. Sin `{@html}` de texto de usuario; todo escapado (ya lo hace `renderLegalHtmlDocument`).
- **Layout (`/legal.css`):** tokens propios `--legal-max:58rem`, `--legal-measure:40rem`, `--legal-toc:16rem`; **móvil una columna, TOC arriba en 1 columna de enlaces** (9 enlaces × 44 px ≈ 396 px; con 2 columnas los títulos largos en español parten mal a 320); ≥64 rem rejilla `40rem + 16rem + gap 32 px = 58 rem` exactos, sin hueco muerto, con TOC sticky y cuerpo de 40 rem; `max-inline-size` del cuerpo 40 rem; `line-height:1.5`; `h2 { break-after: avoid }`, `@media print` oculta TOC/enlace de vuelta, fondo blanco, sin sombras; foco visible; `prefers-reduced-motion` sin transiciones. `lang` correcto. 320–1920 y 200 % zoom sin scroll horizontal.
- **CSP/seguridad:** sin `<script>`, sin `on*`, sin `style=` ni `<style>`; solo `/legal.css`; `X-Content-Type-Options`/`Referrer-Policy` ya los pone la app/Caddy; 404 genérico para ids desconocidos; `Cache-Control` público como ahora.
- **Contenido:** no cambia ningún texto legal ni versión (content-dev); el TOC se deriva de los `h2` existentes.

#### 4.4.3 Admin web

- `/admin` pasa a `AppShell variant="admin"` con `sidebar`: ≥64 rem sidebar fija de 16 rem + contenido **máx 64 rem** (`--dashboard-max`); <64 rem la sidebar es una fila de navegación superior. Se elimina `variant="auth"` (26 rem) de la consola.
- **Ancho real a 1280 (corregido):** 1280 px = 80 rem; sidebar 16 rem = 256 px y padding de contenido 2 × 32 px = 4 rem, así que el contenido mide **60 rem a 1280**; llega a los 64 rem a partir de **≥84 rem de viewport (1344 px)**. La aceptación no exige 64 rem a 1280: exige `max-inline-size:64rem`, 60 rem reales a 1280 y 64 rem a 1440/1920, sin scroll horizontal. No se reduce la sidebar ni el padding para forzarlo.
- La tarjeta *Reported cards* (H-207 bis) y las secciones futuras usan el ancho de contenido (máx 64 rem); listas/definiciones con `overflow-wrap:anywhere`; en 320–1920 sin scroll horizontal, axe y foco visibles. Los roles y la autorización no cambian (H-005). **Curador:** la sidebar añade *Content* (`/admin/content`) cuando la cuenta tiene la capacidad; el mockup muestra el estado admin (`platform`) y anota el de curador.
- `variant="admin"` ya existe en `AppShell`; no se crea una variante nueva. ui-dev añade la sidebar y el ancho; el contenido de la consola no cambia de datos.

#### 4.4.4 Lista priorizada de cambios de UI (para ui-dev)

| Prioridad | Cambio | Criterios de aceptación |
|---|---|---|
| **P0** | H-306 consentimientos (task-72): privacidad 2 col + TOC (2 TOC, uno `display:none` por breakpoint) + aside sticky con decisión + sign out en topbar; LLM `wide="reading"`; `/legal.css` + TOC + print | 1280/1920: privacidad ya no es una columna de 26/40 rem; rejilla interior 60 rem centrada; TOC y decisión visibles sin recorrer 5000 px; LLM a 40 rem; legal 58 rem legible con TOC; 320/390/768/1024 sin regresiones; axe 390/1280/1920; teclado/foco; sin ids duplicados; CSP sin scripts/inline; e2e H-306 verdes |
| **P0** | `/admin` con `variant="admin"` + sidebar y contenido máx 64 rem; quitar `auth` | 1280: sidebar 16 rem + contenido real 60 rem; 1440/1920: hasta 64 rem; 320/390: fila superior sin scroll de página; Reported cards y consola intactas; roles anónimo/learner/tutor/admin sin cambios; curador con Content; axe |
| **P1** | Today `wide="dashboard"` + rejilla main 40/rail 20; enlaces al rail; H-208 recordatorio en main | 1280/1920: 64 rem, 2 columnas, enlaces en rail; <64: una columna y mismo orden DOM; H-208/H-204/H-206/H-207 sin romper; axe 390/1280/1920 |
| **P1** | Progress `wide="dashboard"` + estados en 2 columnas | 1280/1920: 64 rem y 2 columnas; 320/390: una columna; vacío/copys H-206 intactos; axe |
| **P2** | Reader/Stage 2/Listening/Writing (R2, H-301/H-401/H-402) según §4.4 y `PlacementBlock2` | Cuando existan esas pantallas: mismas medidas; 40 rem de lectura; audio/timer accesibles |
| **P2** | `AppShell`: `wide="dashboard"`, tokens nuevos; sidebar admin colapsable; `TOC` | `pnpm check`; e2e existentes verdes; design-system §4.4 como fuente |

**Fuera de alcance de esta decisión:** cambiar funcionalidad, datos, copy legal, roles o navegación de contenido; el stopgap de H-306 se sustituye por P0 en task-72.

---

## 5. Accesibilidad: lista de verificación (WCAG 2.2 AA)

Se verifica en cada PR de interfaz; las marcadas con (auto) van en CI con `@axe-core/playwright`.

1. **Contraste:** texto ≥ 4,5:1; texto grande y bordes de controles ≥ 3:1 (auto).
2. **Objetivos táctiles ≥ 44 × 44 px** (más que el mínimo AA de 24 px de WCAG 2.5.8; decisión del proyecto, CLAUDE.md).
3. **Reflow:** sin scroll horizontal a 320 px de ancho ni con zoom al 400 % (1.4.10). Se prueba a 375 y 320.
4. **Foco visible** en todo control: anillo de 2 px `--color-primary` con 2 px de separación; nunca `outline: none` sin reemplazo. El foco no queda tapado por barras fijas (2.4.11).
5. **Teclado:** todo se hace sin ratón, en orden lógico; `Esc` cierra diálogos; sin trampas de foco.
6. **Etiquetas y nombres:** cada campo con `<label>`; cada icono-botón con `aria-label` (auto).
7. **Estados por texto, no solo color** (principio 4).
8. **Errores:** se anuncian (`role="alert"`), dicen qué pasó y cómo arreglarlo, y no borran lo escrito.
9. **Autenticación accesible (3.3.8):** no se pide recordar ni transcribir nada sin ayuda: el código admite pegar y autocompletar.
10. **Idioma:** `<html lang="en">`.
11. **Movimiento reducido** respetado.
12. **Audio** (desde R1): transcripción y velocidad ajustable (propuesta §10). **Excepción documentada (H-401, #227):** en `PlacementListening` (bloque de evaluación con **máximo 2 reproducciones**) no hay transcripción ni control de velocidad **durante** el bloque, para no invalidar la medición; al **entregar**, se muestra el estado **`review` en la misma pantalla** `PlacementListening` (§4.4/`PlacementBlock2`): transcripción visible de cada extracto y reproducción con velocidad ajustable (0,75×, 1×, 1,25×), sin límite de reproducciones y sin cambiar las respuestas. FirstEncounter, dictogloss, práctica de Listening y el resto de audio sí mantienen transcripción + velocidad. La excepción está cubierta por el Gherkin *«Revisión tras entregar Listening»* de H-401 (`backlog-mvp.md`) y por `estados-y-copy` §2/§4; no aplica a otras pantallas.
13. **Escritorio (auto):** a 1280 y 1920 se aplica la matriz §4.4 (sin columnas de móvil sin justificar, texto corrido ≤40 rem, 2 columnas donde toca); sin scroll horizontal; el foco no queda tapado por el aside sticky; 320/390/768/1024 siguen pasando axe y reflow.

---

## 6. `SignIn` (R0) con este sistema

1. Título "Sign in", texto breve de la app.
2. `Button` secundario *Continue with Google* (solo si está configurado, ADR-037).
3. `TextField` *Email* (`type="email"`, `autocomplete="email"`) y `Button` primario *Email me a sign-in link*.
4. Texto: "No password needed. We will email you a link and a 6-digit code. Both work once, for 15 minutes."
5. Tras enviar: `/sign-in/check-email` con `Alert` de estado neutral (RN-59), `CodeInput` y *Send a new link*.
6. Errores con `Alert`: enlace vencido, demasiadas solicitudes, código incorrecto (cuántos intentos quedan).

Criterio de cierre: `SignIn` y `check-email` pasan axe sin violaciones, se usan solo con teclado y no tienen scroll horizontal a 320 px.
