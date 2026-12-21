# c1App

App para preparar el examen Cambridge C1 Advanced.

## Fuente de verdad

- **La rama `main` manda.** Lo que no está aquí no es de trabajo.
- Documentación en `docs/` con nombres sin versión. Cada versión publicada lleva un tag `docs-vX.Y[.Z]`.
- `docs/CHANGELOG.md` dice, para cada tag, **qué cambió, qué revisar y qué tarjetas del tablero afecta**.
- Para ver qué cambió desde tu última revisión: `git diff <tag-que-revisaste>..main -- docs/`.

## Cómo trabajamos con el tablero

1. Cada observación del equipo cita el tag o commit que revisó, por ejemplo `[docs-v0.8.1]`.
2. Las respuestas de Claude empiezan con `CL`.
3. Un cambio de documentación entra por *pull request*, se registra en el CHANGELOG y recibe un tag nuevo.

## Contenido

- `CLAUDE.md`: guía para Claude Code.
- `docs/`: propuesta, casos de uso, arquitectura, backlog, mockups y referencias.
