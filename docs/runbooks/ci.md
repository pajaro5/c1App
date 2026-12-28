# Runbook · CI y estrategia de pruebas (H-238)

Operación del workflow `CI` (`.github/workflows/ci.yml`) según la estrategia
equilibrada de `docs/arquitectura.md` §10.4 (**v0.4.15**, docs-v0.8.68) y
`CLAUDE.md` («Qué probar y cuándo»): cada PR ejecuta solo lo proporcional a su
riesgo, los minutos de Actions se reservan para lo que aporta valor y la suite
completa se lanza **una vez por tanda**, antes de que Pablo pruebe y antes de
desplegar.

## 1. Matriz de decisión

| PR / evento | `plan` | `static` (`pnpm check`) | `test` (`pnpm test`) | `e2e` |
|---|---|---|---|---|
| Solo `docs/**` o `*.md` (salvo `content/prompts/**`) | — | — | — | — (ningún job) |
| Solo `content/**` (salvo `content/prompts/**`) | sí | no | sí (+ `content:validate`) | no |
| Código (incluido un PR arriesgado) | sí | sí | sí (+ `content:validate` solo si toca `content/`) | `@critical` + specs de la historia |
| `workflow_dispatch` o `workflow_call` (deploy) | sí | sí | sí (+ `content:validate`) | suite completa (`pnpm test:e2e`) |

- **PR solo docs**: el workflow **no llega a arrancar** (0 jobs, 0 minutos).
- **PR solo content**: no ejecuta `pnpm check` ni e2e; valida el banco y corre
  unit/integración.
- **PR de código**: `pnpm check` + `pnpm test` + e2e `@critical` + e2e de los
  specs tocados (y de los specs que importan los helpers tocados). Objetivo:
  **≤ 20 minutos facturados** por PR.
- **Ningún PR dispara la suite completa**, toque lo que toque (§10.4 v0.4.15):
  ni migraciones, ni auth/identidad/sign-in/session, ni componentes
  compartidos/layout, ni dependencias, ni configuración de pruebas/CI, ni
  `content/prompts/**`. Si el cambio es arriesgado, **el PR añade a su historia
  los e2e de los flujos que afecta** (o se valida en local antes de la tanda).
- **`workflow_call`** (lo usa `deploy.yml` antes de construir/desplegar) y
  **`workflow_dispatch`** son los únicos eventos que ejecutan la suite completa;
  los filtros de paths no aplican a esos eventos.

### Filtro de paths del `pull_request`

`ci.yml` usa `paths` con negación, no `paths-ignore`:

```yaml
paths:
  - '**'
  - '!docs/**'
  - '!*.md'
  - '!**/*.md'
  - 'content/prompts/**'
```

Motivo: GitHub **no admite `!` en `paths-ignore`**; la forma documentada de
incluir y excluir a la vez es `paths` con patrones negativos. El resultado es
el mismo que un `paths-ignore` de `docs/**` y `*.md`, con una excepción
necesaria: **`content/prompts/**` son `.md` pero cuentan como código** (§10.4),
así que se re-incluyen al final. Un PR solo de docs/markdown no arranca ningún
job; uno de `content/prompts/*.md` sí ejecuta el camino de código. No afecta a
`workflow_call` ni a `workflow_dispatch`, que no tienen filtro de paths.
`[skip ci]` en el mensaje del commit sigue funcionando como siempre.

## 2. Clasificación: `scripts/ci-plan.mjs`

El job `plan` (checkout con historia, Node 24, sin instalar dependencias) ejecuta
`scripts/ci-plan.mjs` contra el diff del PR (`base.sha...HEAD`) y publica
outputs que consumen los demás jobs con `if:`:

```
mode=docs|content|code|full
run_check / run_content / run_test / run_e2e = true|false
e2e_mode=none|partial|full
e2e_critical=true|false
e2e_story_specs="tests/e2e/a.e2e.ts tests/e2e/b.e2e.ts"
changed_count, reasons
```

