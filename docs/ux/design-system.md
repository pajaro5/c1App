# Design system mínimo, navegación y accesibilidad (P0-29)

**Autor:** Claude (arquitecto) · **Fecha:** 2026-12-22 · **Estado:** v0.1, alcance R0 (`SignIn`) y base para R1
**Fuente:** los 20 mockups de `docs/mockups/` (colores, tipos y radios medidos en sus HTML) + WCAG 2.2 AA. Contrastes calculados con la fórmula de WCAG.

Este documento manda sobre los mockups cuando no coinciden: los mockups son ilustraciones, esto es la especificación.

---

## 1. Principios

1. **Una decisión por pantalla** (propuesta §10). Un botón primario por vista.
2. **La interfaz está en inglés** (D4). Sin texto en español, ni siquiera en errores.
3. **Accesible desde el primer componente:** WCAG 2.2 AA no se "agrega" al final.
4. **El estado nunca se comunica solo con color:** siempre texto o icono además del color.
5. **Móvil primero para el aprendiz** (390 de ancho de referencia, funciona a 320); **web para el tutor y el admin** (1280 de referencia, funciona a 1024).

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
| `AppShell` | Barra superior, contenido, barra inferior (aprendiz) o lateral (tutor y admin) | R0 |

---

## 4. Arquitectura de información y navegación

### 4.1 Aprendiz (móvil)

- **Barra inferior con 5 destinos**, en este orden: **Today · Read · Practice · Write · Progress** (como en los mockups).
- **Cuenta y ajustes:** no van en la barra inferior. Se abren desde el botón de perfil, arriba a la derecha de **Today** y de **Progress**, con `aria-label="Account"`. Allí están: *My data* (tutor, exportar, borrar; mockup 20), preferencias (tamaño de texto, voz, recordatorios) y *Sign out*.
- **Dentro de una actividad o sesión** (práctica, evaluación, escritura): la barra inferior se oculta para dar foco. La barra superior tiene **Back** a la izquierda, que vuelve al destino de origen, y **Pause** cuando hay progreso que guardar. Pause guarda y vuelve a Today, sin preguntas; salir nunca pierde trabajo (CU-02 \*a).
- Primera vez: tras CU-01, el aprendiz entra a la evaluación inicial (CU-02) y no ve la barra inferior hasta terminar el bloque 1.

### 4.2 Tutor y admin (web)

- **Tutor:** barra lateral con *Students* (`/tutor`), *Weekly reviews*, *Alerts* y *Account*. Sin acceso a rutas del aprendiz.
- **Admin:** barra lateral con *Accounts*, *Invitations*, *Tutor links*, *AI spend* y *Account*. Curador: *Content* (`/admin/content`).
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
12. **Audio** (desde R1): transcripción y velocidad ajustable (propuesta §10).

---

## 6. `SignIn` (R0) con este sistema

1. Título "Sign in", texto breve de la app.
2. `Button` secundario *Continue with Google* (solo si está configurado, ADR-037).
3. `TextField` *Email* (`type="email"`, `autocomplete="email"`) y `Button` primario *Email me a sign-in link*.
4. Texto: "No password needed. We will email you a link and a 6-digit code. Both work once, for 15 minutes."
5. Tras enviar: `/sign-in/check-email` con `Alert` de estado neutral (RN-59), `CodeInput` y *Send a new link*.
6. Errores con `Alert`: enlace vencido, demasiadas solicitudes, código incorrecto (cuántos intentos quedan).

Criterio de cierre: `SignIn` y `check-email` pasan axe sin violaciones, se usan solo con teclado y no tienen scroll horizontal a 320 px.
