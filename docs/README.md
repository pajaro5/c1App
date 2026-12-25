# Documentación de la app C1 Advanced

Lo que está en la rama `main` manda. Cada versión publicada tiene un tag (`docs-v0.8`, …); los nombres de archivo no llevan versión.

| Archivo | Qué es |
|---|---|
| `propuesta.md` | Propuesta de diseño: pedagogía, modelo de datos, ADR, stack, hoja de ruta |
| `casos-de-uso.md` | Casos de uso, reglas de negocio y criterios; §4.1 enlaza cada caso con sus historias y su pantalla |
| `arquitectura.md` | Arquitectura: SvelteKit + TypeScript + PostgreSQL, DigitalOcean; plan por iteraciones (§15); identidad y roles (§11.1, ADR-035) |
| `backlog-mvp.md` | Backlog del MVP: historias en orden de construcción, criterios Gherkin, pantallas, pista de contenido y ritmo a un año |
| `CHANGELOG.md` | Qué cambió en cada versión y qué revisar |
| `CLAUDE.md` | Instrucciones para Claude Code cuando trabaje en el repositorio |
| `referencias/garnier2014-PHaVE.pdf` | Lista PHaVE de phrasal verbs (Garnier y Schmitt, 2014) |
| `specs/srs.md` | Especificación ejecutable de estados de dominio, FSRS (parámetros y mapeo) y generador de cola y sesión (P0-12, P0-17) |
| `specs/ontologia.md` | Ontología de ítems (acepciones, marcos funcionales, estructuras) y ExamTarget = parte + subdestrezas de C-03 (P0-13, ADR-038) |
| `specs/sync.md` | Sincronización offline: política por entidad, push/pull, recálculo en el servidor, varios dispositivos, conflictos de borradores (P0-16) |
| `specs/api-eventos.md` | Convenciones de la API (`/api/v1`, Zod, errores), endpoints y mutaciones de R0–R1, catálogo de eventos, outbox y reintentos (P0-15) |
| `specs/voz.md` | Servicios de voz (ADR-034): Azure principal y Google de respaldo, prosodia solo en `en-US`, puertos, presupuesto, fallback, retención y variables (P0-27) |
| `specs/llm.md` | Proveedor de LLM (ADR-039): DeepSeek, modelos por uso, costo, minimización de datos, autorización, fallos y calibración (P0-27) |
| `specs/primer-encuentro.md` | Captura, triage, acepción, propuesta de chunk y ficha del primer encuentro; contenido C-08 (P0-28) |
| `specs/pwa-seguridad.md` | Seguridad de la PWA (ADR-040): caché del service worker, sesión sin conexión, borrado local, revocación, CSP y tests de seguridad (P0-11) |
| `specs/plan.md` | Plan en capas: reparto por brechas entre las 5 destrezas, slots, género de escritura, capas, vigencias y guardas, con ejemplos numéricos (P0-20) |
| `specs/puntuacion.md` | Conversión a la Cambridge English Scale, estimaciones con intervalo (Kalman), global y grado, trayectoria y alerta, dominio por subdestreza, `ScoreBand` y métricas (P0-19) |
| `specs/evaluacion.md` | Rúbricas, esquema JSON con citas verificadas, prompts versionados, anclas y set de calibración, métricas y puerta, feedback y "¿por qué?", impugnación (P0-18) |
| `specs/placement.md` | Evaluación inicial: bloque 2 (H-401: etapa 2 UoE 1–4 + Reading 5, Listening 1/3, review) y bloque 3 Writing (H-402: PW-1, 25 min, bandas IA, estructuras C1 usadas/evitadas) |
| `specs/autorizacion.md` | Vínculo tutor–estudiante (ciclo, alcance, revocación), códigos 401/403/404, comentarios CU-53, matriz de autorización, auditoría y tests (P0-08) |
| `specs/privacidad.md` | Ley aplicable, inventario y retención de datos, consentimientos, exportar, borrar (gracia, módulos, copias), cuentas inactivas, operador e incidentes (P0-09) |
| `specs/notificaciones.md` | Canales, catálogo de avisos por rol, recordatorio diario, ciclo de la revisión semanal (días 7 y 10), modo evaluación inicial, sin tutor, preferencias y entrega (P0-10) |
| `politica-contenido.md` | Material de Cambridge, ítems del LLM, libro demo original, texto del libro del estudiante, OCR y Kindle (R7), idioma y variedades (P0-26) |
| `ux/estados-y-copy.md` | Mockups nuevos, matriz pantalla × estado, glosario de la interfaz, reglas de copy y datos de demo (P0-30, P0-31) |
| `specs/tutor-ia.md` | **ADR-041: el tutor es la IA, sin tutor humano.** Qué hace el tutor IA, revisión semanal, evaluación sin revisión humana, roles y qué cambia en cada documento. Manda sobre cualquier texto que suponga un tutor humano |
| `specs/reparto-papeles.md` | **ADR-042: la IA juzga el inglés, Pablo lo pedagógico.** Quién valida bancos, impugnaciones, calibración y contenido. Pablo no ve ítems ni claves del banco |
| `specs/funciones-estructuras.md` | **C-07:** marcos funcionales y estructuras C1: siembra en 2 olas, activación por noticing, `use` obligatorio, cohesión invisible (RN-93 a RN-96) y turno nuevo C-07 en Practice (H-305, §7) |
| `specs/lectura-escritura.md` | Libro y pasaje, preguntas del capítulo con validador, plan, producción semanal y pasada de mejora (P0-23) |
| `specs/practica-examen.md` | Validación del banco, práctica por partes, estrategia, mapa de conocimiento y repertorio (P0-23) |
| `specs/consola-tutor.md` | Señales y orden del panel, detalle del estudiante, tareas del tutor, decisión propuesta de la revisión semanal y tabla de spec y Gherkin por CU (P0-22) |
| `specs/modelo-datos.md` | Modelo de datos físico v1: convenciones, inventario de tablas con su spec, DDL que faltaba para R1, versionado, ER y tests de migración (P0-14) |
| `ux/design-system.md` | Design system mínimo: tokens, componentes base, navegación por rol y lista de accesibilidad WCAG 2.2 AA (P0-29). Manda sobre los mockups |
| `../scripts/check-docs-cu-h.mjs` | Comprueba la consistencia CU↔H entre `backlog-mvp.md` y `casos-de-uso.md` §4.1 (R-05): `node scripts/check-docs-cu-h.mjs` desde la raíz |
| `mockups/` | Mockups de pantallas (24 vigentes; los 5 del tutor humano están en `mockups/_obsoletos/` por ADR-041, y `TutorLearnability` pasó a `CuratorLearnability`). Los históricos se abren en cualquier navegador gracias a `support.js`; los tres anexos v0.8.44 (`Desktop`, `ConsentLegal`, `PlacementBlock2`) son HTML estático sin `support.js` y se abren igual |