- `mode=full` (y `e2e_mode=full`) **solo** con `workflow_dispatch` o
  `workflow_call`; `reasons` es `event:<evento>`.
- En un PR, `mode` solo puede ser `docs`, `content` o `code`; `full_suite` es
  siempre `false` y `reasons` explica el caso (`docs_only`, `content_only`,
  `code`, `content`, `content_prompts_como_codigo`,
  `e2e_helper_sin_importadores`, `e2e_story:<n>`).
- El resumen del plan se ve en el **step summary** del job `plan` y en sus logs
  (`[ci-plan] ...`).

### `content/prompts/**` y `content/`

- **`content/prompts/**` cuenta como código**: un PR solo de prompts ejecuta
  `pnpm check` + `pnpm test` + `content:validate` + e2e `@critical` (no es
  content-only), sin suite completa.
- En un PR de código que además toca `content/`, `run_content=true` añade
  `content:validate` (en `static`); en un PR de código sin `content/` no se
  ejecuta `content:validate`.
- Los docs (`docs/**`, `*.md`) no cuentan para decidir el modo si van
  acompañados de otros ficheros.

### e2e de la historia y helpers

- Specs `tests/e2e/**/*.e2e.ts` tocados por el PR → se ejecutan completos.
- Si el PR toca un helper/apoyo de `tests/e2e/` (p. ej.
  `tests/e2e/helpers/stage1.ts`), se incluyen los specs que lo importan,
  transitivamente, siguiendo los `import` relativos del grafo de `tests/e2e/`
  (`buildE2eGraph`/`transitiveImports` en `scripts/ci-plan.mjs`).
- Si un apoyo tocado no lo importa ningún spec (o fue borrado), se ejecuta
  **toda la suite e2e** (fallback conservador; queda en `reasons` como
  `e2e_helper_sin_importadores`).
- Un spec borrado no se intenta ejecutar; los `@critical` del resto siguen
  corriendo.
- En el job `e2e`, primero se ejecutan los `@critical` de toda la suite
  (`playwright test --grep "@critical"`) y después los **no críticos** de los
  specs de la historia (`playwright test --grep-invert "@critical"
  --pass-with-no-tests <specs>`); así no se repiten tests y un spec cuyos tests
  son todos `@critical` no falla por «no tests found».

### e2e `@critical` (8 tests, 6 specs)

Cubre los cuatro flujos nucleares de §10.4 con los tests representativos
reales; no es la suite entera ni los casos límite (esos llegan con el spec de la
historia o con la suite completa):

| Área | Spec | Test(s) etiquetados |
|---|---|---|
| Inicio de sesión | `signin.e2e.ts` | enlace mágico con invitación (crea sesión); código de 6 dígitos (erróneo → correcto inicia sesión) |
| Evaluación inicial | `placement.e2e.ts` | H-104/H-105 perfil accesible con teclado; H-106 vocabulario y PHaVE |
| Evaluación inicial | `stage1.e2e.ts` | H-107 etapa 1: 8/12 → etapa 2 difícil (ruta principal) |
| Evaluación inicial | `placement-result.e2e.ts` | H-108 resultado + plan provisional + Today |
| Primer encuentro | `first-encounter.e2e.ts` | H-207 FirstEncounter (ficha, 2 fallos→copia, frase propia, report, RN-01) |
| Sesión de práctica | `session.e2e.ts` | H-203/H-204 Today → práctica (4 actividades, pausa/retoma) → cierre |

Los tags usan la opción de Playwright `{ tag: '@critical' }` en el segundo
argumento de `test(...)`; `--grep "@critical"` los selecciona. Al añadir un test
crítico nuevo, mantener el conjunto pequeño (flujos nucleares; no casos límite,
admin ni accesibilidad exhaustiva). Comprobación sin ejecutar e2e:

```bash
E2E_BASE_URL=http://127.0.0.1:1 pnpm exec playwright test --list --grep "@critical"
```

## 3. Jobs

- **`plan`** (H-238): calcula la clasificación y escribe outputs; su fallo
  bloquea el resto (mejor fallar que ejecutar de menos). También escribe el
  resumen en `$GITHUB_STEP_SUMMARY`.
