# Fixtures R5 · H-801 (desarrollo/QA)

Datos **sintéticos** para construir y revisar H-801 sin mergear/copiar C-12 del PR #130.

- `listening-bank/listening-bank.yaml`: 2 extractos (`FX01` Part 1, `FX02` Part 4), `status: draft`, `plays: 2`.
  - Part 1: 2 ítems con `prompt/options(4)/answer/explanation/subskill/difficulty`.
  - Part 4: 2 tareas con `options(8)` y `answers` (5), sin `explanation`/`difficulty` (igual que C-12 real).
- `listening-bank/audio/fx01.wav` y `fx02.wav`: tono sintético de 0,6 s (no es audio de examen).

Uso local (dev/QA cuando aplique):

```powershell
$env:R5_CONTENT_DIR = "tests/fixtures/r5"
pnpm dev
# /app/practice/listening y /app/practice/listening/FX01 (o FX02)
Remove-Item Env:R5_CONTENT_DIR
```

`R5_CONTENT_DIR` puede ser el root que contiene `listening-bank/` o directamente la carpeta `listening-bank`. Sin la variable, el loader lee `content/listening-bank/` cuando exista (tras mergear el PR #130); si no existe, el índice queda vacío.

No hay claves/ítems reales aquí. El fixture no pretende pasar `content:validate --content-dir` (ese CLI exige un content root completo); el validador de listening bank se ejecuta al cargar el fixture con `R5_CONTENT_DIR`. Sin tests/e2e en H-801: solo `pnpm check` (regla QA vigente).
