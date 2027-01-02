# Casos de uso: app para aprobar Cambridge C1 Advanced

**Autor:** Claude (arquitecto de software + diseño instruccional)
**Para:** Pablo Robayo
**Fecha:** 2026-12-21
**Estado:** Borrador v0.8.25. Complementa `propuesta.md`, `arquitectura.md` y `backlog-mvp.md`.

**Decisiones de R5 (v0.8.79, punto 60, arquitecto 2026-01-01; no se reabren con Pablo):** H-802–H-806 y C-12/C-13/C-15. Se registran RN-105 a RN-110; CU-12 deja de exigir 3 ítems del repertorio; H-804 no tiene impugnación en esta versión; H-803/H-805 exigen voz + IA y presupuesto; H-805 solo envía la parte leída (≤3.000 palabras). Specs: `dictogloss.md`, `companero-ia.md`, `evaluacion-oral.md`, `club-lectura.md`, `shadowing.md`, `r5-contenido.md`. No se reabren con Pablo.

**Propuesta nota 48/47 (v0.8.77, pendiente de aprobación de Pablo):** nuevos CU-64 (H-809, errores de práctica y escritura convertidos en repaso) y CU-65 (H-810, generación de ejercicios al agotar los fijos), con RN-102/RN-103 y filas de mapping. No se programa hasta que Pablo apruebe las decisiones de `specs/errores-repaso.md` §9 y `specs/generacion-ejercicios.md` §10.

**Aprobación Libreta (v0.8.78, punto 61, H-811/CU-66, entrega 4 después de 48):** nuevo CU-66 (Libreta de recomendaciones) con RN-104; Notebook como 6.º ítem del menú (escritorio y móvil) además de Progress; Speaking guarda feedback desde el punto 44 (`speaking-guiado.md`); `specs/libreta.md`. La Libreta entra sola; "Add to review" usa 48 y nunca añade sin confirmación.

**Cambios en v0.8.28 (docs-v0.8.66):** RN-99 a RN-101 y H-309 a H-317 (ajustes de la primera ronda de pruebas, `specs/ajustes-pruebas-r2.md`).

**Cambios en v0.8.27 (docs-v0.8.65):** RN-98 y H-308: el pasaje también se puede cargar desde un PDF propio (CU-36, CU-05).

**Cambios en v0.8.26 (docs-v0.8.54):** RN-97 y H-307: la IA corrige al momento la frase propia del primer encuentro.

**Cambios en v0.8.25 (docs-v0.8.47, H-303/task-84):** RN-14 cuenta capturas **confirmadas** `high_value` (no sugeridas), umbral 15 en `triage-v1`, aviso al confirmar la 16.ª; RN-13/RN-15 precisan que la sugerencia no crea ítems, que un toque confirma y que las no-PHaVE `high_value` crean/reutilizan su acepción runtime. Detalle en `docs/specs/primer-encuentro.md` §4.