- **`static`**: `pnpm check` (svelte-check + eslint + arquitectura) y
  `content:validate` si `run_content=true` (toca `content/` o suite completa).
- **`test`**: migraciones + PHaVE + `pnpm test` en `c1_test` (PostgreSQL 17
  aislado). En PR solo content ejecuta aquí `content:validate` (no hay job
  `static`).
- **`e2e`**: PostgreSQL `c1` + Mailpit + imports (PHaVE, C-08 encounters,
  C-07 frames) + Chromium; luego:
  - `e2e_mode=partial` (PR de código): `@critical` y e2e de la historia;
  - `e2e_mode=full` (`workflow_dispatch` / `workflow_call`): `pnpm test:e2e`.
  - Artefactos (`playwright-report/`, `test-results/`) si falla.
- Los jobs `test` y `e2e` usan contenedores PostgreSQL distintos (`c1_test` y
  `c1`); no comparten base.
- `workflow_call` desde `deploy.yml` ejecuta la suite completa antes de
  construir la imagen; el deploy sigue siendo manual
  (`workflow_dispatch` de `Deploy production`).

## 4. Lanzar la suite completa

**Antes de una tanda de Pablo o antes de desplegar** (nunca desde un PR):

1. GitHub → **Actions** → **CI** → **Run workflow** → rama `main` → **Run
   workflow**. O por CLI:

   ```bash
   gh workflow run ci.yml --ref main
   gh run list --workflow=ci.yml --limit 5
   gh run watch <run-id>
   ```

2. El plan de un `workflow_dispatch` es `full`: `plan` + `static` + `test` +
   `e2e` con `pnpm test:e2e` (todos los specs; los `@smoke` sin
   `E2E_STORAGE_STATE` se saltan y `h205-offline.e2e.ts` es build-only, se salta
   en CI).
3. Si un PR es arriesgado, **no** se lanza la suite completa desde el PR: se
   añaden a la historia los e2e de los flujos afectados (specs tocados) y, si
   hace falta, se ejecuta la suite completa en local o se espera a la tanda.

**En local** (equivalente, requiere PostgreSQL/Mailpit del `docker-compose.dev`
y `.env`):

```bash
pnpm check
pnpm content:validate
pnpm test
pnpm test:e2e                      # suite completa
E2E_OFFLINE_BUILD=1 pnpm test:e2e  # incluye h205-offline contra build (receta en pwa.md §5.3)
pnpm exec playwright test --grep "@critical"   # solo críticos
```

El deploy (`Deploy production`, manual) llama a `ci.yml` vía `workflow_call`, que
también ejecuta la suite completa.

## 5. Endurecimiento de H-401 bis (seek de audio)

`tests/e2e/h401bis-review-player.e2e.ts` comprobaba «sigue sonando tras seek <
fin» con `waitForTimeout(260)` y `currentMs > 300`; en headless el reloj del
audio a veces reportaba 208/228 ms y el test fallaba de forma intermitente sin
un fallo real. Ahora:

```ts
await expect
  .poll(async () => currentMs(page, 'LX1'), { timeout: 10_000, message: 'sigue sonando tras seek < fin' })
  .toBeGreaterThan(300);
```

Se mantiene la exigencia funcional (el estado sigue `playing` y la posición
avanza por encima de 300 ms tras el seek < fin), pero se espera con polling en
lugar de un timeout fijo.

## 6. Coste y aceptación

- Objetivo por PR de código ordinario: **≤ 20 minutos facturados** (suma de
  jobs). El plan evita `content:validate` si no toca contenido y el e2e
  completo; el job `e2e` parcial ejecuta `@critical` + specs de la historia.
- Ningún PR paga la suite completa: la suite completa (casi una hora) solo se
  paga en `workflow_dispatch` (una vez por tanda) o en el deploy
  (`workflow_call`).
- No hay branch protection: **no se fusiona con un check en rojo**. Un PR de
  docs-only no genera checks (no queda nada «pending» que bloquee).
