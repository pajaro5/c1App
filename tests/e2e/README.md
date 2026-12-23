# E2E de R0 (Playwright)

Verificación de H-004 (SignIn), accesibilidad de SignIn/check-email y humo de
despliegue (H-003). Los specs se llaman `*.e2e.ts` para que Vitest
(`tests/**/*.test.ts`) no los recoja.

## Qué cubre

| Spec | Escenario |
|---|---|
| `signin.e2e.ts` | Enlace mágico con invitación → sesión → `/account`; enlace de un solo uso; código de 6 dígitos con 1 intento fallido y luego acierto; invitación admin → `/admin`; `/admin` con learner → 403; sign out; enlace vencido (token caducado) → aviso y pedir otro; correo sin invitación → mismo mensaje neutral y sin correo en Mailpit (RN-59); Google oculto sin credenciales (ADR-037). |
| `accessibility.e2e.ts` | axe WCAG 2.2 AA sin violaciones en `/sign-in` y `/sign-in/check-email`; sin scroll horizontal a 320 px; `lang="en"`; objetivos táctiles ≥ 44 px; skip link (primer Tab + Enter → `main`); foco visible (outline ≥ 2 px); flujo completo solo con teclado hasta `/account`. |
| `smoke.e2e.ts` (`@smoke`) | Humo de despliegue sin Mailpit ni BD de test: `/sign-in` y `/sign-in/check-email` responden, `lang="en"`, skip link, `/api/health` con DB viva, sin errores de consola ni 5xx. Autenticado opcional con `E2E_STORAGE_STATE`. |

## Requisitos en local

1. `docker compose -f docker-compose.dev.yml up -d` (PostgreSQL y Mailpit).
2. `pnpm install` (instala Playwright; si falta el navegador:
   `pnpm exec playwright install chromium`).
3. `pnpm db:migrate` con `DATABASE_URL` en `.env` (el `.env` local de Pablo usa
   el puerto 5433; `.env.example` documenta 5432).
4. Mailpit en `localhost:1025` (SMTP) y `localhost:8025` (API/UI).
5. `pnpm seed` no es imprescindible: los tests crean sus propias invitaciones.

`pnpm test:e2e` arranca `pnpm dev --host localhost --port 5173` si no hay ya un
servidor en 5173; si hay uno levantado, lo reutiliza (salvo `CI=true`).

## Comandos

```bash
pnpm test:e2e                              # todo (SignIn + a11y + @smoke local)
pnpm exec playwright test --grep "@smoke"  # solo humo (citar @ en PowerShell)
pnpm exec playwright test tests/e2e/signin.e2e.ts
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
| `DATABASE_URL` | BD donde se crean las invitaciones de test y se vencen tokens (solo SignIn). |
| `MAILPIT_URL` | API de Mailpit (por defecto `http://localhost:8025`). |
| `E2E_STORAGE_STATE` | Ruta a un `storageState` de un login real (por Mailpit) para el `@smoke` autenticado. Sin ella, ese test se salta. |

`AUTH_URL=http://localhost:5173` (y `ORIGIN` si aplica) debe apuntar al servidor
local para que el enlace del correo abra la app en los tests.

## Fixtures de BD (solo SignIn)

- Cada test crea invitaciones **únicas** `e2e-<run>-<n>@example.test` (7 días,
  rol learner/tutor, o admin con capacidad `platform`) insertándolas en
  `identity.invitations` con `pg`. Es lo mismo que crea el admin al invitar:
  **no es un atajo de login** (RN-60); el login siempre se hace con el enlace o
  el código que llegan a Mailpit. Así se evita el límite de 5 enlaces por
  correo y hora (RN-57) y las colisiones entre ejecuciones.
- El test de "enlace vencido" pone `expires` en el pasado en
  `identity.verification_tokens` para simular > 15 minutos.
- `afterAll` borra las invitaciones y usuarios creados (`e2e-…@example.test`).
- **No apuntes `DATABASE_URL` a una base de datos real/producción**: estos
  tests insertan y borran filas de identidad.

## Notas

- En dev, el HTML SSR aparece antes de que Svelte hidrate; los helpers esperan
  `networkidle` + dos frames antes de teclear o pulsar. Si editas código
  mientras corres los e2e, Vite puede recargar a mitad de un test: vuelve a
  ejecutar.
- H-001 (entorno local) no tiene un test propio: `@smoke` comprueba que la app
  responde y que la BD está viva, y los e2e de SignIn exigen Mailpit y el
  flujo real; "ninguna credencial real" se verifica con el botón de Google
  oculto y el correo en Mailpit. El arranque desde cero es el runbook de
  H-001/H-003 y el job de CI.
- `@smoke` no fija cabeceras de seguridad: las valida el smoke de infraestructura
  contra Caddy.
