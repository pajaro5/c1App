# E2E de R0, R1 y R1.1 (Playwright)

Verificación de H-004 (SignIn), accesibilidad de SignIn/check-email, humo de
despliegue (H-003), la evaluación inicial de R1 (H-104 bienvenida y estado,
H-105 perfil/metas/autoevaluación y Account, H-106 vocabulario y PHaVE) y el
responsive de R1.1 en PC/móvil. Los specs se llaman `*.e2e.ts` para que Vitest
(`tests/**/*.test.ts`) no los recoja.

## Qué cubre

| Spec | Escenario |
|---|---|
| `signin.e2e.ts` | Enlace mágico con invitación → sesión → `/app` (learner) y `/` → `/app`; enlace de un solo uso; código de 6 dígitos con 1 intento fallido y luego acierto (tutor → `/account`); invitación admin → `/admin`; `/admin` con learner → 403; `/account` para metas y sign out; enlace vencido (token caducado) → aviso y pedir otro; correo sin invitación → mismo mensaje neutral y sin correo en Mailpit (RN-59); Google oculto sin credenciales (ADR-037). |
| `accessibility.e2e.ts` | axe WCAG 2.2 AA sin violaciones en `/sign-in` y `/sign-in/check-email`; sin scroll horizontal a 320 px; `lang="en"`; objetivos táctiles ≥ 44 px; skip link (primer Tab + Enter → `main`); foco visible (outline ≥ 2 px); flujo completo solo con teclado hasta `/account` (rol tutor). |
| `smoke.e2e.ts` (`@smoke`) | Humo de despliegue sin Mailpit ni BD de test: `/sign-in` y `/sign-in/check-email` responden, `lang="en"`, skip link, `/api/health` con DB viva, sin errores de consola ni 5xx. Autenticado opcional con `E2E_STORAGE_STATE`. |
| `responsive.e2e.ts` | **R1.1**: geometría real a 320/390/768/1280/1920 sin scroll horizontal — `/app` con 3 bloques en fila a ≥64rem y apilados en móvil/768; `/account` 2 columnas (datos + sign out \| metas) a ≥64rem y 1 columna en móvil/768; perfil 2 columnas (perfil \| autoevaluación) a ≥64rem; vocab con columna de lectura ~40rem (nunca 416 px); contenido > 700 px a 1280/1920 y columna ~40rem a 768; SignIn sigue estrecho (~416 px) a propósito; axe a 1280 y 1920 en `/app`, Account, perfil y vocab. |
| `placement.e2e.ts` | **H-104**: `/app` (3 bloques con duración, "There is no pass or fail", progressbar 0/3), `GET /api/v1/placement/session` (learner nuevo 200, anónimo 401, tutor 403 `forbidden_role`), Pause → `/app` → "Continue block 1" retoma el ítem pendiente, y `/app` tras H-106 con la etapa 1 anunciada. **H-105**: perfil solo con teclado (minutos 3 y 90 → "Choose between 5 and 60 minutes a day", 10 descriptores, interés, sin nivel/banda/pass/fail), y Account → Goals and preferences (minutos + fecha de examen se guardan, "Your goals are saved.", perfil prefijado). **H-106**: 80 palabras y 20 phrasal verbs leídos de `content/placement/*.yaml` en runtime; 6 pseudopalabras marcadas → "Low reliability" y rango ±30 %; 9/10 y 4/10 en PHaVE → "Band 2"; verifica en BD 13 `learner_items` `recognized` con `origin=placement` y ambas tarjetas, y `placement_sessions` en curso con el resultado; axe/320 en words, phrases y result. |

Los tests de placement no copian palabras, ítems, opciones ni claves: leen el
banco en runtime (`tests/e2e/helpers/placement-content.ts`).

## Requisitos en local

1. `docker compose -f docker-compose.dev.yml up -d` (PostgreSQL y Mailpit).
2. `pnpm install` (instala Playwright; si falta el navegador:
   `pnpm exec playwright install chromium`).
3. `pnpm db:migrate` con `DATABASE_URL` en `.env` (el `.env` local de Pablo usa
   el puerto 5433; `.env.example` documenta 5432).
4. `pnpm content:import phave` (H-101): H-106 siembra `LearnerItem` recognized y
   necesita las 288 acepciones PHaVE en la BD. En CI se ejecuta tras migrar; el
   helper `ensurePhaveImported()` lo importa solo si faltan (nunca contra
   `E2E_BASE_URL`).
