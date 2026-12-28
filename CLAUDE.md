# CLAUDE.md — App C1 Advanced

Guía para Claude Code. Léela completa antes de cambiar código.

## Qué es este proyecto
App para preparar el examen Cambridge C1 Advanced. Dos roles: **aprendiz** (PWA móvil, funciona sin conexión) y **admin** (consola `/admin`); el tutor es la IA (ADR-041, `docs/specs/tutor-ia.md`); una cuenta = un rol en el MVP (ADR-035). **La rama `main` de este repositorio es la única fuente de verdad.** Antes de empezar, lee `docs/CHANGELOG.md` (qué cambió y qué revisar) y usa `git log -- docs/` o `git diff <tag-anterior>..main -- docs/` para ver el detalle. Documentos de referencia, en este orden de autoridad:
1. `docs/propuesta.md` — producto y pedagogía (reglas que no se negocian).
2. `docs/casos-de-uso.md` — requisitos, reglas de negocio (RN-xx) y criterios de aceptación.
3. `docs/arquitectura.md` — módulos, datos, despliegue, ADRs.
4. `docs/backlog-mvp.md` — qué construir y en qué orden: historias (H-xxx) con criterios Gherkin y pantalla.
5. `docs/mockups/` — pantallas de referencia (390 × 844 para el aprendiz).

Las especificaciones de `docs/specs/` detallan estos documentos. Para todo lo que toque al tutor, mandan `docs/specs/tutor-ia.md` y `docs/specs/reparto-papeles.md` (ADR-041, ADR-042): cualquier texto o Gherkin que suponga un **tutor humano** (en specs, propuesta o mockups) es historia, no requisito, y no se escriben tests a partir de él.

Si una tarea contradice estos documentos, **detente y pregunta**; no improvises.

## Stack
SvelteKit (`adapter-node`) · TypeScript estricto · PostgreSQL + Drizzle · pg-boss · Zod · Dexie (IndexedDB) · ts-fsrs · Auth.js · Vitest · Playwright · pnpm.

## Comandos
```bash
docker compose -f docker-compose.dev.yml up -d   # PostgreSQL y Mailpit
pnpm install
pnpm db:migrate        # aplicar migraciones
pnpm seed              # usuarios de prueba, PHaVE, banco mínimo
pnpm dev               # app (http://localhost:5173) + worker en desarrollo
pnpm dev:web           # solo la web (E2E y casos que lanzan su propio worker)
pnpm worker            # worker en primer plano (o `-- --once`); `pnpm dev` ya lo arranca
pnpm test              # unidad + integración
pnpm test:e2e          # Playwright
pnpm check             # tipos + lint + test de arquitectura
pnpm content:validate  # valida los bancos de content/ (ADR-033)
```
Por defecto `AI_MODE=fake`: los adaptadores de LLM y ASR son falsos y deterministas. No actives los reales sin que se pida.

## Estructura y reglas de dependencias
- Módulos en `src/lib/server/modules/<módulo>/{domain,application,infrastructure}`.
- `domain` no importa nada externo. `application` usa `domain` y puertos (`src/lib/server/ports`). `infrastructure` implementa puertos y acceso a datos. Las rutas solo llaman a `application`.
- **Un módulo nunca consulta las tablas de otro.** Usa su API de `application` o un evento del outbox.
- Código compartido cliente/servidor en `src/lib/shared` (FSRS, esquemas Zod, guardas del plan).

