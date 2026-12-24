# C-08 · Fichas del primer encuentro (PHaVE)

Una ficha por cada una de las 288 acepciones de la PHaVE List (Garnier y Schmitt, 2014), repartidas en seis archivos por banda de frecuencia (`band-1.yaml` a `band-6.yaml`). El esquema está en `docs/specs/primer-encuentro.md` §5.1; las imágenes, en §5.4.

| Banda | Verbos (rango) | Acepciones |
|---|---|---|
| 1 | 1–25 | 39 |
| 2 | 26–50 | 53 |
| 3 | 51–75 | 51 |
| 4 | 76–100 | 45 |
| 5 | 101–125 | 47 |
| 6 | 126–150 | 53 |

## Cómo se hicieron (v0.1.0, 2026-12-23)

- Las redactó **Claude como IA** (`source: ai`), no el script con DeepSeek que preveía la spec. El script queda para las fichas de captura (R2) y para regenerar.
- `definition_list` y `example_context` son los de la lista, sin cambios. `definition`, `example_other_register`, `partners`, `family`, `metaphor`, `now_you`, `image.prompt` e `image.search` son originales.
- **Sin revisión previa** (decisión de Pablo): todas quedan en `status: unreviewed` y se corrigen cuando alguien las reporta (CU-41).
- `learnability` no va aquí: la infiere el curador (ADR-036). Por eso la metáfora aparece donde el significado no es literal, no solo en las idiomáticas.

## Validación automática que ya pasaron

- Están todas las acepciones y ninguna sobra.
- `definition` tiene 15 palabras o menos.
- `now_you` tiene un solo hueco. Si la frase trae la partícula separada (*can ____ you back*), `gap: verb_only` y la respuesta es solo el verbo.
- De 2 a 3 `partners`.
- `example_other_register` no repite el ejemplo de la lista.

## Validación, importación y reporte (H-207)

- **Validación** (`pnpm content:validate`, 18 archivos con C-08): 6 bandas y 288
  fichas (una por acepción PHaVE, sin duplicados); esquema §5.1 con campos
  estrictos (un `answer`/`key` inesperado falla); `(rank, form, sense, band)`,
  `definition_list`, `example_context` y `usage_pct` contra la PHaVE List;
  `definition` ≤ 15 palabras; `example_other_register` distinto del contexto;
  `partners` 2–3 únicos; `family` única; `now_you` con un solo hueco `____`,
  lema base según `gap` (full = verbo base; verb_only = verbo sin partícula y la
  partícula en la frase) y sin filtrar la respuesta en la frase; `metaphor`
  obligatoria si la ficha declara `learnability: idiomatic` o la acepción PHaVE
  es idiomática (C-08 no trae learnability: la infiere el curador); `image`
  opcional pero coherente (prompt/search según source, key+alt, alt ≤ 15
  palabras); `status`/`source`/`validated_by`/`validated_at` coherentes. Si una
  copia de fixtures no incluye `content/phave/encounters`, C-08 se omite.
- **Importación** (`pnpm content:import encounters [--file <dir>]`): valida
  antes de escribir, resuelve `sense_id` por `(rank, sense, form)` (requiere
  PHaVE importada) y hace upsert idempotente en `content.encounter_cards`
  (migración `0008_content_encounters`). No pisa fichas `status='reported'` ni
  ediciones del admin sobre ellas, y no revive `image_status='reported'`.
  `content_version` = versión del YAML (`0.1.0`). Registra/actualiza la release.
- **API** (`getContent().encounters`): `list()`, `listStatuses()`,
  `getBySenseId(senseId)`, `report(senseId, { actorId? })` →
  `{ status: 'reported' | 'not_found' }`. `report` marca `status='reported'` e
  `image_status='reported'` sin borrar la ficha (idempotente) y **no escribe
  auditoría**: la ruta de practice registra `content.encounter_reported` en
  `public.audit_log` (sin PII). La cola/siembra usa `listStatuses()` para
  saltar las `reported`; `list()`/`getBySenseId()` siguen devolviendo la ficha
  para el admin. La ficha incluye `exampleContext`, `usagePct`,
  `definitionList`, `rank/sense/band`, `cardId`, `learnability` (de
  `lexical_senses`; null en baseline R1) y `image` (`key`/`alt` null y
  `status='pending'` mientras no haya imagen).
- C-08 sigue **sin revisión previa**: `status: unreviewed`, `source: ai`; la
  revisión por muestreo y las correcciones son posteriores (CU-41).
- `ipa` es opcional y hoy va vacío; la ficha funciona sin él.

## Audio (H-210 · `pnpm content:audio`)

- **Un MP3 por ficha** con la forma + el ejemplo en otro registro (`audio_key`
  singular; si el arquitecto pidiera dos, se adaptaría). Voz Azure
  `en-GB-SoniaNeural` (override `--voice`/`CONTENT_AUDIO_VOICE`), MP3 24 kHz /
  48 kbps mono.
- **Sin clave o `AI_MODE=fake`**: el comando lo dice y sale 0 sin tocar BD ni
  archivos; la ficha sigue sin botón. Para generar: `AI_MODE=real` +
  `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (`AZURE_SPEECH_ENDPOINT` para un
  HTTP falso en tests/QA). **Sin la clave real de Pablo no se ha verificado
  Azure real**; la ruta REST está probada con `fetch` falso y la ruta sin clave
  con el CLI.
- `audio_key = phave/{cardId}.mp3` en `content.encounter_cards`; el MP3 se
  guarda en local dev en `.data/content-audio/phave/{cardId}.mp3` (gitignored;
  Spaces queda para H-003) y el manifest `.data/content-audio/manifest.json`
  guarda el hash texto/voz/formato: repetir no regenera lo que no cambió; si
  cambia el texto se regenera; `--only`/`--force` para fichas concretas.
- **No revive `reported`** (ni TTS ni `audio_key` para fichas reportadas), y
  `content:import encounters` preserva un `audio_key` ya generado si el YAML no
  trae clave. `content:validate` exige que un `audio_key` del YAML sea
  `phave/{cardId}.mp3`.
- `audioUrl = /media/phave/{cardId}.mp3` en la API de content; la app sirve el
  MP3 local en `GET /media/[...key]` (solo `phave/PHV-*.mp3`). FirstEncounter
  pinta el botón si `audioUrl` llega (pass-through en planning/auth).

## Pendiente

- Imágenes: 163 con Nano Banana (Gemini) y 125 de Pexels, según `image.source`. Lista de trabajo en `../images/IMAGENES.md`. `image.key` y `image.alt` se llenan al importarlas (`pnpm content:images`, §5.4). **H-207**: `pnpm content:images` no falla sin imágenes/bucket y no sube nada; con `image.key`/`image.alt` null la ficha se muestra sin imagen.
- **Audio real**: falta la clave de Azure Speech de Pablo (nunca en el repo) y
  el bucket de Spaces (H-003) para producción; `content:audio` con clave real
  no se ha ejecutado. En local, `content:audio` sin clave deja las fichas sin
  botón (funcionan igual) y el e2e puede usar `AZURE_SPEECH_ENDPOINT` falso.