5. Mailpit en `localhost:1025` (SMTP) y `localhost:8025` (API/UI).
6. `pnpm seed` no es imprescindible: los tests crean sus propias invitaciones.

`pnpm test:e2e` arranca `pnpm dev --host localhost --port 5173` si no hay ya un
servidor en 5173; si hay uno levantado, lo reutiliza (salvo `CI=true`).

## Comandos

```bash
pnpm test:e2e                              # todo (SignIn + a11y + placement + @smoke local)
pnpm exec playwright test --grep "@smoke"  # solo humo (citar @ en PowerShell)
pnpm exec playwright test tests/e2e/placement.e2e.ts
pnpm exec playwright test --list
```

Humo contra producción (no arranca servidor ni necesita Mailpit/BD de test):

```powershell
$env:E2E_BASE_URL = 'https://<dominio>'
pnpm exec playwright test --grep "@smoke"
```

Variables:

| Variable | Uso |
|---|---|
| `E2E_BASE_URL` / `PROD_URL` | URL externa; si está definida, no se lanza `webServer`. |
| `DATABASE_URL` | BD de la app (local/CI, p. ej. `c1`): invitaciones de test, tokens vencidos, PHaVE y comprobaciones de H-106. |
| `MAILPIT_URL` | API de Mailpit (por defecto `http://localhost:8025`). |
| `E2E_STORAGE_STATE` | Ruta a un `storageState` de un login real (por Mailpit) para el `@smoke` autenticado. Sin ella, ese test se salta. |

`AUTH_URL=http://localhost:5173` (y `ORIGIN` si aplica) debe apuntar al servidor
local para que el enlace del correo abra la app en los tests.

## Fixtures de BD

- Cada test crea invitaciones **únicas** `e2e-<run>-<n>@example.test` (7 días,
  rol learner/tutor, o admin con capacidad `platform`) insertándolas en
  `identity.invitations` con `pg`. Es lo mismo que crea el admin al invitar:
  **no es un atajo de login** (RN-60); el login siempre se hace con el enlace o
  el código que llegan a Mailpit. Así se evita el límite de 5 enlaces por
  correo y hora (RN-57) y las colisiones entre ejecuciones.
- El test de "enlace vencido" pone `expires` en el pasado en
  `identity.verification_tokens` para simular > 15 minutos.
- `afterAll` borra las invitaciones y usuarios creados (`e2e-…@example.test`);
  `learner.*` cae por `on delete cascade`. Los tests de placement leen además la
  BD (`learner.learner_items`, `assessment.placement_sessions`) antes de limpiar.
- **No apuntes `DATABASE_URL` a una base de datos real/producción**: estos
  tests insertan y borran filas de identidad y de la evaluación.
- Los tests de integración usan `TEST_DATABASE_URL` (otra base, p. ej.
  `c1_test`): en CI los jobs `test` y `e2e` usan contenedores y bases distintas.
  No ejecutes `pnpm test` y `pnpm test:e2e` en paralelo contra la misma BD.

## Notas

- En dev, el HTML SSR aparece antes de que Svelte hidrate; los helpers esperan
  `networkidle` + dos frames antes de teclear o pulsar. Si editas código
  mientras corres los e2e, Vite puede recargar a mitad de un test (se vio un
  flake en el bucle de 80 palabras con HMR): edita con los e2e parados.
- El flujo H-106 completo (80 palabras + 20 phrasal verbs) tarda ~45 s; el test
  tiene timeout de 300 s. El resto de placement, ~10 s cada uno; el responsive
  (R1.1), ~10-15 s (varias pantallas × 5 anchos).
- El responsive R1.1 (task-14) lo cubre `responsive.e2e.ts`; ui-dev no toca
  `tests/`. Usa `helpers/layout.ts` (cajas reales, fila/columna, sin scroll
  horizontal a un ancho dado) y sustituye la suposición de columna estrecha a
  1280 que había antes en `/account` y en las pantallas del aprendiz.
- H-001 (entorno local) no tiene un test propio: `@smoke` comprueba que la app
  responde y que la BD está viva, y los e2e de SignIn/placement exigen Mailpit,
  BD y el flujo real; "ninguna credencial real" se verifica con el botón de
  Google oculto y el correo en Mailpit. El arranque desde cero es el runbook de
  H-001/H-003 y el job de CI.
- `@smoke` no fija cabeceras de seguridad: las valida el smoke de infraestructura
  contra Caddy.
