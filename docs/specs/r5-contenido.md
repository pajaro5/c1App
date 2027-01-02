# Contenido de R5 · C-12, C-13 y C-15

**Estado:** v0.1 (2027-01-02; especificación previa a programar). **Decisiones del arquitecto (2026-01-01, punto 60)** registradas aquí; no se reabren con Pablo. **Alcance:** contrato de contenido para H-801/H-802/H-806 y validación; **no** se edita `content/` en esta tarea (entrega 6 documental). Sin guiones, ítems, claves ni audios reales en este documento.

**Dependencias:** H-101/H-103 (ontología y `content:validate`), H-801 (C-12, listening auténtico), H-802 (C-13, dictogloss), H-806 (C-15, shadowing), `contenido/` existente y PR #130. **Fuera:** C-14 (tareas de Speaking Parts 3/4 y prompt del compañero IA) y prompts nuevos de H-802–H-805, que se documentan en sus specs.

## 1. C-13 · Textos de dictogloss (H-802)

**Decisión (punto 60):** alargar los textos que quedan por debajo de 60 palabras hasta el rango **60–120 palabras** y **regenerar su audio**; los `targets` pasan a **IDs del catálogo** (una acepción PHaVE o un marco C-07) y se **reemplazan los que no existan** en el catálogo. No se muestran guiones, ítems ni claves; el contenido no entra en el banco de evaluación.

**Archivo propuesto:** `content/dictogloss/dictogloss.yaml` + `content/dictogloss/audio/{id}.mp3`. El loader de H-802 lo lee con el mismo patrón de contenido versionado; `status: draft|validated|retired` (los borradores no se sirven; `validated` exige `validated_by`). No se reutiliza `content/listening-bank` ni `content/practice`; son textos propios de dictogloss (originales, no del banco de evaluación).

**Esquema (YAML; los nombres de campo son contrato para DEV):**

```yaml
version: 0.1.0
status: draft            # draft | validated
texts:
  - id: DG-xx            # estable, único, sin espacios
    title: "…"           # ≤120 caracteres, opcional en UI
    text: "…"            # 60–120 palabras; texto original en inglés
    targets:             # 1–8; cada uno debe resolver a catálogo
      - { kind: sense, id: "<phave-sense-id>" }   # acepción PHaVE
      - { kind: frame, id: "<frame-id>" }         # marco C-07
    audio: audio/DG-xx.mp3
    wordCount: 94        # calculado; el validador lo comprueba
    status: draft        # draft | validated | retired
    validated_by: null   # obligatorio si status=validated
```

- **`targets`:** solo `kind: sense` (acepción PHaVE existente) o `kind: frame` (marco C-07 existente). No se admiten formas sueltas, strings libres, IDs ambiguos ni targets que no existan en el catálogo. El validador resuelve cada ID contra el catálogo cargado; si no existe, error con archivo/ID/campo y no se publica. Se reemplazan los targets antiguos que no resuelvan; no se inventa una acepción/frame nuevo desde el contenido.
- **Longitud:** 60–120 palabras contadas igual que en H-801 (espacios colapsados); 59 o 121 falla con el conteo esperado. El texto no se trunca en el loader.
- **Audio:** uno por texto, pregrabado con `pnpm content:audio` (voces neuronales; sin Edge TTS en contenido nuevo), en `content/dictogloss/audio/` y publicado a Spaces con la misma política que C-12. Se **regenera** el audio de cada texto alargado; no se reutiliza un audio antiguo. El manifiesto debe apuntar al audio vigente; si falta o no corresponde, falla la validación.
- **Cantidad:** v1 debe validar al menos **6 textos** (el número final puede ampliarse sin migración); H-802 rota por dificultad/estado de los targets y no exige un mínimo de 3 ítems del repertorio del estudiante (ver `dictogloss.md`).
- **No mostrar:** los textos, targets, guiones ni audios no se incluyen en mensajes, PR, capturas ni pruebas con contenido real. Las pruebas usan fixtures sintéticos `draft`.