**Cambios en v0.8.24 (docs-v0.8.45, auditoría #232, R-04–R-07):** R-04: CU-16 con dos corridas, media redondeada, tercera corrida/mediana y `low_confidence`; autoevaluación antes de ver; 3f ya no remite al panel IA (solo impugnación, RN-93). R-05: §4.1 regenerada desde el backlog (sin H-601/H-607; con H-207/H-209/H-305/H-306/H-405/H-613/H-614; CU-02a a R2; CU-53 en H-612), hilo y MoSCoW revisados, §6 ampliada y script `scripts/check-docs-cu-h.mjs`. R-06: CU-01 y §1 solo `learner`/`admin`, sin rol `tutor` ni `/tutor`; RN-56 lo fija. R-07: §0 ordenada (S6/S7/S8), §7 al día y las dos alternativas `*b` de CU-01 desdobladas (`*b` cerrar sesión en todos los dispositivos, `*c` cuenta desactivada/rol cambiado).

**Cambios en v0.8.23 (docs-v0.8.44, auditoría #224):** se reescriben las partes vigentes que aún suponían un tutor humano (actores, diagramas, catálogo, reglas, CU-51, CU-56, CU-60). La captura queda en `captured` y el dominio sigue `specs/srs.md` (CU-07, RN-04, RN-36). El panel IA de impugnaciones es **RN-93**.

**Cambios en v0.8.22 (ADR-041, decisión de Pablo):** no hay tutor humano; el tutor es la IA. Salen el actor Tutor y CU-49, CU-50, CU-52, CU-54, CU-55 y CU-58. CU-51, CU-51a y CU-56 pasan al tutor IA, disparados por el reloj del sistema; CU-60 pasa al estudiante; CU-57 lo ve el estudiante. Ver `docs/specs/tutor-ia.md` §2 y §8.

**Cambios en v0.8.21 (P0-33, P0-34):**
- Diagramas coherentes con S3: CU-16→14 y CU-32→14 pasan a include sin condición; CU-16 extiende a CU-37 y CU-38 (Writing o Speaking); CU-52 extiende a CU-56; CU-50 extiende a CU-49; CU-25 extiende a CU-52. CU-45 ya no incluye a CU-31.
- CU-17 queda absorbido por CU-44.
- CU-33a no tiene `ExamTarget` (motivación).
- CU-48 pasa a Must, con la ADR corregida.
- Matriz §6 completa para los CU del MVP; hueco de Listening y Speaking documentado en §6.1.
- OCR en R7.
- Referencia al mapeo FSRS corregida (srs.md §4.3).

**Cambios en v0.8.20 (P0-23):** lectura y escritura del capítulo (CU-36, CU-32, CU-15b, CU-33, CU-15, CU-44) en `docs/specs/lectura-escritura.md`; banco, práctica por partes y mapa (CU-41, CU-37, CU-37a, CU-57, CU-57a, CU-19) en `docs/specs/practica-examen.md`. Nuevas RN-87 a RN-92.

**Cambios en v0.8.19 (P0-22):** CU-49 (señales, gravedad y orden), CU-50 (detalle), CU-51a (tareas que ocupan un slot) y la decisión propuesta de CU-56 se especifican en `docs/specs/consola-tutor.md`, que además cierra la tabla de spec y Gherkin por caso de uso.

**Cambios en v0.8.18 (P0-10):** CU-54, CU-56 y CU-60 se apoyan en `docs/specs/notificaciones.md` (canales, catálogo, ciclo semanal y estados). Nuevas RN-83 a RN-86.

**Cambios en v0.8.17 (P0-09):** CU-24, CU-24a y CU-24b se especifican en `docs/specs/privacidad.md`. Nuevas RN-79 a RN-82.

**Cambios en v0.8.16 (P0-08):** CU-55 y CU-53 se especifican en `docs/specs/autorizacion.md` (ciclo del vínculo, alcance, revocación, comentarios y matriz de autorización). Nuevas RN-75 a RN-78.

**Cambios en v0.8.15 (P0-18):** CU-16, CU-18, CU-25 y CU-25a se apoyan en `docs/specs/evaluacion.md`. Nuevas RN-72 (una cita que no está en el texto anula la banda), RN-73 (las bandas del LLM solo cuentan si su combinación pasó la calibración) y RN-74 (impugnar exige señalar una frase del propio texto).

**Cambios en v0.8.14 (P0-19):** CU-02 (paso 6), CU-48 y CU-57 se apoyan en `docs/specs/puntuacion.md`. Nuevas RN-70 (el repaso SRS no mueve la estimación) y RN-71 (estimación provisional no dispara la alerta de trayectoria).

**Cambios en v0.8.13 (P0-20):** CU-40, CU-51, CU-51c y CU-59 se apoyan en `docs/specs/plan.md`: reparto entre las **5 destrezas** con piso de 10 %, slots con redondeo de mayor resto, capas con reemplazo y vigencias, guardas G1 a G8 (nuevas G7 presencia y G8 pausa) y tareas guiadas fuera de la app para las destrezas sin actividad en la release.

**Cambios en v0.8.12 (P0-11):** CU-01 \*a precisado y nuevo \*b (cerrar sesión en todos los dispositivos), según ADR-040.

**Cambios en v0.8.11 (P0-28):** CU-29, CU-30, CU-30a, CU-30b y CU-31 especificados en `docs/specs/primer-encuentro.md`. Las reglas clave son tres: el triage se hace por frecuencia (Zipf), con reglas versionadas; el estudiante **elige** la acepción; y la propuesta de chunk no copia más de 8 palabras seguidas del libro.

**Cambios en v0.8.10 (P0-27):** nuevas **RN-67** (prosodia solo en `en-US`), **RN-68** (la evaluación de pronunciación no tiene sustituto: si falla, queda pendiente) y **RN-69** (sin autorización de transferencia internacional no se usa el LLM). El evaluador LLM es DeepSeek (ADR-039). Actores de voz precisados con ADR-034 (`docs/specs/voz.md`).

**Cambios en v0.8.9 (P0-16):** CU-22 y CU-22a especificados en `docs/specs/sync.md` (CU-22a: solo los borradores editados en dos dispositivos llegan al aprendiz; todo lo demás se resuelve solo).

**Cambios en v0.8.8 (P0-13):** S6 y S8 se precisan con `docs/specs/ontologia.md`: ExamTarget = una parte + al menos una subdestreza de C-03; `FunctionFrame` es una acepción de tipo `frame`. Nuevas **RN-65** y **RN-66** (en la spec).

**Cambios en v0.8.7 (P0-12, P0-17):** CU-09, CU-10, CU-11 y CU-14 se apoyan en `docs/specs/srs.md` (máquina de estados, FSRS, mapeo y generador de sesión). Nuevas **RN-61 a RN-64**. Nombres de estado unificados (`produced_cued` en lugar de `produced_with_cue`).

**Cambios en v0.8.6 (P0-07):** **CU-01 Crear cuenta e iniciar sesión** pasa a *fully dressed* (§5): registro cerrado por invitación, enlace mágico con código de 6 dígitos para la PWA instalada, Google opcional, sesión revocable en servidor y respuestas neutrales. Nuevas **RN-56 a RN-60**. Funciona en desarrollo local sin credenciales reales (arquitectura §10.1.1, ADR-037).

**Cambios en v0.8:** el horizonte por defecto de CU-02 (flujo 2a) pasa a ser **configurable** (12 meses para Pablo; supuesto D6 de la propuesta). Nueva **RN-48** (horizonte) y **RN-49** (regla de inscripción en CU-48). D8 cerrada: listas de uso libre. Nueva §4.1 con la **correspondencia entre casos de uso e historias del backlog**, el hilo mínimo v0.8 en orden de construcción y la pantalla de cada caso. Siguientes pasos (§7) actualizados.

**Cambios en v0.7:** el paquete **A** se rehace: CU-02 pasa a ser la **evaluación inicial en tres bloques** (CU-02b a CU-02g), con **CU-59 Generar plan inicial** y **CU-60 Validar plan inicial** (tutor). CU-02 y CU-03 suben a Must.

**Cambios en v0.6:** nuevos **CU-57 Ver mapa de conocimiento**, **CU-57a Ver evidencia de una celda** y **CU-58 Ver mapa del grupo** (paquete K). CU-56 incluye ahora el mapa.

**Cambios en v0.5:** nuevo **CU-56 Realizar la revisión semanal** (obligatoria, D10); CU-14 actualiza una de las **dos pistas FSRS** según el tipo de actividad (ADR-022); se quita el consentimiento de representante (D9: solo adultos).

**Cambios en v0.4:** el actor **Docente** («futuro») pasa a ser **Tutor**, activo desde el diseño. Nuevo paquete **K. Tutor** (CU-48 a CU-55). CU-27 y CU-28 quedan reemplazados por CU-51a y CU-49. Especificaciones de CU-49, CU-51 y CU-52.

**Cambios en v0.3:** nuevo paquete **J. Núcleo obligatorio y escalera de producción** (CU-44 a CU-47); CU-30 identifica la acepción de PHaVE; CU-11 se aplica también a acepciones y estructuras gramaticales; especificaciones de CU-44 y CU-45; cobertura del examen y trazabilidad actualizadas.

**Cambios respecto de v0.1:** nuevo paquete **H. Lectura extensa** (CU-29 a CU-36) y nuevo paquete **I. Preparación de examen** (CU-37 a CU-40 y CU-43); CU-41 y CU-42 nuevos; diagnóstico por paper; CU-15 generalizado por género; columna `ExamTarget` en el catálogo; especificaciones de CU-29, CU-32, CU-33 y CU-37; trazabilidad con el paper del examen.
**Notación:** UML 2.5 en PlantUML. Se ve como diagrama en VS Code (extensión *PlantUML*), Obsidian (plugin *PlantUML*), GitLab, Notion (bloque de código PlantUML) y en plantuml.com. En otros editores aparece como texto.

---

## 0. Decisiones y supuestos de este documento

| # | Decisión | Por qué |
|---|---|---|
| S1 | **D1 cerrada (v0.8.5):** uso particular con piloto cerrado (hasta 20 adultos invitados, sin pagos, una instancia). Antes: el sistema se modelaba para n = 1, con actores futuros marcados como `«futuro»`. | Si la app pasa al colegio o a un producto comercial, solo se activa el paquete G sin rehacer el resto. |
| S2 | Los casos de uso describen **objetivos del usuario**, no pantallas ni botones. | Un caso de uso que dice "pulsar Guardar" es una especificación de UI, no un requisito. |
| S3 | `«include»` solo se usa para comportamiento **obligatorio y reutilizado**, sin condición. `«extend»` solo para comportamiento **opcional o condicional**, con la condición entre corchetes. **v0.8.21:** un caso incluido que recibe una lista (CU-14 recibe los ítems objetivo) puede recibirla vacía; eso no es una condición. | El mal uso de include/extend es el error más común en estos diagramas; los vuelve ilegibles. |
| S4 | Los servicios externos (LLM, ASR) son **actores secundarios**, no casos de uso. | Están fuera de la frontera del sistema y se pueden reemplazar (ADR-004). |
| S5 | La regla central de la propuesta se mantiene: **el SRS programa ítems léxicos; los ejercicios son vistas del ítem según su estado.** | Por eso "Practicar ítem" es un caso de uso generalizado con cuatro especializaciones (diagrama C). |
| S6 | **Regla de alineación (propuesta §5):** todo caso de uso que produce una `Task` declara su `ExamTarget` (paper · parte · criterio). Sigue vigente en H-103/H-107/H-401/H-402; una `Task` sin `exam_target` no se crea (ADR-012). | Si un caso de uso no puede declararlo, no entra al catálogo, o entra como "motivación" con tope de tiempo. |
| S7 | El **libro** es contenido del aprendiz: lo trae él y es privado (ADR-010). Los **textos tipo examen** los provee la app (ADR-011). | Separa la motivación (libro) del entrenamiento con los géneros reales del examen. |
| S8 | **(v0.3, vigente):** "ítem" significa una **acepción** (`LexicalSense`) o una **estructura** (`GrammarStructure`). CU-11 y CU-14 se aplican a ambas sin cambios. | Un solo motor de práctica (ADR-014, ADR-015). |

---

## 1. Actores

| Actor | Tipo | Descripción | Objetivo principal |
|---|---|---|---|
| **Aprendiz** | Primario, humano | Adulto B2 que quiere producir inglés C1 con precisión y fluidez. | Ampliar su repertorio *productivo*, no solo el receptivo. |
| **Administrador/Curador** | Primario, humano | Decide lo pedagógico y aprueba la calibración con las métricas. **No** juzga el inglés: eso lo hace la IA (ADR-042). En n = 1 es Pablo. | Que la evaluación sea confiable y el contenido tenga nivel C1. |
| **Reloj del sistema** | Primario, temporal | Dispara la cola diaria, los recordatorios y la tarea semanal. | Que la práctica espaciada ocurra a tiempo. |
| **Evaluador LLM** | Secundario, sistema externo | Evalúa producción abierta con rúbrica y muestras ancla. | — |
| **Servicio de voz (ASR)** | Secundario, sistema externo | Transcribe con marcas de tiempo por palabra y evalúa pronunciación; prosodia solo en inglés americano. Azure AI Speech, con Google de respaldo solo para transcribir (ADR-034). | — |
| **Banco léxico de referencia** | Secundario, sistema externo | EVP, Academic Collocation List, PHRASE List (uso libre, D8 cerrada; cita obligatoria). | — |

**Roles del MVP (ADR-035, ADR-041):** solo `learner` (aprendiz) y `admin` (`platform`/`curator`). **No existe el rol `tutor` ni la ruta `/tutor`**: el tutor es la IA (`docs/specs/tutor-ia.md`). `Usuario` es el actor abstracto de autenticación y gestión de la propia cuenta; no añade un tercer rol. `Aprendiz` y `Administrador/Curador` son las dos únicas especializaciones humanas.

```plantuml
@startuml actores
left to right direction
actor "Aprendiz" as A
actor "Administrador/\nCurador" as ADM
actor "Reloj del sistema" as R <<temporal>>
actor "Usuario" as U
U <|-- A
U <|-- ADM
note right of U
  Actor abstracto:
  todo usuario puede
  autenticarse y
  gestionar su cuenta.
end note
@enduml
```

---

## 2. Vista general (paquetes)

```plantuml
@startuml vista-general
left to right direction
skinparam packageStyle rectangle

actor "Aprendiz" as A
actor "Administrador/\nCurador" as ADM
actor "Reloj del sistema" as R <<temporal>>
actor "Evaluador LLM" as LLM <<sistema>>
actor "Servicio de voz\n(ASR)" as ASR <<sistema>>
actor "Banco léxico\nde referencia" as LEX <<sistema>>

rectangle "App C1" {
  package "A. Incorporación y diagnóstico" as PA
  package "B. Input y captura" as PB
  package "C. Práctica diaria" as PC
  package "D. Producción C1 y evaluación" as PD
  package "E. Repertorio y progreso" as PE
  package "F. Cuenta, datos y sincronización" as PF
  package "G. Administración y docencia" as PG
  package "H. Lectura extensa" as PH
  package "I. Preparación de examen" as PI
  package "J. Núcleo y producción" as PJ
  package "K. Tutor IA" as PK
}

A --> PA
A --> PB
A --> PC
A --> PD
A --> PE
A --> PF
R --> PC
R --> PD
ADM --> PG
A --> PH
A --> PI
R --> PI
PH --> LLM
PH --> LEX
PI --> LLM
PI --> ASR
A --> PJ
R --> PJ
ADM --> PJ
PJ --> LLM
PJ --> LEX
A --> PK
R --> PK

PB --> LEX
PC --> ASR
PD --> LLM
PD --> ASR
PA --> LLM
@enduml
```

---

## 3. Diagramas por paquete

### A. Incorporación y diagnóstico

```plantuml
@startuml A-incorporacion
left to right direction
actor "Aprendiz" as A
actor "Evaluador LLM" as LLM <<sistema>>
actor "Servicio de voz\n(ASR)" as ASR <<sistema>>

rectangle "App C1" {
  usecase "CU-01 Crear cuenta\ne iniciar sesión" as UC01
  usecase "CU-02 Realizar la\nevaluación inicial" as UC02
  usecase "CU-02b Perfil, metas y\nautoevaluación CEFR" as UC02b
  usecase "CU-02c Prueba de\nvocabulario y PHaVE" as UC02c
  usecase "CU-02d UoE y Reading\nmultietapa" as UC02d
  usecase "CU-02e Listening" as UC02e
  usecase "CU-02f Writing\nreducido" as UC02f
  usecase "CU-02g Speaking\ngrabado" as UC02g
  usecase "CU-02a Reevaluar" as UC02a
  usecase "CU-16 Evaluar producción\ncon rúbrica C1" as UC16
  usecase "CU-39 Estimar puntuación\npor paper" as UC39
  usecase "CU-59 Generar plan\ninicial" as UC59
  usecase "CU-60 Validar plan\ninicial" as UC60
}

A --> UC01
A --> UC02
A --> UC60
UC02 ..> UC02b : <<include>>
UC02 ..> UC02c : <<include>>
UC02 ..> UC02d : <<include>>
UC02 ..> UC02e : <<include>>
UC02 ..> UC02f : <<include>>
UC02 ..> UC02g : <<include>>
UC02f ..> UC16 : <<include>>
UC02g ..> UC16 : <<include>>
UC02 ..> UC39 : <<include>>
UC02 ..> UC59 : <<include>>\n[al terminar cada bloque]
UC02a ..> UC02 : <<extend>>\n[cada 8–12 semanas o\nantes del primer simulacro]
UC16 -- LLM
UC16 -- ASR

note right of UC02
  Tres bloques en la primera semana:
  1 · perfil, vocabulario, PHaVE, etapa 1
  2 · etapa 2, Listening
  3 · Writing, Speaking
  Se puede practicar desde el bloque 1.
end note
@enduml
```

### B. Input y captura

```plantuml
@startuml B-input-captura
left to right direction
actor "Aprendiz" as A
actor "Banco léxico\nde referencia" as LEX <<sistema>>

rectangle "App C1" {
  usecase "CU-04 Explorar input\nrecomendado" as UC04
  usecase "CU-05 Importar input\npropio (texto, URL, audio)" as UC05
  usecase "CU-06 Extraer y resaltar\nchunks de valor C1" as UC06
  usecase "CU-07 Capturar chunk\nal repertorio" as UC07
  usecase "CU-08 Marcar \"ya lo domino\"\n(con verificación)" as UC08
  usecase "CU-07a Capturar chunk\nmanualmente" as UC07a
}

A --> UC04
A --> UC05
A --> UC07
UC04 ..> UC06 : <<include>>
UC05 ..> UC06 : <<include>>
UC08 ..> UC07 : <<extend>>\n[el aprendiz cree\nque ya lo produce]
UC07a ..> UC07 : <<extend>>\n[el chunk no fue\nresaltado]
UC06 -- LEX
@enduml
```

### C. Práctica diaria

```plantuml
@startuml C-practica-diaria
left to right direction
actor "Aprendiz" as A
actor "Reloj del sistema" as R <<temporal>>
actor "Evaluador LLM" as LLM <<sistema>>
actor "Servicio de voz\n(ASR)" as ASR <<sistema>>

rectangle "App C1" {
  usecase "CU-09 Generar cola\ndiaria de ítems" as UC09
  usecase "CU-10 Realizar\nsesión diaria" as UC10
  usecase "CU-11 Practicar ítem\nsegún su estado" as UC11
  usecase "CU-11.1 Reconocer\nen contexto" as UC111
  usecase "CU-11.2 Completar\nslot" as UC112
  usecase "CU-11.3 Producir\ncon pista" as UC113
  usecase "CU-11.4 Transferir\na contexto nuevo" as UC114
  usecase "CU-12 Hacer\ndictogloss" as UC12
  usecase "CU-13 Hacer\nshadowing" as UC13
  usecase "CU-14 Registrar intento\ny reprogramar (FSRS)" as UC14
  usecase "CU-10a Posponer\nsesión o ítem" as UC10a
  usecase "CU-23 Recibir\nrecordatorio" as UC23
}

R --> UC09
R --> UC23
A --> UC10
A --> UC12
A --> UC13
UC10 ..> UC11 : <<include>>
UC11 ..> UC14 : <<include>>
UC12 ..> UC14 : <<include>>
UC13 ..> UC14 : <<include>>
UC11 <|-- UC111
UC11 <|-- UC112
UC11 <|-- UC113
UC11 <|-- UC114
UC10a ..> UC10 : <<extend>>\n[el aprendiz no\npuede completarla]
UC12 ..> UC10 : <<extend>>\n[hay un texto para\ndictogloss en la cola]
UC13 ..> UC10 : <<extend>>\n[hay un audio para\nshadowing en la cola]
UC113 -- LLM
UC114 -- LLM
UC12 -- LLM
UC13 -- ASR
@enduml
```

> **Nota de diseño:** dictogloss y shadowing extienden la sesión diaria (aparecen cuando la cola lo indica) y también se pueden iniciar sueltos. Por eso el Aprendiz se asocia a ellos directamente.

### D. Producción C1 y evaluación

```plantuml
@startuml D-produccion-evaluacion
left to right direction
actor "Aprendiz" as A
actor "Reloj del sistema" as R <<temporal>>
actor "Evaluador LLM" as LLM <<sistema>>
actor "Servicio de voz\n(ASR)" as ASR <<sistema>>

rectangle "App C1" {
  usecase "CU-15 Realizar tarea\nde Writing C1" as UC15
  usecase "CU-15.1 Ensayo\n(Part 1)" as UC151
  usecase "CU-15.2 Email / carta\n(Part 2)" as UC152
  usecase "CU-15.3 Propuesta\n(Part 2)" as UC153
  usecase "CU-15.4 Informe\n(Part 2)" as UC154
  usecase "CU-15.5 Reseña\n(Part 2)" as UC155
  usecase "CU-42 Pedir explicación\n\"¿por qué?\"" as UC42
  usecase "CU-15a Proponer\ntarea semanal" as UC15a
  usecase "CU-16 Evaluar producción\ncon rúbrica C1" as UC16
  usecase "CU-18 Impugnar\nuna evaluación" as UC18
  usecase "CU-14 Registrar intento\ny reprogramar (FSRS)" as UC14
}

R --> UC15a
A --> UC15
UC15 ..> UC16 : <<include>>
UC16 ..> UC14 : <<include>>
UC18 ..> UC16 : <<extend>>\n[el aprendiz no está\nde acuerdo con la nota]
UC42 ..> UC16 : <<extend>>\n[el aprendiz pide\nentender la corrección]
UC15 <|-- UC151
UC15 <|-- UC152
UC15 <|-- UC153
UC15 <|-- UC154
UC15 <|-- UC155
UC16 -- LLM
UC16 -- ASR
@enduml
```

> **Por qué existe CU-18:** el evaluador LLM puede ser inconsistente (riesgo nº 1 de la propuesta). La impugnación da agencia al aprendiz y además alimenta la recalibración (CU-25). Es un requisito de calidad tanto como de UX.

### E. Repertorio y progreso

```plantuml
@startuml E-repertorio-progreso
left to right direction
actor "Aprendiz" as A

rectangle "App C1" {
  usecase "CU-19 Consultar\nmi repertorio" as UC19
  usecase "CU-19a Filtrar por estado,\ntipo y registro" as UC19a
  usecase "CU-19b Editar o archivar\nun ítem" as UC19b
  usecase "CU-20 Ver progreso\n(bandas, retención, transferencia)" as UC20
  usecase "CU-21 Hacer reflexión\nsemanal" as UC21
}

A --> UC19
A --> UC20
A --> UC21
UC19a ..> UC19 : <<extend>>
UC19b ..> UC19 : <<extend>>
UC21 ..> UC20 : <<include>>
@enduml
```

### F. Cuenta, datos y sincronización

```plantuml
@startuml F-cuenta-datos
left to right direction
actor "Usuario" as U

rectangle "App C1" {
  usecase "CU-01 Crear cuenta\ne iniciar sesión" as UC01
  usecase "CU-22 Sincronizar datos\n(offline-first)" as UC22
  usecase "CU-22a Resolver conflicto\nde sincronización" as UC22a
  usecase "CU-24 Exportar mis datos" as UC24
  usecase "CU-24a Eliminar mi cuenta\ny mis datos" as UC24a
  usecase "CU-24b Gestionar consentimiento\nde voz" as UC24b
}

U --> UC01
U --> UC22
U --> UC24
U --> UC24a
U --> UC24b
UC22a ..> UC22 : <<extend>>\n[el mismo ítem cambió\nen dos dispositivos]
@enduml
```

### G. Administración y docencia

```plantuml
@startuml G-admin-docencia
left to right direction
actor "Administrador/\nCurador" as ADM
actor "Evaluador LLM" as LLM <<sistema>>
actor "Banco léxico\nde referencia" as LEX <<sistema>>

rectangle "App C1" {
  usecase "CU-25 Calibrar evaluador\ncon muestras ancla" as UC25
  usecase "CU-25a Revisar\nimpugnaciones" as UC25a
  usecase "CU-26 Gestionar banco\nléxico de referencia" as UC26
  usecase "CU-41 Validar ítems del\nbanco tipo examen" as UC41
}

ADM --> UC25
ADM --> UC26
ADM --> UC41
UC41 -- LLM
UC25a ..> UC25 : <<extend>>\n[hay impugnaciones\npendientes]
UC25 -- LLM
UC26 -- LEX

note bottom of UC26
  CU-27 y CU-28 (v0.2) quedan
  reemplazados por el paquete K.
end note
@enduml
```

### H. Lectura extensa (nuevo)

```plantuml
@startuml H-lectura-extensa
left to right direction
actor "Aprendiz" as A
actor "Evaluador LLM" as LLM <<sistema>>
actor "Banco léxico\nde referencia" as LEX <<sistema>>
actor "Servicio de voz\n(ASR)" as ASR <<sistema>>

rectangle "App C1" {
  usecase "CU-36 Registrar libro\ny capítulo" as UC36
  usecase "CU-35 Estimar cobertura\nléxica del capítulo" as UC35
  usecase "CU-29 Capturar palabra\no chunk durante la lectura" as UC29
  usecase "CU-29a Capturar desde\nfoto de la página (OCR)" as UC29a
  usecase "CU-29b Importar desde\nKindle" as UC29b
  usecase "CU-30 Clasificar la\ncaptura (triage)" as UC30
  usecase "CU-30a Proponer el chunk\nque contiene la palabra" as UC30a
  usecase "CU-30b Identificar la acepción\nen una lista de referencia" as UC30b
  usecase "CU-31 Completar el\nprimer encuentro" as UC31
  usecase "CU-32 Responder preguntas\ndel capítulo" as UC32
  usecase "CU-33 Realizar producción\ncreativa del capítulo" as UC33
  usecase "CU-33a Crear meme\ncon chunk obligatorio" as UC33a
  usecase "CU-34 Conversar en el\nclub de lectura" as UC34
  usecase "CU-15 Realizar tarea\nde Writing C1" as UC15
  usecase "CU-16 Evaluar producción\ncon rúbrica C1" as UC16
  usecase "CU-14 Registrar intento\ny reprogramar (FSRS)" as UC14
}

A --> UC36
A --> UC29
A --> UC32
A --> UC33
A --> UC34
UC36 ..> UC35 : <<include>>
UC29 ..> UC30 : <<include>>
UC30 ..> UC30a : <<include>>
UC30 ..> UC30b : <<include>>
UC29a ..> UC29 : <<extend>>\n[libro físico]
UC29b ..> UC29 : <<extend>>\n[libro en Kindle]
UC31 ..> UC30 : <<extend>>\n[triage = alto valor]
UC31 ..> UC14 : <<include>>
UC32 ..> UC14 : <<include>>
UC15 <|-- UC33
UC33a ..> UC33 : <<extend>>\n[semana con tarea\nde motivación]
UC33 ..> UC16 : <<include>>
UC34 ..> UC16 : <<include>>
UC35 -- LEX
UC30 -- LEX
UC32 -- LLM
UC34 -- LLM
UC34 -- ASR

note bottom of UC33
  ExamTarget: Writing Part 1 o 2
  según el género de la semana.
  Exige 3–5 chunks del capítulo.
end note
note bottom of UC34
  ExamTarget: Speaking Parts 3 y 4
  (negociar una decisión).
end note
@enduml
```

> **Relación con CU-07:** CU-07 (capturar un chunk resaltado en un input importado) sigue existiendo para los textos tipo examen. CU-29 cubre la lectura fuera de la app, donde no hay texto importado. Ambos incluyen el triage (CU-30).

### I. Preparación de examen (nuevo)

```plantuml
@startuml I-preparacion-examen
left to right direction
actor "Aprendiz" as A
actor "Reloj del sistema" as R <<temporal>>
actor "Evaluador LLM" as LLM <<sistema>>
actor "Servicio de voz\n(ASR)" as ASR <<sistema>>

rectangle "App C1" {
  usecase "CU-40 Planificar la semana\nsegún brechas" as UC40
  usecase "CU-37 Practicar una parte\ndel examen" as UC37
  usecase "CU-37a Ver estrategia\nde la parte" as UC37a
  usecase "CU-38 Realizar simulacro\ncronometrado" as UC38
  usecase "CU-39 Estimar puntuación\npor paper" as UC39
  usecase "CU-16 Evaluar producción\ncon rúbrica C1" as UC16
  usecase "CU-42 Pedir explicación\n\"¿por qué?\"" as UC42
  usecase "CU-43 Escuchar audio auténtico\ncon preguntas de actitud" as UC43
}

R --> UC40
A --> UC37
A --> UC38
A --> UC43
UC43 ..> UC39 : <<include>>
UC40 ..> UC39 : <<include>>
UC37a ..> UC37 : <<extend>>\n[primera vez en la parte\no a pedido]
UC42 ..> UC37 : <<extend>>\n[respuesta incorrecta]
UC16 ..> UC37 : <<extend>>\n[la parte es de\nWriting o Speaking]
UC16 ..> UC38 : <<extend>>\n[el simulacro incluye\nWriting o Speaking]
UC38 ..> UC39 : <<include>>
UC16 -- LLM
UC16 -- ASR

note right of UC39
  Estimación en la Cambridge English
  Scale con intervalo de incertidumbre.
  Nunca se presenta como oficial.
end note
@enduml
```

### J. Núcleo obligatorio y escalera de producción (nuevo v0.3)

```plantuml
@startuml J-nucleo-produccion
left to right direction
actor "Aprendiz" as A
actor "Reloj del sistema" as R <<temporal>>
actor "Administrador/\nCurador" as ADM
actor "Evaluador LLM" as LLM <<sistema>>
actor "Banco léxico\nde referencia" as LEX <<sistema>>

rectangle "App C1" {
  usecase "CU-47 Importar lista\nde referencia" as UC47
  usecase "CU-45 Sembrar ítems\ndel núcleo" as UC45
  usecase "CU-31 Completar el\nprimer encuentro" as UC31
  usecase "CU-46 Consultar cobertura\nde las listas" as UC46
  usecase "CU-15 Realizar tarea\nde Writing C1" as UC15
  usecase "CU-15b Planificar\nantes de escribir" as UC15b
  usecase "CU-44 Mejorar el borrador\n(segunda pasada)" as UC44
  usecase "CU-16 Evaluar producción\ncon rúbrica C1" as UC16
  usecase "CU-11 Practicar ítem\nsegún su estado" as UC11
}

ADM --> UC47
R --> UC45
A --> UC46
A --> UC15
UC47 -- LEX
' v0.8.21: CU-45 deja los ítems listos; el primer encuentro (CU-31) ocurre después, en la sesión (CU-10)
UC15 ..> UC15b : <<include>>
UC44 ..> UC15 : <<extend>>\n[borrador entregado\nen modo dos pasadas]
UC44 ..> UC16 : <<include>>
UC44 -- LLM
UC11 -- LLM

note right of UC45
  PHaVE: por rango y acepción,
  en bandas de 25 verbos.
  Máx. la mitad de los ítems
  nuevos del día.
end note
note bottom of UC44
  La app propone marcos,
  nunca frases terminadas
  (ADR-016).
end note
note bottom of UC11
  Aplica a acepciones
  (LexicalSense) y a
  estructuras (GrammarStructure).
end note
@enduml
```

### K. Tutor IA (v0.8.44, ADR-041)

No hay tutor humano. El diagrama anterior queda en el historial de git. Las reglas están en `docs/specs/tutor-ia.md`.

```plantuml
@startuml K-tutor-ia
left to right direction
actor "Aprendiz" as A
actor "Reloj del sistema" as R <<temporal>>
actor "Evaluador LLM" as LLM <<sistema>>

rectangle "App C1" {
  usecase "CU-56 Revisión semanal\ndel tutor IA" as UC56
  usecase "CU-51 Ajustar el plan" as UC51
  usecase "CU-51c Validar guardas\ndel plan" as UC51c
  usecase "CU-60 Aceptar el plan\ninicial" as UC60
  usecase "CU-48 Ver trayectoria" as UC48
  usecase "CU-57 Ver mapa de\nconocimiento" as UC57
}

R --> UC56
A --> UC56
A --> UC60
A --> UC48
A --> UC57
UC51 ..> UC56 : <<extend>>\n[decisión = ajustar o asignar]
UC51 ..> UC51c : <<include>>
UC56 -- LLM
@enduml
```

---

## 4. Catálogo de casos de uso

Prioridad MoSCoW pensada para el **MVP** (la porción más delgada que recorre el ciclo completo).

| ID | Caso de uso | Actor primario | Paquete | Prioridad MVP |
|---|---|---|---|---|
| CU-01 | Crear cuenta e iniciar sesión | Usuario | A / F | Must |
| CU-02 | Realizar la evaluación inicial (3 bloques; subcasos CU-02b a CU-02g) | Aprendiz | A | **Must** (v0.7) |
| CU-02a | Reevaluar (versión paralela) | Aprendiz | A | Should |
| CU-03 | Configurar metas y preferencias (después de la evaluación) | Aprendiz | A | **Must** |
| CU-04 | Explorar input recomendado | Aprendiz | B | Could |
| CU-05 | Importar input propio | Aprendiz | B | **Must** (un solo tipo: texto) |
| CU-06 | Extraer y resaltar chunks C1 | Sistema (incluido) | B | **Must** |
| CU-07 | Capturar chunk al repertorio | Aprendiz | B | **Must** |
| CU-07a | Capturar chunk manualmente | Aprendiz | B | Must |
| CU-08 | Marcar "ya lo domino" | Aprendiz | B | Could |
| CU-09 | Generar cola diaria | Reloj | C | **Must** |
| CU-10 | Realizar sesión diaria | Aprendiz | C | **Must** |
| CU-10a | Posponer sesión o ítem | Aprendiz | C | Should |
| CU-11 | Practicar ítem según su estado (y 11.1–11.4) | Aprendiz | C | **Must** (11.2 y 11.3 primero) |
| CU-12 | Hacer dictogloss | Aprendiz | C | Should (2.ª mecánica del MVP) |
| CU-13 | Hacer shadowing | Aprendiz | C | Could (depende del costo de ASR) |
| CU-14 | Registrar intento y reprogramar | Sistema (incluido) | C / D | **Must** |
| CU-15 | Realizar tarea C1 semanal | Aprendiz | D | Should (solo writing al inicio) |
| CU-15a | Proponer tarea semanal | Reloj | D | Could |
| CU-16 | Evaluar producción con rúbrica | Sistema (incluido) | D | Should |
| CU-17 | ~~Revisar feedback y reescribir~~ **Absorbido por CU-44 (v0.8.21)** | Aprendiz | D | — |
| CU-18 | Impugnar una evaluación | Aprendiz | D | Should |
| CU-19 | Consultar mi repertorio (y 19a, 19b) | Aprendiz | E | Must |
| CU-20 | Ver progreso | Aprendiz | E | Should |
| CU-21 | Hacer reflexión semanal | Aprendiz | E | Could |
| CU-22 | Sincronizar datos | Usuario | F | Should (ADR-002) |
| CU-22a | Resolver conflicto de sincronización | Usuario | F | Should |
| CU-23 | Recibir recordatorio | Reloj | C | Could |
| CU-24 / 24a / 24b | Exportar, eliminar datos y consentimiento de voz | Usuario | F | Must antes de cualquier otro usuario |
| CU-25 / 25a | Calibrar evaluador y revisar impugnaciones | Administrador | G | Should |
| CU-26 | Gestionar banco léxico | Administrador | G | Could |
| ~~CU-27 / 28~~ | ~~Asignar input y ver progreso del grupo~~ | — | — | Reemplazados en v0.4 por CU-51a y CU-49 |

**Casos de uso nuevos en v0.2** (con su `ExamTarget`)

| ID | Caso de uso | Actor primario | Paquete | ExamTarget | Prioridad MVP |
|---|---|---|---|---|---|
| CU-29 | Capturar palabra o chunk durante la lectura | Aprendiz | H | Indirecto: alimenta UoE 1–4 vía SRS | **Must** (canal manual) |
| CU-29a | Capturar desde foto de la página (OCR) | Aprendiz | H | Igual que CU-29 | Could (R7, después del MVP; v0.8.21) |
| CU-29b | Importar desde Kindle | Aprendiz | H | Igual que CU-29 | Could |
| CU-30 | Clasificar la captura (triage) | Sistema (incluido) | H | — (protege la carga del SRS) | **Must** |
| CU-30a | Proponer el chunk que contiene la palabra | Sistema (incluido) | H | UoE 1, 4 (colocaciones) | Must |
| CU-31 | Completar el primer encuentro | Aprendiz | H | **UoE 3** (familia de palabras), UoE 1 | **Must** |
| CU-32 | Responder preguntas del capítulo | Aprendiz | H | **Reading 5, 7, 8** | **Must** (literal + inferencia) |
| CU-33 | Realizar producción creativa del capítulo | Aprendiz | H | **Writing 1 o 2** según el género | **Must** (1 por semana) |
| CU-33a | Crear meme con chunk obligatorio | Aprendiz | H | **Ninguno:** tarea de motivación (RN-19, ≤ 10 % del tiempo). No mueve estimaciones; solo registra el uso del chunk (CU-14) | Could |
| CU-34 | Conversar en el club de lectura | Aprendiz | H | **Speaking 3, 4** | Should |
| CU-35 | Estimar cobertura léxica del capítulo | Sistema (incluido) | H | — (adecuación del input) | Should |
| CU-36 | Registrar libro y capítulo | Aprendiz | H | — | **Must** |
| CU-37 | Practicar una parte del examen (y 37a, estrategia) | Aprendiz | I | La parte elegida | **Must** (UoE 1–4 primero) |
| CU-38 | Realizar simulacro cronometrado | Aprendiz | I | Un paper completo | Should |
| CU-39 | Estimar puntuación por paper | Sistema (incluido) | I / A | Los 5 componentes | Should |
| CU-40 | Planificar la semana según brechas | Reloj | I | Reparte el tiempo por paper | Should |
| CU-41 | Validar ítems del banco tipo examen | Administrador | G | Calidad de CU-37 y CU-38 | **Must** antes de CU-37 |
| CU-42 | Pedir explicación "¿por qué?" | Aprendiz | D / I | El de la actividad | Should |
| CU-43 | Escuchar audio auténtico con preguntas de actitud y opinión | Aprendiz | I | **Listening 1, 3, 4** | Should |

**Casos de uso nuevos en v0.3**

| ID | Caso de uso | Actor primario | Paquete | ExamTarget | Prioridad MVP |
|---|---|---|---|---|---|
| CU-15b | Planificar antes de escribir | Aprendiz | J | Writing (todas las partes) | **Must** |
| CU-30b | Identificar la acepción en una lista de referencia | Sistema (incluido) | H | UoE 1 | Should |
| CU-44 | Mejorar el borrador (segunda pasada) | Aprendiz | J | **Writing** (Language, Organisation) | **Must** |
| CU-45 | Sembrar ítems del núcleo | Reloj | J | **UoE 1** · Speaking (Lexical Resource) | **Must** (PHaVE banda 1) |
| CU-46 | Consultar cobertura de las listas | Aprendiz | J | — (metacognición) | Should |
| CU-47 | Importar lista de referencia | Administrador | J | — (calidad de datos) | **Must** antes de CU-45 |

**Casos de uso nuevos en v0.4**

| ID | Caso de uso | Actor primario | Paquete | ExamTarget | Prioridad MVP |
|---|---|---|---|---|---|
| CU-48 | Ver trayectoria hacia la meta | Aprendiz | K / E | Las 5 destrezas | **Must** (v0.8.21: está en el hilo del MVP, R4) |
| CU-51 | Ajustar el plan | Reloj (tutor IA) | K | Cambia el reparto por paper | **Must** (peso, ritmo, tarea) |
| CU-51a | Asignar tarea o texto | Reloj (tutor IA) | K | El de la tarea (obligatorio) | **Must** |
| CU-51b | Fijar ítems o estructuras prioritarias | Reloj (tutor IA) | K | El de los ítems | Could |
| CU-51c | Validar guardas del plan | Sistema (incluido) | K | — | **Must** |
| CU-53 | Dejar una nota al tutor IA | Aprendiz | K | — | Should |
| CU-59 *(v0.7)* | Generar plan inicial | Sistema (incluido) | A | Todas | **Must** |
| CU-60 *(v0.7)* | Aceptar el plan inicial | Aprendiz | A | Todas | **Must** |
| CU-56 *(v0.5)* | Revisión semanal del tutor IA | Reloj, Aprendiz | K | Todas (decide el reparto) | **Must** |
| CU-57 *(v0.6)* | Ver mapa de conocimiento | Aprendiz | K | Subdestrezas de cada parte | **Must** (vistas 1–2) |
| CU-57a *(v0.6)* | Ver evidencia de una celda | Aprendiz | K | La de la celda | **Must** |

**Casos de uso nuevos en v0.8.77 (nota 48/47, propuesta)**

| ID | Caso de uso | Actor primario | Paquete | ExamTarget | Prioridad MVP |
|---|---|---|---|---|---|
| CU-64 | Convertir errores de práctica y escritura en repaso | Aprendiz | I / J | UoE 2–4, Writing | Should (R5, propuesta) |
| CU-65 | Generar ejercicios nuevos al agotar los fijos | Aprendiz (solicita), Sistema | I / C | UoE 2–4, Listening 1–3, Speaking 1 | Could (R5, propuesta) |
| CU-66 | Guardar y gestionar recomendaciones en la Libreta | Aprendiz | I / J | Writing, Listening, Reading, Speaking, UoE | Should (R5, aprobada; entrega 4) |

**Eliminados por ADR-041** (no hay tutor humano; no se implementan): CU-49, CU-50, CU-52, CU-54, CU-55 y CU-58.


**Tutor humano (ADR-041):** RN-50 a RN-53 y RN-75 a RN-78 quedan **anuladas**. La API responde 404 ante un recurso de otro estudiante (`docs/specs/autorizacion.md`).

- **RN-79 (v0.8.17).** La exportación se descarga solo con sesión activa, caduca a las 24 h y se permite una al día (`docs/specs/privacidad.md` §4).
- **RN-80 (v0.8.17).** Borrar la cuenta tiene 7 días de gracia; después cada módulo borra sus datos, incluidos los intentos (excepción legal al append-only). Solo quedan consentimientos y auditoría sin correo ni nombre (§5).
- **RN-81 (v0.8.17).** Toda restauración de copia vuelve a aplicar los borrados de `identity.erasure_log` antes de abrir la app (§5.4).
- **RN-82 (v0.8.17).** Retirar el consentimiento de voz borra el audio guardado en menos de 24 h (§3).
- **RN-54.** *(Anulada por ADR-041.)* No confundir con el panel IA, que es RN-93.
- **RN-93 (v0.8.44, ADR-042).** Si tras la reevaluación el estudiante sigue en desacuerdo con una banda, puede pasarla al **panel IA**: 3 corridas y la mediana es la banda final (CU-25a; `docs/specs/reparto-papeles.md` §4).
- **RN-99 (v0.8.28, H-309).** La frase propia corregida como `minor` o `incorrect` se puede reescribir y volver a corregir hasta 2 veces; la escribe siempre el estudiante y no cambia el repaso.
- **RN-100 (v0.8.28, H-310).** No se introduce una acepción nueva de un verbo mientras la anterior del mismo verbo no esté reconocida; la ficha dice qué número de significado es.
- **RN-101 (v0.8.28, H-311).** La tarea semanal de escritura pide hasta 2 phrasal verbs ya practicados; no usarlos no penaliza.
- **RN-102 (v0.8.77, H-809, propuesta).** Nada entra en el repaso de errores sin confirmación del estudiante; solo se proponen errores propios de los cinco tipos de `errores-repaso.md` §2, nunca del banco de evaluación; los confirmados van a FSRS con dos pistas, contexto de origen y dedupe con el repertorio, dentro de RN-01; la corrección de IA se marca y se puede reportar.
- **RN-103 (v0.8.77, H-810, propuesta).** Un ejercicio generado solo se sirve tras agotar los fijos de su parte, a petición del estudiante, validado automáticamente y marcado como IA; los reportados dejan de servirse; no cambia la estimación ni el plan, no usa el banco de evaluación y respeta los topes de LLM/voz.
- **RN-104 (v0.8.78, H-811/CU-66, aprobada).** La Libreta guarda solas las recomendaciones del feedback ya producido (Writing, Listening, Reading, Speaking, UoE), agrupadas por recomendación con contador, sin llamadas nuevas a la IA, sin ítems/claves del banco, sin audio, transcripción completa ni texto de libro/artículo; es privada, entra en H-608 (exportar/borrar) y puede filtrarse, buscarse, marcarse como aprendida, reportarse y borrarse. **"Add to review" nunca añade nada solo**: en errores usa H-809/48 (propone/confirma) y en significado usa Review/Don't review de la captura (H-51/55); si no hay corrección/ítem compatible, no se inventa uno. No mueve estimaciones, bandas ni FSRS por sí misma.
- **RN-105 (v0.8.79, H-802/CU-12, decisión arquitecto punto 60).** El dictogloss no exige 3 ítems del repertorio: se elige el texto con más coincidencias (puede haber 0) y los targets fuera del repertorio se marcan `New`. La detección de targets usados es primero determinista por lema; la IA solo distingue paráfrasis de lo que falta, sin reescribir la reconstrucción. Solo los targets del repertorio se reprograman (RN-06/RN-07, `map-v1`); los `New` entran con **confirmación propia de H-802** (`?/confirm-new`/`?/decline-new`, idempotente, `dictogloss_attempt_targets.new_status`; crea/reutiliza `LearnerItem` de acepción PHaVE o marco C-07 con `origin='dictogloss'`, dos pistas y tope RN-01), **no** con H-48/`error_reviews`/`confirmErrorReview`; sin `llm_transfer` no se envía texto y no se afirma paráfrasis; sin nota/estimación.
- **RN-106 (v0.8.79, H-803/CU-34/CU-37, decisión arquitecto punto 60).** El compañero IA exige `voice_recording` + `llm_transfer`; sin voz/presupuesto o sin IA no se empieza y se dice por qué. Si el presupuesto se agota a mitad, se cierra, se conservan los turnos y no se puntúa. Respuestas ≤300 caracteres, con TTS en caché privada; transcripción síncrona por turno con estado visible y reintento; conversación/turnos persistentes solo del dueño, exportables/borrables con H-608; audio con la retención de H-412; ADR-016 (no dicta ni completa la producción); sin nota/estimación.
- **RN-107 (v0.8.79, H-804/CU-34/CU-37, decisión arquitecto punto 60).** La evaluación oral de la conversación muestra 5 criterios con ejemplo de sus palabras y paso concreto; **banda solo en gramática/léxico y discurso** (0–5, `Low confidence`); interacción y logro global sin banda hasta anclas; **pronunciación sin banda ni medición en v1** (`Not measured yet`; H-804 no llama a `assess`; nunca deducida del LLM; una medición futura sería otra versión); no hay banda global ni nota 0–75. En esta versión no hay impugnación/panel: solo `Report`; no cambia `assessment.estimates` ni H-411; las recomendaciones van a la Libreta sin audio/transcripción completa.
- **RN-108 (v0.8.79, H-805/CU-34, decisión arquitecto punto 60).** El club de lectura envía a la IA **solo la parte que el estudiante acaba de leer**, máximo 3.000 palabras (parte si cabe; si no, últimas 3.000 hasta la posición/final), con `llm_transfer`; nunca el libro entero, capítulos no leídos ni logs; no copia el texto del libro a las tablas de conversación. Reutiliza H-803 (voz, presupuesto, TTS en caché, persistencia), sin nota/estimación; no H-804.
- **RN-109 (v0.8.79, H-806/CU-13, decisión arquitecto punto 60).** Shadowing usa clips originales C-15 de ≤15 s con su texto y voz sintética; escuchar, grabar y comparar; si el servicio de voz no mide pronunciación no se muestran precisión/fluidez/palabras mal pronunciadas inventadas y se dice; sin banda/nota/estimación; reutiliza grabación/estados/presentación de H-403/H-807 (punto 44) y H-412; audio con retención de H-412, no se guarda en tablas propias; `Report` no es impugnación.
- **RN-110 (v0.8.79, C-12/C-13/C-15, decisión arquitecto punto 60).** C-13: textos de dictogloss de 60–120 palabras, con audio regenerado y `targets` que solo referencian IDs existentes del catálogo (acepción PHaVE o marco C-07); se reemplazan los que no resuelvan. C-12: Part 4 añade explicación por respuesta (5, alineadas con los 5 huecos), visible solo tras entregar. C-15: clips originales de shadowing de ≤15 s con texto exacto y voz sintética; fuera del banco, sin voces reales. Validación en `content:validate`; no se muestran guiones/ítems/claves; no se edita `content/` en la entrega documental.
- **RN-98 (v0.8.27, H-308).** Al cargar un PDF, el archivo se abre en el dispositivo y no se sube ni se guarda. Solo se guarda el fragmento que el estudiante confirma, con los límites y la privacidad de RN-87 (lectura-escritura.md §2.1).
- **RN-97 (v0.8.26, H-307).** La frase propia del primer encuentro recibe corrección inmediata de la IA: veredicto, explicación y, si ayuda, un ejemplo con otro tema. Nunca se reescribe la frase del estudiante (ADR-016), exige `llm_transfer` (RN-69) y no cambia el repaso ni las bandas (`docs/specs/primer-encuentro.md` §5.5).
- **RN-55 (v0.8.44, ADR-042).** La aprendibilidad de una acepción llega **nula** de la importación y la **asigna una regla** con la evidencia agregada (`docs/specs/tutor-ia.md` §6); el admin puede cambiarla. Queda auditada y solo afecta siembras futuras. Nula no bloquea nada.

**Revisión MoSCoW (v0.8.45, R-05):** se mantiene la prioridad de la tabla; se añaden las correspondencias que faltaban: CU-02a → H-405 (R2), CU-18/CU-25a → H-613 (R3), CU-53 → H-612 (R3), CU-45 → H-305 (R2), CU-01 → H-306 (R2), CU-01 \*b → H-209 (R1) y CU-24 → H-306 (R2). H-614 no tiene CU (RN-55, aprendibilidad; R3). Se quitan las referencias a H-601/H-607 (no existen; CU-55 quedó eliminado por ADR-041 y la nota de CU-53 vive en H-612).

**Alcance (v0.8.2, P0-01):** el hilo de abajo es el **MVP-1** (termina en R4). El **MVP-0** es su tramo hasta **(R1)**. Criterios de salida en `propuesta.md` §14.0. Los Must que no están en este hilo se programan en P0-02.

**Hilo mínimo del MVP (v0.8.45, en orden de construcción):** CU-01 (H-004/H-005) → CU-02 paso 1 (H-104) → CU-02b/CU-03 (H-105) → CU-02c (H-106) → CU-02d etapa 1 (H-107) → CU-59 (H-108) → CU-47 (H-101) → CU-45/CU-09 (H-202) → CU-10 (H-204) → CU-11 (H-203) → CU-14 (H-201) → CU-22/CU-22a (H-205) → CU-19 (H-206) → CU-31/CU-45 (H-207) → H-209 → H-210 → H-208 **(R1)** → CU-05/CU-36 (H-301) → CU-06/CU-07/CU-07a/CU-29 (H-302) → CU-30/30a/30b (H-303) → CU-31 (H-304) → CU-31 (H-307) → CU-45 (H-305) → CU-01/CU-24 (H-306) → CU-02d etapa 2/CU-02e (H-401) → CU-02f (H-402) → CU-02g/CU-24b (H-403) → CU-16 (H-411) → CU-02 paso 6/CU-59 (H-404) → CU-02a (H-405) → CU-32/CU-42 (H-501) → CU-15b (H-502) → CU-15/CU-33 (H-503) → CU-44 (H-504) **(R2)** → CU-18/CU-25a (H-613) → CU-56/CU-60/CU-53 (H-611/H-612) → CU-24/CU-24a (H-608) → H-614 **(R3)** → CU-51/51a/51c (H-701) → CU-37/37a/41 (H-702) → CU-57/57a (H-703) → CU-20/CU-48 (H-704) **(R4)**. El orden vigente de construcción es el de `docs/backlog-mvp.md`; H-207/H-209/H-305/H-306/H-405/H-613/H-614 se añadieron en R-05.

### 4.1 Correspondencia con el backlog (v0.8.45)

Cada historia del backlog cita su caso de uso. Esta tabla se **regenera desde `docs/backlog-mvp.md`** (R-05, auditoría #232) y permite ir en sentido contrario; las pantallas son los archivos de `mockups/`. La consistencia CU↔H se comprueba con `scripts/check-docs-cu-h.mjs`.

| Caso de uso | Historias | Pantalla | Release |
|---|---|---|---|
| CU-01 | H-004, H-005, H-306 | `SignIn`, `/consent/privacy` | R0, R2 |
| CU-01 \*b | H-209 | `Account` → Security | R1 |
| CU-02 (paso 1) | H-104 | `PlacementStart` | R1 |
| CU-02b, CU-03 | H-105 | `PlacementStart` | R1 |
| CU-02c | H-106 | `PlacementVocab` | R1 |
| CU-02d (etapa 1) | H-107 | `Practice` (estilo) | R1 |
| CU-02d (etapa 2), CU-02e | H-401 | `PlacementStage2`, `PlacementListening` | R2 |
| CU-02f | H-402 | `PlacementWriting` | R2 |
| CU-02g, CU-24b | H-403 | — | R2 |
| CU-02 (paso 6), CU-59 | H-404 | `PlacementResult` | R2 |
| CU-02a | H-405 | — | **R2** |
| CU-59 | H-108 | `PlacementResult` (provisional) | R1 |
| CU-47 | H-101 | — | R1 |
| CU-45 | H-202, H-207, H-305 | `Main`, `FirstEncounter` | R1, R2 |
| CU-09, CU-10 | H-202, H-204, H-205 | `Main`, `SessionClose` | R1 |
| CU-11 | H-203 | `Practice` | R1 |
| CU-14 | H-102 (base), H-201 | — | R1 |
| CU-19 | H-206 | `Progress` | R1 |
| CU-22, CU-22a | H-205 | — | R1 |
| CU-05, CU-36 | H-301, H-308 | `Main` | R2 |
| CU-31 *(ajustes H-309)* | H-309 | `FirstEncounter` | R2 |
| CU-31, CU-10 *(ajustes H-310)* | H-310 | `FirstEncounter`, `Practice` | R2 |
| CU-10, CU-33 *(ajustes H-311)* | H-311 | `Session`, `Creative` | R2 |
| CU-10 *(ajustes H-312)* | H-312 | `Session` | R2 |
| CU-02e *(ajustes H-313)* | H-313 | `PlacementListening` (revisión) | R2 |
| CU-02e, CU-29 *(ajustes H-314)* | H-314 | `PlacementListening` (revisión) | R2 |
| CU-15b, CU-33 *(ajustes H-315)* | H-315 | `WritingPlan`, `Creative` | R2 |
| CU-16, CU-44 *(ajustes H-316)* | H-316 | `Creative`, resultado | R2 |
| CU-33, CU-16 *(ajustes H-317)* | H-317 | `Main`, `Creative` | R2 |
| CU-06, CU-07, CU-07a, CU-29 | H-302 | `Reader` | R2 |
| CU-30, CU-30a, CU-30b | H-303 | `Reader` | R2 |
| CU-31 | H-207, H-304, H-307 | `FirstEncounter` | R1, R2 |
| CU-16 | H-411 | `Creative` (feedback) | R2 |
| CU-18, CU-25a | H-613 | — (`Feedback`/panel IA) | R3 |
| CU-32, CU-42 | H-501 | `Comprehension` | R2 |
| CU-15b | H-502 | `WritingPlan` | R2 |
| CU-15, CU-33 | H-503 | `Creative` | R2 |
| CU-44 | H-504 | `Upgrade` | R2 |
| CU-56 v2 | H-611, H-612 | `WeeklyReview` (tutor IA) | R3 |
| CU-60 | H-612 | `PlacementResult` + `WeeklyReview` (lo hace el estudiante) | R3 |
| CU-53 | H-612 (nota de la revisión) | `WeeklyReview` | R3 |
| CU-24, CU-24a | H-306, H-608 | `/consent/privacy`, `MyData` | R2, R3 |
| ~~CU-55~~ | — | *(obsoleto, ADR-041; H-601 no existe)* | — |
| ~~CU-49~~ | — | *(obsoleto, ADR-041)* | — |
| ~~CU-50~~ | — | *(obsoleto, ADR-041)* | — |
| ~~CU-52~~ | — | *(obsoleto, ADR-041)* | — |
| ~~CU-54~~ | — | *(obsoleto, ADR-041)* | — |
| ~~CU-58~~ | — | *(obsoleto, ADR-041)* | — |
| CU-51, CU-51a, CU-51c | H-701 | `WeeklyReview` (ajustes del tutor IA) | R4 |
| CU-37, CU-37a, CU-41 | H-702 | `Practice` | R4 |
| CU-57, CU-57a | H-703 | `MyMap` | R4 |
| CU-20, CU-48 | H-704 | `Progress` | R4 |
| CU-43 | H-801 | `Practice` | R5 |
| CU-61 | H-321 | `Practice` / `GuidedTask` | R5 |
| CU-62 | H-807 | `SpeakingGuided` (`/app/speaking/[taskId]`) / `GuidedTask` | R5 |
| CU-63 | H-808 | `ReadingP8` (`/app/read/practice/[taskId]`) / `GuidedTask` | R5 |
| CU-64 | H-809 | `Practice` (`Errors to review`) | R5 (propuesta) |
| CU-65 | H-810 | `Practice` (generar ejercicio) | R5 (propuesta) |
| CU-66 | H-811 | `Notebook` (`/app/notebook`, `/app/notebook/print`) + nav/Progress | R5 (aprobada; entrega 4) |
| CU-12 | H-802 | `Practice` | R5 |
| CU-34, CU-37 | H-803, H-804, H-805 | — | R5 |
| CU-13 | H-806 | — | R5 |
| CU-38, CU-39, CU-40 | R6 (sin historias detalladas aún) | — | R6 |

**Historias sin CU** (habilitación, infraestructura o reglas; no aparecen en la tabla anterior): H-001, H-002, H-003, H-006 (R0); H-103 (S6, R1); H-208, H-210 (R1); H-410, H-412 (R2); **H-614** (aprendibilidad automática, RN-55, `CuratorLearnability`, R3); H-318, H-319 y H-320 (aspecto y controles, pruebas de Pablo).

---

## 5. Especificaciones detalladas (casos críticos)

Formato *fully dressed* (Cockburn). Se especifican los cinco casos del hilo central y los que tienen más riesgo.

### CU-01 Crear cuenta e iniciar sesión (v0.8.6, P0-07)

| Campo | Contenido |
|---|---|
| **Actor primario** | Usuario: aprendiz (`learner`) o admin (`admin`); una cuenta, un rol (ADR-035, ADR-041). **No existe el rol `tutor` ni la ruta `/tutor`.** |
| **Objetivo** | Entrar a la app sin crear ni recordar una contraseña propia (ADR-029). |
| **ExamTarget** | — |
| **Precondiciones** | El correo tiene una **invitación vigente** del admin o una **cuenta activa** (registro cerrado, §11.1 de la arquitectura). El primer admin se crea con `pnpm admin:bootstrap`. |
| **Postcondiciones de éxito** | Sesión activa en el servidor, revocable, con el rol de la cuenta. Si era la primera vez, la cuenta existe con el rol de la invitación y la invitación queda aceptada. El inicio de sesión queda en el registro auditable sin datos personales. |

**Flujo principal (enlace mágico)**
1. El usuario abre `SignIn` y escribe su correo.
2. El sistema responde siempre lo mismo: *"If this email has an invitation or an account, we've sent you a sign-in link."*
3. Si el correo tiene invitación vigente o cuenta activa, el sistema envía un correo con un **enlace** y un **código de 6 dígitos**. Los dos son de un solo uso y valen 15 minutos.
4. El usuario abre el enlace, o escribe el código en `SignIn`.
5. El sistema valida, crea la cuenta si es la primera vez, abre la sesión y lleva al usuario a la entrada de su rol: aprendiz → `/app` ("Hoy", o CU-02 si no ha hecho la evaluación inicial), admin → `/admin`. Son las dos únicas entradas de rol: no hay `/tutor` (ADR-041).

**Flujos alternativos**
- **1a. Google.** Si Google está configurado, el usuario elige *Continue with Google*. El correo verificado por Google debe tener invitación o cuenta; si no, ve *"This Google account doesn't have an invitation."* Si Google **no** está configurado (por ejemplo, en desarrollo local), el botón no aparece.
- **3a. Correo sin invitación ni cuenta.** No se envía nada. El intento queda auditado con el correo en hash, nunca en claro.
- **4a. Enlace o código vencido o ya usado.** El usuario ve *"This link has expired"* y puede pedir otro.
- **4b. App instalada (PWA).** El enlace se abre en el navegador y no en la app instalada. El usuario escribe el código en la app. Tras 5 códigos fallidos, el código se invalida y debe pedir otro.
- **4c. Demasiadas solicitudes.** Más de 5 enlaces por correo en una hora: *"Too many requests. Please try again later."*
- **\*a. Cerrar sesión.** El sistema sincroniza, borra la sesión del servidor y borra la base local de ese usuario. Sin red y con intentos pendientes, la opción por defecto es seguir con la sesión; borrar exige escribir `DELETE` (`docs/specs/pwa-seguridad.md` §4.2).
- **\*b. Cerrar sesión en todos los dispositivos.** Desde Account → Security; revoca todas las sesiones y, al reconectarse, cada dispositivo borra sus datos locales sin subirlos (ADR-040; H-209).
- **\*c. Cuenta desactivada o rol cambiado por el admin.** Todas sus sesiones se revocan; la siguiente petición lleva a `SignIn`.

**Reglas de negocio**
- **RN-56.** Registro cerrado: solo entra un correo con invitación vigente (7 días) o cuenta activa. El rol lo fija la invitación y solo puede ser **`learner` o `admin`**; no existe `tutor` ni `/tutor` (ADR-041; el tutor es la IA).
- **RN-57.** Enlace y código: un solo uso, 15 minutos, guardados con hash. Máximo 5 solicitudes por correo y hora, y 5 intentos de código.
- **RN-58.** Sesión en el servidor (tabla de sesiones), cookie `HttpOnly`, `Secure` y `SameSite=Lax`. Vence a los 30 días sin uso y se renueva con el uso. Se revoca al cerrar sesión, al desactivar la cuenta o al cambiar su rol.
- **RN-59.** Respuestas neutrales: ninguna pantalla ni respuesta de la API revela si un correo tiene cuenta.
- **RN-60.** No existe ningún atajo para entrar sin correo, en ningún entorno. En desarrollo local los correos llegan a un buzón de pruebas (Mailpit) y Google se oculta si faltan sus variables (ADR-037).

**Criterio de aceptación**
```gherkin
Escenario: Primer ingreso con invitación
  Dado una invitación vigente de rol "learner" para ana@example.test
  Cuando pide un enlace y lo abre dentro de 15 minutos
  Entonces tiene una cuenta con rol "learner", una sesión activa y ve la evaluación inicial

Escenario: Solo learner o admin (ADR-041)
  Dado una invitación vigente de rol "learner" o "admin"
  Cuando la acepta
  Entonces su cuenta tiene ese rol
  Y no existe rol "tutor" ni ruta `/tutor`

Escenario: Correo sin invitación
  Dado un correo sin invitación ni cuenta
  Cuando pide un enlace
  Entonces ve el mismo mensaje que un correo invitado
  Y no se envía ningún correo

Escenario: Código en la app instalada
  Dado un usuario invitado que usa la PWA instalada
  Cuando escribe el código de 6 dígitos del correo dentro de su vigencia
  Entonces queda con sesión activa en la PWA

Escenario: Desarrollo local sin credenciales
  Dado un entorno local sin variables de Google
  Cuando el usuario abre SignIn
  Entonces no ve el botón de Google
  Y el correo del enlace aparece en Mailpit
```

---

### CU-02 Realizar la evaluación inicial (v0.7)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Establecer el punto de partida en las cinco destrezas para generar un plan personalizado. |
| **ExamTarget** | Las 5 destrezas; ítems con su parte y subdestreza. |
| **Precondiciones** | Cuenta creada (CU-01). |
| **Postcondiciones de éxito** | `PlacementSession` completa; estimaciones con intervalo por destreza; `ScoreBand` y trayectoria iniciales; primer `MasterySnapshot`; repertorio y banda PHaVE sembrados; plan inicial provisional (CU-59). |

**Flujo principal**
1. El sistema explica en una pantalla los tres bloques, su duración y para qué sirven.
2. **Bloque 1:** el aprendiz completa perfil y metas, la autoevaluación CEFR, la prueba de vocabulario, la prueba de PHaVE y la etapa 1 de Use of English y Reading (CU-02b, CU-02c, CU-02d).
3. El sistema calcula una primera estimación provisional y ejecuta CU-59: el aprendiz ya puede practicar.
4. **Bloque 2:** según la etapa 1, el sistema asigna la etapa 2 fácil o difícil; el aprendiz la completa junto con Listening (CU-02d, CU-02e). Se ejecuta CU-59 de nuevo.
5. **Bloque 3:** el aprendiz escribe el ensayo reducido y graba el speaking (CU-02f, CU-02g). El sistema evalúa con CU-16 (bandas de IA definitivas, marcadas "AI evaluation · not an official score"; "Low confidence" si aplica) y detecta las estructuras C1 usadas y evitadas.
6. El sistema muestra "Tu punto de partida": estimación por destreza con su intervalo, la meta, la trayectoria y el plan de las próximas 2 semanas, provisional hasta la reevaluación de la semana 3 (tutor-ia §4; H-404).

**Flujos alternativos**
- **\*a.** El aprendiz sale a mitad de un bloque: al volver, continúa donde lo dejó.
- **2a.** El aprendiz no conoce su fecha de examen: se usa el horizonte configurado (RN-48) y se le recuerda definirla cada 4 semanas (D6).
- **5a.** El aprendiz no puede grabar audio: el bloque de Speaking queda pendiente y la estimación de Speaking usa solo la autoevaluación, con intervalo muy amplio y una señal de evidencia insuficiente.

**Reglas de negocio**
- **RN-43.** La prueba de vocabulario incluye pseudopalabras; si el aprendiz marca demasiadas como conocidas, la estimación se corrige a la baja.
- **RN-44.** La etapa 2 se elige con un umbral fijo sobre la etapa 1 (por defecto, 8 de 12 aciertos) hasta que haya calibración (ADR-019).
- **RN-45.** Ninguna pantalla muestra "aprobado" o "reprobado"; los resultados se presentan como punto de partida.
- **RN-46 (v0.8.43, ADR-041).** Las bandas de Writing y Speaking de la evaluación son **definitivas**: las produce la IA (CU-16), se muestran como "AI evaluation · not an official score" (y "Low confidence" si aplica) y **no** esperan confirmación de un tutor (tutor-ia §5). "Provisional" aplica al punto de partida y al plan hasta la reevaluación de la semana 3 (H-404).
- **RN-48 (v0.8).** El horizonte por defecto, cuando no hay fecha de examen, es configurable por estudiante (por defecto 12 meses). El tutor IA puede proponer cambiarlo como ajuste de ritmo y fecha (CU-51).

**Criterio de aceptación**
```gherkin
Escenario: Práctica disponible tras el bloque 1
  Dado que el aprendiz completó solo el bloque 1
  Cuando abre "Hoy"
  Entonces ve una sesión de práctica basada en un plan provisional
  Y un aviso de que faltan los bloques 2 y 3
```

---

### CU-59 Generar plan inicial (v0.7)

| Campo | Contenido |
|---|---|
| **Tipo** | Caso de uso incluido (sin actor primario propio). |
| **Objetivo** | Convertir los resultados de la evaluación en el `PlanSnapshot` de las primeras 2 semanas. |
| **Postcondiciones** | Plan provisional con reparto por paper, focos por banda, ritmo, banda inicial de PHaVE, género de escritura inicial y ejercicios de la semana 1. |

**Flujo principal**
1. Toma las estimaciones, la fecha del examen y los minutos disponibles.
2. Calcula el reparto por paper según las brechas frente a la meta, respetando las guardas (§9D.3 de la propuesta).
3. Elige el foco de cada destreza según su `ScoreBand`.
4. Fija la banda inicial de siembra PHaVE y el límite de ítems nuevos según los minutos disponibles.
5. Elige como primer género de escritura el de peor desempeño, o el ensayo si no hay datos.
6. Marca el plan como "provisional" hasta la reevaluación de la semana 3 (H-404).

---

### CU-60 Aceptar el plan inicial (v0.8.44)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Entender el plan inicial y ajustar sus preferencias. |
| **Precondiciones** | Existe un plan de CU-59. |
| **Postcondiciones de éxito** | El aprendiz vio el plan con un porqué por destreza. |

**Flujo principal**
1. El sistema muestra el plan con un motivo por destreza (*"Listening gets 30 % because it is your biggest gap"*).
2. El aprendiz lo acepta o cambia sus preferencias (capa 3, dentro de las guardas).
3. El plan queda provisional hasta la reevaluación de la semana 3 (H-404).

- **RN-47.** *(Anulada por ADR-041: nadie valida el plan.)*

---

### CU-61 Practicar Listening guiado y recibir feedback de la reflexión (v0.8.76, H-321)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Escuchar un extracto, responder las preguntas y mejorar su reflexión final con feedback apoyado en la transcripción. |
| **Precondiciones** | Tarea guiada de Listening con extracto en la app (H-321); la práctica está abierta. |
| **Postcondiciones de éxito** | Respuestas corregidas y transcripción visible; reflexión con feedback de IA y, si procede, una reescritura evaluada; la tarea guiada se puede marcar hecha. |

**Flujo principal**
1. El aprendiz reproduce el audio, responde las preguntas y ve la corrección y la transcripción.
2. Escribe la respuesta a la pregunta de reflexión y pulsa **Check my reflection**.
3. La IA evalúa la respuesta contra la transcripción y devuelve qué está bien apoyado, qué falta y dónde mirar; si la primera respuesta ya está bien, lo dice y no exige reescribir.
4. Si no está suficientemente apoyada, puede escribirla de nuevo una vez con el feedback a la vista; la IA evalúa la segunda versión y dice qué mejoró y qué queda pendiente. Puede saltar la reescritura.
5. **Mark task done** guarda la reflexión (H-108) y vuelve a Today; el feedback se ve antes de salir. Sin consentimiento de IA o si la IA falla, se avisa (con enlace para activarlo) y la tarea se puede marcar hecha igual.

- **Reglas:** RN-69/RN-87 (`llm_transfer`, sin llamada sin consentimiento), ADR-016 (la IA no reescribe la respuesta), RN-41 (sin nota ni banda), privacidad de la transcripción/respuesta. El feedback no persiste; la reflexión sí (H-108).
- **Spec:** `docs/specs/listening-guiado.md` §2.

---

### CU-62 Practicar Speaking Parte 1 en la app con feedback y una repetición (v0.1, H-807)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Grabar su respuesta de Speaking Parte 1 (`speak-01`) en la app, escucharla, recibir feedback breve de la IA y, si quiere, repetir una vez y comparar. |
| **Precondiciones** | Tarea guiada `speak-01` en el Today real del aprendiz (H-108); `voice_recording` para grabar/subir y `llm_transfer` para el feedback de contenido; H-403/H-412 operativos. |
| **Postcondiciones de éxito** | Grabación escuchada y evaluada; feedback breve de contenido sin nota/banda; pronunciación solo si H-412 la mide; una repetición opcional y comparación; la tarea guiada se puede marcar hecha con reflexión. |
| **Disparador** | El aprendiz pulsa «Practise here» en la tarjeta de Speaking Parte 1 de Today (o abre `/app/speaking/speak-01`). |

**Flujo principal**
1. La app muestra la pregunta de `speak-01` y el límite de 1 minuto; sin `voice_recording` no se puede grabar (aviso y enlace a consentimiento). Sin `llm_transfer` se puede grabar/escuchar, pero no se pide feedback de contenido (aviso y enlace).
2. El aprendiz graba con el patrón de H-403 (máximo 60 s, parar, escuchar; micrófono ausente → motivo, **Done** disponible).
3. Al pulsar **Check my answer**, el audio se sube a H-412 (`context='speaking_eval'`, `scripted=false`, `attemptId` cliente) y se espera la assessment (`pending`/`done`/`unavailable`; reintento si aplica). No se inventa transcripción ni pronunciación.
4. Con la transcripción, H-410 evalúa la respuesta con `speaking-practice-v1` (pregunta + transcripción; el audio no va al LLM) y devuelve qué estuvo bien y qué probar; sin nota, banda, CEFR ni reescritura/dictado (ADR-016).
5. Si H-412 devuelve métricas de pronunciación, se muestran como comprobación automática, no como nota oficial; si no las mide (p. ej. en-GB sin prosodia o `unavailable`), no se muestran ni se rellenan con el LLM.
6. Opcional: **Record again** (una sola repetición, máximo dos intentos) y comparación de ambos feedbacks y de la pronunciación disponible; se puede **Skip**.
7. El aprendiz escribe una reflexión de una línea y pulsa **Mark task done** (`?/done`, H-108) para volver a Today; **Done no se bloquea** por falta de voz, fallo de IA, presupuesto o repetición saltada. La opción externa de Today sigue existiendo.

- **Reglas:** `voice_recording` + `llm_transfer` (RN-69/RN-87; sin permiso, aviso con enlace y 0 subida/0 llamada); H-412/voz §5 y §11 (audio 90 días en Spaces, transcripción/feedback como evidencia, revocar voz borra audio <24 h; audio nunca al LLM); presupuesto de voz: H-807 es práctica y se pausa al 100 % (`voice_budget`), Done no se bloquea (decisión abierta frente a H-403); ADR-016 (no dictar ni reescribir); RN-41/sin nota/banda; **sin** evaluación H-411, `learner.attempts`, FSRS ni estimación; sin ítems/claves del banco; feedback/transcripción privados y borrables/exportables; prompt `speaking-practice-v1`, propósito `speaking_practice` en el ledger (sin texto).
- **Spec:** `docs/specs/speaking-guiado.md`. **Migración:** `0040` `learner.speaking_practice_attempts` (propuesta; audio en H-412).

---

### CU-63 Practicar Reading Parte 8 con un artículo pegado (v0.1, H-808)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Pegar un artículo privado de cuatro secciones, generar 10 preguntas de Reading Parte 8, responderlas con corrección y evidencia en el texto y capturar palabras. |
| **Precondiciones** | Tarea guiada `read-03` en el Today real del aprendiz (H-108); `llm_transfer` para generar; H-301/H-302/H-303/H-501/H-410 operativos. |
| **Postcondiciones de éxito** | Artículo privado guardado (4 secciones A–D, 10 preguntas válidas con evidencia literal), respuestas corregidas con evidencia, Attempts RUE8 registrados para dominio (sin estimación), capturas privadas opcionales, tarea guiada marcable como hecha. |
| **Disparador** | El aprendiz pulsa «Practise here» en la tarjeta `read-03` de Today (o abre `/app/read/practice/read-03`). |

**Flujo principal**
1. La app muestra el formulario: título, secciones A–D, URL opcional (no se descarga ni se envía) y cuenta de palabras. Sin `llm_transfer`: aviso + enlace; no se genera ni se guarda el artículo.
2. Al generar, se valida tamaño (400–1200 palabras), cuatro secciones no vacías y título; si el texto es corto o le faltan secciones, se explica **antes** de llamar a la IA y no se inventan preguntas.
3. Con el artículo válido, H-410 genera con `reading-p8-v1` **10 preguntas** de emparejamiento; cada una tiene sección correcta A–D y cita literal de esa sección; se valida que la cita esté en la sección, que las cuatro secciones se usen y que no haya duplicados; si falla, un reintento y, si sigue, `generation_failed` con mensaje honesto (sin set parcial).
4. El load de preguntas no incluye respuestas ni evidencia. El aprendiz elige una sección por pregunta, pulsa **Check answer**; el servidor corrige contra la sección validada y solo entonces muestra `Correct`/`Incorrect`, la sección correcta y la cita de evidencia. Progreso `n of 10`; sin nota/banda/estimación.
5. Cada respuesta registra un Attempt `reading_p8` (`RUE8`, subskills de `read-03`, score 0/1, sin estimación) y una fila en `reading_p8_answers`; no se reenvía la respuesta.
6. El artículo se muestra por secciones y se puede capturar palabra/frase con el lector/captura H-302/H-303 (`origin='reading_p8'`, `article_id`); la captura es privada y sigue el pipeline existente.
7. El aprendiz escribe una reflexión y pulsa **Mark task done** (`?/done`, H-108) → Today; **Done** disponible aunque falle la generación, no haya `llm_transfer` o no capture; la opción externa de Today sigue existiendo.

- **Reglas:** artículo privado (nuevo `content.practice_articles`; no `books/chapters`; nunca banco/repo/logs/pruebas; la app no descarga la URL; borrado/exportación con los datos); `llm_transfer` (RN-69/RN-87; solo título+secciones a la IA, URL no); validación estricta de 10 preguntas/sección/evidencia literal; **sin** estimación (`assessment.estimates` intacto) ni H-411; Attempts RUE8 append-only para H-703; ADR-016 (la IA no inventa respuestas ni citas); sin ítems/claves del banco; prompt `reading-p8-v1`, propósito `reading_p8` en el ledger (sin texto). Captura reutiliza H-302/H-303 y amplía `content.captures` (`article_id`, `origin='reading_p8'`).
- **Spec:** `docs/specs/lectura-guiado.md`. **Migración:** `0041` `content.practice_articles` + `learner.reading_p8_sets`/`reading_p8_answers` + `content.captures` (propuesta).

---

### CU-64 Convertir errores de práctica y escritura en repaso (v0.8.77, propuesta, H-809)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Convertir en repaso SRS los errores propios de UoE y Writing que valga la pena corregir, tras confirmarlos, editarlos o descartarlos. |
| **Precondiciones** | Hizo un ejercicio de UoE Parts 2–4 (H-702) o recibió feedback de Writing de práctica/semanal (H-411/H-503); en Writing, el feedback ya es visible y hay `llm_transfer` para extraer candidatos. |
| **Postcondiciones de éxito** | Cero o más `LearnerItem` de error (dos pistas FSRS) con la frase/cita de origen como contexto; aparece en `Errors to review` y en la cola diaria; nada se creó sin confirmación. |
| **Disparador** | Entregar el ejercicio de UoE o pulsar **Find errors to review** tras el feedback de Writing. |

**Flujo principal**
1. UoE: al entregar, la app muestra hasta 5 propuestas deterministas (tipo, tu respuesta, corrección, patrón). Writing: a petición, la IA extrae hasta 2 patrones de las mejoras del feedback, con `llm_transfer`.
2. Cada propuesta se muestra sin seleccionar, con **AI suggestion** si procede. El aprendiz puede **Add to review**, **Edit** (corrección, patrón, tipo) o **Not now**.
3. Al confirmar, el servidor crea o reutiliza un `LearnerItem` con dos pistas FSRS, guarda la frase/cita de origen como contexto y aplica dedupe con el repertorio y RN-01.
4. El error aparece en **Practice → Errors to review** y se sirve en la cola diaria con `error_fix` (productiva) o `error_choice` (receptiva), según la pista que venza.
5. El estudiante puede editar o reportar el error; un error reportado deja de servirse.

**Flujos alternativos**
- **1a.** No hay errores propios (todo correcto, o evaluación pendiente/parcial/baja confianza): no se propone nada; se dice con honestidad.
- **2a.** El estudiante descarta: no se crea nada; el candidato queda `discarded`.
- **3a.** El error ya está en el repertorio o ya fue confirmado: se reutiliza y se indica “Already in your review”; no se duplica ni consume cupo.
- **3b.** El tope diario de nuevos está lleno: el error queda pendiente y entra el siguiente día con cupo; no se pierde.
- **3c.** El error no corresponde a ninguna acepción/estructura del catálogo: se crea el ítem privado `error_review` (si Pablo aprueba el tercer tipo); si no, se descarta y se dice.
- **4a.** Sin conexión o sin cupo de sesión: la tarjeta de Practice lo indica y el repaso espera; no se reprograma FSRS.
- **5a.** La corrección de IA se reporta: se oculta, se marca para revisión y no se vuelve a servir; el intento histórico se conserva.

**Reglas de negocio**
- **RN-102** (nada entra sin confirmar; tipos; no banco de evaluación; FSRS con dos pistas y tope diario; IA marcada/reportable).
- RN-70 (el repaso SRS no mueve la estimación), RN-69/RN-87 (`llm_transfer` en la extracción de Writing), ADR-016 (no reescribir el texto), RN-01 (tope de nuevos), privacidad de textos propios.

- **Spec:** `docs/specs/errores-repaso.md`. **Dependencias:** H-702, H-411, H-503, H-504, H-204, H-201. **Propuesta:** pendiente de las decisiones de §9 de la spec.

```gherkin
Escenario: Confirmar un error de UoE
  Dado que fallé un hueco en UoE Part 2
  Cuando termino el ejercicio
  Entonces veo una propuesta con mi respuesta, la corrección y el tipo
  Y no existe ninguna tarjeta de repaso hasta que confirmo
  Cuando confirmo
  Entonces el error entra en FSRS y aparece en mi repaso

Escenario: No duplicar
  Dado que ya tengo ese error en mi repertorio
  Cuando confirmo la propuesta
  Entonces no se crea otro ítem
  Y se me dice que ya está en mi repaso

Escenario: Corrección de IA reportable
  Dado un error de Writing marcado como AI suggestion
  Cuando lo reporto
  Entonces deja de servirse
```

---

### CU-65 Generar ejercicios nuevos al agotar los fijos (v0.8.77, propuesta, H-810)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz (solicita); Sistema (genera y valida) |
| **Objetivo** | Seguir practicando UoE, Listening guiado y Speaking cuando ya hizo todos los ejercicios fijos de esa parte, con ejercicios nuevos revisados y marcados como IA. |
| **Precondiciones** | Agotó los fijos de la parte/formato; hay presupuesto de LLM (y de voz para Listening) y conexión; existe el flujo de la parte (H-702/H-321/punto 44). |
| **Postcondiciones de éxito** | Un ejercicio nuevo validado se sirve con etiqueta AI-generated practice; se registra el intento sin afectar la estimación; se puede repetir o reportar. |
| **Disparador** | Botón **Generate a new exercise** en la parte, después de agotar los fijos. |

**Flujo principal**
1. Si quedan fijos sin hacer, no se ofrece generar; se pueden repetir los ya hechos.
2. Agotados los fijos, el aprendiz pide un ejercicio nuevo (una petición = un ejercicio).
3. El sistema sirve un validado no usado de su caché o llama al generador (LLM) y después al validador ciego; en Listening, genera el audio TTS.
4. Solo si pasa la validación (una respuesta defendible, evidencia, formato, C1, originalidad; TTS correcto) se muestra, marcado **AI-generated practice**; si no, no se muestra y se informa.
5. El intento se registra como práctica, `countsForEstimate:false`; no hay observación de puntuación, estimación, plan ni dominio.
6. El aprendiz puede repetir el ejercicio (cacheado) o reportarlo; los reportados dejan de servirse.

**Flujos alternativos**
- **1a.** El estudiante pide generar con fijos pendientes: no se ofrece la acción; se le muestran los fijos.
- **2a.** Sin presupuesto LLM/voz o sin conexión: no se llama al proveedor; se ofrecen los fijos y los generados ya hechos y se dice el motivo.
- **3a.** El validador rechaza, el JSON es inválido o el TTS falla: no se muestra; un reintento automático; si vuelve a fallar, mensaje honesto.
- **5a.** El estudiante reporta: se oculta, deja de servirse y se registra el motivo sin PII; el intento histórico se conserva.
- **5b.** El ejercicio ya no está disponible: se ofrece repetir otro o volver a Practice; no se inventa contenido.

**Reglas de negocio**
- **RN-103** (solo tras agotar fijos, a petición, validado, IA marcada, reportable, sin estimación, sin banco de evaluación, con topes).
- RN-69/RN-87 si la generación usara texto del estudiante (v1 no lo usa; si se personaliza, se exige), RN-70 (práctica no mueve estimación), ADR-016 (la IA no escribe la producción del estudiante), ADR-033 (prompts versionados), ADR-034/ADR-039 (voz/LLM y ledger), privacidad.

- **Spec:** `docs/specs/generacion-ejercicios.md`. **Dependencias:** H-702, H-321, H-403, H-410, H-412 (y el flujo del punto 44). **Propuesta:** pendiente de las decisiones de §10 de la spec.

```gherkin
Escenario: Primero los fijos
  Dado que quedan ejercicios fijos de UoE Part 2 sin hacer
  Cuando abro esa parte
  Entonces no se me ofrece generar

Escenario: Generar con revisión automática
  Dado que agoté los fijos de una parte
  Cuando pido un ejercicio nuevo
  Entonces se genera y se valida antes de mostrarlo
  Y si no pasa la validación no se muestra

Escenario: Sin presupuesto o sin conexión
  Dado que no hay presupuesto de voz o conexión
  Cuando pido un Listening nuevo
  Entonces no se llama al proveedor
  Y puedo repetir los ya hechos
  Y se me dice por qué

Escenario: Sin efecto en la estimación
  Dado que hago un ejercicio generado
  Cuando termino
  Entonces se registra como práctica
  Y mi estimación no cambia
```

---

### CU-66 Guardar y gestionar recomendaciones en la Libreta (v0.8.78, aprobada, H-811, punto 61)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Reunir en un solo lugar las recomendaciones que ya ha dado la IA, para repasarlas, marcar lo aprendido y decidir qué añade al repaso. |
| **Precondiciones** | Hay feedback/recomendaciones ya producidas (o se producen en la actividad); el aprendiz tiene sesión; la Libreta se lee online. |
| **Postcondiciones de éxito** | Las recomendaciones aparecen agrupadas con su origen, fecha y contador; el aprendiz puede filtrar/buscar, marcar aprendido, reportar, borrar, exportar para imprimir y añadir al repaso solo con confirmación; H-608 las exporta/borra. |
| **Disparador** | Menú **Notebook** (6.º ítem; también enlace en Progress) o al guardarse feedback nuevo. |

**Flujo principal**
1. La actividad produce feedback/recomendación (Writing, Listening, Reading/meaning, UoE o Speaking) y se guarda sola en la Libreta como ocurrencia; no se pide confirmación y no se llama a la IA para ello.
2. El aprendiz abre **Notebook** (`/app/notebook`) desde el menú o Progress; ve las entradas más recientes con habilidad, fecha, origen enlazado, `You wrote/said/chose`, recomendación, ejemplo si lo hay, etiqueta `Generated by AI` y contador `Appeared {n} times`.
3. Puede filtrar por habilidad/fecha y buscar; ver las apariciones repetidas; marcar `Mark as learned`; `Report`; `Delete`; `Export for printing`.
4. Si la entrada tiene una corrección/ítem compatible, pulsa `Add to review`: se confirma con H-809/48 o Review/Don't review de la captura; queda `In review`; si no, se explica que no se puede añadir.
5. Cierra la pantalla o exporta para imprimir; nada de lo anterior mueve estimaciones, bandas ni FSRS por sí solo.

**Flujos alternativos**
- **1a.** La fuente no persistía feedback (Listening antiguo, P8 no construido): no se inventan entradas; se guardan a partir de la entrega cuando el feedback se produce.
- **2a.** Sin conexión: la Libreta avisa `Notebook needs a connection.` y deshabilita acciones; no hay sync H-205 ni cola.
- **3a.** Sin entradas: estado vacío explicado; con filtros sin resultados: `No recommendations match these filters.` + limpiar.
- **4a.** `low_confidence`, `unverified`, `pending` o sin payload: `Add to review` no disponible; no se crea nada.
- **4b.** Ya estaba en repaso: `In review` sin duplicar. `Delete` no revierte un ítem ya creado (se avisa).
- **3b.** `Report`: `Reported`, sin texto; no borra ni toca FSRS. `Delete`: confirmación, borrado real + tombstone hash; no reaparece.

**Reglas de negocio**
- **RN-104** (H-811/CU-66); RN-69/`llm_transfer` solo en el feedback de origen; RN-01 vía H-809 al confirmar; RN-70 (no mueve estimación); ADR-010/privacidad; ADR-016; ADR-033 (sin prompts nuevos); ADR-041/042.
- Sin llamadas IA nuevas, sin ítems/claves del banco, sin audio/transcripción completa/texto del libro/artículo; actualizar aviso `privacy-notice-v3`.
- **Spec:** `docs/specs/libreta.md`. **Dependencias:** H-411, H-503, H-321, H-801, H-302, H-51/55, H-702, H-807, H-809/48, H-608, H-318. **Entrega 4**, después de 48. **Aprobada** por Pablo con Notebook en el menú y Speaking desde 44.

```gherkin
Escenario: Guardar sola y agrupar
  Dado que recibo recomendaciones de mis actividades
  Cuando abro Notebook
  Entonces aparecen con su origen y fecha, sin haber hecho ninguna llamada nueva a la IA
  Y las repetidas se muestran una vez con su contador

Escenario: Añadir al repaso con confirmación
  Dado una recomendación con corrección compatible
  Cuando pulso "Add to review"
  Entonces se me pide confirmar
  Y solo tras confirmar queda "In review"
  Y "Mark as learned" no cambia el repaso

Escenario: Privada y exportable
  Dado que tengo recomendaciones
  Cuando exporto o borro mis datos
  Entonces la Libreta entra en H-608
  Y nunca contiene ítems o claves del banco, audio ni transcripción completa
```

---

### CU-07 Capturar chunk al repertorio

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Convertir un chunk que notó en el input en un ítem que el sistema programará para producirlo. |
| **Principio pedagógico** | *Noticing* (Schmidt): lo que se nota conscientemente tiene más probabilidad de convertirse en *intake*. Que el aprendiz elija refuerza la autonomía. |
| **Precondiciones** | Hay un input procesado con chunks resaltados (CU-06). |
| **Postcondiciones de éxito** | Existe un `LearnerItem` en estado `captured`, vinculado a su `LexicalItem` y a la frase de contexto donde apareció. |
| **Disparador** | El aprendiz selecciona un chunk resaltado. |

**Flujo principal**
1. El sistema muestra el chunk, su frase de contexto, el tipo (colocación, marco con slot, marcador de discurso), el registro y el nivel CEFR estimado.
2. El aprendiz confirma la captura.
3. El sistema crea el `LearnerItem` en estado `captured`, sin tarjetas. Pasa a `noticed` al completar el primer encuentro (CU-31), que crea la pista receptiva (`docs/specs/srs.md` §3).
4. El sistema confirma la captura y muestra cuántos ítems nuevos quedan disponibles hoy.

**Flujos alternativos**
- **2a.** El aprendiz edita el chunk (por ejemplo, amplía *take into account* a *take something into account*). El sistema valida que siga apareciendo en el contexto y continúa en el paso 3.
- **2b.** El aprendiz marca "ya lo domino" → CU-08: el sistema pide producirlo en una frase nueva; si la evaluación es correcta, el ítem se crea en estado `produced_cued`.

**Excepciones**
- **3e.** Se alcanzó el límite diario de ítems nuevos: el sistema guarda el chunk en "pendientes de capturar" y avisa sin bloquear la lectura.
- **3f.** El chunk ya está en el repertorio: el sistema añade la nueva frase de contexto al ítem existente en lugar de duplicarlo.

**Reglas de negocio**
- **RN-01.** Máximo de ítems nuevos por día configurable (por defecto 10). *Mitiga el riesgo de sobrecarga de la cola SRS.*
- **RN-02.** Todo `LearnerItem` conserva al menos una frase de contexto auténtica.

**Criterios de aceptación**
```gherkin
Escenario: Captura dentro del límite diario
  Dado que el aprendiz ha capturado 3 ítems nuevos hoy y el límite es 10
  Cuando captura el chunk "a far cry from"
  Entonces se crea un LearnerItem en estado "captured"
  Y queda pendiente de su primer encuentro

Escenario: Chunk duplicado
  Dado que "bear in mind" ya está en el repertorio
  Cuando el aprendiz lo captura desde otro texto
  Entonces no se crea un ítem nuevo
  Y el ítem existente tiene 2 frases de contexto
```

---

### CU-10 Realizar sesión diaria

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Completar en 15–20 minutos la práctica espaciada del día. |
| **Principio pedagógico** | Práctica de recuperación y espaciamiento; dificultades deseables (Bjork); intercalado de tipos de ítem. |
| **Precondiciones** | Existe una cola diaria generada (CU-09). Funciona sin conexión (ADR-002). |
| **Postcondiciones de éxito** | Cada ítem practicado tiene un intento crudo guardado y una nueva fecha FSRS. Se registra la sesión. |
| **Disparador** | El aprendiz abre la sesión del día. |

**Flujo principal**
1. El sistema muestra la estructura de la sesión (repaso, mecánica del día, cierre) y su duración estimada.
2. Para cada ítem de la cola, el sistema presenta la vista que corresponde a su estado de dominio (CU-11).
3. El aprendiz responde.
4. El sistema evalúa la respuesta: de forma determinista en ítems cerrados, o con el Evaluador LLM en producción abierta (ADR-004).
5. El sistema da feedback inmediato y ejecuta CU-14.
6. Se repite desde el paso 2 hasta vaciar la cola o llegar al tiempo objetivo.
7. El sistema muestra el cierre: ítems que subieron de estado y próxima sesión.

**Flujos alternativos**
- **2a.** La cola incluye un dictogloss o un shadowing → CU-12 / CU-13 se ejecutan como bloque dentro de la sesión.
- **6a.** Se alcanza el tiempo objetivo con ítems pendientes: el sistema ofrece terminar y redistribuye lo pendiente sin penalizar.
- **\*a.** En cualquier momento el aprendiz pospone → CU-10a: se guarda el progreso parcial.

**Excepciones**
- **4e.** No hay conexión y el ítem requiere el LLM: el intento se guarda en cola y se evalúa al sincronizar; el ítem no se reprograma hasta tener nota.
- **4f.** El LLM no responde en el tiempo límite: igual que 4e.

**Reglas de negocio**
- **RN-03.** La sesión nunca supera el tiempo objetivo configurado + 20 %.
- **RN-04 (v0.8.44).** Reconocer un ítem lo puede llevar como máximo a `recognized`; de ahí en adelante solo sube si el aprendiz lo **produce** (`docs/specs/srs.md` §3).
- **RN-05.** Se guarda siempre el intento crudo (ADR-007).

**Requisitos no funcionales asociados**
- Respuesta de evaluación determinista < 200 ms; evaluación LLM < 4 s (p95).
- Toda la sesión debe poder completarse offline, salvo los pasos que dependen del LLM o del ASR.

**Criterios de aceptación**
```gherkin
Escenario: Sesión offline con producción abierta
  Dado que el aprendiz no tiene conexión
  Y la cola incluye un ítem en estado "produced_cued"
  Cuando el aprendiz escribe su respuesta
  Entonces el intento se guarda localmente como "pendiente de evaluación"
  Y el ítem no cambia de fecha FSRS hasta sincronizar

Escenario: Reconocer no basta para subir de estado
  Dado un ítem en estado "noticed"
  Cuando el aprendiz lo reconoce correctamente en contexto
  Entonces FSRS lo reprograma
  Pero su estado de dominio sigue siendo "noticed" o pasa como máximo a "recognized" (con 2 éxitos en días distintos, RN-61)
```

---

### CU-12 Hacer dictogloss

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Reconstruir un texto breve escuchado, usando chunks de su repertorio, y comparar su versión con la original. |
| **Principio pedagógico** | Hipótesis del output y *noticing the gap* (Swain): al reconstruir, el aprendiz descubre lo que no sabe producir. |
| **Precondiciones** | Hay un texto de 60–120 palabras validado (C-13) con targets del catálogo; **no** se exigen 3 ítems del repertorio: se elige el texto con más coincidencias y los que falten se marcan `New`. |
| **Postcondiciones de éxito** | Reconstrucción guardada; cada target del repertorio tiene su intento/reprogramación; los `New` solo entran al repaso si el aprendiz los confirma con el mecanismo propio de H-802 (`?/confirm-new`, patrón RN-01; no H-48/`error_reviews`). |

**Flujo principal**
1. El sistema reproduce el texto (audio pregrabado de C-13) hasta **3 veces** (RN-07); el aprendiz puede tomar notas breves.
2. El aprendiz reconstruye el texto por escrito.
3. El sistema detecta **primero de forma determinista por lema** qué targets usó; con `llm_transfer`, la IA solo distingue paráfrasis de lo que falta (prompt `dictogloss-v1`), sin reescribir la reconstrucción (ADR-016).
4. El sistema muestra una comparación alineada: targets usados, parafraseados y ausentes; etiqueta `New` los que no estaban en el repertorio.
5. Solo los targets del repertorio se reprograman con CU-14/`map-v1`; los `New` se ofrecen con confirmación y no entran solos.
6. Sin `llm_transfer` no se envía la reconstrucción; se muestran los usados deterministas y no se afirma paráfrasis ni se reprograma por IA.

**Flujos alternativos**
- **1a.** El aprendiz pide una tercera escucha: se permite y se registra; después no puede reproducir más.
- **4a.** Un target fuera del repertorio se marca `New`; si el aprendiz no lo confirma, no se crea ítem ni repaso.
- **4b.** La IA falla: error honesto + reintento; no se inventa comparación ni se reprograma.

**Reglas de negocio**
- **RN-06.** Una paráfrasis correcta no cuenta como producción del target.
- **RN-07.** Máximo 3 escuchas.
- **RN-105.** Ver la lista de reglas de R5 (más abajo): detección determinista, IA solo paráfrasis, solo repertorio se reprograma, `New` con confirmación, sin nota/estimación.

---

### CU-14 Registrar intento y reprogramar (FSRS)

| Campo | Contenido |
|---|---|
| **Tipo** | Caso de uso incluido (sin actor primario propio). |
| **Objetivo** | Traducir la calidad de una producción a una nota FSRS y a un estado de dominio, de forma trazable. |
| **Postcondiciones** | `ReviewLog` guardado con el intento crudo, la nota, el estado anterior y el nuevo, y la versión de la función de mapeo. |

**Flujo principal**
1. Recibe la lista de ítems objetivo (puede estar vacía: entonces no reprograma nada; S3), el intento crudo, el tipo de mecánica y la evaluación.
2. Aplica la función de mapeo calidad → nota FSRS (Again, Hard, Good, Easy).
3. Calcula la nueva fecha con FSRS.
4. Evalúa la transición de estado de dominio según RN-04.
5. Guarda el `ReviewLog` con la versión de la función de mapeo.

**Reglas de negocio**
- **RN-36 (v0.5).** Las actividades de reconocimiento actualizan la pista FSRS **receptiva**; las de recuerdo y producción, la **productiva** (ADR-022). El paso de `noticed` a `recognized` usa la receptiva; de `recognized` en adelante solo sube con la productiva. Los fallos repetidos pueden bajar un nivel (RN-62).
- **RN-08.** La función de mapeo está versionada; cambiarla no reescribe el historial.
- **RN-09.** FSRS y el estado de dominio son independientes: un ítem puede tener un intervalo largo y seguir en `recognized`.
- **RN-61 (v0.8.7).** Un estado avanza un nivel con 2 éxitos (`good` o `easy`) en días locales distintos, en la familia de actividad que corresponde a ese estado. `hard` no suma ni reinicia.
- **RN-62 (v0.8.7).** Fallo repetido = 2 `again` seguidos en la misma pista; baja exactamente un nivel, nunca por debajo de `noticed`.
- **RN-63 (v0.8.7).** `transferred` no es terminal: sigue en mantenimiento productivo y un fallo repetido lo devuelve a `produced_free`.
- **RN-64 (v0.8.7).** Dos acepciones nuevas del mismo phrasal verb no entran a la cola el mismo día.
- **RN-67 (v0.8.10).** La prosodia se puntúa automáticamente solo si el estudiante habla en inglés americano (`speech_locale = en-US`). En inglés británico se puntúan precisión, fluidez y completitud, y la prosodia queda sin puntuar (D3, D7; `docs/specs/voz.md` §2).
- **RN-68 (v0.8.10).** Si el servicio de voz no puede evaluar una grabación, la evaluación queda pendiente y se reintenta; nunca se sustituye por una puntuación de otro proveedor ni por una estimación.
- **RN-69 (v0.8.44).** Sin el consentimiento para procesar sus textos en el servicio de LLM (DeepSeek, en China), no hay evaluación de IA ni banda; el aprendiz puede usar la autoevaluación guiada y las prácticas que no necesitan IA (`docs/specs/llm.md` §3, `privacidad.md` §3).
- **Especificación ejecutable:** `docs/specs/srs.md` (tabla estado × evento, parámetros FSRS, mapeo `map-v1`, generador de cola y Gherkin).

**Por qué es crítico:** es la pieza que une pedagogía y motor. Es lo primero que conviene validar en el prototipo Mago de Oz con Anki.

---

### CU-16 Evaluar producción con rúbrica C1

| Campo | Contenido |
|---|---|
| **Tipo** | Caso de uso incluido. Actor secundario: Evaluador LLM (y ASR en speaking). |
| **Objetivo** | Dar una banda por criterio (Content, Communicative Achievement, Organisation, Language) con evidencia citada del texto del aprendiz. |
| **Postcondiciones** | Evaluación guardada con la banda final por criterio (media redondeada hacia abajo, o mediana si hubo tercera corrida), las corridas (`runs`), la evidencia, la autoevaluación del estudiante, `low_confidence` si aplica, la versión de la rúbrica, la versión del prompt y el modelo usado. |

**Flujo principal**
1. El sistema arma la solicitud: tarea, rúbrica, muestras ancla calibradas y producción del aprendiz.
2. El Evaluador LLM devuelve, por criterio, la banda, la evidencia textual y una sugerencia concreta. **Se hacen dos corridas por producción**; la banda final de cada criterio es la media redondeada hacia abajo. Si las dos corridas difieren en 2 o más bandas en algún criterio, se hace una **tercera corrida** y la banda final es la **mediana** de las tres; si tras ella sigue habiendo dispersión, la evaluación se marca `low_confidence` (se muestra *Low confidence* y cuenta con σ 15; `tutor-ia.md` §5).
3. El sistema valida la estructura de la respuesta (esquema JSON).
4. El sistema detecta qué ítems del repertorio aparecen en la producción y ejecuta CU-14 para cada uno (transferencia).
5. **Antes de mostrar las bandas**, el sistema pide al aprendiz su **autoevaluación** por criterio (escala con los descriptores cortos, unos 20 segundos; `evaluacion.md` §7). Después presenta el feedback: primero lo logrado, luego una o dos oportunidades de mejora priorizadas, y las bandas de la IA al lado de su autoevaluación.

**Excepciones**
- **3e.** La respuesta no cumple el esquema: se reintenta una vez; si falla, la evaluación queda pendiente y se avisa al aprendiz.
- **3f.** Las dos corridas de un criterio difieren en 2 o más bandas: se hace una tercera corrida y la banda final es la mediana; si la dispersión persiste, la evaluación queda `low_confidence` (σ 15). **No** es una revisión del panel IA: el panel IA (RN-93, CU-25a) solo se activa si el estudiante impugna y sigue en desacuerdo tras la reevaluación (CU-18).

**Reglas de negocio**
- **RN-10.** Toda banda va acompañada de evidencia citada; sin evidencia no se muestra.
- **RN-11.** Se guardan siempre las versiones de la rúbrica, del prompt y del modelo, para poder recalibrar y auditar.
- **RN-12.** El feedback prioriza como máximo dos mejoras (carga cognitiva).
- **RN-72 (v0.8.15).** El sistema comprueba que cada cita exista en el texto del estudiante. Una cita inventada se descarta; si un criterio se queda sin citas, su banda no se muestra (`docs/specs/evaluacion.md` §3).
- **RN-73 (v0.8.15).** *(Anulada por ADR-041: no hay tutor humano.)* Si la combinación de prompt, rúbrica, anclas y modelo no pasó la calibración, el estudiante ve "pending tutor confirmation" y la banda no cuenta para su estimación (§6.2).
- **RN-74 (v0.8.15).** Para impugnar un criterio, el estudiante señala una frase de su texto que muestre la banda que pide; hay como máximo una impugnación abierta por evaluación (§8).
- **Confianza y definitividad (v0.8.44, ADR-041, `tutor-ia.md` §5).** La banda de la IA es definitiva: no espera confirmación de ningún tutor. Si la combinación no pasó la calibración, o las corridas siguen dispersas tras la tercera, la evaluación se marca `low_confidence` y se muestra *Low confidence* con σ 15 (`evaluacion.md` §6.2 y §11). El estudiante puede impugnar (CU-18); si sigue en desacuerdo, decide el panel IA (RN-93, CU-25a).

---

### CU-29 Capturar palabra o chunk durante la lectura

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Guardar en segundos una palabra desconocida con su frase, sin interrumpir la lectura. |
| **Principio pedagógico** | Noticing (P2) y autonomía (P10). La lectura no se corta: el procesamiento profundo ocurre después (CU-31). |
| **ExamTarget** | Indirecto: los ítems resultantes alimentan UoE 1–4, Writing (Language) y Speaking (Lexical Resource). |
| **Precondiciones** | Hay un libro y capítulo activos (CU-36). Funciona sin conexión. |
| **Postcondiciones de éxito** | Existe una `Capture` con texto, frase, canal, capítulo y triage sugerido. |
| **Disparador** | El aprendiz abre el menú contextual (selección de texto, botón "+" o atajo) mientras lee. |

**Flujo principal**
1. El aprendiz escribe o selecciona la palabra y, si quiere, la frase donde aparece.
2. El sistema muestra una glosa breve (significado en contexto) para que pueda seguir leyendo.
3. El sistema ejecuta CU-30: sugiere el triage y propone el chunk que contiene la palabra (CU-30a).
4. El aprendiz confirma o cambia el triage con un toque.
5. El sistema guarda la `Capture` y vuelve a la lectura.

**Flujos alternativos**
- **1a.** Libro físico → CU-29a: foto de la página, OCR, el aprendiz toca la palabra; la frase se extrae automáticamente.
- **1b.** Libro en Kindle → CU-29b: importación por lotes del Vocabulary Builder al terminar la sesión de lectura.
- **4a.** El aprendiz acepta el chunk propuesto en lugar de la palabra suelta: la captura se resuelve al chunk.

**Excepciones**
- **2e.** Sin conexión: se guarda la captura sin glosa ni triage; se completan al sincronizar.
- **5e.** Al **confirmar** una captura `high_value` que hace que el capítulo supere 15 capturas confirmadas de alto valor, el sistema avisa que el capítulo puede estar por encima del nivel y sugiere ser más selectivo (RN-14); el aviso es no bloqueante y no se muestra al solo sugerir.

**Reglas de negocio**
- **RN-13.** La captura tarda ≤ 5 segundos de interacción en el canal manual. La sugerencia no crea ítems: un toque confirma el triage y otro lo cambia (RN-14 y `primer-encuentro.md` §4).
- **RN-14 (actualizada, entrega final 55).** Umbral de aviso de sobrecarga **configurable (por defecto 15 capturas confirmadas para repaso por capítulo)**. Cuenta las capturas confirmadas con `review_choice='review'` (no las sugeridas sin confirmar); el umbral sigue en `triage-v1` como constante versionada (no variable de entorno) y el aviso aparece al confirmar la 16.ª o posterior. Cambiar una captura a `Don't review` (`review_choice='skip'`) la saca de la cuenta; las capturas legadas `high_value` cuentan como `review` y `book_only`/`low_frequency` como `skip` (mapeo de `lector-rediseno.md` §7).
- **RN-15 (actualizada, entrega final 55).** La app decide por defecto si una captura entra al repaso (`review_choice='review'`): lo que el estudiante **buscó** entra salvo que parezca **nombre/término propio del libro** o **palabra muy rara**, en cuyo caso queda `Don't review` (`review_choice='skip'`). El estudiante puede cambiarlo a un toque con `Review`/`Don't review`. Solo las capturas `Review` siguen el flujo H-303/H-304/H-305 y crean/reutilizan `LearnerItem` (las no-PHaVE crean/reutilizan su acepción runtime); las `Don't review` no crean ítem ni entran al SRS (ADR-009). El legacy `triage_final` se mapea como en RN-14 y no se borra. Cambiar el significado de una captura guardada reinicia su repaso (`lector-rediseno.md` §4).

**Criterios de aceptación**
```gherkin
Escenario: Captura con propuesta de chunk
  Dado que el aprendiz lee el capítulo 2
  Cuando captura "odds" en la frase "may the odds be ever in your favour"
  Entonces el sistema propone el chunk "the odds are in someone's favour"
  Y sugiere el triage "alto valor"

Escenario: Término propio del libro
  Dado que el aprendiz captura "tesserae"
  Cuando el sistema clasifica la captura
  Entonces sugiere el triage "propia del libro"
  Y si el aprendiz confirma, la captura queda como glosa y no se programa en FSRS
```

---

### CU-32 Responder preguntas del capítulo

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Comprobar y profundizar la comprensión del capítulo en tres niveles. |
| **Principio pedagógico** | Niveles de comprensión lectora (literal → inferencial → crítico); P13 alineación. |
| **ExamTarget** | Literal → Reading 8. Inferencia (actitud, tono, implicación) → **Reading 5**. Reordenar párrafos → **Reading 7**. Comparar personajes → **Reading 6**. |
| **Precondiciones** | El capítulo está marcado como leído. El aprendiz aportó el texto o un resumen propio (ADR-010). |
| **Postcondiciones de éxito** | Respuestas guardadas como `Attempt` con su `ExamTarget`; la estimación de Reading se actualiza. |

**Flujo principal**
1. El sistema genera 2–3 preguntas literales, 2 de inferencia y 1 crítica a partir del pasaje que aportó el aprendiz.
2. Las preguntas de inferencia usan el formato de Reading Part 5 (4 opciones; los distractores son plausibles y se apoyan en el texto).
3. El aprendiz responde.
4. El sistema corrige: determinista en las de opción; con el LLM y una respuesta modelo en las abiertas.
5. Para cada respuesta incorrecta, ofrece "¿por qué?" (CU-42) citando la línea del texto que da la respuesta.

**Flujos alternativos**
- **1a.** Capítulo largo: el sistema añade una tarea de reordenar 4–5 párrafos (Reading 7).
- **1b.** Hay 3 o más personajes con posturas distintas: se añade una pregunta tipo Reading 6.

**Reglas de negocio**
- **RN-16.** Toda pregunta generada pasa un validador antes de mostrarse: una sola respuesta correcta y apoyo textual identificable.
- **RN-17.** Las preguntas no reproducen más de una frase corta del libro (derechos de autor).

---

### CU-33 Realizar producción creativa del capítulo

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Producir un texto de un género C1 sobre una situación del libro, usando chunks capturados. |
| **Principio pedagógico** | Efecto de generación, elaboración y autorreferencia (P14); output (P5); alineación (P13). |
| **ExamTarget** | **Writing Part 1** (ensayo) o **Part 2** (email/carta, propuesta, informe, reseña), según la rotación semanal. |
| **Precondiciones** | Hay ≥ 3 ítems del capítulo en estado ≥ "Reconocido". |
| **Postcondiciones de éxito** | Texto evaluado con rúbrica (CU-16); cada chunk obligatorio usado se registra en CU-14; los no pedidos detectados pueden pasar a "Transferido". |

**Flujo principal**
1. El sistema elige el género según la rotación y las brechas (CU-40) y arma la consigna: situación del libro, destinatario, propósito, registro, extensión (220–260 palabras) y 3–5 chunks obligatorios.
2. El aprendiz escribe. El editor marca cada chunk obligatorio cuando aparece y muestra el contador de palabras.
3. El aprendiz entrega.
4. El sistema ejecuta CU-16 con la rúbrica de Writing y las muestras ancla del género.
5. El sistema muestra las bandas por criterio, la evidencia, qué chunks usó bien y una reformulación.
6. El aprendiz puede reescribir con la pasada de mejora (CU-44, que absorbe a CU-17 desde v0.8.21); la segunda versión se evalúa y se compara con la primera.

**Flujos alternativos**
- **1a.** Semana de motivación → CU-33a: meme con un chunk obligatorio sobre una plantilla genérica o un dibujo propio. Se evalúa solo el uso correcto del chunk, no con la rúbrica de Writing.
- **2a.** El aprendiz quiere un tiempo límite: modo cronometrado de 45 minutos, igual que en el examen.

**Reglas de negocio**
- **RN-18.** La rotación cubre los 5 géneros de Writing en un máximo de 6 semanas, con el ensayo al menos 1 de cada 3 semanas (es la parte obligatoria).
- **RN-19.** Las tareas de motivación no superan el 10 % del tiempo semanal (propuesta §5).
- **RN-20.** Las imágenes de memes no usan fotogramas ni personajes protegidos.

**Criterios de aceptación**
```gherkin
Escenario: Uso de chunks obligatorios
  Dado una consigna de email informal con los chunks "bear in mind", "a far cry from" y "against all odds"
  Cuando el aprendiz entrega un texto que usa 2 de los 3 correctamente
  Entonces CU-14 registra "Good" o "Easy" para esos 2 ítems
  Y "Again" para el chunk no usado
  Y el feedback indica cuál faltó y propone una frase con él

Escenario: Rotación de géneros
  Dado que las últimas 2 semanas fueron reseña e informe
  Cuando el planificador elige el género de esta semana
  Entonces elige ensayo
```

---

### CU-37 Practicar una parte del examen

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Entrenar el formato y la estrategia de una parte concreta del examen. |
| **Principio pedagógico** | Alineación (P13); familiaridad con el formato reduce la carga cognitiva el día del examen. |
| **ExamTarget** | La parte elegida (por ejemplo, UoE Part 3). |
| **Precondiciones** | El banco tiene ítems validados para esa parte (CU-41). |
| **Postcondiciones de éxito** | Resultado por pregunta guardado; la estimación del paper se actualiza (CU-39). |

**Flujo principal**
1. El aprendiz elige una parte, o el planificador la propone (CU-40).
2. Si es la primera vez, el sistema muestra la estrategia de la parte (CU-37a) en menos de un minuto.
3. El sistema presenta una tarea completa de esa parte con su formato real (por ejemplo, 8 huecos de word formation sobre un texto).
4. El aprendiz responde, con o sin tiempo límite.
5. El sistema corrige y muestra, por pregunta, la respuesta, la explicación y la subdestreza evaluada.
6. Los ítems léxicos del repertorio que aparecen en la tarea se registran en CU-14.

**Reglas de negocio**
- **RN-21.** Solo se usan ítems con estado "validado" en el banco (ADR-011).
- **RN-22.** La puntuación se calcula con el mismo valor por pregunta que el examen (por ejemplo, 2 puntos en UoE Part 4).

---

### CU-44 Mejorar el borrador (segunda pasada)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Pasar de un borrador simple a una versión con estructuras y léxico C1, escribiéndola él mismo. |
| **Principio pedagógico** | *Pushed output* (Swain); separar fluidez y complejidad (Skehan); evitar la evitación (P19, P20). |
| **ExamTarget** | **Writing** · Language ("simple and complex forms with control and flexibility") y Organisation. |
| **Precondiciones** | El aprendiz entregó un borrador en modo dos pasadas (CU-15 / CU-33). |
| **Postcondiciones de éxito** | Existen dos `Draft` (v1 y v2), las métricas de complejidad de ambos, la evaluación de v2 (CU-16) y un intento registrado (CU-14) para cada estructura o chunk usado. |

**Flujo principal**
1. El sistema analiza el borrador y elige **3 frases** con potencial de mejora, priorizando las estructuras y chunks que el aprendiz planificó (CU-15b) y los que están en "Con apoyo".
2. Para cada frase muestra **un solo rasgo** sugerido (por ejemplo, "cleft sentence") con su **marco** (*What … is that …*) y una frase de ejemplo con **otro contenido**.
3. El aprendiz reescribe la frase en el editor.
4. El sistema verifica que el rasgo esté presente y sea correcto; si no, da una pista, como máximo dos veces.
5. Tras las 3 frases, el aprendiz puede revisar el resto del texto libremente.
6. El sistema evalúa la v2 con CU-16 y muestra la comparación v1 → v2: rasgos nuevos, métricas y bandas.

**Flujos alternativos**
- **2a.** El aprendiz descarta una sugerencia ("no encaja aquí"): se registra; si descarta el mismo rasgo 3 veces, el sistema deja de sugerirlo en ese género.
- **3a.** El aprendiz pide "escríbela tú": el sistema ofrece otro ejemplo con contenido distinto, nunca su frase resuelta (RN-24).

**Reglas de negocio**
- **RN-23.** Máximo 3 sugerencias por texto y 1 rasgo por frase (carga cognitiva).
- **RN-24.** El sistema nunca genera la frase del aprendiz ni el párrafo completo (ADR-016).
- **RN-25.** Se sugiere un rasgo solo si encaja en el registro del género: no se propone una inversión en un email informal.

**Criterios de aceptación**
```gherkin
Escenario: Sugerencia con marco, sin frase resuelta
  Dado un borrador con la frase "I think the salt tax is unfair because families go hungry."
  Cuando el sistema sugiere una mejora para esa frase
  Entonces muestra el rasgo "cleft sentence" y el marco "What … is that …"
  Y el ejemplo no contiene las palabras "salt", "tax", "unfair" ni "families"

Escenario: Comparación entre versiones
  Dado que el aprendiz reescribió 3 frases
  Cuando entrega la versión 2
  Entonces el sistema guarda dos Draft
  Y muestra cuántas estructuras objetivo distintas tiene cada versión
```

---

### CU-45 Sembrar ítems del núcleo

| Campo | Contenido |
|---|---|
| **Actor primario** | Reloj del sistema |
| **Objetivo** | Garantizar que las acepciones de las listas de referencia se trabajen aunque no aparezcan en las lecturas. |
| **Principio pedagógico** | Selección por frecuencia de formas **y acepciones** (P18, Garnier y Schmitt). |
| **ExamTarget** | **UoE 1** · Speaking (Lexical Resource) · Writing 2 informal. |
| **Precondiciones** | La lista está importada y validada (CU-47). |
| **Postcondiciones de éxito** | Nuevos `LearnerItem` en estado "Capturado", con origen "núcleo", listos para el primer encuentro, que ocurre después, en la sesión (CU-10 → CU-31). CU-45 no incluye a CU-31 (v0.8.21). |

**Flujo principal**
1. Al generar la cola diaria (CU-09), el sistema calcula cuántos ítems nuevos puede añadir (RN-01) y reserva como máximo la mitad para el núcleo.
2. Elige las acepciones no cubiertas de la banda activa, por rango y luego por número de acepción.
3. Ajusta la dificultad inicial de FSRS según la aprendibilidad (direccional, aspectual, idiomática) **si la regla ya la asignó**; si es nula, usa la dificultad por defecto (RN-55).
4. Si existe un texto tipo examen o un audio auténtico que contenga la acepción, lo vincula como contexto; si no, usa el ejemplo de la lista.
5. Crea los `LearnerItem` y los incluye en la sesión del día.

**Flujos alternativos**
- **2a.** El 80 % de las acepciones de la banda está en "Reconocido" o más: se activa la banda siguiente.
- **2b.** El aprendiz ya capturó esa acepción en una lectura (CU-30b): se marca como cubierta y se salta.

**Reglas de negocio**
- **RN-26.** Ritmo por defecto: 4 acepciones nuevas al día; se recalcula según la fecha del examen (D6).
- **RN-27.** Cada ítem sembrado guarda la referencia a su lista y versión (cita y licencia, ADR-013).

---

### CU-51 Ajustar el plan (v0.8.44)

| Campo | Contenido |
|---|---|
| **Actor primario** | Reloj del sistema (tutor IA), dentro de CU-56 |
| **Objetivo** | Cambiar el plan de la semana con un ajuste explicado y con vigencia. |
| **Precondiciones** | La revisión semanal decidió ajustar o asignar (`docs/specs/tutor-ia.md` §3). |
| **Postcondiciones de éxito** | `plan_adjustment` con `author_kind = 'ai_tutor'`, motivo y vigencia; plan recalculado. |

**Flujo principal**
1. Reglas deterministas eligen el tipo de ajuste (peso por paper, foco de banda, ritmo, fecha, tarea, ítems fijados, núcleo, pausa).
2. CU-51c valida las guardas (§9D.3 de la propuesta). Si no pasa, no se aplica.
3. El sistema aplica el ajuste y lo muestra al aprendiz con su motivo. Se aplica siempre; el aprendiz puede dejar una nota para la siguiente revisión.

- **RN-29.** Una señal nunca muestra contenido privado (lectura del libro, voz no entregada).
- **RN-30.** Todo ajuste tiene motivo visible y vigencia; los que cambian pesos exigen fecha de fin.
- **RN-31.** Las guardas de la propuesta §9D.3 se validan en el servicio de plan (ADR-021), nunca solo en la interfaz.
- **RN-32 (v0.8.44).** Al vencer un ajuste, el plan vuelve a la capa inferior y la señal entra en la siguiente revisión semanal.

**Criterios de aceptación**
```gherkin
Escenario: Ajuste explicado
  Dado Listening fuera de trayectoria
  Cuando el tutor IA sube Listening de 20 % a 30 % durante 3 semanas
  Entonces el aprendiz ve el cambio y el motivo "recover your trajectory"

Escenario: Guarda
  Cuando un ajuste dejaría una destreza por debajo de 10 %
  Entonces no se aplica
```

---

**CU-49 y CU-52:** eliminados por ADR-041.

---

### CU-56 Revisión semanal del tutor IA (v0.8.44)

| Campo | Contenido |
|---|---|
| **Actor primario** | Reloj del sistema; después, el Aprendiz |
| **Objetivo** | Una decisión por semana sobre el plan (D10). |
| **Precondiciones** | Aprendiz con plan activo. |
| **Postcondiciones de éxito** | `WeeklyReview` con decisión, motivo y mensaje; si la decisión es ajustar o asignar, un `plan_adjustment` (CU-51). |
| **Disparador** | Lunes 00:30, hora local del estudiante. |

**Flujo principal** (detalle en `docs/specs/tutor-ia.md` §3)
1. El sistema calcula las señales de la semana y decide con reglas: mantener, ajustar o asignar.
2. Aplica la decisión y redacta el mensaje (LLM solo con cifras agregadas; sin consentimiento, plantillas).
3. Guarda la revisión en `ready` y avisa al aprendiz.
4. El aprendiz ve la decisión y su motivo, hace su autorrevisión, elige una meta y puede dejar una nota (CU-53). La revisión pasa a `done`; si pasa la semana sin abrirla, a `skipped`.

**Reglas de negocio**
- **RN-34.** El mensaje sigue la regla de tono: primero lo logrado, luego "tienes la oportunidad de…".
- **RN-83 (v0.8.44).** Una `WeeklyReview` por estudiante y semana; la anterior sin abrir pasa a `skipped` y su ajuste se mantiene.
- **RN-37.** "Mantener" es una decisión válida y lleva motivo.
- **RN-33, RN-35, RN-38 y RN-39:** anuladas por ADR-041.
- **RN-84 (v0.8.18).** Ningún aviso al estudiante usa rachas ni culpa; el recordatorio diario no sale si ya terminó la sesión del día (§1, §3.1).
- **RN-85 (v0.8.18).** Los correos no incluyen contenido de aprendizaje (bandas, mensajes, progreso): avisan y enlazan a la app, que exige sesión (§1).
- **RN-86 (v0.8.18).** Horas de silencio: ningún push sale entre las 21:30 y las 08:00 locales por defecto; como máximo 2 push al día por estudiante (§3.1, §5).
- **RN-87 (v0.8.20).** Un pasaje tiene de 150 a 3000 palabras y solo lo leen su dueño y, con su consentimiento, el LLM (lectura-escritura.md §2).
- **RN-88 (v0.8.20).** Una pregunta generada se muestra solo si su evidencia está literalmente en el pasaje y, en las de opción, si una segunda respuesta sin la clave coincide (§3).
- **RN-89 (v0.8.20).** El ejemplo de la pasada de mejora no comparte sustantivos, verbos ni adjetivos con la frase del estudiante (§4.4).
- **RN-90 (v0.8.20).** Un ítem validado no se edita: un cambio crea una versión nueva (practica-examen.md §2).
- **RN-91 (v0.8.20).** Un ítem con 20 intentos o más y acierto < 20 % o > 95 %, o con discriminación negativa, se marca para revisión (§2).
- **RN-92 (v0.8.20).** En UoE Part 2 y 3 la ortografía cuenta; en Part 4, cambiar la palabra clave vale 0 (§3).

**Criterios de aceptación:** los de `docs/specs/tutor-ia.md` §10.

---

### CU-57 Ver mapa de conocimiento (v0.6)

| Campo | Contenido |
|---|---|
| **Actor primario** | Aprendiz |
| **Objetivo** | Ver dónde está firme y dónde se rompe el conocimiento del estudiante, por subdestreza de cada parte del examen. |
| **Precondiciones** | Existe al menos un `MasterySnapshot`. |
| **Postcondiciones** | Ninguna (consulta). |

**Flujo principal**
1. El sistema muestra el mapa por parte del examen: cada celda con su nivel (sin evidencia, emergente, en desarrollo, firme), su número de evidencias y su tendencia.
2. Debajo muestra el repertorio por estado y tipo, con la pista receptiva junto a la productiva.
3. El aprendiz toca una celda → CU-57a: lista de ítems e intentos reales con fecha, actividad y nota.
4. La evidencia alimenta las decisiones del tutor IA (fijar ítems o asignar una tarea, CU-51).

**Reglas de negocio**
- **RN-40.** Con menos de 5 evidencias, la celda se muestra como "evidencia insuficiente".
- **RN-41.** Cada nivel lleva etiqueta de texto además del color; los colores difieren en luminosidad.
- **RN-42.** La evidencia nunca incluye contenido privado (lectura del libro, voz no entregada).

**Criterio de aceptación**
```gherkin
Escenario: Celda con poca evidencia
  Dado que el estudiante tiene 3 intentos en UoE 3 · prefijos negativos
  Cuando el aprendiz abre el mapa
  Entonces esa celda dice "evidencia insuficiente"
  Y no muestra un nivel de dominio
```

---

### CU-48 Ver trayectoria hacia la meta (resumen)
Muestra, por destreza, la estimación actual con su intervalo y la trayectoria esperada hasta la meta en la fecha del examen. Si una destreza queda más de 3 puntos por debajo durante 2 semanas, marca la señal "fuera de trayectoria" (para el aprendiz en Progreso y como señal para la revisión semanal).

- **RN-49 (v0.8).** Regla de inscripción: la app recomienda inscribirse cuando las cinco destrezas están en 193 o más en dos simulacros seguidos, con el límite inferior del intervalo cerca de 185. Si no se cumple 8 semanas antes de la fecha, propone moverla 2 o 3 meses. La decisión es del estudiante; la app nunca la toma sola.
- **RN-70 (v0.8.14).** Solo las tareas con formato de examen (evaluación inicial, práctica por parte, producciones con rúbrica, simulacros) mueven la estimación. El repaso SRS mueve el dominio por subdestreza, no la estimación (`docs/specs/puntuacion.md` §1).
- **RN-71 (v0.8.14).** La alerta "fuera de trayectoria" compara la media con la línea esperada en dos revisiones semanales seguidas y no se activa con estimaciones provisionales (§5.3).

---

## 6. Matriz de trazabilidad

| Caso de uso | Entidades del dominio | ADR | Principio pedagógico | Riesgo que mitiga |
|---|---|---|---|---|
| CU-01 / CU-01 \*b *(v0.8.44)* | User, Invitation, Session, Consent | 035, 037, 040, 041 | Registro cerrado; sesión revocable | Acceso no autorizado; XSS; sesión robada |
| CU-02a *(v0.8.44)* | PlacementSession, Assessment, Estimate, PlanSnapshot | 019, 041 | Reevaluación a la semana 3 | Punto de partida obsoleto |
| CU-03 | Profile, PlanSnapshot | 021 | Metas y autonomía | Plan sin datos del estudiante |
| CU-06 | LexicalItem, InputText | 005 | Enfoque Léxico | Chunks de baja calidad |
| CU-07 | LearnerItem, Context | 006 | Noticing, autonomía | Sobrecarga de la cola (RN-01) |
| CU-10 | Session, LearnerItem | 001, 002 | Recuperación espaciada | Abandono por sesiones largas (RN-03) |
| CU-11.x | LearnerItem (estado) | 006 | Progresión receptivo → productivo | Ilusión de dominio |
| CU-12 | Attempt, ReviewLog | 004, 007 | Output, noticing the gap | — |
| CU-13 | Attempt, AudioFeatures | — | Fluidez, prosodia | Costo de voz |
| CU-14 | ReviewLog, MappingVersion | 001, 007 | Producción como criterio de dominio | Calibración del SRS |
| CU-16 | Evaluation, Rubric, AnchorSample | 004, 007 | Evaluación alineada con C1 | Inconsistencia del LLM |
| CU-18 / CU-25 / CU-25a *(v0.8.44)* | Appeal, AnchorSample, PanelRun | 007, 042 | Agencia del aprendiz; panel IA (RN-93) | Inconsistencia del LLM |
| CU-22 / CU-22a | SyncQueue, Attempt, LearnerItem | 002, 028 | Práctica sin conexión | Pérdida o duplicación de intentos |
| CU-24 / 24a / 24b | User, Consent | — | — | Privacidad de datos de voz |
| CU-29 / 30 / 07a | Capture, LexicalItem | 009, 010 | Noticing, cobertura 98 % | Sobrecarga del SRS; derechos de autor |
| CU-31 | LearnerItem, WordFamilyMember | 006 | Forma, significado y uso (Nation) | Conocimiento superficial |
| CU-32 | Chapter, Task, Attempt | 004, 011, 012 | Comprensión inferencial | Preguntas mal generadas (RN-16) |
| CU-33 | Task, Attempt, Feedback | 004, 007, 012 | Generación, elaboración | Creatividad sin aporte al examen |
| CU-34 | Attempt, Feedback | 004 | Interacción (Long) | Falta de práctica oral |
| CU-37 / 38 | Assessment, ExamTarget | 011, 012 | Alineación constructiva | Ítems con errores; estimación engañosa |
| CU-44 | Draft, GrammarStructure, Attempt | 015, 016 | Pushed output; fluidez vs. complejidad | Evitación; la IA escribe por el aprendiz |
| CU-45 / 47 | ReferenceList, ReferenceEntry, LexicalSense | 013, 014 | Selección por frecuencia de acepciones | Huecos de phrasal verbs; datos sin licencia |
| CU-48 | Trajectory, Estimate | 023 (provisionales); `specs/puntuacion.md` §5 | Metas y retroalimentación sobre el progreso | Desviaciones detectadas tarde |
| CU-51 / 51c | PlanAdjustment, PlanSnapshot | 017, 021, 041 | Andamiaje; autonomía | Ajustes que rompen la alineación |
| CU-56 | WeeklyReview, PlanAdjustment | 041 | Seguimiento semanal; metacognición | Estudiante sin seguimiento |
| CU-02 / 59 / 60 | PlacementSession, Assessment, PlanSnapshot | 019, 017 | Diagnóstico inicial; andamiaje desde el punto de partida | Plan genérico; estimación inicial imprecisa |
| CU-57 / 57a | Subskill, MasterySnapshot, Attempt | 024 | Metacognición; decisiones basadas en evidencia | Decisiones a ciegas; contenido "enlatado" |
| CU-09 *(v0.8.21)* | Session, PlanSnapshot | 001, 017 | Práctica distribuida; carga controlada | Sesiones largas o vacías |
| CU-15 / 15b *(v0.8.21)* | Task, Draft, GrammarStructure | 012, 016 | Planificación previa (Skehan) | Escritura sin plan; evitación |
| CU-19 *(v0.8.21)* | LearnerItem (estado) | 006, 014 | Autonomía; conciencia del progreso | Ilusión de dominio |
| CU-05, CU-36 *(v0.8.21)* | Book, Chapter, InputText | 010 | Lectura extensa con interés propio | Derechos de autor; fuga de texto privado |
| CU-41 *(v0.8.21)* | ExamItem (estado, versión) | 011, 033 | Alineación constructiva | Ítems con errores |
| CU-42 *(v0.8.21)* | Attempt, Feedback | 004 | Feedback explicativo | Corrección sin comprensión |
| CU-43 *(v0.8.21)* | Task, Attempt | 011, 012 | Input auténtico | Listening sin práctica |
| CU-53 *(v0.8.44)* | WeeklyReview (nota) | 041 | Agencia del aprendiz | Mensajes sin respuesta |
| CU-60 *(v0.8.44)* | PlanSnapshot, WeeklyReview | 041 | Aceptación del plan por el estudiante | Plan impuesto sin comprensión |
| CU-64 *(v0.8.77, propuesta)* | ErrorReview, LearnerItem, ReviewLog | 010, 016, 028, 033 | Revisión espaciada de errores propios | Practicar errores sin entenderlos; fuga de texto privado |
| CU-65 *(v0.8.77, propuesta)* | GeneratedExercise, Attempt, UsageLedger | 011, 016, 033, 039 | Práctica ilimitada con revisión automática | Ítems ambiguos; coste; derechos de autor |
| CU-66 *(v0.8.78, aprobada)* | NotebookEntry, NotebookOccurrence, NotebookTombstone, ErrorReview/LearnerItem (vía 48) | 010, 016, 033, 038, 041 | Recomendaciones reunidas y accionables | Datos privados fuera de logs; SRS con consejos no verificables; residuos de feedback |

> **Historias sin CU en §6 (v0.8.45):** **H-614** (aprendibilidad automática, RN-55, `CuratorLearnability`, R3) no tiene caso de uso: la regla asigna la etiqueta y el admin puede cambiarla; se rige por `tutor-ia.md` §6 y `srs.md` §4.2. H-208 (recordatorio), H-210 (audio), H-410 (motor de evaluación), H-412 (voz) y H-103 (S6, `ExamTarget`) son habilitación y no añaden filas CU; su trazabilidad está en §4.1 y en `docs/trazabilidad.md`.

### 6.1 Cobertura del examen

Cada parte del examen debe estar cubierta por al menos dos casos de uso: uno de **formato examen** y uno de **habilidad subyacente**.

| Paper · parte | Formato examen | Habilidad subyacente |
|---|---|---|
| UoE 1 Multiple-choice cloze | CU-37 | CU-11 (colocaciones), CU-30a, **CU-45 (PHaVE)** |
| UoE 2 Open cloze | CU-37 | CU-11.2 (completar slot) |
| UoE 3 Word formation | CU-37 | CU-31 (familia de palabras) |
| UoE 4 Key word transformations | CU-37 | CU-11.3 |
| Reading 5 Multiple choice | CU-37, CU-38 | CU-32 (inferencia) |
| Reading 6 Cross-text matching | CU-37, CU-38 | CU-32 (comparar personajes) |
| Reading 7 Gapped text | CU-37, CU-38 | CU-32 (reordenar párrafos) |
| Reading 8 Multiple matching | CU-37, CU-38 | CU-32 (literal) |
| Writing 1 Ensayo | CU-15.1, CU-38 | CU-33 (ensayo del capítulo), **CU-44 (pasada de mejora)** |
| Writing 2 Email, propuesta, informe, reseña | CU-15.2–15.5, CU-38 | CU-33 (géneros del capítulo), CU-44, CU-45 (phrasal verbs en registro informal) |
| Listening 1, 3, 4 | CU-37, CU-38 | CU-43 (audio auténtico con preguntas de actitud) |
| Listening 2 Sentence completion | CU-37, CU-38 | CU-12 (dictogloss) |
| Speaking 1 Entrevista | CU-37 (R5) | CU-34 |
| Speaking 2 Long turn | CU-37 (R5) | CU-34 (turno largo en el club, v0.8.21); CU-13 como apoyo de fluidez |
| Speaking 3–4 Colaborativa y discusión | CU-37 | CU-34 (club de lectura) |

> **Hueco conocido (v0.8.21): Listening y Speaking en el MVP.** El MVP (R1–R4) no tiene práctica de formato examen ni habilidad subyacente para Listening y Speaking: CU-43, CU-12, CU-13 y CU-34 son Should o Could y llegan en **R5**. Es una decisión de alcance (propuesta §12), no un olvido. Mientras tanto, la estimación de esas dos destrezas queda provisional y la trayectoria lo dice. Speaking 1 y 2 se cubren en R5 con CU-37 (Speaking) y CU-34. El club de lectura, con un compañero IA desde R5, incluye un turno largo de 1 minuto sobre el capítulo para Part 2 **[Pablo]**, y CU-13 (shadowing) queda como apoyo de fluidez, no como cobertura de Part 2.

> **Hueco cerrado en v0.2:** Listening solo tenía dictogloss como habilidad subyacente, que entrena Part 2 pero no las partes de actitud y opinión. Se añadió CU-43: audios auténticos (podcasts, entrevistas) con preguntas sobre actitud, opinión y propósito.

---

## 7. Estado y siguientes pasos (v0.8.45)

1. **Decisiones cerradas:** D1, D3, D4, D7 y D12 (v0.8.5), D8 (licencias) y D6 sigue como supuesto (horizonte configurable) hasta la decisión de inscripción. No queda ninguna decisión abierta que bloquee R1–R4.
2. **Orden de construcción:** manda `docs/backlog-mvp.md`; el hilo mínimo, la correspondencia CU↔H y las releases están en §4.1 (regenerada en R-05 y comprobable con `node scripts/check-docs-cu-h.mjs`).
3. **Pista de contenido:** C-01, C-02, C-03, C-04, C-07, C-08, C-10 y C-11 están versionados en `content/` y se validan con `pnpm content:validate`; no hay piloto "Mago de Oz" pendiente: el SRS está en la app desde H-201.
4. **R5 y R6:** se detallan como historias cuando el MVP esté en la iteración 6; su alcance actual es §4/§6 y no bloquea R1–R4.
5. **Diagramas e iteración:** los diagramas de secuencia que aún falten (CU-44, CU-29 sin conexión, CU-33, CU-10, CU-51, CU-56) se añaden solo si aclaran una decisión antes de su iteración; lo ya implementado no se rehace. El diagrama de estados del `LearnerItem` ya está en `docs/specs/srs.md`.
6. **Deuda y acuerdos sin historia:** `docs/trazabilidad.md`. Los R-04–R-07 de la auditoría #232 quedan resueltos en docs-v0.8.45.

---

## 8. Anexo · Encargo de revisión, tanda 3 (2026-12-29)

Decisiones aprobadas por Pablo; detalle operativo en `docs/specs/encargo-tanda3.md` (prevalece sobre lo anterior donde lo cambie).

- **CU-20 (Progress) y resultado inicial:** el resultado de H-404 se resume (nivel = C1 Advanced, 2 prioridades = dos medias más bajas, esta semana y `See details`); el resultado H-108 (solo bloque 1) no cambia. Progress muestra cada habilidad una vez (estimación, intervalo, meta, trayectoria) y conserva el mapa y el repertorio; redondeo solo de presentación. Sin notas/CEFR inventados.
- **CU-33 (Write semanal):** H-503 cambia: con menos de 3 marcos pendientes se completa con marcos C-07 nuevos adecuados al género, marcados `New` y con ejemplo de otro tema; siempre hay tarea si hay marcos adecuados. Los marcos nuevos no crean SRS/ReviewLog; los del repertorio siguen igual. La IA nunca escribe la producción (ADR-016). Today muestra una sola tarjeta `Weekly writing` → Write y la marca hecha al entregar el texto (no con una reflexión).
- **CU-42/CU-43 (Read/Practice):** Read y Practice tienen pantalla propia (Read: libros/capítulos; Practice: sesión diaria, UoE y Listening); Today queda con lo de hoy. La sesión diaria H-204 pasa a `/app/practice/session` y `/app/practice` es el hub.
- **CU-15/CU-16:** el resultado y el progreso se presentan resumidos; el detalle se pliega en `See details`/mapa/repertorio, sin duplicar destrezas ni porcentajes con decimales.