- Un fallo de la suite completa se corrige antes de entregar la tanda a Pablo
  (§10.4).
- Riesgo aceptado: una regresión en un flujo poco usado puede aparecer al final
  de la tanda y no en su PR; por eso la suite completa es obligatoria antes de
  cada tanda y de cada deploy, y los cambios arriesgados añaden los e2e de los
  flujos que afectan.

## 7. Verificación local de la estrategia

```bash
pnpm exec vitest run tests/unit/ci/ci-plan.test.ts   # casos de clasificación (sin GitHub)
node scripts/ci-plan.mjs --files <lista.txt> --json  # inspeccionar un plan concreto
E2E_BASE_URL=http://127.0.0.1:1 pnpm exec playwright test --list --grep "@critical"
```

Para validar el YAML:

```bash
actionlint .github/workflows/ci.yml .github/workflows/deploy.yml
# alternativa sin instalación:
docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:latest
```

Los tests del plan cubren: docs-only, content-only, `content/prompts` como
código, código ordinario, código con `content/`, que **ningún PR** (tampoco
migraciones/auth/identidad/sign-in/session/componentes/layout/dependencias/CI)
dispara la suite completa, specs y helpers (directos/transitivos/borrados/sin
importadores), `workflow_dispatch`/`workflow_call` (únicos `full`), salida
`--github-output` y resumen.

## 8. Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Un PR de código no ejecuta e2e | `plan` no vio el diff esperado (base/head) o el PR es docs-only | Mira el step summary/log del job `plan` (`mode`, `reasons`, `changed_count`); comprueba el diff contra `base.sha`. |
| Un helper de e2e tocado no ejecuta el spec que falla | El spec lo importa de forma dinámica o vía ruta no relativa | El fallback conservador ejecuta toda la suite e2e si el apoyo no tiene importadores estáticos; si aun así falta, añade el spec al PR o ejecuta la suite completa en local. |
| Un PR arriesgado no ejecuta la suite completa | Es lo esperado desde §10.4 v0.4.15: ningún PR la dispara | Añade a la historia los e2e de los flujos afectados; si hace falta, `workflow_dispatch` en `main` antes de la tanda. |
| `content/prompts/*.md` no arranca CI | Se cambió el filtro `paths` y se perdió la re-inclusión | Mantén `content/prompts/**` **después** de `!**/*.md`; `tests/unit/ci/ci-plan.test.ts` cubre el caso. |
| PR de docs con checks «pending» | Antes había branch protection; ahora no hay checks para docs-only | No hay nada que esperar; si hiciera falta, `workflow_dispatch` o un commit con cambio real. |
| La suite completa falla y no sé si es del PR | Se ejecutó con `workflow_dispatch` o desde deploy, no por un PR | Revisa el job `plan` (`event`, `mode=full`); corrige el fallo (no se fusiona en rojo) o repite en `main` para comparar. |
| Un `@critical` no aparece con `--grep` | El tag se puso en un `test.describe` con sintaxis distinta o no se añadió `{ tag: '@critical' }` | Ejecuta `playwright test --list --grep "@critical"` y revisa el segundo argumento de `test(...)`. |

## 9. No verificado

- El PR **#104** (H-238) es un PR de código: su CI ejecuta check + test + e2e
  `@critical` + e2e de la historia (specs tocados). El run y sus conteos quedan
  en el propio PR; el repo volvió a ser público y Actions estuvo bloqueado por
  billing durante la sesión (reintentar con el workflow actualizado; no vale
  relanzar un run viejo).
- `workflow_call` desde `Deploy production` no se ha ejecutado (sin secretos de
  deploy); `workflow_dispatch` sí se puede lanzar a mano tras el merge.
- El deploy real y el smoke contra Caddy/Droplet siguen pendientes de
  credenciales (`despliegue.md` §9).
- Los e2e build-only (`h205-offline.e2e.ts`) no entran en la suite de CI; se
  ejecutan con `E2E_OFFLINE_BUILD=1` contra `pnpm build` (ver `pwa.md` §5.3).