**Afectados al implementar:** nuevo loader/validador de dictogloss en `content` (mismo patrón que `listening-bank-content.ts`), `content:validate` (grupo opcional mientras el archivo no exista; obligatorio en `validated`), `content:audio` (pipeline de audio) y `docs/specs/dictogloss.md`. No se toca `content/` en la entrega documental.

## 2. C-12 · Listening auténtico: explicación por respuesta en Part 4 (H-801)

**Decisión (punto 60):** añadir la **explicación de cada respuesta** en Part 4. H-801 ya muestra explicación en Parts 1/3 (ítems `single`, campo `explanation`) pero Part 4 (`matching`, 5 huecos) no la tenía; no se inventa una explicación en el servidor.

**Formato:** cada `task` de Part 4 añade `explanations`, un array de **5 strings** alineado con `answers` (mismo orden de los 5 hablantes); cada string explica por qué el emparejamiento de ese hueco es correcto. Se sirve **solo tras entregar** (nunca en el load, ni en `__data.json`, ni en la pantalla de preguntas). El validador de C-12 exige `explanations` de longitud 5 cuando `status: validated`; en `draft` puede omitirse (se comporta como H-801 hasta que el contenido lo aporte). `content:validate` debe informar de errores con archivo, tarea, índice y campo; no se puede añadir una explicación a un hueco que no tiene respuesta.