## Supuestos y decisiones abiertas

- **D6 (fecha del examen):** sin fecha fija; se trabaja con un horizonte de un año (≈ diciembre de 2027).
- **Cerradas en v0.8.5:** D1 uso particular con piloto cerrado (hasta 20 adultos, sin pagos); D3 inteligibilidad y prosodia; D4 sin español en la app; D7 ambas variedades con coherencia; D12 lectura primero.
- D8 (licencias) está cerrada: uso libre con cita obligatoria.

## Mockups

Las pantallas del aprendiz miden 390×844 (móvil); las de escritorio, 1280 de ancho (web). La política de escritorio está en `docs/ux/design-system.md` §4.4 y se enseña en `Desktop.dc.html`. El original interactivo de las pantallas 1 a 13 está en
https://claude.ai/artifact/PsFCHNDi4cxKhNGYfs3sYw

| # | Archivo | Pantalla | Historias |
|---|---|---|---|
| 1 | `Main.dc.html` | Today | H-204, H-208 |
| 2 | `Reader.dc.html` | Reader + capture | H-302, H-303 |
| 3 | `FirstEncounter.dc.html` | First encounter | H-304 |
| 4 | `Practice.dc.html` | Practice (UoE Part 3) | H-203, H-702 |
| 5 | `Comprehension.dc.html` | Chapter questions | H-501 |
| 6 | `Creative.dc.html` | Creative writing | H-503 |
| 7 | `Progress.dc.html` | C1 progress | H-206, H-704 |
| 8 | `Upgrade.dc.html` | Upgrade pass (v0.3) | H-504 |
| 9–11 | *(obsoletos, en `_obsoletos/`)* | Tutor · my students, student plan, knowledge map | — |
| 12 | `PlacementStart.dc.html` | Starting assessment (v0.7) | H-104, H-401 |
| 13 | `PlacementResult.dc.html` | Starting point and plan (v0.7) | H-108, H-404 |
| 14–15 | *(obsoletos, en `_obsoletos/`)* | Tutor · weekly review, review a production | — |
| 16 | `PlacementVocab.dc.html` | Vocabulary check (v0.8) | H-106 |
| 17 | `SessionClose.dc.html` | Session close (v0.8) | H-204 |
| 18 | `WritingPlan.dc.html` | Plan before writing (v0.8) | H-502 |
| 19 | `SignIn.dc.html` | Sign in (v0.8) | H-004 |
| 20 | `MyData.dc.html` | My data: AI, export, delete (v1.1) | H-608 |
| 21 | `Desktop.dc.html` | Desktop policy: Today/Progress 2-col, Admin sidebar, SignIn justified (v0.8.44) | #225 (task-69) |
| 22 | `ConsentLegal.dc.html` | Privacy notice (1280/390), LLM consent, legal version with TOC/print (v0.8.44) | #226 (task-70), H-306 |
| 23 | `PlacementBlock2.dc.html` | Stage 2, Listening (max 2 plays), Writing reduced (timer/bands/structures) (v0.8.44) | #227 (task-71), H-401, H-402 |

`canvas.json` guarda la disposición del lienzo, con las 15 pantallas vigentes de la v0.8. Las de la v0.8.32 en adelante (`Review`, `Feedback`, `Speaking`, `MyMap`, `CuratorLearnability`, `WeeklyReview`) y los anexos v0.8.44 (`Desktop`, `ConsentLegal`, `PlacementBlock2`) se abren sueltos.

Las versiones anteriores a este repositorio (propuesta y casos de uso v0.2 a v0.7, arquitectura v0.1 y v0.2, backlog v0.1) quedan fuera; no se usan para trabajar.
