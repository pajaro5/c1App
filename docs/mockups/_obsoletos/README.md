# Mockups obsoletos (ADR-041)

Estas cinco pantallas eran de la consola del tutor humano. Desde ADR-041 (v0.8.33) no hay tutor humano: el tutor es la IA (`docs/specs/tutor-ia.md`). **No se construyen.** Se guardan solo como referencia de diseño.

| Mockup | Lo reemplaza |
|---|---|
| `TutorRoster`, `TutorStudent` | Nada: no hay lista de estudiantes ni panel por excepción. Las señales las usa el tutor IA (consola-tutor.md §2) |
| `TutorMap` | `MyMap`, del estudiante |
| `TutorWeeklyReview` | `WeeklyReview`, del estudiante (el tutor IA decide y explica) |
| `TutorProductionReview` | Nada: la evaluación IA es definitiva; las impugnaciones van a la cola del curador |

`TutorLearnability` pasó a `../CuratorLearnability.dc.html` (pantalla del curador en `/admin/content`).