## Reglas del dominio que el código debe respetar
- El SRS programa **acepciones** (`LexicalSense`) o **estructuras** (`GrammarStructure`), nunca formas sueltas.
- Cada ítem tiene **dos pistas FSRS**: receptiva y productiva. Reconocimiento → receptiva. Recuerdo y producción → productiva. El estado de dominio solo avanza con la productiva (RN-04, RN-36).
- Toda `Task` lleva `exam_target` (ADR-012). Sin él, la tarea no se crea.
- Guardas del plan (ADR-021): ninguna destreza < 10 %; motivación ≤ 10 %; límite de ítems nuevos; ensayo al menos 1 de cada 3 semanas. Se validan en el servidor.
- **La IA nunca escribe la producción del estudiante** (ADR-016): solo marcos y ejemplos con otro contenido.
- La evaluación IA es la definitiva; el estudiante puede impugnarla y decide un panel IA (ADR-041, ADR-042).
- Los intentos son **append-only** con id generado en el cliente (ADR-028).
- El texto del libro del estudiante es privado y nunca entra al banco compartido (ADR-010).

## Cómo trabajar
- Trabaja **una historia del backlog a la vez, en su orden**. No empieces una historia cuyas dependencias (incluida la pista de contenido C-xx) no estén terminadas.
- Antes de implementar un caso de uso, lee su especificación y sus criterios de aceptación en el documento de casos de uso.
- **Primero el test:** traduce los escenarios Gherkin a tests (integración o e2e) antes del código.
- Migraciones: siempre con Drizzle; nunca edites una migración ya aplicada.
- Eventos: escríbelos en `outbox` dentro de la misma transacción; manejadores idempotentes.
- Salidas del LLM: valida con Zod; un reintento; si falla, deja la evaluación pendiente.
- Nada de datos personales en logs.
- Interfaz: una decisión por pantalla; botones reales (`<button>`, `<a>`); objetivos táctiles ≥ 44 px; WCAG 2.2 AA; textos del aprendiz en inglés. Tokens, componentes y navegación: `docs/ux/design-system.md` (no escribir colores ni medidas sueltas).
- Contenido (bancos de ítems, muestras ancla, subdestrezas) va en `content/` como datos versionados y se valida con `pnpm content:validate` (ADR-033). No lo escribas tú: lo redacta Claude en la pista de contenido y lo valida según `docs/specs/reparto-papeles.md` (ADR-042: la IA juzga el inglés, Pablo lo pedagógico); usa el banco falso de `pnpm seed` mientras tanto. **No muestres ítems ni claves del banco** en PR, Kanban ni mensajes: Pablo es estudiante.
- Commits pequeños con mensaje en español que cite la historia y el caso de uso: `H-201 (CU-14): registrar intento en la pista productiva`.

## Qué probar y cuándo (decisión de Pablo, `arquitectura.md` §10.4)
- **No repetir en local lo que corre CI:** al programar, solo los tests de la historia; el resto del PR lo corre CI.
- **No esperar parado:** con el PR abierto, se empieza la siguiente historia; se fusiona cuando esté verde.
- **Tanda:** todo lo encargado junto (hoy: Write y worker, y H-308 a H-317). La suite completa va una sola vez, al final.
- PR solo de documentos: `node scripts/check-docs-cu-h.mjs` (y `pnpm content:validate` si toca `content/`) en local; `[skip ci]` en el mensaje del commit.
- PR de código: `pnpm check`, `pnpm test`, e2e `@critical` y e2e de la historia.
- Suite e2e completa: **solo por tanda**, antes de que Pablo pruebe y antes de desplegar; en local o con `workflow_dispatch`. Ningún PR la dispara; si el cambio es arriesgado, añade los e2e de los flujos que afecta.
- Los minutos de Actions son limitados: agrupa commits antes de `push`. No fusiones con un check en rojo (GitHub no lo impide en este repo).

## Definición de "terminado"
- Antes de empezar, la historia cita las secciones de spec que implementa; si una spec pide algo que ningún criterio cubre, avisa en la tarjeta (`docs/trazabilidad.md`).
- Criterios de aceptación del caso de uso cubiertos por tests que pasan.
- `pnpm check` sin errores.
- Políticas de acceso probadas si el cambio expone datos de un estudiante.
- La historia queda marcada como terminada en el backlog.
- Documentación actualizada si cambió una regla o una decisión.