**Afectados:** `content/listening-bank/listening-bank.yaml` (contenido de C-12, PR #130; no se edita aquí), `src/lib/server/modules/content/infrastructure/listening-bank-content.ts` (esquema `taskSchema` + validación), `src/lib/shared/listening-bank.ts` (`ListeningBankMatchingTask.explanations` y `ListeningBankMatchingFeedbackSlot.explanation`), `src/lib/server/listening-bank.ts` (feedback tras `?/finish`) y `ListeningBankPractice.svelte` (mostrar explicación por hueco). No cambia H-801 en su lógica de intentos, reproducciones, captura ni privacidad; no se crea tabla.

**Aceptación C-12:** con un fixture sintético `draft` sin `explanations`, el comportamiento actual se conserva; con un fixture `validated` con `explanations` de 5, el feedback de cada hueco muestra la explicación correcta tras entregar; antes de entregar no aparece en HTML/load; un array de longitud ≠5 o un `task` sin `answers` falla la validación con error claro; no se muestran items/claves reales.

## 3. C-15 · Clips originales de shadowing (H-806)

**Decisión (punto 60):** crear **C-15**, que no existía: clips originales de **15 segundos o menos** con su texto, generados con **voz sintética**. No se usan audios de libros, del banco de evaluación ni de Cambridge; no hay personas reales identificables.

**Archivo propuesto:** `content/shadowing/shadowing.yaml` + `content/shadowing/audio/{id}.mp3`. Mismo patrón de contenido versionado que C-13; `status: draft|validated|retired`. El audio se genera con `pnpm content:audio` (TTS neuronal; Azure principal/Google fallback; sin Edge TTS) y se publica en Spaces bajo el prefijo de contenido; la app lo sirve con la URL del manifiesto. No se sintetiza en tiempo de uso para C-15 (el TTS dinámico de H-803/805 es otro caso).

**Esquema:**

```yaml
version: 0.1.0
status: draft
clips:
  - id: SH-xx
    focus: stress          # stress | linking | weak_forms | intonation (v1)
    text: "…"              # texto original en inglés, ≤15 s hablados
    audio: audio/SH-xx.mp3
    wordCount: 28
    durationSeconds: 12.4  # obligatorio, ≤15
    status: draft          # draft | validated | retired
    validated_by: null
```

- **Duración:** `durationSeconds ≤ 15`; el validador comprueba el valor del manifiesto y que el audio existe. Si el pipeline de audio puede medir la duración real, debe coincidir con el manifiesto dentro de una tolerancia de 0,5 s; si no puede, se exige el campo y se factura la revisión humana del contenido (sin código nuevo de medición).
- **Texto:** debe ser el texto exacto que se oye (para la evaluación con guion de H-412); sin marcas HTML; una frase o dos, con sentido completo; original de C-15. No se publica el texto como guion abierto en el cliente antes de escuchar si H-806 decide ocultarlo (ver `shadowing.md`); el manifiesto es contenido, no una clave de examen.
- **Cantidad v1:** al menos **8 clips**, con al menos 2 por cada uno de los cuatro focos; se puede ampliar sin migración. Es un lote inicial de contenido, no banco de examen.
- **Licencias/privacidad:** guiones originales creados para el proyecto; voces sintéticas con los proveedores ya contratados (Azure/Google) y sus condiciones vigentes; no se incluyen voces reales ni material de terceros; los audios son contenido público de la app, no datos del estudiante. No entran en H-608 (no son datos personales). Se documenta la fuente de cada voz en el manifiesto de contenido (`provider`, `voice`, `locale`) si el pipeline lo admite; sin claves.
- **No mostrar:** guiones/clips reales en mensajes, PR, capturas ni pruebas; usar fixtures sintéticos `draft`.

**Afectados:** nuevo validador/loader de C-15, `content:validate` (grupo opcional mientras no exista), `content:audio` (TTS de clips), `shadowing.md`/H-806. No se edita `content/` en esta tarea.

## 4. Validación, revisión de ítems y criterios de aceptación

- `pnpm content:validate` debe seguir verde con el contenido actual y validar los nuevos grupos cuando existan; en `draft` no bloquea el arranque (como C-12/H-801), en `validated` exige todos los campos, IDs resolubles, audios presentes y `validated_by`. El conteo de archivos se actualizará en los tests de conteo cuando se cree el contenido, no en esta entrega documental.
- **Revisión de ítems/contenido:** la revisión pedagógica y de originalidad la hace quien corresponda según `reparto-papeles.md`/PR de contenido; el validador comprueba forma, IDs y evidencia, no calidad lingüística. No se muestran guiones, ítems ni claves a Pablo; el PR #130 se fusiona cuando lo revise el arquitecto.
- **C-13/C-15 no entran en el banco de evaluación** ni en `content/bank`; los targets de C-13 solo referencian catálogo existente. C-12 sigue fuera del banco de evaluación, como H-801.
- **No hay migración** para C-12/C-13/C-15; son datos versionados y audio. No se toca `content/` aún; no se añaden prompts en esta spec (van en las de cada H).

**Aceptación:** (1) C-13: texto de 60–120 palabras, targets solo IDs de catálogo válidos, audio regenerado, draft/validated y errores accionables; (2) C-12 Part 4: explicación por hueco solo tras entregar, sin cambiar intentos/reproducciones/captura; (3) C-15: clips ≤15 s con texto exacto y voz sintética, manifiesto validado y sin datos del estudiante; (4) `content:validate` verde con lo existente y con fixtures nuevos; (5) sin contenido real en esta entrega ni en mensajes/PR.

## 5. Dudas reales / límites

- El **número exacto de textos C-13 y clips C-15** no lo fija la decisión del arquitecto; esta spec propone mínimos de validación (6 y 8) revisables por contenido sin cambio de esquema. No es pregunta a Pablo: es dimensionado de contenido para el PR de C-13/C-15.
- La explicación de Part 4 se modela como array de 5 strings alineado con `answers`; si el contenido de PR #130 prefiere otro formato (p. ej. por slot), el validador debe acordar el contrato antes de implementarlo, sin cambiar el comportamiento previo de H-801.
- C-15 se propone como contenido estático y TTS pregrabado; si H-806 necesita TTS en tiempo real para otra cosa, no es C-15 (sería el TTS dinámico de `voz.md`).
