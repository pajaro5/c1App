# Backlog del MVP: app para aprobar Cambridge C1 Advanced

**Autor:** Claude (arquitecto de software + diseño instruccional)
**Para:** Pablo Robayo
**Fecha:** 2026-12-21
**Estado:** Borrador v0.2, para que Pablo revise prioridades
**Fuentes:** `propuesta.md`, `casos-de-uso.md`, `arquitectura.md`, `CLAUDE.md` y los 20 mockups de `mockups/`.

**Cambios en v0.2:** referencias a los documentos v0.8 y a la arquitectura v0.2; las 7 pantallas que faltaban ya tienen mockup (§8); §2.1 detalla qué cambia si se elige la consola del tutor primero (D12); los bancos de contenido van en `content/` (ADR-033). Si este backlog contradice esos documentos, mandan ellos.

---

## 0. Cómo leer este backlog

- **Orden = orden de construcción.** Cada iteración (2 semanas) deja algo que Pablo puede usar como estudiante. No se empieza una historia si sus dependencias no están terminadas.
- **Formato de cada historia:** ID · historia de usuario · caso de uso (CU) · pantalla (mockup) · `ExamTarget` · tamaño · dependencias · criterios de aceptación en Gherkin.
- **Tamaño relativo:** S (≈ 1 día), M (2–3 días), L (4–5 días) para una persona con Claude Code. Sirve para comparar, no para prometer fechas.
- **Definición de "terminado":** la de `CLAUDE.md`.
- **QA al final:** los escenarios Gherkin describen el comportamiento; no se escriben tests al programar.
- **Textos del aprendiz en inglés**, como en los mockups. Los criterios citan esos textos tal cual.

## 1. Supuestos

| # | Supuesto | Consecuencia | Se revisa cuando… |
|---|---|---|---|
| **S-D6** | **Fecha del examen: sin definir. Estimación optimista de Pablo: dentro de un año (≈ diciembre de 2027).** | El horizonte por defecto del planificador pasa a ser configurable; para Pablo vale 12 meses. El ritmo (§7) se calcula con ese horizonte. | Pablo fije una fecha, o la decisión de inscripción de octubre de 2027 (§7.3). |
| S-DEV | El desarrollo empieza en enero de 2027, con iteraciones de 2 semanas. | Las fechas de §7 son indicativas. Si el desarrollo es a medio tiempo, cada iteración dura el doble. | Se sepa quién programa y con qué dedicación. |
| S-ROL | Durante el MVP Pablo es el primer estudiante y también su propio tutor. | La consola del tutor se prueba con datos reales desde el principio, aunque sea un solo usuario. | Entre el primer estudiante externo. |
| S-LIC | Las listas léxicas (PHaVE y otras) son de uso libre (confirmado por Pablo, D8). | Se importa PHaVE sin bloqueo; la app sigue citando la fuente (RN-27). | — |
| S-AI | Decididos el 2026-12-22: voz con Azure AI Speech y Google de respaldo (ADR-034); LLM con DeepSeek (ADR-039). | Todo se construye contra los puertos con `AI_MODE=fake`. Los adaptadores reales y la calibración son de la iteración 4 (H-410, H-412). | Antes de pasar a `AI_MODE=real`: pedir la exclusión del entrenamiento a DeepSeek (P0-32). |

## 2. Hilo mínimo

Es el recorrido más delgado que atraviesa todo el ciclo y toca el examen (casos de uso v0.7, §4):

```
CU-01 → CU-02 (bloque 1) → CU-59 → CU-47 → CU-45 → CU-09 → CU-10 → CU-11 → CU-14      ← Release 1
      → CU-36 → CU-29 → CU-30 → CU-31 → CU-32                                          ← Release 2
      → CU-02 (bloques 2 y 3) → CU-16 → CU-15b → CU-33 → CU-44
      → CU-55 → CU-49 → CU-56 (CU-50, CU-52) → CU-60 → CU-24                           ← Release 3
      → CU-51 (+51c) → CU-37 (UoE 1–4) → CU-57 → CU-48                                 ← MVP completo
```

### 2.1 Orden de construcción: decisión D12 (cerrada en v0.8.5: lectura primero)

La arquitectura v0.1 construía la consola del tutor **antes** del ciclo de lectura. Este backlog (y la arquitectura v0.2) proponen lo contrario:

- **Por qué:** Pablo está estudiando ya y es el único estudiante durante el MVP. Lo que más aprendizaje le da cada día es el ciclo del capítulo (leer → capturar → primer encuentro → SRS → comprensión → escritura). La consola del tutor da valor cuando hay más estudiantes.
- **Qué no cambia:** las guardas, la revisión semanal y el consentimiento siguen siendo obligatorios antes de que entre **cualquier otro estudiante** (Release 3).
- **Cuándo conviene el orden original:** si otros estudiantes van a empezar antes de abril de 2027.

**Qué cambia si Pablo elige la consola del tutor primero:**

| Iteración | Orden recomendado (este backlog) | Orden alternativo |
|---|---|---|
| 3 | Lectura y captura (H-301 a H-304) | Evaluación con rúbrica y bloques 2 y 3 (H-410, H-411, H-412, H-401 a H-404) |
| 4 | Evaluación con rúbrica y bloques 2 y 3 | Tutor IA y privacidad (H-608, H-611 a H-614) → **R3 en la semana 10** |
| 5 | Comprensión y escritura (H-501 a H-504) → **R2 en la semana 12** | Lectura y captura |
| 6 | Tutor y privacidad → **R3 en la semana 14** | Comprensión y escritura → **R2 en la semana 14** |
| 7 | Igual en ambos | Igual en ambos |

Las historias y sus criterios no cambian; solo su posición. La pista de contenido C-02 y C-04 tendría que estar lista 2 semanas antes (iteración 3).

## 3. Mapa de releases

| Release | Iteraciones | Qué puede hacer Pablo al terminar | Semana (desde ene 2027) |
|---|---|---|---|
| **R0 · Esqueleto** | 0 | Entrar con su cuenta a una app vacía desplegada en DigitalOcean | 2 |
| **R1 · Práctica diaria = MVP-0** | 1–2 | Hacer el bloque 1 de la evaluación, recibir un plan provisional, conocer cada acepción de PHaVE con el primer encuentro completo y practicarla cada día, también sin conexión | 8 *(v0.8.12: antes 6; primer encuentro completo desde R1, decisión de Pablo)* |
| **R2 · Ciclo del capítulo** | 3–5 | Leer su libro, capturar, hacer el primer encuentro, responder preguntas del capítulo y escribir en dos pasadas cada semana; terminar la evaluación inicial | 12 |
| **R3 · Listo para otros estudiantes** | 6 | Revisarse como tutor cada semana; invitar a un estudiante con consentimiento y exportación o borrado de datos | 14 |
| **R4 · MVP completo = MVP-1** | 7 | Ajustes del tutor con guardas, práctica de UoE Parts 1–4, mapa de conocimiento y trayectoria | 16 |
| R5 · Listening y Speaking | 8–10 (después del MVP; v0.8.33: una iteración más por el compañero IA) | Audio auténtico con preguntas de actitud, dictogloss, club de lectura con IA y **compañero IA de examen** para Speaking Parts 3 y 4, que permite evaluar los 5 criterios (tutor-ia.md §5) | 20 |
| R6 · Simulacros | 10–11 (después del MVP) | Simulacros cronometrados, reevaluación y estimación por paper | 24 (≈ junio 2027) |

**v0.8.12:** R1 se alarga 2 semanas porque el primer encuentro completo (H-207) entra en la iteración 2. R2 a R4 conservan su semana porque H-304 en la iteración 3 queda más liviana (reutiliza el componente); Dev lo confirma en P0-02.

**MVP-0 y MVP-1 (v0.8.2, P0-01):** R1 es el **MVP-0**, una validación del hábito diario y del SRS con Pablo como único aprendiz; R4 es el **MVP-1**, el piloto con tutor y estudiantes invitados. Los criterios de salida de cada uno están en `propuesta.md` §14.0. R0, R2 y R3 son pasos intermedios, no hitos de alcance.

## 4. Pista de contenido (trabajo de experto, no de código)

Estas tareas bloquean historias de código. **Reparto (ADR-042, `docs/specs/reparto-papeles.md`):** Claude redacta, la IA juzga el inglés y valida los bancos con clave (Pablo no los ve, porque es estudiante), y Pablo decide lo pedagógico. El desarrollador solo las carga. Conviene empezarlas **ya**, en paralelo a la iteración 0.

| ID | Entregable | Bloquea | Para cuándo |
|---|---|---|---|
| **C-01** | Banco de la evaluación inicial: 10 descriptores "can do" B2/C1; prueba de vocabulario sí/no por bandas de frecuencia con pseudopalabras (≈ 60 palabras + 20 pseudopalabras); 20 ítems PHaVE de reconocimiento (bandas 1 y 2, 10 por banda, como pide el Gherkin de H-106; v0.8.7); **etapa 1** de UoE y Reading (12 ítems de enrutamiento). Cada ítem con su parte y subdestreza. **Validado** v1.0.0 (Pablo, 2026-12-22) en `content/placement/`. | H-104 a H-107 | Iteración 1 |
| **C-02** | Banco de la evaluación inicial, segunda parte: **etapa 2** fácil y difícil (12–16 ítems cada una); 2 extractos de Listening (Part 1 y Part 3) con audio; consigna del ensayo reducido; consigna del long turn y 2 preguntas de Part 4. *Validado v1.0.0 (docs-v0.8.18, Pablo 2026-12-22): 14 + 14 ítems, 6 preguntas de Listening con audio TTS (`audio/lx1.mp3`, `audio/lx3.mp3`) y 3 imágenes Pexels con créditos (`images/`). Ensayo alineado con H-402 (150–180 palabras, 25 min). El proveedor de voz definitivo y su DPA siguen en P0-27.* | H-401 a H-404 | Iteración 4 |
| **C-03** | Taxonomía de subdestrezas (`Subskill`) por parte del examen, empezando por UoE 1–4, Reading 5–8 y Writing. | H-103, H-703 | Iteración 1 |
| **C-04** | Muestras ancla de Writing: al menos un texto por banda (2 a 5) para ensayo y para email, con bandas por criterio justificadas. *(v0.8.25: 4 anclas del prompt + 12 de calibración por género = 32 textos; 8 transcripciones de Speaking con H-403; formato y reglas en `docs/specs/evaluacion.md` §5. Calificadas por IA, no por Pablo (v0.8.36).)* | H-411 | Iteración 4 |
| **C-05** | Banco de práctica UoE **Parts 1–4**: Part 1 (*multiple-choice cloze*, RUE1; puntúa en Reading) ya vive en `content/bank/uoe/part1.yaml` (4 tareas/32 ítems, `validated`, `ai:item-review-v1`, 2027-01-02); Parts 2–4 con 4 tareas completas cada una (32/32/24 ítems, `validated`). **Total 16 tareas/120 ítems validados**, con explicación por pregunta y subdestreza C-03 de su parte; consumido por H-702 (Parts 1–4) y handoff a 47/60 para ejercicios nuevos. | C-03, H-702, H-810, 47/60 | Iteración 5 |
| **C-06** | Estrategia de cada parte del examen en menos de un minuto de lectura (CU-37a). | H-702, H-503 | Iteración 5 |
| **C-07** | Banco de funciones (conceder, matizar, enfatizar…) y lista de estructuras C1 (`GrammarStructure`) con marco y ejemplo de otro tema. *(docs-v0.8.41: v0.2.0, funciones y orden aprobados por Pablo con 4 ajustes: olas 2 + 2, `use` obligatorio, noticing y 3 estructuras de cohesión; orden de las 19 estructuras en 4 grupos aprobado; `docs/specs/funciones-estructuras.md`.)* | H-503, H-504 | Iteración 5 |
| **C-08** *(v0.8.20)* | Fichas del primer encuentro de las 288 acepciones PHaVE: definición, compañeros, ejemplo en otro registro, familia, metáfora (obligatoria en las idiomáticas), frase "Now you" y audio de Azure. **No se revisan antes**; se corrigen por reporte (decisión de Pablo, `docs/specs/primer-encuentro.md` §7). *(docs-v0.8.34)* Texto hecho: v0.1.0 en `content/phave/encounters/`, redactado por Claude. Cada ficha lleva además una **imagen generada por IA** (decisión de Pablo, §5.4), pendiente de generar con `pnpm content:images`. | H-207 | Iteración 1 |
| **C-09** *(v0.8.24)* | Catálogo de `ScoreBand`: foco, partes, subdestrezas y actividades por tramo para las 5 destrezas (`content/score-bands/score-bands.yaml`, borrador de Claude). Lo valida Pablo (CU-41). | H-108 (foco del slot), H-7xx | Iteración 2 |
| **C-10** *(v0.8.43)* | Ítems nuevos para la reevaluación de la semana 3 (equivalentes a C-01 y C-02), validados como el banco (`reparto-papeles.md` §3 y §7); Pablo no los ve. | H-405 | Antes de cerrar la iteración 4 |
| **C-11** *(v0.8.44)* | Datos de referencia del lector: `content/reference/zipf-en.json` (frecuencia Zipf, `wordfreq`, CC BY-SA 4.0) y glosas cortas de Open English WordNet (CC BY 4.0), recortadas y con atribución (`primer-encuentro.md` §4). Se generan con un script, no a mano. | H-302, H-303 | Antes de H-302 |
| **C-12** *(v0.8.74; R5 v0.8.79)* | Listening auténtico: 12 audios (Parts 1, 3, 4) con preguntas, transcripción y audio; fuera del banco de evaluación. **R5:** Part 4 añade **explicación por respuesta** (5 explicaciones alineadas con los 5 huecos; `r5-contenido.md` §2); solo tras entregar. | H-801 | Antes de H-801; explicación antes de H-801/R5 |
| **C-13** *(v0.8.74; R5 v0.8.79)* | Textos de dictogloss (60–120 palabras) con audio. **R5:** alargar los textos <60 a 60–120 y **regenerar el audio**; `targets` pasan a IDs del catálogo (acepción PHaVE o marco C-07) y se reemplazan los que no existan (`r5-contenido.md` §1). | H-802 | Antes de H-802 |
| **C-14** *(v0.8.74; R5 v0.8.79)* | Tareas de Speaking Parts 3 y 4 y el prompt del compañero IA (`companion-ia-v1`; `evaluacion-oral.md`/`club-lectura.md` para prompts de evaluación/club). | H-803, H-804 | Antes de H-803 |
| **C-15** *(R5 v0.8.79, nuevo)* | Clips originales de shadowing de **≤15 s** con su texto exacto y voz sintética; fuera del banco y sin voces reales (`r5-contenido.md` §3). | H-806 | Antes de H-806 |

---

## 5. Historias por iteración

**Estado a 2026-12-23** (`main`, hasta el PR #47):

| Historias | Estado |
|---|---|
| H-001, H-002, H-004, H-005 | Hechas |
| H-006 | Runbooks de copia y restauración escritos; se cierra con el despliegue |
| H-003 | Código y CI listos; **el despliegue real espera las credenciales de Pablo** |
| H-101 a H-108 | Hechas |
| H-201 a H-204 | Hechas. Deuda H-204 bis: `progress.total` puede crecer durante la sesión (se deja así) y no se garantiza que no salga el mismo verbo dos veces seguidas |
| H-207 | **Siguiente.** Sin ella, las acepciones sembradas en `captured` no se practican |
| H-208, H-206, H-205 | Después de H-207, en ese orden (H-206 puede ir en paralelo) |
| H-209, H-210 | Nuevas en v0.8.43: seguridad (antes del despliegue) y audio de las fichas (tras H-207) |

Desde v0.8.43 una historia no está lista si no cita cada sección de spec que implementa y sus criterios cubren las decisiones **[Pablo]** de esas secciones (`docs/trazabilidad.md`).

CU-06 «Extraer y resaltar chunks C1» entra en H-302 (decisión de Pablo): resalta lo que está en PHaVE y en los marcos de C-07.

Fuera de las historias: reinicio de pruebas, verificación de phrasal verbs (PHaVE v1.1.0, con `display_verb` para los verbos de tres palabras) y verbo completo en pantalla (PR #46).

### Iteración 0 · Esqueleto que camina (R0)

**H-001 · Repositorio y entorno local** · S
Como desarrollador, quiero levantar todo con los comandos de `CLAUDE.md`, para empezar a trabajar en minutos.
- CU: — · Pantalla: — · Dependencias: —
```gherkin
Escenario: Entorno local desde cero
  Dado un clon limpio del repositorio
  Cuando ejecuto "docker compose -f docker-compose.dev.yml up -d", "pnpm install", "pnpm db:migrate" y "pnpm dev"
  Entonces la app responde en http://localhost:5173
  Y "pnpm check" termina sin errores

Escenario: Sin credenciales reales (v0.8.9, ADR-037)
  Dado un .env copiado de .env.example sin cambios, salvo AUTH_SECRET
  Cuando levanto el entorno
  Entonces Mailpit responde en http://localhost:8025
  Y ninguna variable de Google, SMTP real ni DigitalOcean es necesaria
```

**H-002 · Test de arquitectura** · S
Como arquitecto, quiero que el build falle si un módulo importa la capa `infrastructure` de otro o consulta sus tablas, para que el monolito modular no se degrade.
- CU: — · Dependencias: H-001
```gherkin
Escenario: Dependencia prohibida
  Dado un archivo en modules/learner que importa modules/content/infrastructure
  Cuando ejecuto "pnpm check"
  Entonces falla y nombra el archivo y la regla rota
```

**H-003 · CI y despliegue** · M
Como desarrollador, quiero que cada push a `main` se pruebe y se despliegue en el Droplet, para no desplegar a mano.
- CU: — · Dependencias: H-001
```gherkin
Escenario: Despliegue con migraciones
  Dado un commit en main con una migración nueva
  Cuando termina el pipeline
  Entonces la migración está aplicada en producción
  Y el test de humo de Playwright pasa contra la URL de producción
```

**H-004 · Iniciar sesión** · M
Como usuario, quiero entrar con Google o con un enlace mágico, para no tener otra contraseña.
- CU: CU-01 (*fully dressed* en casos de uso §5, RN-56 a RN-60) · Pantalla: `SignIn` · Dependencias: H-001
```gherkin
Escenario: Enlace mágico con invitación (v0.8.9: registro cerrado, RN-56)
  Dado un correo con invitación vigente de rol "learner" y sin cuenta
  Cuando pide un enlace y lo abre dentro de su vigencia
  Entonces tiene una cuenta con rol "learner" y una sesión activa

Escenario: Correo sin invitación (RN-59)
  Dado un correo sin invitación ni cuenta
  Cuando pide un enlace
  Entonces ve el mismo mensaje que un correo invitado
  Y Mailpit no recibe ningún correo

Escenario: Código de 6 dígitos en la PWA instalada (RN-57)
  Dado un usuario invitado en la PWA instalada
  Cuando escribe el código del correo dentro de su vigencia
  Entonces queda con sesión activa
  Y tras 5 códigos fallidos el código se invalida

Escenario: Google no configurado (ADR-037)
  Dado que faltan AUTH_GOOGLE_ID y AUTH_GOOGLE_SECRET
  Cuando abre SignIn
  Entonces no ve el botón de Google

Escenario: SignIn accesible (v0.8.10, docs/ux/design-system.md)
  Dado las pantallas SignIn y check-email
  Cuando se prueban con axe, solo con teclado y a 320 px de ancho
  Entonces no hay violaciones de axe, todo se completa con teclado y no hay scroll horizontal

Escenario: Enlace vencido
  Dado un enlace mágico con más de 15 minutos
  Cuando lo abre
  Entonces ve "This link has expired" y puede pedir otro
```

**H-005 · Roles y capa de políticas** · M
Como arquitecto, quiero que cada caso de uso declare quién puede ejecutarlo en el servidor, para que la autorización no dependa de la interfaz.
- CU: CU-01 · Dependencias: H-004
```gherkin
Escenario: Acceso denegado por rol
  Dado un usuario con rol "learner"
  Cuando llama a una acción del tutor
  Entonces recibe 403
  Y el intento queda en el registro de auditoría sin datos personales
```

**H-006 · Copias de seguridad** · S
Como responsable del servicio, quiero un `pg_dump` cifrado diario en Spaces y una prueba de restauración documentada, para no perder el progreso de nadie.
- Dependencias: H-003
```gherkin
Escenario: Restauración
  Dado el respaldo de anoche
  Cuando ejecuto el procedimiento de restauración en una base vacía
  Entonces la base restaurada tiene el mismo número de filas en attempts que producción a esa hora
```

---

### Iteración 1 · Datos base y bloque 1 de la evaluación (camino a R1)

**H-101 · Importar PHaVE** · M
Como administrador, quiero importar la lista PHaVE con sus 150 verbos y 288 acepciones, rango, banda, porcentaje de uso y ejemplo, para que el núcleo exista como contenido. *(v0.8.4: fuente `docs/referencias/phave/phave-list-2014.json`, de la PHaVE List oficial; `learnability` llega nula y la infiere el tutor, RN-55.)*
- CU: CU-47 · `ExamTarget`: UoE 1 · Dependencias: H-001
```gherkin
Escenario: Importación completa
  Dado el archivo docs/referencias/phave/phave-list-2014.json (PHaVE List oficial, Garnier y Schmitt, 2014)
  Cuando ejecuto la importación
  Entonces hay 150 LexicalItem y 288 LexicalSense con origen "PHaVE"
  Y cada acepción guarda la versión de la lista y la cita (RN-27)

Escenario: Importación repetida
  Dado que PHaVE ya está importada
  Cuando la importo otra vez
  Entonces no se duplican ítems

Escenario: Archivo con errores (v0.8.16, P0-21)
  Dado un archivo de lista con una acepción sin definición o con un rango repetido
  Cuando ejecuto la importación
  Entonces no se importa nada
  Y el error nombra la fila y el campo

Escenario: Aprendibilidad nula al importar (RN-55)
  Cuando termina la importación
  Entonces las 288 acepciones tienen learnability nula y sin autor
```

**H-102 · Modelo de ítems y repertorio** · M
Como desarrollador, quiero las tablas de `LexicalItem`, `LexicalSense`, `GrammarStructure` y `LearnerItem` con dos pistas FSRS, para que todo lo demás se apoye en ellas.
- CU: CU-14 (base) · Spec: `docs/specs/ontologia.md` (incluye `FrameDetail`, `ExamPart` y `ExamItem`) · Dependencias: H-101
```gherkin
Escenario: Dos pistas por ítem (v0.8.13, docs/specs/srs.md §3.2)
  Cuando se siembra un LearnerItem del núcleo
  Entonces su estado es "captured" y aún no tiene tarjetas FSRS
  Cuando completa el primer encuentro
  Entonces pasa a "noticed" con una tarjeta receptiva
  Y la tarjeta productiva nace al llegar a "recognized", independiente de la receptiva
```

**H-103 · `ExamTarget` obligatorio** · S
Como arquitecto, quiero que ninguna `Task` se pueda crear sin `ExamTarget` (una parte y al menos una subdestreza de C-03; `docs/specs/ontologia.md` §2), para cumplir la regla de alineación.
- CU: S6 · ADR-012 · Dependencias: H-102, C-03
```gherkin
Escenario: Tarea sin alineación
  Cuando el código intenta crear una Task sin exam_target
  Entonces la operación falla con un error de validación
  Y no se guarda nada

Escenario: Contenido sin subdestreza (v0.8.13, RN-65)
  Dado un ítem de content/ sin subskill o con una de otra parte
  Cuando corre "pnpm content:validate"
  Entonces falla y nombra el archivo y el id del ítem
```

**H-104 · Pantalla de bienvenida de la evaluación** · S
Como estudiante nuevo, quiero ver los tres bloques, cuánto dura cada uno y para qué sirve, para empezar sin miedo.
- CU: CU-02 paso 1 · Pantalla: `PlacementStart` · Dependencias: H-004
```gherkin
Escenario: Primera entrada
  Dado un estudiante sin evaluación
  Cuando entra a la app
  Entonces ve "Find your starting point" con los 3 bloques y su duración
  Y el texto "There is no pass or fail"
```

**H-105 · Perfil, metas y autoevaluación** · M
Como estudiante, quiero indicar mi fecha de examen (o que no la sé), mis minutos diarios, mis intereses y autoevaluarme con 10 descriptores, para que el plan parta de mí.
- CU: CU-02b, CU-03 · Pantalla: `PlacementStart` (sin mockup propio del formulario) · Dependencias: H-104
```gherkin
Escenario: Sin fecha de examen
  Dado que el estudiante elige "I don't have a date yet"
  Cuando termina el perfil
  Entonces el horizonte del plan es el valor configurado (12 meses para Pablo)
  Y "Today" le recuerda cada 4 semanas que puede fijar la fecha

Escenario: Autoevaluación (v0.8.16, P0-21; content/placement/self-assessment.yaml)
  Dado los 10 descriptores con la escala "Not yet", "With difficulty", "Quite well", "Easily"
  Cuando el estudiante responde todos
  Entonces cada destreza recibe un prior con peso bajo
  Y la pantalla no muestra nivel, banda ni "pass" o "fail"

Escenario: Minutos diarios fuera de rango
  Cuando el estudiante escribe 3 o 90 minutos diarios
  Entonces ve "Choose between 5 and 60 minutes a day"

Escenario: Cambiar metas y preferencias después (CU-03)
  Dado un estudiante con la evaluación iniciada
  Cuando cambia en Account la fecha de examen o los minutos diarios
  Entonces el plan se regenera con los nuevos valores desde el día siguiente
```
> Nota: el horizonte por defecto es **configurable** (RN-48, CU-02 flujo 2a; 12 meses para Pablo).

**H-106 · Prueba de vocabulario y de phrasal verbs** · M
Como estudiante, quiero una prueba sí/no corta y 20 acepciones de PHaVE en contexto, para que la app sepa cuánto vocabulario tengo y dónde empieza el núcleo.
- CU: CU-02c · Pantalla: `PlacementVocab` · `ExamTarget`: UoE 1 · Dependencias: H-105, C-01
```gherkin
Escenario: Corrección por pseudopalabras (RN-43)
  Dado que el estudiante marca como conocidas 5 de 20 pseudopalabras
  Cuando termina la prueba
  Entonces el tamaño estimado de vocabulario se corrige a la baja
  Y el resultado se muestra como un rango

Escenario: Banda PHaVE inicial
  Dado que reconoce 9 de 10 acepciones de la banda 1 y 4 de 10 de la banda 2
  Cuando termina la prueba
  Entonces la banda inicial de siembra es la 2
  Y las acepciones reconocidas quedan en estado "recognized"

Escenario: Demasiadas pseudopalabras (v0.8.16, P0-21; content/placement/vocab-yes-no.yaml)
  Dado que el estudiante marca como conocidas 6 de 20 pseudopalabras (falsa alarma 0,30)
  Cuando termina la prueba
  Entonces la estimación se marca como poco fiable y el rango se amplía a ±30 %

Escenario: Cálculo por banda
  Dado una banda con 8 de 10 palabras marcadas y una tasa de falsa alarma de 0,10
  Cuando se calcula la banda
  Entonces su proporción conocida es (0,8 − 0,1) / (1 − 0,1) ≈ 0,78

Escenario: Distractores de PHaVE de la misma banda
  Cuando se muestra un ítem de reconocimiento de PHaVE
  Entonces tiene la definición correcta y 3 distractores de otras acepciones de la misma banda
```

**H-107 · Etapa 1 de Use of English y Reading** · M
Como estudiante, quiero 12 preguntas de enrutamiento, para que la etapa 2 tenga mi nivel.
- CU: CU-02d · Pantalla: estilo de `Practice` · `ExamTarget`: UoE 1–4, Reading 5 · Dependencias: H-105, C-01
```gherkin
Escenario: Enrutamiento (RN-44)
  Dado que el estudiante acierta 8 de 12
  Cuando termina la etapa 1
  Entonces queda asignada la etapa 2 difícil

Escenario: Retomar donde lo dejó
  Dado que el estudiante cerró la app en la pregunta 7
  Cuando vuelve
  Entonces continúa en la pregunta 7 con sus respuestas anteriores guardadas

Escenario: Ruta fácil (v0.8.16, P0-21)
  Dado que el estudiante acierta 7 de 12
  Cuando termina la etapa 1
  Entonces queda asignada la etapa 2 fácil

Escenario: Respuestas abiertas aceptadas
  Dado un ítem de Part 4 con respuestas aceptadas "wish I had studied" y "wish I'd studied"
  Cuando el estudiante escribe "Wish I'd  studied" con mayúscula y doble espacio
  Entonces la respuesta se acepta
  Y una respuesta fuera de la lista se marca incorrecta (no hay corrección parcial en la etapa 1)
```

**H-108 · Plan provisional tras el bloque 1** · M
Como estudiante, quiero un plan provisional en cuanto termino el bloque 1, para empezar a practicar el mismo día.
- CU: CU-59 · Spec: `docs/specs/plan.md` (v0.8.22; los ejemplos de §8 son tests obligatorios) y `docs/specs/puntuacion.md` §2.4 y §4 (estimación desde el bloque 1, v0.8.24) · Pantalla: `PlacementResult` (versión provisional) · Dependencias: H-106, H-107
```gherkin
Escenario: Plan provisional
  Dado que el estudiante terminó solo el bloque 1
  Cuando se genera el plan
  Entonces el PlanSnapshot está marcado "provisional"
  Y ninguna destreza tiene menos de 10 % del tiempo
  Y la banda inicial de PHaVE y el límite de ítems nuevos están fijados

Escenario: Sin aprobado ni reprobado (RN-45)
  Cuando ve su resultado
  Entonces ninguna pantalla contiene "pass", "fail", "aprobado" ni "reprobado"

Escenario: Estimación con intervalo (v0.8.16, P0-21; CU-39, P0-19)
  Dado que el estudiante terminó solo el bloque 1
  Cuando ve "Your starting point"
  Entonces cada destreza muestra un rango, no un número único
  Y Listening, Writing y Speaking, que solo tienen autoevaluación, muestran el rango más amplio y la etiqueta "provisional"

Escenario: Tareas guiadas fuera de la app (v0.8.22, plan.md §4.6)
  Dado que en R1 Listening no tiene actividad en la app
  Cuando su slot aparece en Today
  Entonces es una tarea guiada fuera de la app con "Done" y una pregunta de reflexión
```

---

### Iteración 2 · SRS y sesión diaria (R1 · Práctica diaria)

**H-201 · Registrar intento y reprogramar** · L
Como estudiante, quiero que cada respuesta reprograme el ítem según lo bien que lo produje, para repasar justo cuando lo necesito.
- CU: CU-14 · ADR-022, ADR-028 · Spec: `docs/specs/srs.md` §3, §4 y §7 (v0.8.12) · Dependencias: H-102
```gherkin
Escenario: Reconocer actualiza la pista receptiva (RN-36)
  Dado un ítem en "noticed"
  Cuando lo reconoce correctamente en contexto
  Entonces cambia la fecha de la pista receptiva
  Y la pista productiva no cambia
  Y su estado es como máximo "recognized"

Escenario: Intento idempotente
  Dado un intento con id generado en el cliente
  Cuando el servidor lo recibe dos veces
  Entonces hay un solo Attempt y un solo ReviewLog

Escenario: Mapeo versionado (RN-08)
  Cuando se guarda un ReviewLog
  Entonces incluye la versión de la función de mapeo
```

**H-202 · Generar la cola diaria y sembrar PHaVE** · M
Como estudiante, quiero que cada día la app me prepare repasos y unas pocas acepciones nuevas del núcleo, para avanzar sin saturarme.
- CU: CU-09, CU-45 · `ExamTarget`: UoE 1 · Spec: `docs/specs/srs.md` §5 (v0.8.12) · Dependencias: H-201, H-108
```gherkin
Escenario: Tope del núcleo
  Dado un límite de 10 ítems nuevos y ritmo PHaVE de 4 al día
  Cuando se genera la cola
  Entonces entran como máximo 4 acepciones nuevas de PHaVE (nunca más de la mitad de los nuevos)
  Y salen de la banda activa en orden de rango y número de acepción

Escenario: Avance de banda
  Dado que el 80 % de las acepciones de la banda 1 están en "recognized" o más
  Cuando se genera la cola
  Entonces la siembra pasa a la banda 2
```

**H-203 · Tres actividades tipo H5P** · L
Como estudiante, quiero practicar cada ítem con una actividad acorde a su estado (arrastrar palabras, completar el hueco, escribir desde la definición), para pasar de reconocer a producir.
- CU: CU-11.2, CU-11.3 · Spec: `docs/specs/srs.md` §2 y §3.3 · Pantalla: `Practice` (escala de estados) · `ExamTarget`: UoE 1, 2, 4 · Dependencias: H-201
```gherkin
Escenario: La actividad depende del estado
  Dado un ítem en "recognized"
  Cuando aparece en la sesión
  Entonces se muestra como "Fill in the Blanks" con pista
  Y el intento actualiza la pista productiva

Escenario: Objetivos táctiles
  Cuando se muestra cualquier actividad
  Entonces cada control interactivo mide al menos 44 × 44 px y es un button o un enlace real

Escenario: Reconocer en contexto (v0.8.16, P0-21; CU-11.1, docs/specs/srs.md)
  Dado un ítem en "noticed"
  Cuando aparece en la sesión
  Entonces se muestra como "Drag the Words" o "Multiple Choice" con su frase de contexto
  Y el intento actualiza solo la pista receptiva

Escenario: Producir sin pista (CU-11.3)
  Dado un ítem en "produced_free" cuya pista productiva vence hoy
  Cuando aparece en la sesión
  Entonces se muestra como "Write it from the definition" sin primera letra
  Y un acierto rápido al primer intento recibe "easy"

Escenario: Intercalado
  Dado dos ítems seguidos en la cola con la misma actividad disponible
  Cuando se arma la sesión
  Entonces no se muestran dos turnos seguidos con la misma actividad si hay otra válida
```
- **Notas (docs-v0.8.48):** H-305 **extiende H-203** con dos kinds nuevos (`frame_recognition`, `structure_recognition`) y `ActivityView` (`itemType`/`c07Id`/`cardId:null`) para el turno nuevo C-07; no cambia las actividades PHaVE. Spec: `funciones-estructuras.md` §7.

**H-204 · Sesión diaria** · L
Como estudiante, quiero una sesión de 15–20 minutos con repaso, bloque del día y cierre, para estudiar a diario en poco tiempo.
- CU: CU-10 · Spec: `docs/specs/srs.md` §5.2–5.5 · Pantalla: `Main` (Today) e inicio de sesión; cierre en `SessionClose` · Dependencias: H-202, H-203
```gherkin
Escenario: Práctica disponible tras el bloque 1
  Dado que el estudiante completó solo el bloque 1
  Cuando abre "Today"
  Entonces ve una sesión basada en un plan provisional
  Y un aviso de que faltan los bloques 2 y 3

Escenario: Tope de duración (RN-03)
  Dado un tiempo objetivo de 18 minutos
  Cuando llega a 21,6 minutos con ítems pendientes
  Entonces la app ofrece terminar y pasa lo pendiente a mañana sin penalizar

Escenario: Cierre
  Cuando termina la sesión
  Entonces ve qué ítems subieron de estado
  Y elige "one chunk for tomorrow"
```

**H-205 · Sin conexión y sincronización** · L
Como estudiante, quiero practicar en el bus sin señal y que todo se suba después, para no depender de la conexión.
- CU: CU-10 (4e), CU-22, CU-22a · ADR-002, ADR-028 · Spec: `docs/specs/sync.md` · Dependencias: H-204
- Seguridad sin conexión: `docs/specs/pwa-seguridad.md` (ADR-040); sus 7 escenarios de §7 entran en la definición de terminado de H-205 y H-004.
```gherkin
Escenario: Sesión offline con producción abierta
  Dado que el estudiante no tiene conexión
  Y la cola incluye un ítem en "produced_cued" que requiere el LLM
  Cuando escribe su respuesta
  Entonces el intento se guarda localmente como "pending evaluation"
  Y la fecha FSRS del ítem no cambia hasta sincronizar

Escenario: Sincronización
  Dado 12 intentos hechos offline
  Cuando vuelve la conexión
  Entonces los 12 llegan al servidor una sola vez y en orden

Escenario: Varios días offline (v0.8.14)
  Dado 3 días sin conexión con 60 intentos
  Cuando vuelve la conexión
  Entonces el estado de cada ítem en el servidor coincide con el del cliente

Escenario: Otra cuenta en el mismo navegador
  Dado una cola local pendiente de la cuenta A
  Cuando la cuenta B inicia sesión en ese navegador
  Entonces B no ve ni sube los datos de A
```

**H-207 · Primer encuentro completo de las acepciones del núcleo** · L *(v0.8.12, decisión de Pablo)*
Como estudiante, quiero conocer cada acepción nueva de PHaVE con su forma, significado, uso, ejemplos y familia de palabras, y usarla una vez, antes de repasarla.
- CU: CU-31, CU-45 · Spec: `docs/specs/srs.md` §5.5, `docs/specs/primer-encuentro.md` §5 · Pantalla: `FirstEncounter` · `ExamTarget`: UoE 1, UoE 3 · Dependencias: H-202, C-08
- *(docs-v0.8.34)* Incluye mostrar la imagen de la ficha (§5.4) si existe, con su `alt`, y el script `pnpm content:images`. El hueco de "Now you" puede ser `full` o `verb_only` (§5.1).
```gherkin
Escenario: De captured a noticed
  Dado una acepción del núcleo en "captured" en la cola de hoy
  Cuando el estudiante completa su primer encuentro con una frase propia en "Now you"
  Entonces pasa a "noticed" con una tarjeta receptiva
  Y su frase queda guardada como contexto personal

Escenario: Cuenta como ítem nuevo (RN-01)
  Dado que ya hizo 4 primeros encuentros del núcleo hoy
  Cuando se arma la cola
  Entonces no entra un quinto
```

**H-208 · Recordatorio diario** · S *(v0.8.29, P0-10)*
Como estudiante, quiero un recordatorio a la hora que elijo, que no me regañe, para sostener mi práctica diaria.
- Spec: `docs/specs/notificaciones.md` §2, §3.1 (N-L1), §5 · Dependencias: H-204
```gherkin
Escenario: No avisa si ya estudió
  Dado que terminó la sesión del día
  Cuando llega la hora del recordatorio
  Entonces no recibe nada

Escenario: Push opcional
  Dado un estudiante que no activó el push
  Entonces no se le pide permiso de notificaciones hasta que toque "Remind me"
```

**H-206 · Repertorio** · S
Como estudiante, quiero ver mis ítems por estado, para saber qué ya produzco.
- CU: CU-19 · Pantalla: `Progress` (sección Repertoire) · Dependencias: H-201
```gherkin
Escenario: Conteo por estado
  Dado 3 ítems en "noticed" y 2 en "recognized"
  Cuando abre el repertorio
  Entonces ve "3 Noticed" y "2 Recognized"
```

**H-209 · Seguridad pendiente de H-004** · S *(v0.8.43)*
Como estudiante, quiero que la app proteja mi sesión antes de estar en internet, para usarla con tranquilidad.
- CU: CU-01 *b, RN-58 · Spec: `docs/specs/pwa-seguridad.md` §3.5, §5 y §7 (ADR-040) · Pantalla: `/account` · Dependencias: H-004 · **Antes del despliegue (H-003)**
```gherkin
Escenario: CSP
  Cuando se carga cualquier página
  Entonces la respuesta trae Content-Security-Policy con frame-ancestors 'none'
  Y un script inyectado en un texto del estudiante no se ejecuta

Escenario: Cerrar sesión en todos los dispositivos
  Dado una sesión abierta en el celular y otra en el PC
  Cuando pulsa "Sign out everywhere" en Account
  Entonces las dos dejan de valer y queda en la auditoría
```

**H-210 · Audio de las fichas** · S *(v0.8.43)*
Como estudiante, quiero oír la forma y el ejemplo de cada ficha, para aprender cómo suena.
- Spec: `docs/specs/primer-encuentro.md` §5.1, §5.2 y §7 · `docs/specs/voz.md` §4 y §8 · Pantalla: `FirstEncounter` · Dependencias: H-207 · Necesita la clave de Azure Speech de Pablo (en `.env`, nunca en el repo)
```gherkin
Escenario: Generar el audio
  Dado AZURE_SPEECH_KEY y AZURE_SPEECH_REGION configuradas
  Cuando corro "pnpm content:audio"
  Entonces cada ficha tiene MP3 de la forma y del ejemplo en otro registro, y audio_key
  Y una segunda corrida no regenera lo que no cambió

Escenario: Sin clave o sin audio
  Dado que no hay clave
  Entonces el comando lo dice y la ficha funciona igual, sin botón de audio
```

> **Fin de R1.** Pablo puede usar la app a diario para PHaVE. Recomendación: desde aquí, dejar el mazo de Anki del prototipo y migrar a la app.

---

### Iteración 3 · Lectura y captura (camino a R2)

**H-301 · Registrar libro y capítulo, importar el pasaje** · M
Como estudiante, quiero registrar el libro que leo y pegar el pasaje del capítulo, para que la app trabaje con mi lectura.
- CU: CU-36, CU-05 · ADR-010 · Spec: `docs/specs/lectura-escritura.md` §2 · Pantalla: `Main` ("Reading now") · Dependencias: H-102
```gherkin
Escenario: Texto privado (ADR-010)
  Dado que el estudiante pega el pasaje del capítulo 3
  Cuando se guarda
  Entonces el texto solo es visible para ese estudiante
  Y nunca entra al banco compartido ni a la vista del tutor

Escenario: Pasaje demasiado largo (v0.8.31, RN-87)
  Cuando pega un pasaje de 4500 palabras
  Entonces la app le pide elegir un fragmento de 3000 palabras como máximo
```

**H-302 · Lector con captura** · L
Como estudiante, quiero tocar una palabra mientras leo y guardarla en menos de 5 segundos con una glosa breve, para no cortar la lectura.
- CU: CU-06, CU-29, CU-07, CU-07a · Pantalla: `Reader` · `ExamTarget`: indirecto (UoE 1–4) · Dependencias: H-301, C-11
- Spec: `docs/specs/primer-encuentro.md` §3–4 (v0.8.20)
```gherkin
Escenario: Captura rápida (RN-13)
  Dado que el estudiante lee el capítulo 3
  Cuando toca "reluctant"
  Entonces ve una glosa en contexto
  Y puede guardar la captura con un solo toque más

Escenario: Captura sin conexión
  Dado que no hay conexión
  Cuando captura una palabra
  Entonces se guarda sin glosa ni triage
  Y ambos se completan al sincronizar

Escenario: Captura a mano (CU-07a, v0.8.43)
  Dado que leyó en papel
  Cuando escribe la palabra y, si quiere, la frase
  Entonces queda capturada igual que desde el lector

Escenario: Chunks resaltados en el pasaje (CU-06, v0.8.43, decisión de Pablo)
  Dado un pasaje con expresiones de PHaVE o de los marcos funcionales
  Cuando lo abre en el lector
  Entonces aparecen resaltadas y puede capturarlas tocándolas
  Y el resaltado se calcula en el servidor sin LLM: el texto no sale de su cuenta (ADR-010)
  Y puede ocultar el resaltado
```

- **Notas H-302/H-303 (encargo tanda 2, hallazgos 29 y 36):** la glosa devuelve `meanings` (2–3; PHaVE primero con `senseId`; después WordNet por POS; dedupe); `gloss`/`source` = primer candidato. Reader muestra radios reales si hay varios, sin preselección, y bloquea guardar hasta elegir; con uno solo lo usa. La elección viaja en `capture.created` (`gloss`, `sense_id` PHaVE opcional; sync ampliado solo para eso, sin migración), se valida contra los `meanings` reales en content (fallback al primer candidato si no viene/no coincide) y `applyCaptureUpdated` no pisa la glosa elegida si la selección no cambia; si el elegido es WordNet no se atribuye `senseId` PHaVE (el triage posterior puede pedir acepción y conserva la glosa elegida: se documenta como límite). `STH`/`SB`/`STH/SB`/`SB/STH` se expanden a something/someone **solo al presentar** (helper shared `formatPhaveDefinition`; salidas PHaVE de content: glosa, FirstEncounter, práctica, candidatos de triage, placement/PHaVE (`/app/placement/vocab`), Reader/rail y triage); YAML/DB de content intactos. Sin tests aún (QA vigente); `pnpm check`.

**H-303 · Triage y propuesta de chunk** · M
Como estudiante, quiero que la app sugiera si la palabra vale la pena y me proponga el chunk completo, para no llenar el repaso de palabras que no necesito.
- CU: CU-30, CU-30a, CU-30b · ADR-009 · Spec: `docs/specs/primer-encuentro.md` §4 (docs-v0.8.47) · Pantalla: `Reader` · `ExamTarget`: UoE 1, 4 · Dependencias: H-302, H-410 (solo la conexión, adelantada a la iteración 3), C-11
```gherkin
Escenario: Captura con propuesta de chunk (con fake ChunkProposer; H-410 cablea el LLM)
  Cuando captura "odds" en "may the odds be ever in your favour"
  Entonces la app propone "the odds are in someone's favour"
  Y sugiere el triage "High value" (regla 3 para la palabra; si acepta el chunk, el re-triage evalúa la regla 2)

Escenario: Término propio del libro (RN-15)
  Cuando captura "tesserae" y confirma "Book-only"
  Entonces queda como glosa y no se programa en FSRS

Escenario: Acepción ya cubierta por PHaVE
  Dado que la acepción capturada es de PHaVE y ya está en el repertorio
  Cuando la captura
  Entonces se añade la frase de contexto al ítem existente y no se duplica

Escenario: Palabra común no-PHaVE entra al SRS (H-303)
  Cuando captura una palabra común que no es PHaVE y confirma "High value" con su acepción
  Entonces se crea o reutiliza su lexical_item (kind word|chunk, origin capture) y su acepción con la glosa
  Y el LearnerItem queda en "captured" con el contexto

Escenario: Aviso de sobrecarga (RN-14)
  Dado 15 capturas confirmadas de alto valor en el capítulo
  Cuando confirma la número 16 como "High value"
  Entonces ve un aviso no bloqueante de que el capítulo puede estar por encima de su nivel
  Y al sugerir la 16 sin confirmarla no hay aviso
```
- **Notas (docs-v0.8.47, task-84/#207; ver spec §4):** (a) regla 2 = chunk válido que sea/contenga PHaVE o marco C-07 detectado, o exista en `lexical_items`, **o** todas sus palabras de contenido con Zipf ≥3,5; (b) regla 4 usa `getEstimates`: Reading media ≥180, si no global ≥180; sin estimación no es C1+; (c) H-303 crea/reutiliza `lexical_items`/`lexical_senses` runtime para no-PHaVE `high_value` confirmadas, `origin='capture'`, sin frase del libro; `book_only`/`low_frequency` no crean; (d) RN-14 cuenta `triage_final='high_value'` confirmadas, umbral 15 en `triage-v1` (constante, no env), aviso al confirmar la 16.ª; (e) LearnerItem `captured` al **confirmar**, nunca al sugerir; re-triage a book_only borra el ítem solo si está `captured` sin intentos (si tiene historial se conserva); `chunk_accepted` actualiza `selection` al chunk; (f–j) `ChunkProposer`: con `AI_MODE=fake` (dev/CI/e2e) fake determinista sin red — multi-palabra → selección normalizada; una palabra dentro de un chunk PHaVE/C-07 detectado (`findReaderChunks`) → ese chunk; si no `null`; con `AI_MODE=real` no-op hasta H-410 (sin env/flag extra); síncrono/timeout 2 s/sin reintento; 0014 content (`triage_reason`, `lexical_items.origin`) + 0015 learner (`contexts`, `learner_items.capture_id`), gateway content→learner idempotente sin outbox; motivo código+i18n; `senseCandidates` solo definiciones; C-07 en runtime; (k) contexts en pull del dueño; (l) re-triage no borra historial; (m) offline solo `triage_suggested`, sin `triage_final` automático. **No toca H-410** (se cablea después); va después de #233. **Aclaraciones de contrato (content-dev):** la regla 2 exige varias palabras; una captura de una palabra con propuesta se triagea por reglas 3–6 y, si acepta el chunk, el re-triage evalúa la regla 2; `0015` añade `learner_items.capture_id` (solo al crear el ítem desde la captura; interno, sin FK) y el borrado en re-triage exige `capture_id`, `captured`, sin intentos y sin otra captura/contexto que lo referencie; si el ítem se conserva, `captures.learner_item_id`/`sense_id` siguen apuntando a él; `pos` = código C-11 `n|v|a|r` o `null` (chunk multi-palabra: `pos=null`, `lemma` = secuencia lematizada C-11); si `(lemma,kind)` existe con una acepción se reutiliza, con varias elige el estudiante; los `lexical_items`/`lexical_senses` runtime **no se borran** en re-triage y no cuentan como núcleo (regla 1/2 solo `origin='list'`); aceptar chunk recalcula sugerencia sin fijar `triage_final` por sí solo; rechazar conserva `proposed_chunk` sin recalcular y la regla 2 sigue si es multi-palabra; `overloadWarning` es derivado (>15 confirmadas), sin columna; contexts en pull del dueño.

**H-304 · Primer encuentro** · L
Como estudiante, quiero ver forma, significado, uso, compañeros frecuentes y familia de palabras del chunk, y usarlo una vez, antes de que entre al repaso.
- CU: CU-31 · Pantalla: `FirstEncounter` (componente de H-207, v0.8.12) · `ExamTarget`: UoE 3, UoE 1 · Dependencias: H-303, H-207, H-410 · Spec: `docs/specs/primer-encuentro.md` §5–§6 (docs-v0.8.49)
```gherkin
Escenario: Del primer encuentro al SRS
  Dado un chunk capturado como "High value"
  Cuando completa la frase de "Now you"
  Entonces el ítem pasa a "noticed" y entra a la cola con su frase de contexto auténtica (RN-02)
  Y la familia de palabras de la ficha compartida queda disponible para UoE Part 3
  Y la frase del libro no está en la ficha compartida ni se envía al LLM

Escenario: Límite diario (RN-01) con first_encounter_pending
  Dado que ya hay 10 nuevos hoy (PHaVE, C-07 o capturas; tope efectivo 10 si T≥15, 6 si T<15)
  Cuando completa otro primer encuentro
  Entonces el ítem sigue "captured", el intento queda registrado y se guarda en learner.first_encounter_pending para mañana
  Y se le avisa "Pending for tomorrow" sin bloquearlo; no hay "noticed" ni FSRS hasta que mañana haya cupo
  Y si no hay cupo sigue pending sin perderse

Escenario: Ficha de una captura sin ficha (primer-encuentro.md §6, v0.8.49)
  Dado una acepción runtime capturada que no tiene ficha
  Cuando el worker la genera con consentimiento
  Entonces el LLM recibe solo el chunk, la definición y la categoría, nunca la frase del libro
  Y la ficha compartida queda en "unreviewed"/"ai", sin frase del libro, y se muestra como "AI-generated card"
  Y otro learner con consentimiento la ve sin la frase de A; el report la pasa a "reported" y todos usan la mínima

Escenario: Ficha mínima privada
  Dado una captura high_value sin ficha y sin consentimiento (o con 2 fallos de generación, o ficha reportada)
  Cuando abre el FirstEncounter
  Entonces ve "Minimal card" con definición, su frase del libro y Now You, sin "AI-generated card", sin report, familia ni partners
  Y la frase solo la ve el dueño

Escenario: Aviso de pending solo al completar
  Dado que hoy ya hay 10 nuevos
  Cuando completa el Now You
  Entonces ve "Saved. Today's new-item limit is full, so this item joins your review tomorrow." (o "next available day" si es posterior) con role=status
  Y no se le bloquea la completion
```
- **Notas (docs-v0.8.49, H-304/task-102; ver spec §6):** ficha generada **compartida** en `content.encounter_cards` con `sense_id` runtime (`source='ai'`, `status='unreviewed'`, `content_version='capture-card-v1'`, sin `example_context`/frase, sin `learned`); generación **worker-first** por job `capture-card` (worker H-208 + H-410; input solo forma/definición/categoría; 1 reintento; fallo 2 o sin consentimiento → mínima); **sin tabla de generación ni migración content** (intentos en el job); on-demand solo encola y sirve mínima, **nunca espera al LLM**; `generationState:'ready'|'minimal'`; **mínima privada** no persistida, con `form`/`definition`/`exampleContext` (frase del dueño)/`nowYou` y sin AI/report/familia/partners; report solo en generada `unreviewed` (`?/report` con `learnerItemId`; `reported`→todos mínima; mínima no se reporta/`not_found`; audit sin PII); **RN-01**: nueva **`learner.first_encounter_pending`** (`0020` learner, `0019` intacta): si no hay cupo (10/6 según T), el ítem **sigue `captured`**, intento `first_encounter` registrado, `pending_for`; sin FSRS/noticed; al día siguiente con cupo se **promueve primero** a `noticed`+receptiva `good` y se borra; si no, sigue pending; sin `new_day`/estado `pending`; **Now You** reutiliza H-207, `first_encounter`/production, contexto `book` `source=captureId` (reutiliza el de H-303 sin duplicar), familia desde `captureCards.get(senseId).family` (UoE 3; no persistida), idempotente; PHaVE C-08 intacto (`cardSource` = su `source` real, hoy `ai`); H-411/H-504 fuera; online.

---

**H-307 · Corrección al momento de la frase propia** · M *(docs-v0.8.54, decisión de Pablo)*
Como estudiante, quiero saber enseguida si usé bien el phrasal verb en mi propia frase, para corregirme mientras recuerdo lo que quería decir.
- CU: CU-31 · RN-97, RN-69 · Spec: `docs/specs/primer-encuentro.md` §5.5 y §5.5.1 (docs-v0.8.55) · Pantalla: `FirstEncounter` (estado `sentence_feedback`) · Dependencias: H-304, H-410 (hechas)

```gherkin
Escenario: Frase con un error
  Dado un estudiante con consentimiento llm_transfer
  Cuando envía su frase propia
  Entonces ve su frase, el veredicto, una explicación corta y "Continue"
  Y nunca ve su frase reescrita

Escenario: Sin consentimiento
  Cuando envía su frase propia
  Entonces no hay llamada al LLM y ve cómo activar la corrección

Escenario: La IA no responde
  Cuando la llamada falla, tarda más de 15 s o no hay conexión
  Entonces la frase queda guardada, ve el aviso y puede continuar

Escenario: El repaso no cambia
  Cuando el veredicto es "incorrect"
  Entonces el ítem pasa a noticed igual y no se reprograma FSRS
```
- **Notas H-307 (docs-v0.8.55, task-123; ver `primer-encuentro.md` §5.5.1):** **síncrono en `?/first-encounter`** (no hay worker/job ni `?/sentence-feedback`): con frase ≤300 guarda primero el FirstEncounter (Attempt/noticed/FSRS intactos) y devuelve data `sentenceFeedback` (`result|fallback|consent`) sin redirect; sin frase 303 `/app/practice`; **`pendingTomorrow` (RN-01 lleno) → H-304, 0 LLM/0 feedback**; doble envío mismo `attemptId` → misma respuesta/0 llamada; recarga no re-sirve feedback. LLM motor H-410 `purpose='sentence_feedback'` sin texto; **15 s totales, 1 reintento** (inválido/red/5xx; timeout agotado no reintenta), sin reintento posterior; sin `llm_transfer` 0 llamada/0 ledger; `sentence-feedback-v1` (`verdict` correct/minor/incorrect; `explanation` ≤240; `example` ≤160|null; guard 5+ palabras fuera de cita 1–4; nunca reescritura); `example` como `Example: …`; copys `Good use`/`Almost there`/`Check this`, `Checking your sentence…`, `We saved your sentence. We couldn't check it this time.`, `Turn on AI feedback in Account to get your sentences checked.`, `Report a problem`/`Reported.`, `Continue`. **Migración `0024`** `learner.sentence_feedback` (sin frase del alumno; en Attempt): status done/failed/not_authorized, verdict/explanation/example, `failure_code`, `prompt_version`, `reported`/`reported_at`; una por attempt; sin FSRS/dominio/bandas/plan/ReviewLog. **Report** `?/report-sentence-feedback` (owner, idempotente, solo done; fallback/consent 409 `not_reportable`), audit `sentence_feedback.reported` solo ids; admin `#admin-sentence-feedback` (`[data-sentence-feedback-report]`, sin frase/email/PII, read-only; no reutiliza `?/report` de ficha/H-207). IDs/UI `#encounter-sentence-feedback[data-state=checking|result|fallback|consent|reported]`, `#sentence-feedback-sentence/verdict/explanation/example/loading/fallback/consent/report/reported`, `#encounter-sentence-feedback-continue` (enlace `/app/practice`), `data-reported`; `Continue` y `report` no en fallback/consent. QA sin LLM real: `LLM_PROVIDER=fake` y HTTP falso por `LLM_PROVIDER=deepseek` + `DEEPSEEK_BASE_URL` local + `DEEPSEEK_API_KEY=test` (solo test/dev) para forzar veredictos/`example:null`/inválido/500/timeout; **calidad real content**: 20 casos DeepSeek real, **≥18/20 y 0 reescrituras** (evidencia solo contadores; casos no se muestran a Pablo; QA no hace llamadas reales; no se activa sin pasar); H-401 bis/H-410 bis fuera; H-410/H-411 intactos.

**H-308 · Cargar el pasaje desde un PDF** · M *(docs-v0.8.65, decisión de Pablo)*
Como estudiante, quiero elegir el PDF de mi libro y marcar el capítulo o las páginas, para no tener que copiar y pegar el texto.
- CU: CU-36, CU-05 · RN-98, RN-87 · ADR-010 · Spec: `docs/specs/lectura-escritura.md` §2.1 · Pantalla: `Main` ("Reading now") · Dependencias: H-301
- Sin migración ni endpoint nuevo: el texto confirmado se guarda con la acción de H-301. Dependencia nueva (`pdfjs-dist`): añade al PR los e2e del lector (arquitectura §10.4). Los PDF de prueba se generan con texto propio; nunca con un libro real.
```gherkin
Escenario: El archivo no sale del dispositivo (RN-98)
  Cuando elige un PDF y guarda un capítulo
  Entonces ninguna petición lleva el archivo ni texto fuera del fragmento confirmado

Escenario: Elegir del índice
  Dado un PDF con marcadores
  Cuando elige "Chapter 3"
  Entonces ve el texto de ese capítulo, editable, con su número de palabras

Escenario: Elegir páginas
  Dado un PDF sin marcadores
  Cuando indica de la página 12 a la 18
  Entonces ve solo el texto de esas páginas

Escenario: Capítulo demasiado largo (RN-87)
  Dado un capítulo de 4500 palabras
  Cuando lo elige
  Entonces debe escoger un fragmento de 3000 palabras como máximo antes de guardar

Escenario: PDF escaneado
  Cuando las páginas elegidas no tienen texto
  Entonces se le explica y puede elegir otras o pegar el pasaje
```

- **Estado (H-308):** implementado en `feat/h308-pdf-passage` (PR pendiente de merge); `pdfjs-dist` en el navegador, sin migración ni endpoint; tests de unidad `tests/unit/reading/pdf-passage.test.ts` y e2e `tests/e2e/h308-pdf-passage.e2e.ts`.

**H-305 · Marcos y estructuras entran al repaso** · L *(v0.8.43, decisiones de Pablo)*
Como estudiante, quiero que los marcos funcionales y las estructuras C1 entren a mi repaso en orden y cuando me los encuentre, para usarlos al escribir.
- CU: CU-45 · RN-93, RN-94, RN-95 · Spec: `docs/specs/funciones-estructuras.md` §2–8 (docs-v0.8.48) · Dependencias: H-202, H-207, H-301, C-07 (revisado) · La activación al producir se cierra en H-504
```gherkin
Escenario: La ola 2 espera a la ola 1
  Dado que los marcos de ola 1 de una función están en "produced_cued"
  Cuando se arma la cola
  Entonces no se siembra ningún marco de ola 2 de esa función

Escenario: Noticing al leer
  Dado un pasaje con un marco desbloqueado y sin sembrar
  Cuando el estudiante termina el capítulo
  Entonces el marco pasa a "noticed" y entra como nuevo al día siguiente, dentro de RN-01
  Y el texto del pasaje no va al LLM

Escenario: Orden por defecto
  Dado que nada se activó en 7 días
  Entonces se siembra el siguiente del orden de la spec

Escenario: Turno nuevo de marco en Practice (H-305)
  Dado un marco que pasa a "noticed" al leer
  Cuando al día siguiente entra como nuevo dentro de RN-01 y del orden combinado marcos→estructuras
  Entonces Practice ofrece "frame_recognition" (Multiple Choice de 4 marcos, sin C-08 ni pistas)
  Y antes de responder ve solo la función/etiqueta y las opciones
  Y al acertar el feedback muestra el marco, el ejemplo de otro tema, use y register
  Y el intento actualiza solo la pista receptiva

Escenario: Turno nuevo de estructura en Practice (H-305)
  Dado una estructura desbloqueada que entra por orden como nueva
  Cuando aparece en la sesión
  Entonces Practice ofrece "structure_recognition" (name+pattern y 4 ejemplos de otro tema)
  Y la opción correcta no está marcada antes de enviar
  Y no se ofrece producción ni "Write it from the definition" para C-07 hasta H-504
```
- **Notas (docs-v0.8.48, H-305/task-93; ver spec §7):** el turno nuevo C-07 es **Multiple Choice** con dos kinds nuevos, `frame_recognition` y `structure_recognition` (familia `recognition`, receptiva; no se reutiliza `multiple_choice`/`drag_words` de PHaVE ni hay C-08); H-203/activities se **extiende** (kinds + `ActivityView` con `itemType`/`c07Id`/`cardId:null`), Practice UI añade el render, auth aporta cola/estado (en curso), content importa C-07 (task-89) y expone etiqueta de función, `frame`/`name`+`pattern`, `example`/`examples`, `note`/`common_error`, `use`/`register`, `exam_target` y las 4 opciones. **No** se toca H-206 ni H-410; H-503/H-504 no se implementan aquí (producción/activación al producir se cierran en H-504). Orden combinado **marcos→estructuras**; noticing solo marcos; estructuras entran por siembra/orden. C-07 nuevo es **online** en H-305 (sin descriptor offline). A11y: MC real, teclado, foco, ≥44 px, feedback `role=status`, axe 0. Los chips de `use`/`register`/ejemplo se muestran **después** de responder; antes solo definición/etiqueta y opciones, sin pistas ni correcta marcada. **Contrato content (task-89):** `getContent().c07.recognitionItem({itemType, senseId?|structureId?})` → `C07RecognitionItem | null` (`null` = `not_practicable`), con `prompt`, `options[4]` fijas, `correctIndex`/`correctOption` server-side, `example`, `explanation`, `note`/`commonError`, `use`/`register`, `name`/`pattern`, `frame`, `examTarget`; activities quita `correctIndex`/`correctOption` de la vista y los demás campos quedan para feedback. `instruction` es kind-specific y la ponen activities/UI: `frame_recognition` "Choose the frame that fits."; `structure_recognition` "Choose the sentence that uses it."

**H-306 · Aviso de privacidad y consentimientos** · M *(v0.8.43)*
Como estudiante, quiero saber qué se hace con mis datos y decidir si mis textos van al evaluador, para consentir informado.
- CU: CU-01, CU-24 · RN-69 · Spec: `docs/specs/privacidad.md` §3 · `modelo-datos.md` §3.1 (`identity.consents`) · Dependencias: H-004 · **Antes de H-410**
```gherkin
Escenario: Aviso obligatorio
  Dado una invitación nueva o una cuenta sin aviso aceptado
  Cuando entra
  Entonces acepta el aviso, en inglés sencillo y con la versión legal en español, antes de seguir
  Y queda la versión aceptada

Escenario: Transferencia al LLM
  Dado que es la primera vez que un texto se evaluaría con IA
  Entonces se pide el consentimiento llm_transfer
  Y sin él no se llama al LLM

Escenario: Revocar
  Cuando revoca un consentimiento
  Entonces se anota revoked_at y la fila anterior no se edita
```

### Iteración 4 · Motor de evaluación y evaluación inicial completa (camino a R2)

**H-410 · Adaptador de LLM (DeepSeek) y calibración** · M *(v0.8.19: el proveedor ya está elegido en ADR-039)*
Como responsable del producto, quiero conectar DeepSeek con datos minimizados y calibrarlo con las anclas, para confiar en sus bandas.
- Spec: `docs/specs/llm.md` y `docs/specs/evaluacion.md` §6 · `reparto-papeles.md` §5 · Dependencias: C-04, H-306
```gherkin
Escenario: Minimización
  Dado un ensayo que incluye el correo del estudiante
  Cuando se envía a evaluar
  Entonces el texto enviado contiene "[redacted]" en lugar del correo

Escenario: Sin autorización de transferencia (RN-69)
  Dado un estudiante que no autorizó el procesamiento en China
  Cuando entrega un ensayo
  Entonces no se llama al LLM y la producción queda sin banda

Escenario: Calibración
  Dado el set de anclas de C-04
  Cuando se evalúa con deepseek-flash
  Entonces al menos el 80 % de las bandas coincide ±1 con la banda del ancla

Escenario: Calibración automática (v0.8.43)
  Dado que cambió el prompt, la rúbrica, las anclas o el modelo, o pasó un mes
  Cuando corre "pnpm calibrate"
  Entonces /admin muestra solo las métricas y Pablo aprueba o rechaza la puerta
  Y si no pasa, las bandas se muestran como "Low confidence"
```

**H-412 · Adaptadores de voz y gateway de IA** · M *(v0.8.19, P0-27)*
Como estudiante, quiero que mi grabación se evalúe aunque el servicio principal falle, sin que el costo se dispare, para confiar en el feedback de Speaking.
- Spec: `docs/specs/voz.md` §1–11 (v1.1, docs-v0.8.51) · ADR-034 · Dependencias: — · Lo usan H-403, CU-13 y CU-43 · Pantalla: Account (`#account-voice`) y `/admin` (`#admin-voice-usage`); sin UI de Speaking/shadowing
```gherkin
Escenario: Prosodia solo en inglés americano
  Dado un estudiante con speech_locale "en-GB"
  Cuando entrega un long turn
  Entonces la evaluación no tiene prosodia y lo dice

Escenario: Elegir acento (v0.8.43)
  Cuando el estudiante elige en su perfil "en-US" o "en-GB"
  Entonces las siguientes evaluaciones y audios usan esa variedad

Escenario: Sin fallback para evaluar
  Dado que Azure no responde
  Cuando se evalúa una grabación
  Entonces queda "pending", el job se reintenta y la grabación no se pierde

Escenario: Tope de voz
  Dado que un estudiante llegó al tope del mes
  Cuando abre shadowing
  Entonces se ofrece sin evaluación, pero su Speaking evaluado sigue funcionando

Escenario: Acento y prosodia (H-412)
  Dado que el estudiante elige "British English" en Account (`?/goals`, `#account-voice`)
  Cuando se evalúa su Speaking
  Entonces la evaluación no tiene prosodia (`prosody:null`, `prosodyScored:false`)
  Y ve "Prosody isn't scored for British English."
```
- **Notas H-412 (docs-v0.8.51, task-108; ver `voz.md` §11):** H-412 entrega puertos/adaptadores (Azure principal TTS/ASR/assess; Google fallback TTS/transcribe, `assess`→`AssessmentUnavailable`; fake; ElevenLabs solo scripts), gateway (timeout 10 s/60 s, 2 reintentos 0.5/2 s solo transitorios, fallback TTS/transcribe, `assess` sin fallback→`pending` con 5 reintentos→DLQ/aviso/reproceso, cortacircuitos 5 fallos/5 min→10 min, ledger), `assessment.speech_assessments` + extensión `ai.usage_ledger` (`0022`; `speech_locale` ya existe; 0019–0021 intactas), `speech.assess`/`speech.retention`, APIs `/api/v1/voice/*`, `SpeechAssessed` outbox, **Account `#account-voice` con form `?/goals`** (`speechLocale`; radios en-US/en-GB; helper "Prosody isn't scored for British English."; `#voice-locale-save`, `#voice-locale-status`, `#voice-locale-error`, `data-speech-locale`), **`/admin` `#admin-voice-usage`** (`?/reprocess-speech`, pendientes/avisos 80/100), tope `AI_VOICE_BUDGET_USD_PER_LEARNER=3` (shadowing/TTS dinámico pausados al 100%, **Speaking evaluado siempre**), `voice_recording` para audio/assess (no `llm_transfer`; audio nunca al LLM), retención 90 d/revocación <24 h, sin UI Speaking/shadowing (H-403/CU-13), H-210 `/media` intacto, sin cambios content (validate 80); H-411 errata H-413→H-613.

**H-411 · Evaluar producción con rúbrica (asíncrono)** · L
Como estudiante, quiero bandas por criterio con evidencia citada de mi texto, para saber qué hice bien y qué mejorar.
- CU: CU-16 · ADR-004, ADR-041 · Spec: `docs/specs/evaluacion.md` (v0.8.50; §12) · `ExamTarget`: Writing · Dependencias: H-410, C-04
```gherkin
Escenario: Respuesta inválida
  Dado que el LLM devuelve un JSON que no cumple el esquema dos veces
  Cuando termina la evaluación
  Entonces queda "pending" y el estudiante ve un aviso

Escenario: Sin evidencia no hay banda (RN-10)
  Dado un criterio sin evidencia citada
  Cuando se muestra el feedback
  Entonces esa banda no aparece

Escenario: Trazabilidad (RN-11)
  Cuando se guarda una evaluación
  Entonces incluye la versión de la rúbrica, del prompt y del modelo

Escenario: Máximo dos mejoras (RN-12)
  Cuando se muestra el feedback
  Entonces primero aparece lo logrado y después como máximo 2 mejoras

Escenario: Autoevaluarse antes de ver (evaluacion.md §7, v0.8.43)
  Dado una evaluación lista
  Cuando el estudiante la abre
  Entonces elige su banda por criterio antes de ver las de la IA
  Y después ve las dos al lado

Escenario: Dos corridas y media redondeada (evaluacion.md §4, v0.8.44)
  Dado que las dos corridas difieren en 1 banda o menos en todos los criterios
  Cuando se calcula la banda final
  Entonces es la media redondeada hacia abajo
  Y la evaluación no se marca "Low confidence" por dispersión

Escenario: Tercera corrida y baja confianza (tutor-ia.md §5, v0.8.44)
  Dado que las dos corridas difieren en 2 o más bandas en un criterio
  Cuando se evalúa
  Entonces se hace una tercera corrida y la banda final es la mediana de las tres
  Y si las tres siguen dispersas, la evaluación se marca "Low confidence" y cuenta con σ 15

Escenario: Entrega Writing y evaluación asíncrona (H-411, docs-v0.8.50)
  Cuando el estudiante escribe en /app/writing la consigna PW-1 (150–180 palabras) y envía con attemptId
  Entonces se guarda el Attempt "writing" y la evaluación queda "queued"
  Y es redirigido a /app/result/[evaluationId]; el load no llama al LLM
  Y con el worker (pnpm worker -- --writing-evaluations --once) pasa a "completed"

Escenario: Autoevaluación oculta el feedback (H-411)
  Dado una evaluación completed sin self_assessment
  Cuando el estudiante abre /app/result/[id]
  Entonces el HTML, el DOM y __data.json no contienen bandas, citas, strength, mejoras ni Low confidence
  Y elige 0–5 por criterio con ?/self-assessment; después ve self y IA lado a lado
  Y no puede cambiarla (self_assessment_locked si envía otras)

Escenario: Pending con reintento (H-411)
  Dado que el LLM devuelve JSON inválido dos veces o el proveedor cae
  Cuando termina la evaluación
  Entonces queda "pending", sin bandas, con aviso y "Try again"
  Y ?/retry-evaluation la reencola sin llamar al LLM en la acción

Escenario: Low confidence por calibración o dispersión (H-411)
  Dado que la calibración H-410 no está aprobada o las tres corridas siguen dispersas
  Cuando se muestra el feedback
  Entonces aparece "Low confidence" y σ 15 (data-low-confidence-source calibration|dispersion|both)
  Y si no, solo "AI evaluation · not an official score" con σ 10
```
- **Notas H-411 (docs-v0.8.50, task-103/#213; ver `evaluacion.md` §12):** entrada mínima `/app/writing` (`WritingSubmit`, PW-1, 150–180 palabras, sin timer) `?/submit` con `attemptId`+`text` → Attempt `writing` + evaluation `queued` → 303 `/app/result/[evaluationId]`; H-401–H-404/H-412/H-504 fuera; H-402 reutiliza el servicio. Job `writing-evaluation`, worker `pnpm worker -- --writing-evaluations --once`, load nunca LLM; 2 corridas (cada una 1 reintento), 3.ª si diff ≥2, pending si inválido 2×/proveedor caído; `?/retry-evaluation`; autoevaluación 0–5 **inmutable** y el servidor **oculta todo feedback IA** (load/HTML/`__data.json`) hasta `?/self-assessment`; evidencia `{quote,note,start,end}` UTF-16, cita inválida se descarta, criterio sin citas → banda omitida/`partial`; `strength` inválido → null/partial; mejoras 0–2 (se recortan a 2; inválidas o que copian 6+ palabras se descartan); "Why this band?" descriptor de banda descrita ≤ banda (4→3, 2→1, 0→zero), `nextStep` de esa banda (0→next_step de 1), citas/reason; Low confidence = calibración H-410 **o** dispersión, σ 15/10; **"I disagree" fuera (H-613)**; migración **0021** `assessment.evaluations` (+`task_ref`, `self_assessment_at`; sin `challenges`), 0019/0020 intactas; texto solo dueño; `#result-*`/`#feedback-*`/data-* y copys en §12.5; content sin prompt nuevo (`writing-feedback-v1`, `validateWritingOutput`/`writingFeedback`), auth persiste/worker; fake/HTTP falso sin clave.
- **Notas (v0.8.44, ADR-041):** la evaluación IA es definitiva y no espera a ningún tutor; no se reactiva `ADR-020` ni "el tutor manda". La confianza baja viene de la dispersión entre corridas o de una calibración no aprobada (`tutor-ia.md` §5, `evaluacion.md` §6.2). El panel IA (RN-93, CU-25a) es la vía de impugnación de H-613, no una revisión automática de CU-16.

**H-401 · Bloque 2: etapa 2 y Listening** · M
Como estudiante, quiero hacer la etapa 2 de mi nivel y dos extractos de Listening, para afinar mi punto de partida.
- CU: CU-02d, CU-02e · Pantalla: **`PlacementStage2`** (etapa 2: UoE 1–4 y **Reading 5**; ruta `/app/placement/stage2`) y **`PlacementListening`** (Listening 1 y 3; ruta `/app/placement/listening`); `PlacementStart` es el hub `/app` · `ExamTarget`: UoE 1–4, Reading 5, Listening 1 y 3 · Dependencias: H-107, C-02 · Spec: `docs/specs/placement.md` (§1–6) · Diseño: `PlacementBlock2.dc.html`, `estados-y-copy.md` §2/§4
```gherkin
Escenario: Audio dos veces
  Cuando escucha un extracto
  Entonces puede reproducirlo como máximo 2 veces, como en el examen
  Y la 3.ª da 409 no_plays_left y recargar no reinicia el contador

Escenario: Revisión tras entregar Listening
  Cuando entrega los dos extractos de Listening
  Entonces puede leer la transcripción de cada extracto
  Y puede reproducir cada extracto con velocidad ajustable (0,75×, 1×, 1,25×)
  Y la revisión no cambia las respuestas ya entregadas
  Y `Continue to Block 3` apunta a /app/placement/writing
```
- **Revisión:** el estado `review` vive en la misma pantalla `PlacementListening` (misma ruta, `data-state="review"`), no en una pantalla nueva: tras entregar, `Block 2 saved.` + transcripción visible + audio con velocidad + respuestas en solo lectura + `Continue to Block 3` (→ `/app/placement/writing`, H-402); ver `PlacementBlock2.dc.html`, `estados-y-copy.md` §2/§4, design-system §5.12 y `docs/specs/placement.md`.
- **Notas H-401 (docs-v0.8.52, task-113):** C-02 existente = **partes 1–5 (UoE 1–4 + Reading 5); Reading Part 7 no está en C-02** y no se sirve ni se inventa; ítems nuevos de Part 7 serían contenido nuevo validado por Pablo, fuera de H-401 (la card se corrige a Reading 5; el renderer admite Part 7 si algún día se añade). Stage 2: una parte a la vez (5 actuales), `?/save`/`?/pause`, `?/save` final → 303 Listening; sin “Block 2 saved.”, sin score, sin review, sin timer. Listening: `?/play` atómico (2/extracto en `placement_sessions.result`; 3.ª 409 `no_plays_left`), `?/answer` autosave, `?/submit` por extracto; audio solo por `?/play`/review; sin transcripción/velocidad en bloque; review tras LX3; hub `/app` con `nextStep` `'stage2'|'listening'|'block3'` y `#placement-block2-cta`; `Continue to Block 3` → `/app/placement/writing` (H-402 no implementado aquí). **Sin migración:** `placement_sessions` block 2 `result` JSON `placement-block2-v1`, `stage2_route` easy/hard (RN-44), `in_progress→completed`; al entregar Listening se registran observaciones (Stage2 σ9, Listening σ12), estimaciones y CU-59 provisionales de forma idempotente, **sin mostrar score** (H-404 fuera); H-402–404/Speaking/H-613/H-504 fuera; content sin archivos nuevos (`content:validate` 80); loader en assessment.

**H-402 · Bloque 3: Writing reducido** · M
Como estudiante, quiero escribir un ensayo corto (150–180 palabras, 25 minutos), para que la app estime mi Writing.
- CU: CU-02f · Pantalla: **`PlacementWriting`** (ruta `/app/placement/writing`) · `ExamTarget`: Writing 1 · Dependencias: H-411 · Spec: `docs/specs/placement.md` §7 · Diseño: `PlacementBlock2.dc.html`, `estados-y-copy.md` §2/§4
```gherkin
Escenario: Bandas de IA (RN-46)
  Cuando entrega el ensayo
  Entonces recibe bandas marcadas "AI evaluation · not an official score"
  Y se detectan las estructuras C1 que usó y las que evitó

Escenario: Timer y envío (H-402)
  Dado que empieza el ensayo de 25 minutos en /app/placement/writing
  Cuando pasa el tiempo o pausa/recarga
  Entonces el reloj del servidor conserva el restante y el borrador; al llegar a 0 no hay autoenvío
  Y con 150 palabras o más puede enviar (más de 180 con aviso); sin llm_transfer se guarda el texto y no hay bandas

Escenario: Estructuras C1 usadas y evitadas (H-402)
  Dado un ensayo enviado
  Entonces se detectan solo las 13 estructuras C-07 con regex (las 6 sin detector quedan fuera)
  Y "Structures you used" muestra las detectadas y "Structures you avoided" las de objetivo W1 no detectadas
  Y no hay LLM ni cambio de prompts/calibración para esta detección
```
- **RN-46 (ADR-041/tutor-ia §5):** la banda de Writing/Speaking de la IA es **definitiva** y no espera confirmación de ningún tutor; se muestra con *"AI evaluation · not an official score"* y *"Low confidence"* si aplica. **Provisional** es el punto de partida/plan hasta la reevaluación de la semana 3 (H-404), no la banda.
- **Notas H-402 (docs-v0.8.53, task-118; ver `placement.md` §7):** `/app/placement/writing` misma ruta escritura/resultado; PW-1, 25 min con timer servidor (`startedAt`/`deadlineAt`/`remainingMs` en `placement_sessions` block 3 `result`), `?/save`/`?/pause`/`?/submit`/`?/retry-evaluation`; **sin autoenvío** al agotar (aviso `Time's up…`, se puede seguir y enviar); ≥150 palabras para enviar, >180 permitido con aviso; **sin autoevaluación** (no usa Result H-411; solo su motor `writing-evaluation`, 2+3.ª, pending/retry, `llm_transfer`, `Low confidence` calibración o dispersión); **estructuras C1 = 13 C-07 con regex `detect`** (`getContent().c07.detectStructures(text)`; las 6 sin detector —3 cohesión y 3 C1— fuera; sin LLM, sin ampliar `eval-output-v1`/prompt ni recalibrar); usado = detectadas; evitado = de las 13 con `exam_target`/`also_in` W1 no detectadas; sin claves; `None detected.`/`None.`; bloque 3 `in_progress` (no se completa hasta H-403), `completedBlocks=2`; **sin `Block 3 saved.`/H-404**; CTA `Continue to Speaking` → `/app/placement/speaking` (H-403 no implementado); hub sin cambios; sin migración; content amplía validación PW-1 (150–180/25 min/essay/notes/sin claves) sin archivos (validate 80); H-403/H-404/H-613/H-504 fuera.

**H-403 · Bloque 3: Speaking grabado** · M
Como estudiante, quiero grabar un long turn de 1 minuto y 2 respuestas de Part 4, para que la app estime mi Speaking.
- CU: CU-02g, CU-24b · `ExamTarget`: Speaking 2 y 4 · Dependencias: H-410 (bandas con rúbrica), H-412 (voz) · Spec: `docs/specs/placement.md` §8/§8.1 (docs-v0.8.58) · Pantalla: `PlacementSpeaking` (`/app/placement/speaking`)
```gherkin
Escenario: Consentimiento de voz
  Dado que el estudiante no ha dado consentimiento de voz
  Cuando abre el bloque de Speaking
  Entonces se le pide antes de grabar

Escenario: Sin micrófono (5a)
  Dado que no puede grabar
  Cuando salta el bloque
  Entonces Speaking usa solo la autoevaluación con un intervalo muy amplio
  Y la señal entra a su revisión semanal

Escenario: Tres grabaciones y envío
  Cuando graba el long turn y las dos respuestas de Part 4
  Entonces se crean tres speech_assessments en H-412 (speaking_eval, scripted=false)
  Y una evaluación Speaking (GR/LR/DM por H-410 + PRON por Azure) queda pendiente o con bandas
  Y no se muestra puntuación ni aprobado/reprobado
```
- **Notas H-403 (docs-v0.8.58, task-135; ver `placement.md` §8/§8.1):** `/app/placement/speaking`; **3 audios separados** (PS-2 60 s + 2×PS-4 60 s; `production-prompts.yaml`; sin `speaking.yaml`); consentimiento **`voice_recording`/`voice-recording-v1`** antes de grabar (`?/consent`, enlace Account); sin él no graba/sube; **`llm_transfer`** solo para GR/LR/DM (sin él `not_authorized`, 0 LLM; retry tras consentir); **sube el servidor en `?/submit`** (multipart 3 audios + 3 `attemptId` cliente; 3 assessments H-412 `speaking_eval`, `scripted=false`, sin referenceText, locale perfil; audio nunca al LLM); una re-grabación por clip antes de enviar; **3 Attempts speaking** + **una evaluation kind speaking** (`task_ref='PS-2'`, `self_assessment=null`; sin autoevaluación); **H-403 añade el motor/orquestador Speaking** (no existe en H-410/H-411) con worker `--speaking-evaluations --once`; H-410 `speaking-v1` sobre **transcripción combinada** (PS-2 + PS-4 preguntas; PS-4 **no** va al pack ni se renderiza; 2 corridas+3.ª, pending/retry, Low confidence calibración/dispersión); **PRON** = `PronScore` de Azure (H-412 lo expone/guarda: **migración 0025** `speech_assessments.pron_score`), media ponderada por duración → tabla §2.3; bandas **S.GR/S.LR/S.DM/S.PRON**, `AI evaluation · not an official score`/`Low confidence`, sin IC/GA/score/pass; `partial` si falta PRON (sin inventar), `pending`/retry, `not_authorized`; **5a sin micrófono**: `?/skip-speaking` sin audio, prior C-01, Speaking **σ=25**, `result.speaking.noMic`, `reviewSignal='speaking_self_assessment_only'` para H-404 (H-403 no crea weekly_reviews); **`Block 3 saved.`** al submit/skip, block 3 `completed`, `completedBlocks=3`, hub `nextStep='result'`, CTA `Go to your starting point` → `/app/placement/result` (H-404 no implementado); H-410/H-411 Writing y H-412 (salvo `pronScore`) intactos; content: PS-2/PS-4 + 8 anclas C-04 existentes; **`validateSpeakingOutput`** (GR/LR/DM; sin IC/GA; +0 archivos, sin 20 casos); sin H-404/H-613/H-504; A/B 404; sin audio/texto en logs/URLs/audit/HTML. **Content confirma C-04 (8, draft) y PS-2/PS-4; no añade PS-4 al pack.**

**H-404 · Resultado de la evaluación inicial** · M
Como estudiante, quiero ver mi punto de partida por destreza con su rango, mi meta y el plan de 2 semanas, para entender por dónde empiezo.
- CU: CU-02 paso 6, CU-59 · Pantalla: `PlacementResult` (`/app/placement/result`) · Dependencias: H-401 a H-403 · Spec: `docs/specs/placement.md` §9/§9.1 (docs-v0.8.59)
```gherkin
Escenario: Punto de partida
  Cuando termina el bloque 3
  Entonces ve una estimación por destreza con su intervalo
  Y el texto "Provisional · we will check your level again in week 3"
  Y se crea la primera revisión semanal en modo "evaluación inicial"

Escenario: Sin inventar (H-404)
  Dado Writing o Speaking pending/partial/not_authorized, o Speaking sin micrófono
  Cuando abre /app/placement/result
  Entonces muestra el intervalo prior de autoevaluación con su estado y nota, sin bandas ni etiqueta IA
  Y Speaking no-mic usa σ=25 y su señal queda en la revisión inicial
  Y recargar no duplica la revisión inicial
```
- **Notas H-404 (docs-v0.8.59, task-140; ver `placement.md` §9/§9.1):** **misma ruta** `/app/placement/result`; **discrimina**: bloque 3 `completed` → H-404 completo; solo bloque 1 → **H-108 provisional intacto** (no se elimina; tests/e2e H-108 se mantienen). H-404 vista `mode='initial'`, raíz `#placement-result`; 5 destrezas con `{status, estimate:{lo,hi,provisional,basis,sd}, lowConfidence, aiLabel, noMic?, note}`; sin media/score global, sin pass/fail (RN-45); Writing/Speaking: `completed`→`ready` con `AI evaluation · not an official score`/`Low confidence`; `partial`; `pending`/`not_authorized` → prior H-108 con `aiLabel=false` + nota (sin inventar); Speaking no-mic → `self_assessment_only`/`noMic`, prior **σ=25**; UoE/Reading/Listening desde últimas `estimates` H-401; Writing/Speaking estimaciones H-402/H-403; H-404 **asegura idempotente** la estimación de Writing/Speaking si falta (σ10, σ15 low) sin sobrescribir; meta = `goal` H-108; trayectoria = plan de 2 semanas vigente (sin nueva fórmula); **plan:** reutiliza `ensureProvisionalPlan` idempotente, **no regenera snapshot**; **primera revisión semanal** en **migración `0026`** `coaching.weekly_reviews` (+ `mode in ('initial_assessment','weekly')`, `signals jsonb`, unique learner/week + unique parcial una inicial/alumno; campos de notificaciones); **la crea el load de H-404** idempotente con block3 completed: `mode='initial_assessment'`, `status='ready'`, `decision='keep'`, `decision_reason='Initial placement review'`, `message_source='template'`, `message='Your starting point is ready. We will check your level again in week 3.'`, `week_start` lunes local, `signals={placementInitial,noMic,speakingEvidence,writingEvidence,pendingSkills}`; **sin LLM/prompt nuevo**; H-612 la muestra (fuera), H-611 la respeta; H-404 no la pinta; no se crean weekly normales; `ensureProvisionalPlan`/H-108 intactos; IDs/copys §9.2; CTA `Go to Today` → `/app/today`; `Back to placement` → `/app`; hub `nextStep='result'`; H-403 CTA entra; A/B 404; sin PII/ítems/claves; H-405/H-612/H-613/H-504 fuera. **Tanda 3 (punto 16):** H-404 se pinta resumido (nivel C1 Advanced; 2 prioridades = dos medias más bajas de las estimaciones disponibles, con rango/meta/Provisional; `This week`; `See details` nativo cerrado con las 5 destrezas, plan de 2 semanas, cómo se construyó y avisos; CTA `Go to Today`; `Back to Progress` → `/app/progress`; H-108 conserva su contenido y su `Back to placement`; el builder H-404/reassessment expone `estimate.mean` de `assessment.estimates` solo para ordenar prioridades, sin datos nuevos ni migración; los tests de H-404/H-108/H-233 se actualizan).

---

**H-405 · Reevaluación de la semana 3** · M *(v0.8.43)* · **Hecha**
Como estudiante, quiero repetir la evaluación con preguntas que no he visto, para que mi punto de partida deje de ser provisional.
- CU: CU-02a (versión de la semana 3) · Spec: `docs/specs/reparto-papeles.md` §7 · `puntuacion.md` §4 · `tutor-ia.md` §4 · Dependencias: H-404, C-10
```gherkin
Escenario: Ítems nuevos
  Dado que pasaron 3 semanas desde la evaluación inicial
  Cuando hace la reevaluación
  Entonces no ve ningún ítem que ya haya visto

Escenario: Deja de ser provisional
  Cuando la termina
  Entonces las estimaciones con evidencia suficiente dejan de ser provisionales y el plan se recalcula
```
- **Notas H-405 (C-10, docs-v0.8.73):** ruta `/app/reassessment` (hub + stage1/stage2/listening/writing/speaking/result), segunda ronda `placement_sessions.round='reassessment'` con ítems nuevos `content/reassessment/` (forma B); no repite vocabulario/PHaVE (H-106); elegibilidad: bloque 3 inicial completado y **21 días** desde `block3.completed_at`; una sola reevaluación completada; observaciones `source='reassessment'`; al cerrar los 3 bloques se recalcula estimate (deja de provisional si `sd<=8` y hay evidencia posterior a la inicial) y plan (semana en curso conserva slots hechos; siguiente semana nueva); la evaluación inicial queda histórica. Sin migración de datos: columna `round` y CHECKs de `source` (migración `0037`); Speaking sin las 3 fotos usa marcador honesto; no se tocó H-401/H-402/H-403/H-404/H-108. Límites en `docs/trazabilidad.md` (H-405).

### Iteración 5 · Comprensión y escritura semanal (R2 · Ciclo del capítulo)

**H-501 · Preguntas del capítulo** · L
Como estudiante, quiero preguntas literales, de inferencia y una crítica sobre mi pasaje, con la estrategia de Reading Part 5, para leer como pide el examen.
- CU: CU-32, CU-42 · Spec: `docs/specs/lectura-escritura.md` §3 · Pantalla: `Comprehension` · `ExamTarget`: Reading 5, 7, 8 · Dependencias: H-301, H-411
```gherkin
Escenario: Validador (RN-16)
  Cuando se genera una pregunta de inferencia
  Entonces solo se muestra si tiene una única respuesta correcta y apoyo textual identificable

Escenario: Derechos de autor (RN-17)
  Cuando se muestra cualquier pregunta
  Entonces no reproduce más de una frase corta del libro

Escenario: ¿Por qué?
  Dado una respuesta incorrecta
  Cuando toca "Why?"
  Entonces ve la línea del pasaje que da la respuesta

Escenario: Segundo respondedor (v0.8.31, RN-88)
  Dado una pregunta de inferencia con la clave B
  Cuando una segunda respuesta sin la clave elige C
  Entonces la pregunta no se muestra
```

- **Notas H-501 (docs-v0.8.70; ver `lectura-escritura.md` §3 y `src/lib/server/modules/content/README.md`):** pantalla `/app/read/[bookId]/[chapterId]/questions` (solo dueño; capítulo terminado; sin `llm_transfer` → *"Questions need a connection."* + banco, 0 LLM/0 sets; sin set o pasaje cambiado → `needs_generation` y la UI pide `?/generate`). Generación síncrona `comprehension-v1` (2–3 literales abiertas, 2 inferencia Reading Part 5, 1 crítica; 5–6) + **reorder de 4–5 párrafos (Reading Part 7, `RUE7.ORG`)** determinista si el pasaje tiene ≥1200 palabras y ≥4 párrafos; el flujo **1b (Reading Part 6, 3+ personajes) queda fuera de H-501** (su `ExamTarget` es 5, 7, 8 y no hay prompt de Part 6; anotado en `trazabilidad.md`). Validador: evidencia literal + segundo respondedor ciego sin clave (inferencias; `blind_answer`) + RN-17 12-gramas en stem/options/why/follow_up/counterpoint (no en answer_key/evidence); se regenera una vez solo lo que falta (objetivos 2 literales, 2 inferencia, 1 crítica); con <3 válidas (las core; reorder no rescata) se registra `failure_code='comprehension_generation_failed'` en el set y se ofrece el banco (`/app/practice`), sin outbox. Corrección: inferencia/reorder deterministas; literal con `comprehension-check-v1` `grade_literal` (fallo → error, no se registra Attempt); crítica sin puntuar con follow-up + contraargumento. Cada respuesta es un `Attempt` (`activity_type='comprehension'`, `family=null`): inferencia `RUE5`, literal `RUE8`, reorder `RUE7`, crítica **W1 productiva** (práctica Writing/Speaking; sin Reading). Preguntas **sin tiempo**: no mueven estimación de Reading (también la inferencia; `practica-examen.md` §3); los Attempts llevan subdestrezas para dominio. `Why?` en literal/inferencia incorrecta o parcial con evidencia resaltada + explicación; reorder incorrecto muestra el orden correcto + explicación (sin línea de evidencia). Migración `0034`; `getContent().comprehension` valida los dos prompts existentes sin reescribirlos (`content:validate` **89**); sin worker/jobs.
- **Notas H-501 · límites a revisar:** (a) **1b/Part 6 fuera** (arriba); (b) el fallback de banco enlaza a `/app/practice` (no se construye selector de ítem del banco; H-702 fuera); (c) `ExamTarget` de la crítica se registra como `W1.CONTENT` aunque el LLM devuelva una subdestreza de Reading (se normaliza por tipo); (d) las preguntas del capítulo no actualizan `estimates` (sin tiempo), solo dejan Attempts con subdestrezas. **Reset (H-320/bloque 1):** `learner-reset` ya borra `comprehension_sets` (y `comprehension_answers` por FK) en la misma transacción que el resto del progreso de learner.

**H-502 · Planificar antes de escribir** · M
Como estudiante, quiero elegir la estructura del texto, 2–3 chunks y una estructura C1 que intentaré usar, para escribir con un plan.
- CU: CU-15b · Spec: `docs/specs/lectura-escritura.md` §4.1/§4.1.1 (docs-v0.8.61) · Pantalla: `WritingPlan` (`/app/writing/plan`) · `ExamTarget`: Writing · Dependencias: C-07
```gherkin
Escenario: Chunks propuestos del repertorio (v0.8.31)
  Dado un ensayo como género de la semana
  Cuando abre el plan
  Entonces ve 6 chunks de su repertorio en "recognized" o "produced_cued" que encajan en el ensayo
  Y elige 2 o 3

Escenario: Estructura según el registro (RN-25)
  Dado un email informal
  Entonces la lista de estructuras C1 no incluye la inversión

Escenario: Saltar el plan
  Dado que saltó el plan 3 veces seguidas
  Cuando abre su revisión semanal
  Entonces ve "Skipped planning 3 times"
```
- **Notas H-502 (docs-v0.8.61, task-150; ver `lectura-escritura.md` §4.1.1):** ruta **`/app/writing/plan`** propia; **H-411/H-402 intactos**; género = `plan.writingGenre` vigente; plantilla de `genres.yaml`; **chunks = marcos C-07 (FunctionFrame)** del repertorio `recognized`/`produced_cued`, `frame.use` efectivo incluye género (`report`/`proposal`→`report_proposal`, mapping de auth/planning; C-07 no cambia) y `register` intersecta `genre.register`, máx **6**, elige **2–3** (IDs = `learnerItemId`); **C1 = C-07 structures** (19) con `register` ∩ registro efectivo de la plantilla (email informal sin inversión; `-informal`→informal, `-formal`→formal, resto `genre.register`; si no hay elegibles, `c1=null`); **`?/save`** idempotente → `savedPlan` (`writing-plan-v1`); **`?/skip`** con confirmación (`confirmed=true`) → `plan=null`, `plan_skipped=true`, `skip_streak` consecutivo; guardar resetea; **3 seguidos → `drafts.skip_streak=3` como señal** (sin outbox/tabla nueva; H-612 la leerá; H-502 no UI; sin `weekly_reviews`); **migración `0028`** `learner.drafts` (`kind='weekly_writing'`, week_start, genre, plan, plan_skipped, skip_streak, text null; unique learner/kind/week); sin LLM; content: valida `genres.yaml` (+1→**81**) y expone `getContent().writingPlan`; chunks vía C-07; sin archivos nuevos; IDs/copys/errores §4.1.1; H-503/H-504/H-612/H-613/H-405 fuera; A/B 404; H-411/H-402/H-108/H-233/H-207/signin intactos; c1/runs reales intactos. Sin ítems/claves/PII.

**H-503 · Producción creativa semanal** · L
Como estudiante, quiero una consigna semanal de un género C1 sobre una situación de mi libro, con 3–5 chunks obligatorios, para practicar Writing con algo que me importa.
- CU: CU-33, CU-15 · Spec: `docs/specs/lectura-escritura.md` §4.2/§4.2.1 (docs-v0.8.62) · Pantalla: `Creative` (`/app/writing/creative`) · `ExamTarget`: Writing 1 o 2 · Dependencias: H-411, H-502
```gherkin
Escenario: Uso de chunks obligatorios
  Dado una consigna de email informal con "bear in mind", "a far cry from" y "against all odds"
  Cuando entrega un texto que usa 2 de los 3 correctamente
  Entonces se registra "Good" o "Easy" para esos 2 ítems y "Again" para el que faltó
  Y el feedback indica cuál faltó y propone una frase con él

Escenario: Rotación de géneros (RN-18)
  Dado que las últimas 2 semanas fueron reseña e informe
  Cuando se elige el género de esta semana
  Entonces es ensayo
```
- **Notas H-503 (docs-v0.8.62, task-155; ver `lectura-escritura.md` §4.2.1):** `/app/writing/creative` propia (H-411/H-402/H-502 intactos); **capítulo = más reciente del dueño** con pasaje no vacío, de cualquier libro (`content.books/chapters`; H-301 no está en la rama y no hay `status`; **H-301/H-501 fuera**; sin capítulo → `no_chapter`); pasaje al LLM solo con `llm_transfer` (sin `review`); género = **`nextGenre(history)` función pura nueva en `planning/domain`** (H-502 no la trae; no duplicar; historia = semanas previas con `drafts.task`; `history=[]`→essay; si essay no está en las 2 últimas→essay; si sí, no-essay con última aparición más antigua, empate `email_letter`/`proposal`/`report`/`review`; tests 5-en-6/ensayo cada 3; plan H-502 solo si `plan.genre === genre`); **chunks 3–5 = marcos C-07** (`plan.chunkIds` + due SRS de frames con `frame.use` efectivo + register; máx 5; <3 → `chunks_unavailable`); **consigna `creative-task-v1`** síncrona (`?/generate`, 15 s/1 reintento, `purpose='creative_task'`, 180–220, **9-gramas** contra pasaje → nunca >8 palabras; inválida → 1 reintento; guardada en `drafts.task`); **`?/save`** autosave `drafts.text` (200, sin redirect); **`?/submit`** ≥180 palabras, Attempt writing (`W1` essay/`W2` resto, `taskRef:'WEEKLY'`) + **evaluación H-411** (`task_ref='WEEKLY'`, **taskText custom solo weekly** en `renderPrompt`; 2+3.ª, pending/retry, Low confidence; worker `--writing-evaluations --once`; sin autoeval; H-503 muestra 4 bandas + labels, no Result H-411); **uso de chunks**: lema determinista (`frame.lemma`; ausente → absent/Again sin LLM; presente → LLM `chunk-use-v1`, `purpose='chunk_use'`, 15 s/1 reintento; good/easy/hard/absent; feedback/ejemplo sin reescribir; fallo → chunk pending + `?/retry-chunks`, SRS no se toca); SRS **Good/Easy/Hard/Again** con un Attempt+ReviewLog por chunk confirmado (idempotente `draftId+chunkId`; `draft.chunk_usage`; sin outbox); **0029** altera `learner.drafts` (`task`, `task_prompt_version`, `task_generated_at`, `source`, `attempt_id`, `evaluation_id`, `submitted_at`, `chunk_usage`); 0019–0028 intactas; CTA `#creative-upgrade` `Upgrade` → `/app/writing/upgrade` (H-504) tras texto; H-411 pending/chunks pending con retries; IDs/copys §4.2.1; sin LLM real; content: `creative-task-v1`+`chunk-use-v1` (+2 → **83**) + validadores/`taskText` weekly; sin tocar rúbrica/anclas/`writing-eval-v1`/C-07/C-02/C-04; H-504/H-501/H-612/H-613/H-405 fuera; A/B 404; H-411/H-502/H-402/H-307/H-108/H-233/H-207/signin intactos; c1/runs reales intactos. Sin ítems/claves/PII ni texto del libro.

- **Notas H-503 · encargo tanda 3 (2026-12-29; `encargo-tanda3.md` §15):** si plan+due suman menos de 3, se completan hasta 3 con marcos C-07 nuevos (`source:'new'`, `id`/`frameId` estable, `lemma`/`function`/`example` del catálogo) del mismo `use` efectivo/registro, fuera del repertorio (`learner.learner_items` por `senseId`) y de la lista, en orden determinista de catálogo; `newChunks` se congela en `drafts.task` y `chunkIds` los incluye; `requiredChunks` lleva `example`; la UI marca **New** y muestra `Example: …`; la consigna los incluye como lenguaje obligatorio sin escribir la producción. Los nuevos se evalúan con `chunk-use-v1` y quedan en `draft.chunk_usage`, pero **no** crean Attempt/ReviewLog ni entran al repertorio; plan/due mantienen su SRS. `chunks_unavailable` solo queda si no hay ningún marco adecuado (o falta C-07). Sin migración ni cambios en `content/`.

**H-504 · Pasada de mejora** · L
Como estudiante, quiero que la app señale 3 frases de mi borrador y me proponga un rasgo C1 con su marco, sin escribirlas por mí, para subir mi nivel con mis propias palabras.
- CU: CU-44 · ADR-016 · Spec: `docs/specs/lectura-escritura.md` §4.4/§4.4.1 (docs-v0.8.63) · Pantalla: `Upgrade` (`/app/writing/upgrade`) · `ExamTarget`: Writing (Language, Organisation) · Dependencias: H-503
```gherkin
Escenario: Sugerencia con marco, sin frase resuelta
  Dado un borrador con "I think the salt tax is unfair because families go hungry."
  Cuando la app sugiere una mejora para esa frase
  Entonces muestra "cleft sentence" y el marco "What … is that …"
  Y el ejemplo no contiene "salt", "tax", "unfair" ni "families"

Escenario: "Escríbela tú" (RN-24)
  Cuando pide que la app escriba la frase
  Entonces recibe otro ejemplo con contenido distinto, nunca su frase resuelta

Escenario: Comparación entre versiones
  Dado que reescribió 3 frases
  Cuando entrega la versión 2
  Entonces hay dos Draft guardados
  Y ve cuántas estructuras objetivo distintas tiene cada versión
```
- **Notas H-504 (docs-v0.8.63, task-160; ver `lectura-escritura.md` §4.4.1):** `/app/writing/upgrade`; requiere **H-503 enviado + H-411 v1 completed/partial** (pending→retry; sin llm_transfer→not_authorized; sin draft→creative); **v1 = `drafts.text`, v2 = `upgrade_passes.v2_text` (dos drafts)**; `?/generate` **síncrono** `upgrade-v1` (un prompt con modos `select|example|verify`, **+1 → `content:validate` 84**; `purpose=upgrade_select/example/verify`; content expone `getContent().upgrade.catalog()` con `upgradesFrom`/patterns, `validateUpgradeOutput`/`validateUpgradeExample`/`renderUpgradePrompt`; sin cambiar C-07); LLM hasta 6 candidatas (frase literal, feature C-07, marco, ejemplo, hint, why) → filtro determinista a **3** (prioridad: plan H-502, `upgrades_from` B2 RN-94, `produced_cued`, no sugeridos últimos 3; elegibilidad marcos desbloqueados `produced_cued|produced_free` RN-93, `frame.use` género RN-95, register RN-25, descartes ≥3 por `(feature,genre)` 2a; <3 → 1 reintento → `insufficient`); **ejemplo ajeno RN-89** validado por content (lemas de palabras de contenido, conservador sin POS; sin reescribir; fallo → regenerar 1 vez → descartar candidata); **`?/hint`** otro ejemplo/pista, **máx 2** (`no_more_hints`); **`?/dismiss`** marca y suma `upgrade_dismissals` (3 en género excluye; sin reemplazo); **`?/save`** 200 autosave v2; **`?/submit-v2`** ≥180 y distinto de v1, Attempt writing v2 + H-411 v2 (taskText weekly; 2+3.ª, pending/retry, Low; worker H-411; sin autoeval), `?/retry-evaluation`; **verificación** patrón o LLM `verify` (cohesión), fallo pending; **comparación** rasgos objetivo distintos v1/v2 + métricas deterministas (words, sentences, avgSentenceLength, longSentencePct, contentLemmaDiversity) + bandas v1/v2 (sin media/score/pass); **0030** `learner.upgrade_passes` + `learner.upgrade_dismissals`; no altera drafts; IDs/copys §4.4.1; H-411/H-503/H-502/H-402/H-307/H-108/H-233/H-207/signin intactos; c1/runs reales intactos. Sin ítems/claves/PII ni texto de alumnos/libro.

> **Fin de R2.** El ciclo del capítulo completo funciona: leer → capturar → primer encuentro → SRS → comprensión → escritura en dos pasadas. Toca UoE, Reading y Writing.

---

**H-309 · Reescribir mi frase y recibir un consejo de naturalidad** · M *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero corregir mi frase y saber qué suena más natural, para que lo aprendido se fije al momento.
- CU: CU-31 · Reglas: RN-99, RN-97 · Spec: `docs/specs/ajustes-pruebas-r2.md` §1–2 · Pantalla: `FirstEncounter` · Dependencias: H-307
```gherkin
Escenario: Reintentar
  Dado un veredicto "Check this"
  Cuando toca "Try again", edita su frase y la envía
  Entonces recibe una corrección nueva y el repaso no cambia

Escenario: Máximo dos reintentos
  Dado que ya reintentó dos veces
  Entonces solo puede continuar

Escenario: Consejo fuera del chunk
  Dado una frase con una falta que no es del chunk
  Entonces ve un "Tip" con ese fragmento y nunca su frase reescrita
```

**Notas H-309 (docs-v0.8.70, task-165; ver `primer-encuentro.md` §5.5/§5.5.2):** `sentence-feedback-v2` con `tip` (`null` o `{fragment ≤5 palabras copiadas de la frase, note ≤160}`; el prompt pide 1–4); valida v1+v2 (`content:validate` 87); `tip` aparte con título **Tip**, no cambia el veredicto y puede salir con `correct`. Tras `minor`/`incorrect`: **Try again** + campo editable con la frase del alumno, **Check again**; máximo **2 reintentos**; cada uno es un `Attempt` nuevo append-only `first_encounter_retry` (frase en el Attempt; feedback con `retry_of`/`retry_index`; **sin** FSRS/dominio/bandas/plan/ReviewLogs) y en `correct` se muestra **Good use**; fallo/consentimiento consume el reintento; tercero → 409 `no_more_retries`; padre no elegible/ajeno → `not_retryable`; el campo nunca se rellena con texto de la IA. Migración `0031`; report/admin sin frase/PII; `@critical`/suite completa no se corren en local por PR (docs-v0.8.69; CI). **Prueba real DeepSeek antes de activar (solo agregados):** 26 casos (20 H-307 + 6 extra)/26 calls; 20/20 estándar, 4/6 extra, 5/5 tips esperados, 7/7 fragmentos literales, 0 reescrituras finales, 0 inválidos, 26/26 aceptados.

> **Nota nota-para-dev 2027-01-01 (punto 49, H-307/H-309):** con veredicto `incorrect` (*Check this*) el campo de reescritura se muestra directamente bajo el feedback (sin pulsar *Try again*), con la indicación **Write the corrected sentence**, prefill con la frase actual del alumno (nunca texto de la IA) y **Check again**; se reevalúa y se dice si quedó bien; se puede saltar con **Continue** y no bloquea el avance. Con `minor` se mantiene *Try again*. Spec `primer-encuentro.md` §5.5.

**H-310 · Entender los varios significados de un verbo** · M *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero saber que es otro significado de un verbo que ya conozco, para no creer que la app se equivoca.
- CU: CU-31, CU-10 · Reglas: RN-100, RN-64 · Spec: `docs/specs/ajustes-pruebas-r2.md` §3 · Pantalla: `FirstEncounter`, `Practice` · Dependencias: H-207
```gherkin
Escenario: Significado nuevo
  Dado que ya tiene una acepción de "come out"
  Cuando ve otra
  Entonces lee "meaning N of M" y "New meaning of a verb you know"

Escenario: No adelantar
  Dado una acepción anterior sin reconocer
  Cuando se genera la cola
  Entonces no entra otra acepción nueva del mismo verbo
```

**Notas H-310 (docs-v0.8.70, task-169; ver `primer-encuentro.md` §5.6):** `FirstEncounter` muestra `form · meaning N of M` (`#encounter-meaning`) y la definición corta; si ya hay otra acepción reconocida del mismo verbo, `#encounter-new-meaning` con **New meaning of a verb you know** y la definición anterior en una línea (`#encounter-previous-meaning`). `M` = nº de acepciones del verbo en PHaVE y `N` = `source_sense_no`. La cola (RN-100) no sirve ni siembra una acepción nueva mientras alguna anterior del mismo verbo no esté en `recognized` o superior (también `captured` pendientes); RN-64 sigue (un verbo nuevo por día) y lo creado por placement no se borra. Actividad PHaVE: `#practice-meaning` + `#practice-meaning-definition`; `multiple_choice` muestra `form · meaning N of M` sin la definición correcta; fill/drag/write muestran `meaning N of M` sin `form` para no romper H-203 «sin claves». Tests: `tests/unit/h310-verb-meanings.test.ts`, `first-encounter.test.ts`/`activity.test.ts` y e2e `h310-verb-meanings.e2e.ts` (2 tests).

**H-311 · Más práctica de las palabras nuevas** · L *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero volver a usar lo que acabo de aprender, para que no se quede en un solo ejercicio.
- CU: CU-10, CU-33 · Reglas: RN-101 · Spec: `docs/specs/ajustes-pruebas-r2.md` §4 · Pantalla: `Session`, `Creative` · Dependencias: H-204, H-503
```gherkin
Escenario: Ronda rápida
  Dado una sesión con ítems nuevos
  Cuando termina
  Entonces practica cada uno otra vez, o la salta, sin reprogramar FSRS

Escenario: En la escritura
  Dado dos phrasal verbs ya reconocidos
  Cuando recibe la tarea semanal
  Entonces se le pide usarlos, y no usarlos no penaliza
```

**H-312 · Ver las palabras que practiqué hoy** · S *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero ver al final las palabras practicadas, para saber qué hice y cuánto las domino.
- CU: CU-10 · Reglas: — · Spec: `docs/specs/ajustes-pruebas-r2.md` §5 · Pantalla: `Session` · Dependencias: H-204
```gherkin
Escenario: Resumen
  Dado una sesión terminada
  Entonces ve cada ítem como etiqueta con su nivel en color y en texto
```

**Notas H-312 (docs-v0.8.70, task-173; ver `ajustes-pruebas-r2.md` §5):** `PracticeCloseView.practised` reúne todos los ítems practicados hoy (ReviewLog del día, aunque no suban; fichas nuevas y ronda rápida H-311, aunque no tengan ReviewLog), con `{itemId,label,state}` y el nivel tras la práctica. `#practised-words` muestra «Words you practised today» con etiquetas del mismo tamaño (`[data-practised-item]`), nivel en color y texto (`[data-practised-level]`), leyenda `#practised-legend` y tokens del design-system; `movedUp`/H-204 y H-311 no cambian. Tests: `practice.test.ts` (H-312) + e2e `h312-practised-words.e2e.ts` (1 test).

**H-313 · Listening review legible en el computador** · M *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero ver la transcripción ordenada y usar la pantalla ancha, para seguir quién habla.
- CU: CU-02e · Reglas: — · Spec: `docs/specs/ajustes-pruebas-r2.md` §6.1 · Pantalla: `PlacementListening` (revisión) · Dependencias: H-401
```gherkin
Escenario: Escritorio
  Dado una pantalla de 64 rem o más
  Entonces ve transcripción y audio en dos columnas

Escenario: Turnos
  Dado un diálogo
  Entonces cada turno empieza con el nombre en negrita y va separado del anterior
```

**H-314 · Guardar palabras desde la transcripción** · M *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero tocar una palabra que no conozco y guardarla, para que entre en mi aprendizaje.
- CU: CU-02e, CU-29 · Reglas: ADR-010 · Spec: `docs/specs/ajustes-pruebas-r2.md` §6.2 · Pantalla: `PlacementListening` (revisión) · Dependencias: H-302, H-303
```gherkin
Escenario: Guardar
  Dado la revisión de un audio
  Cuando toca una palabra y luego "Save"
  Entonces queda capturada con su frase

Escenario: No durante la prueba
  Dado que está respondiendo
  Entonces no puede tocar ni ver glosas
```

**H-315 · Guía y andamiaje para escribir** · L *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero ver cómo es el género y tener inicios de párrafo, para no empezar desde una hoja en blanco.
- CU: CU-15b, CU-33 · Reglas: ADR-016 · Spec: `docs/specs/ajustes-pruebas-r2.md` §7 · Pantalla: `WritingPlan`, `Creative` · Dependencias: H-502, H-503
```gherkin
Escenario: Guía
  Dado una tarea de ensayo
  Entonces ve la estructura y un ejemplo sobre otro tema

Escenario: Solo en práctica
  Dado la evaluación inicial
  Entonces no hay guía ni inicios
```

**H-316 · Feedback que me dice cómo mejorar y reescribir** · L *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero saber qué mejorar primero y reescribir mi texto, para subir de nivel con mis propias palabras.
- CU: CU-16, CU-44 · Reglas: ADR-016 · Spec: `docs/specs/ajustes-pruebas-r2.md` §8 · Pantalla: `Creative`, resultado · Dependencias: H-411, H-504
```gherkin
Escenario: Prioridades
  Dado un texto evaluado
  Entonces ve 2 o 3 prioridades con ejemplo sobre otro tema y sin "Group N"

Escenario: Reescribir
  Dado un texto evaluado
  Cuando toca "Rewrite" y lo reenvía
  Entonces ve las bandas de la versión 1 y la 2

Escenario: No toca la evaluación
  Dado el ensayo de la evaluación inicial
  Cuando lo reescribe
  Entonces el resultado y el plan no cambian
```

**H-317 · Writing en Today y estado real del feedback** · M *(docs-v0.8.66, pruebas de Pablo)*
Como estudiante, quiero saber qué me toca escribir y en qué va la corrección, para no esperar sin saber si funciona.
- CU: CU-33, CU-16 · Reglas: — · Spec: `docs/specs/ajustes-pruebas-r2.md` §9 · Pantalla: `Main`, `Creative` · Dependencias: H-503, H-411
```gherkin
Escenario: Tarjeta
  Dado una tarea semanal disponible
  Cuando abre Today
  Entonces ve el siguiente paso de escritura

Escenario: Fallo visible
  Dado una corrección que falla
  Entonces ve que falló y puede reintentar
```

- **Notas H-317/H-503 · encargo tanda 3 (2026-12-29; `encargo-tanda3.md` §14):** Today muestra **una sola** tarjeta `Weekly writing` (título, género si hay, estado) con CTA **Write** → `/app/writing/creative`; si el texto de la semana está entregado (`learner.drafts.submitted_at` vía `getCreativeView`, H-503), estado **Done** y CTA **Open writing** → la misma pantalla. Se retira la tarjeta por pasos de H-317 (planificar → feedback → mejorar) y `weekly_writing` deja de pintarse como tarea guiada con reflexión/Done (se filtra Writing en el load de Today; `getTodayView`/`completeGuidedTask` conservan compatibilidad y el slot `weekly_writing` sigue en el plan, 35 min/G5). El rail «This week» cuenta Writing por su entrega (1 si entregado), sin duplicarlo. `getTodayWritingView` ya no consulta H-502/H-504; Done no depende de la evaluación. Sin tocar `/app/practice`, `/app/read`, enlaces sueltos/Reading now (ui-dev) ni la explicación del plan.

### Tanda de diseño y Listening *(docs-v0.8.71, pruebas de Pablo, ronda 2)*

Se programa sin tests (`CLAUDE.md`, "Qué probar y cuándo"). Maquetas de escritorio: `docs/mockups/TodayColor.dc.html` y `SenseCompare.dc.html`.

**H-318 · Nuevo aspecto y adaptación al portátil** · M · **Hecha**
Como estudiante, quiero una app colorida y legible en mi computador.
- Pantalla: `TodayColor`; se aplica a todas las pantallas del aprendiz · Dependencias: —
```gherkin
Escenario: Portátil
  Dado una pantalla de 1366 px de ancho
  Cuando abre cualquier pantalla del aprendiz
  Entonces el menú lateral oscuro está pegado al borde izquierdo, sin franja blanca
  Y el texto base mide 18 px y ningún panel se corta

Escenario: Color por destreza
  Cuando abre Today
  Entonces cada tarea tiene el color y el nombre de su destreza
  Y la cabecera de la sesión usa el azul principal

Escenario: Móvil
  Dado una pantalla de 390 px
  Entonces el menú y los paneles se apilan sin desplazamiento horizontal
```

- **Notas H-318 (bloque 1, PR #129):** shell learner a ancho completo con sidebar oscura (tokens `--color-sidebar*`, 220 px `--sidebar-learner-width`, sin franja blanca, iconos SVG y marca blanca, activo azul principal, Account abajo) pegada al borde izquierdo en ≥64rem; fondo `--color-surface-alt`; main ≤1100 px (`--learner-main-max`); base 18 px solo en pantallas del aprendiz (auth/tutor/admin 16 px). Today: cabecera azul, filas por destreza con fondo/barra/nombre, Writing con tono propio, rail "This week" con barras por destreza (done/total existente, sin inventar minutos), fecha 16 px / h1 36 px, CTA 56 px. `GuidedTask` con color y nombre de destreza. Corrige Result y Writing, que pintaban `<LearnerSidebar />` dentro de `<main>` en vez de `{#snippet sidebar()}`. `--sidebar-learner`/`--dashboard-max` se conservan como tokens legados; sin hex/rgb sueltos en componentes. Riesgos: sin QA visual/e2e/axe (regla QA); e2e viejos H-233 asumen 224px/fondo blanco/80rem; `/offline-shell` mantiene topbar; Account de tutor/admin hereda 18px/fondo alt por usar variant learner.

**H-319 · Ficha que compara significados** · S · **Hecha**
Como estudiante, quiero ver de un vistazo en qué cambia el significado nuevo de un verbo que ya conozco.
- Pantalla: `SenseCompare` · Dependencias: H-310
```gherkin
Escenario: Segundo significado
  Dado un verbo con un significado ya estudiado
  Cuando ve la ficha del nuevo
  Entonces ve dos tarjetas, "You already know" y "New today", cada una con significado y ejemplo
```

**H-320 · Sin doble clic y estado de los bloques** · S · **Hecha**
- Dependencias: —
```gherkin
Escenario: Doble clic
  Cuando pulsa un botón, incluido el de audio
  Entonces queda deshabilitado al menos 1 segundo y, si envía datos, hasta que llegue la respuesta

Escenario: Estado coherente
  Dado el mismo avance de la evaluación inicial
  Entonces /app y /app/today dicen lo mismo sobre qué bloques faltan
```

- **Notas H-320 (bloque 1):** bloqueo global de clic en cualquier `<button>` (`src/lib/client/click-lock.ts`, instalado en el layout raíz): `aria-disabled` + `[data-click-locked]` (sin puntero ni activación por teclado; no se usa `disabled` nativo para no pisar el estado de los componentes Svelte) durante ≥1 s; si el clic lanza un `fetch` (formularios `use:enhance`/envío de datos, audio o glosa que cargan recurso) se mantiene hasta que la petición termina; los botones de envío esperan a su fetch (con tope de seguridad de 30 s si el envío es nativo/navega). **Bloques coherentes:** `/app/today` ya no devuelve siempre `['block2','block3']`; deriva los pendientes de placement + hub de bloque 2 + speaking igual que `/app` (bloque 2 hecho en `review` o `completedBlocks>=2`; bloque 3 con `completedBlocks>=3`), y el aviso nombra solo los que faltan (`planNotice.text`/`textBlock2`/`textBlock3`). La instancia concreta de `blocksPending` en `getTodayView` de planning sigue siendo la estática de H-204 para otros consumidores; Today la sustituye. Sin migración.

**H-321 · Listening dentro de la app en la tarea guiada** · M
Como estudiante, quiero escuchar y responder en la app, sin buscar un audio fuera.
- Pantalla: tarea guiada de Listening; reutiliza el reproductor de `PlacementListening` · Dependencias: H-313 · **Bloqueada por contenido:** Claude entrega guiones, preguntas y audio; no usar el banco de la evaluación
```gherkin
Escenario: Practicar
  Dado una tarea guiada de Listening
  Cuando la abre
  Entonces puede reproducir y pausar el audio y responder dos preguntas
  Y ve la corrección al responder y la transcripción al terminar
```
- **Notas H-321:** contenido NUEVO en `content/listening-practice/listening-practice.yaml` + `audio/lp1.mp3`/`lp2.mp3` (C-10; **no** es el banco C-02): LP1 → tarea `listen-02` (Part 1), LP2 → tarea `listen-01` (Part 3); `listen-03` no tiene extracto y sigue siendo tarea externa de Today. Ruta `/app/listening/[taskId]` (el `taskId` es `listen-01`/`listen-02`): se entra desde la tarjeta guiada de Listening de Today (se conserva la reflexión H-108 de Today y se añade el enlace a la práctica); el audio local se sirve como data URL del servidor (patrón H-401/H-313) y usa `ReviewPlayer` (Play/Pause, barra, velocidad). Las dos preguntas se ven desde el inicio (como H-401); `?/check` corrige cada una y solo entonces revela la clave/explicación; `?/finish` exige las dos respuestas y devuelve la transcripción; `?/done` registra la tarea guiada (H-108) con la reflexión y vuelve a `/app/today?saved=1`. Sin Attempts de evaluación, sin migración, sin tocar `placement/listening.yaml` ni H-401/H-313. `content:validate` pasa de 89 a 92 archivos (+YAML y 2 audios). No hay persistencia de respuestas entre recargas: solo se guarda el Done/reflexión de H-108.

> **Notas nota-para-dev 2027-01-01 (puntos 42 y 43; CU-61; spec `listening-guiado.md`):** (42) la reflexión final se evalúa con IA contra la transcripción: feedback en inglés (qué está bien apoyado, qué falta/no se sostiene y dónde mirar), reescritura opcional una vez con nueva evaluación (mejorado/pendiente), sin nota/banda, sin reescritura de la respuesta (ADR-016), sin afirmar tono oído, con `llm_transfer` (sin permiso: aviso con enlace a `/consent/llm?returnTo=…`, 0 llamada, Done disponible), fallo conserva respuesta y permite reintentar sin bloquear Done, propósito `listening_reflection` en el ledger, sin persistencia del feedback y sin migración; prompt `listening-reflection-v1`. (43) `listen-03` (Part 2) pasa a tener práctica in-app propia en `content/listening-practice` (LP3, ~3 min, 8 huecos, audio original, fuera del banco de evaluación) con el mismo recorrido H-321 y feedback de reflexión; la tarjeta mantiene «Practise here» + escucha externa opcional. El contenido no se muestra a Pablo en PR/mensajes.

> **Nota nota-para-dev 2027-01-01 (punto 46; H-108/H-204/H-321):** el error de reflexión de `GuidedTask` se muestra **una sola vez**: `TextField` con `error` + `announceError` (`aria-invalid`, `aria-describedby` al error y `role="alert"` en el `<p>` del error); se eliminó el `Alert` duplicado. Aplica a error de cliente (vacío/largo) y a `errorCode` del servidor; foco al campo; resto de formularios con `TextField` sin cambios.

> **Notas encargo tanda 2 · auth/textos (2026-12-29; hallazgos 28, 33 y 34):** (3) `Comprehension` deja de usar `needs_connection` para la falta de `llm_transfer`: el load devuelve **`needs_consent`** y la UI muestra `#comprehension-consent` con enlace **Turn on AI feedback** → `/consent/llm?returnTo=<ruta actual>` (flujo H-306; el aviso de privacidad vigente se exige allí); el mensaje de conexión `#comprehension-connection` se deriva **solo en cliente** de `navigator.onLine`/eventos `online`/`offline`, nunca del estado del load; se conserva el banco y los estados `needs_generation`/`ready`/`failed`; sin LLM ni escrituras al cargar; al volver con consentimiento el load da `needs_generation` y la UI genera. (8) El CTA del resultado de `/app/placement/vocab` es **Continue Block 1** → `/app/placement/stage1` (el servidor/redirect de stage1 decide si ya está hecho); se quita el enlace a cuenta y se conserva **Back to your starting point**. (9b) La intro de `/admin` describe las herramientas reales (reported cards y sentence feedback, calibración, voz; Content según capacidad), sin “later update”. (9c) La tarjeta de Listening con práctica in-app separa **Practise here with one extract** (enlace y nota de transcripción) de la ampliación opcional **Expand outside with three extracts (optional)**, que reutiliza la instrucción C-19 existente; activo y Done; sin tocar `content/guided-tasks`, Reader ni la explicación del plan. Docs de copy en `docs/ux/estados-y-copy.md`; tests se actualizan al final.

### Iteración 6 · Tutor IA y privacidad (R3 · Listo para otros estudiantes)

> ADR-041: no hay tutor humano. Las antiguas H-601 a H-607 se retiraron en v0.8.43 (están en el historial de git).

**H-611 · Revisión semanal del tutor IA** · L
Como estudiante, quiero que cada lunes mi plan se revise solo y se me explique, para no depender de nadie.
- CU: CU-56 · Spec: `docs/specs/tutor-ia.md` §3 y §4 · `consola-tutor.md` §2 y §5 · `notificaciones.md` §4 · Dependencias: H-208, H-404
```gherkin
Escenario: Revisión automática del lunes
  Dado Listening fuera de trayectoria sin ajuste vigente
  Cuando llega el lunes a las 00:30 locales
  Entonces se aplica "Listening +10 for 3 weeks" con su motivo, dentro de las guardas
  Y a las 08:00 recibe "Your weekly review is ready"

Escenario: El LLM no recibe textos
  Cuando se redacta el mensaje
  Entonces la llamada contiene solo cifras agregadas y nombres de destrezas
  Y sin consentimiento llm_transfer sale de plantillas
```

- **Notas H-611 (docs-v0.8.73, task-180; ver `tutor-ia.md` §3/§4, `consola-tutor.md` §2/§5, `plan.md` §5–6):** implementado en `coaching-core.ts` (lógica/composition root tsx-safe), `coaching.ts` (API para la app: H-612), `weekly-review-job.ts` + `coaching-planning.ts` (worker/CLI: adaptador de planning por SQL/fs, sin YAML `?raw`), `modules/coaching/domain/weekly-review.ts` (puro) y cambios de API en `planning`/`notifications`; sin migración (usa `coaching.weekly_reviews` 0026 y `planning.plan_adjustments`). **Semana**: la revisión del lunes 00:30 se guarda con `week_start` = lunes de la semana revisada (la que terminó el domingo); `valid_from` del ajuste = lunes actual, `valid_to` = +20 días (3 semanas inclusivas). Idempotente por `(learner, week_start)`: no pisa `done`/`skipped`/`initial_assessment`; la `initial_assessment` de H-404 de la misma semana ocupa esa revisión (se salta) y la anterior `ready` semanal pasa a `skipped` (RN-83), sin tocar su ajuste. **Disparo**: `pnpm worker -- --weekly-reviews --once [--now ISO]` (tick manual/QA) o el worker en primer plano (cola pg-boss `coaching.weekly-reviews`, cron cada 15 min): lunes local desde 00:30 genera y desde 08:00 manda N-L11 (mismo día; sin catch-up otro día; sin worker no hay revisión). **Decisiones** (`proposeWeeklyDecision`, reglas 1–5 de consola §5): regla 2 solo aplica `weight` (+10 o máximo permitido por `validatePlanAdjustment`/`proposeWeightAdjustment` de planning), con `author_kind='ai_tutor'`, motivo y vigencia; planning inserta/reemplaza el ajuste activo, aplica G1 (peso 10–60 % y reescalado ≥10 %) y recalcula snapshots de la semana actual y siguiente (versión+1, sin sobrescribir). **Mensaje**: `weekly-review-v1` solo con `llm_transfer` + LLM real; datos agregados (cifras, destrezas, `has_student_note`, nunca nota/textos/ítems); 2 intentos; sin consentimiento, `AI_MODE=fake` o fallo/validación → `weekly-review.yaml`; `message_source` = `llm`/`template`. **N-L11**: aviso `N-L11` en `notifications` (app + push si activado/VAPID/suscripción y no silencio; email si `weekly_review_email` y SMTP `EMAIL_SERVER_*`), dedupe `N-L11:<user>:<week_start>`, enlace `/app/weekly-review` (ruta que implementa H-612), sin contenido de aprendizaje (RN-85). **H-612**: lee `getLatestWeeklyReviewView(learnerId)`/`getWeeklyReviewView(learnerId, weekStart)` (resumen, decisión/motivo, `adjustment` con delta/vigencia, `signals`, estado, nota actual). **H-701**: usa `getPlanning().validatePlanAdjustment`, `proposeWeightAdjustment`, `applyPlanAdjustment` y `listPlanAdjustments` (hoy solo `weight`; focus/pace/task/pin/core/pause quedan para H-701). **Límites/datos ausentes (no inventados):** no existen `planning.trajectories`/`TrajectoryStatusChanged` (CU-48/H-704) ni `mastery_snapshots`/`analytics.mastery_current`; la trayectoria se calcula con `assessment.estimates` + `exam_date` (fórmula puntuacion §5.1) y se guarda en `signals.trajectory`; `off_track` exige dos revisiones semanales seguidas < −3 (la primera revisión no ajusta por trayectoria) y no se emite la señal de Progreso/N-L7; `best_mastery_gain`/`best_subskill` = null y `best_skill`/`trend` salen de estimaciones/brecha. No hay outbox/`PlanAdjustmentApplied` (el efecto es el snapshot nuevo) ni se materializa la tarea de `assign` (regla 1 la resuelve H-613; regla 3 usa el género del plan; H-701 asignará tareas); N-L11 usa constantes del dominio de notifications (no hay YAML de aviso N-L11; `weekly-review.yaml` es el mensaje) y no se añadió límite global de 2 push/día (solo N-L11). Sin tests escritos/ejecutados por la regla QA vigente; `pnpm check` es la validación.

**H-612 · Revisión semanal del estudiante** · M
Como estudiante, quiero ver qué cambió y por qué, y dejar una nota, para entender mi semana.
- CU: CU-56, CU-60 · Spec: `docs/specs/tutor-ia.md` §3 y §4 · Pantalla: `WeeklyReview` · Dependencias: H-611
```gherkin
Escenario: El ajuste se aplica y se explica
  Dado un ajuste esta semana
  Cuando abre su revisión
  Entonces ve el cambio y el motivo, sin opción de rechazarlo
  Y puede elegir una meta y escribir una nota de hasta 280 caracteres

Escenario: Semana sin abrir
  Entonces la revisión queda "skipped" y el ajuste se aplica igual
```
- **Notas H-612 (task-186; ver `tutor-ia.md` §3–§4):** ruta **`/app/weekly-review`** (`WeeklyReview`; sidebar con Progress activa, shell H-318). El load abre la última revisión del alumno (`openLatestWeeklyReview`: marca `opened_at` si está `ready`/`done`; incluye la `initial_assessment` de H-404 si es la última). **Sin opción de rechazar** el ajuste: se muestra el cambio ya aplicado, su motivo y vigencia (si no hay cambio, la decisión/motivo); la discrepancia va en la nota. **Your turn**: una meta de texto libre —el mockup no define lista de opciones, usa un input con placeholder; máximo de implementación 120 caracteres— y una nota opcional de **≤280** con contador; `?/respond` con `intent=save` (guarda sin cerrar) o `done` (guarda y pasa `ready`→`done`; idempotente: si ya estaba `done`, actualiza meta/nota y conserva `completed_at`). Guarda de última revisión: un formulario de una semana anterior no pisa la actual (`review_stale` 409); `skipped` es solo lectura. **`skipped` lo marca H-611** al generar la siguiente semana (RN-83); no se añade acción manual de skip ni se inventan reglas; la pantalla lo refleja con estado honesto. Sin migración de datos; la migración aditiva **`0038`** añade `coaching.weekly_reviews.student_goal` (probada en `c1_test`: 36→37; `c1` intacta: 34). Sin tests/e2e (regla QA); `pnpm check` verde.

**H-613 · Impugnar y panel IA** · M
Como estudiante, quiero discutir una banda con una cita de mi texto, para confiar en la evaluación.
- CU: CU-18, CU-25a · RN-74 · Spec: `docs/specs/tutor-ia.md` §5 · `reparto-papeles.md` §4 · `evaluacion.md` §8/§8.1 (docs-v0.8.60) · Dependencias: H-411 · Pantalla: `Feedback` (`/app/result/[evaluationId]`)
```gherkin
Escenario: Reevaluación
  Cuando impugna un criterio citando una frase
  Entonces se reevalúa con challenge-v1 y, si la banda sube, se reemplaza

Escenario: Panel IA
  Dado que la reevaluación mantuvo la banda
  Cuando la pasa al panel
  Entonces se hacen 3 corridas con anclas y la mediana es la banda final
```
- **Notas H-613 (docs-v0.8.60, task-145; ver `evaluacion.md` §8.1):** **solo Writing/H-411** (`/app/result/[evaluationId]`; Speaking fuera); `I disagree` por criterio **tras autoevaluación**; cita literal 3–200 (subcadena exacta del texto, offsets), `requestedBand` > actual y ≤5, `reason` opcional ≤240; **una abierta por evaluación** (RN-74) y **una por criterio/evaluación**; sin ventana temporal; `?/challenge` → `queued`, `?/escalate` solo tras `kept`, `?/retry-challenge` para pending/not_authorized/panel pending; **worker `--challenges --once`** (no LLM síncrono); `challenge-v1` rerun 1 corrida → `changed` si sube, `kept` si no (no baja); panel 3 corridas independientes con anclas de banda dada/pedida, **mediana** → `panel_changed`/`panel_kept`; `panel_candidate` = 3 bandas coinciden; **candidatos/drift fuera** (no set de calibración, no recalibrar); `purpose='challenge_eval'`; **migración `0027`** `assessment.challenges` + `evaluations` (`version`, `parent_evaluation_id`, `superseded_by`, `changed_criterion`, `changed_at`; unique parcial raíz por attempt); cambio = **nueva versión** de evaluation, original conservada, punta mostrada, `rerun_evaluation_id`/`final_evaluation_id`, `changed` en la anterior, `low_confidence`/σ de calibración, `score_observations` reemplazada si existe (sin recalcular estimaciones/plan); outbox `ChallengeOpened`/`ChallengeEscalated`/`ChallengeCompleted` sin texto; sin push/admin/notificaciones; **content**: valida `challenge-v1.md` (+1 → `content:validate` **81**) y expone `validateChallengeOutput`/`renderChallengePrompt`/`challengeAnchors` + tests; sin cambios de prompt/rúbrica/anclas/`writing-eval-v1`/external; IDs/copys/errores/A-B/404 en §8.1; H-411/H-410 A/H-402/H-108/H-233/H-207/signin intactos; c1/runs reales intactos. Sin ítems/claves/PII.

**H-614 · Aprendibilidad automática** · S
Como estudiante, quiero que lo que me cuesta se programe distinto, para repasarlo más.
- Spec: `docs/specs/tutor-ia.md` §6 · `reparto-papeles.md` §6 · `srs.md` §4.2 · Pantalla: `CuratorLearnability` en `/admin/content` · Dependencias: H-201
```gherkin
Escenario: La regla asigna
  Dado una acepción con 20 intentos productivos o más, primer acierto < 45 % y más de 4 repasos hasta With cue
  Entonces queda "idiomatic" con autor system, fecha y motivo

Escenario: El admin la cambia
  Cuando el admin elige otra etiqueta con un motivo
  Entonces solo afecta a las siembras futuras
```

- **Notas H-614 (task-181; ver `tutor-ia.md` §6, `reparto-papeles.md` §6, `srs.md` §4.2 y `docs/runbooks/learnability.md`):** regla sobre evidencia agregada de `learner.review_logs` productivos (20+ intentos; primer acierto `good`/`easy`; repasos productivos hasta el primer `produced_cued`, media solo de ítems que llegan): <45 % y >4 → `idiomatic`; >70 % → `directional`; umbrales exactos no asignan; `aspectual` solo curador. Asigna **`system`** (fecha/motivo) y no pisa etiquetas `admin`; idempotente. **Migración aditiva `0035_h614_learnability`**: `content.lexical_senses.learnability_author_kind` (`system`/`admin`) + check de autor que permite `system` con `set_by NULL` (etiquetas existentes → `admin`). Cron/CLI documentado **`pnpm learnability:recalc`** (+ botón "Apply rule now" en `/admin/content`); sin worker/outbox nuevo. Admin **`/admin/content`** (CuratorLearnability; guard `curator`, route-access `admin.content.manage`): evidencia agregada sin PII, etiqueta vigente con autor/fecha/motivo, cambio con motivo obligatorio (autor `admin`) y media de banda. **Solo afecta a siembras futuras**: no reescribe `learner.learner_items`; al crear tarjeta inicial se aplica la dificultad FSRS (directional 0, aspectual +0,5, idiomatic +1,0; tope 10) mediante lectura de content en `getLearner()` (fail-open; sin efecto en `createLearnerFor` de tests/scripts) en first encounter (incluido sync/offline), promoción pending, placement, reconocimiento y productiva nueva; tarjetas existentes intactas. No se tocan prompts, C-08/YAML, C-07, rúbricas ni anclas; sin tests nuevos (QA vigente); `pnpm check` y migración probada en `c1_test`.

**H-608 · Exportar y borrar mis datos** · M
**Estado:** Hecha en la rama `feat/h608-export-delete` (pendiente de integración/CI; hito R3).
Como estudiante, quiero descargar todos mis datos y poder borrar mi cuenta, para tener control sobre ellos.
- CU: CU-24, CU-24a · Spec: `docs/specs/privacidad.md` (v0.8.28) · Pantalla: `MyData` · Dependencias: H-005
```gherkin
Escenario: Exportar
  Cuando pide la exportación
  Entonces recibe un archivo con su perfil, repertorio, intentos, borradores y evaluaciones

Escenario: Borrar
  Cuando confirma el borrado
  Entonces sus datos personales y su texto del libro desaparecen de la base
  Y la auditoría conserva solo identificadores anónimos

Escenario: Periodo de gracia (RN-80)
  Dado que pidió el borrado hace 7 días
  Cuando entra y elige "Cancel deletion"
  Entonces la cuenta vuelve con todos sus datos

Escenario: Restaurar una copia (RN-81)
  Dado un estudiante borrado ayer
  Cuando se restaura la copia de hace 5 días
  Entonces el borrado se vuelve a aplicar antes de abrir la app

Escenario: Cuenta inactiva (privacidad.md §7, v0.8.43)
  Dado una cuenta sin entrar durante 3 meses
  Cuando corre el trabajo diario
  Entonces se borra sin aviso ni periodo de gracia, como dice el aviso de privacidad
```

- **Notas H-608 (rama `feat/h608-export-delete`):**
  - **Gracia = 7 días** (RN-80 y `privacidad.md` §5.1/§11; se corrige el "3 días" que quedaba en este escenario y en §11). La cuenta se desactiva sin sesiones; solo puede volver a entrar con enlace mágico para ver MyData, cancelar o descargar una exportación ya lista. La re-autenticación para borrar es escribir `DELETE` + enlace mágico (spec §5.1); la cancelación es el botón `Cancel deletion`.
  - **Exportación CU-24:** ZIP real (README + JSON por módulo/dominio + `audio/` con las grabaciones que existan) generado por el worker (`privacy.data-export`, cada 5 min, <1 h), guardado privado en `identity.data_requests.payload`; descarga solo con sesión y dueño; caduca 24 h; máximo 1/día local; aviso/estado en MyData. Incluye H-501 (`comprehension_sets`/`comprehension_answers`).
  - **Borrado CU-24a:** cada módulo borra sus tablas con su helper (`modules/*/infrastructure/privacy.ts`; H-501 en `comprehension-privacy.ts`); el orquestador `src/lib/server/privacy.ts` no consulta tablas de otros módulos. Se conservan `identity.consents` (sin FK, `user_id` pseudónimo) y `public.audit_log`; `ai.usage_ledger.learner_id` pasa a null conservando totales; se borran invitaciones, tokens y solicitudes; `identity.erasure_log` marca el borrado.
  - **Inactividad (§7):** learner sin `identity.sign_in` en 3 meses (fallback `created_at`) se reclama sin aviso ni gracia en el trabajo diario (`privacy.retention`, 04:00 UTC) o con `pnpm privacy:scan -- --once`; nunca admins/tutores. Si un módulo falla, la solicitud queda `failed` y se reintenta.
  - **Restauración (RN-81):** `scripts/restore/reapply-erasure.sql` borra todas las tablas de estudiante (incluidas H-501, content, speech, challenges, drafts, upgrades, coaching, sync, notifications), anonimiza el ledger y falla cerrado si queda cualquier `user_id`/`learner_id`/`recipient_id`/`accepted_user_id` no exento.
  - Migración `0036_h608_privacy` (tras `0035_h614_learnability`; `when=1798460000000` > 1798450000000). `pnpm check` y `pnpm db:migrate` en `c1_test`; sin tests/e2e (decisión de Pablo).

> **Fin de R3.** Puede entrar el primer estudiante externo. Antes de abrir a terceros: revisión legal de la ley de protección de datos aplicable (propuesta §9D.7).

---

### Iteración 7 · Ajustes, práctica de examen y mapa (R4 · MVP completo)

**H-701 · Ajustes del tutor IA y tareas con guardas** · L · **Hecha**
Como estudiante, quiero que el tutor IA cambie pesos, ritmo o tareas con motivo y vigencia, para cerrar una brecha sin rehacer el plan.
- CU: CU-51, CU-51a, CU-51c · ADR-021, ADR-041 · Spec: `docs/specs/plan.md` §5–6 y `consola-tutor.md` §4 (tareas) · Dependencias: H-611
```gherkin
Escenario: Ajuste válido de peso
  Dado Listening 4 puntos por debajo de su trayectoria
  Cuando el tutor IA sube Listening de 20 % a 30 % durante 3 semanas con un motivo
  Entonces se crea un PlanAdjustment con fecha de fin y el estudiante ve el motivo

Escenario: Ajuste que viola una guarda
  Dado que Speaking está en 12 %
  Cuando un ajuste intenta bajarlo a 5 %
  Entonces se rechaza en el servidor y queda en 10 %

Escenario: La tarea ocupa un slot
  Dado 2 slots de Writing esta semana
  Cuando se asigna una tarea de 25 minutos
  Entonces uno de los slots es la tarea y el tiempo total no cambia

Escenario: Tarea sin ExamTarget (G3)
  Cuando se asigna una tarea sin parte ni subdestreza
  Entonces se rechaza
```

> **Notas H-701 (docs-v0.8.74, task-187; ver `plan.md` §5–6, `consola-tutor.md` §4 y `docs/trazabilidad.md` · H-701):** planning amplía `validatePlanAdjustment`/`applyPlanAdjustment` (weight de H-611 + **focus**, **task** y **pause**; `pace/pin/core/exam_date` se rechazan con `adjustment_unsupported` porque plan-v1 todavía no tiene su semántica), `proposeWeightAdjustment` (G1 también propone el valor permitido al bajar; el flujo +10 de H-611 no cambia), `listPlanAdjustments`, `getActivePlanAdjustments` y `expirePlanAdjustments`; la capa de dominio añade `PlanSlot.task`, tarea que ocupa un slot existente (Writing: el semanal por defecto; conserva nº de slots y `assignableMinutes`), `applyPauseAdjustments` (G8), G4 con recorte a 15 y `G8` solo si hay pausa. **Vigencias:** weight/pause fin ≤8 semanas (pause ≤2 por G8), task con entrega, focus hasta revisión; un ajuste por tipo/destreza reemplaza (`superseded_by`), estado `expired` al vencer. **Estudiante:** `TodayView.adjustments` (motivo y vigencia) y la tarea en `Today` con motivo/entrega; H-612 sigue mostrando el ajuste. **Vencimiento:** `expirePlanAdjustments` y el tick del worker (`runWeeklyReviewTick`) lo ejecuta tras la revisión semanal; recalcula la semana siguiente al fin del ajuste (RN-32). Sin migración: `planning.plan_adjustments` (0005/0026) ya soporta los 8 tipos y las vigencias; **0039 no se usa**. Límites/decisión de datos en trazabilidad (G2/G6 no aplican en plan-v1; pace/pin/core/exam_date sin efecto; sin tabla `Task`/H-702, la tarea vive en `plan_adjustment.params.task` + slot; `inputs.adjustments` no cambia de forma; recálculo semanal, no por días).

**H-702 · Practicar UoE Parts 1–4** · L
Como estudiante, quiero hacer una tarea completa de una parte del examen con su formato real y su estrategia, para familiarizarme con el examen.
- CU: CU-37, CU-37a, CU-41 · Spec: `docs/specs/practica-examen.md` §2–3 · Pantalla: `Practice` · `ExamTarget`: UoE 1–4 · Dependencias: C-05, C-06
```gherkin
Escenario: Solo ítems validados (RN-21)
  Cuando se arma una tarea de UoE Part 3
  Entonces todos sus huecos tienen estado "validado" en el banco

Escenario: Puntuación como en el examen (RN-22)
  Cuando termina una tarea de UoE Part 4
  Entonces cada pregunta vale hasta 2 puntos

Escenario: Ortografía (v0.8.31, RN-92)
  Dado la respuesta esperada "unbelievable" en UoE Part 3
  Cuando escribe "unbeleivable"
  Entonces la respuesta es incorrecta

Escenario: Tarea no vista
  Dado 2 tareas de UoE Part 3 y una hecha hace 10 días
  Cuando pide practicar Part 3
  Entonces recibe la que no ha visto
```
- **Notas H-702 (implementación, task-183):** **Partes 2–4** en `/app/practice/uoe` (índice) y `/app/practice/uoe/[part]?mode=timed|untimed` (`Creative` no; H-204 `/app/practice` intacto; entrada desde Today y el índice). **Part 1 no se implementa ni se ofrece**: C-05 solo trae Parts 2–4 (`content/bank/uoe/README.md`); el índice muestra la nota de que llegará con Reading; `/app/practice/uoe/1` → 404. Loader runtime en `modules/exam-practice/infrastructure/content-loader.ts` (C-05/C-06 + `exam-parts.yaml`): solo tareas con archivo y **todos** los ítems `validated` (RN-21); sin tocar YAML; `content:validate` no sube. Selección: no vista en 60 días → más ítems de la subdestreza más débil (aproximada con acierto histórico por subdestreza de intentos UoE de la parte; `mastery-v1`/H-703 no está) → si todas vistas, la más antigua con `countsForEstimate=false`; empate por orden del banco. Corrección RN-22: normaliza mayúsculas/espacios/apóstrofos tipográficos; Parts 2/3 una palabra con ortografía exacta (RN-92); Part 4 0–2 por mitades, 3–6 palabras (contracciones = 2), palabra clave sin cambiar; `score` global 0–1 + `rawScore/maxRawScore`; feedback por pregunta solo tras enviar (respuesta aceptada, explicación, subdestreza). Attempt `uoe_practice` (`RUE2/3/4`, subskills del ítem, sin LearnerItem/FSRS/ReviewLog, append-only; `activityTypes` en H-201); **sin migración** (no 0040). Estrategia C-06 mostrada la primera vez (localStorage) y a pedido; temporizador cliente con aviso al límite sin cortar ni autoenviar. **Límite de estimación:** H-704/H-107 no están en esta rama; el intento guarda `timed` y `countsForEstimate` y la UI dice que la estimación no se actualiza aquí; no se inventa conexión. Sin tests (regla QA vigente); `pnpm check` verde; sin LLM; sin claves/ítems en logs/HTML previo. **Riesgo/limitación:** `mastery-v1` se aproxima por acierto histórico; la conexión con H-704/H-107 queda documentada para esa historia.
- **Notas 59 (H-702, entrega 6):** UoE **Part 1** añadida: `content/bank/uoe/part1.yaml` (4 tareas originales × 8 huecos × 4 opciones, RUE1.*, explicación por ítem) y `part1.yaml`/loader/servicio/UI/ruta/índice/Practice ampliados a Parts **1–4** (opciones A–D sin claves antes; 0–8; Attempt `uoe_practice` con `examPart='RUE1'` y `uoePractice.part=1`, sin FSRS/estimación/ReviewLog; Partes 2–4 intactas). Part 1 no llama `proposeUoeErrors` (48 sigue 2–4); el panel de propuestas se filtra por `sourceRef.part`. `content:validate` valida `part1.yaml` (+1 → 99); Parts 2–4 siguen fuera del validador (legado). **Validación de Part 1:** pipeline real `item-review-v1` ejecutado por auth-dev (independiente) con `deepseek-flash`/fecha 2027-01-02; 4.ª pasada completa **32/32 ok** y solve=clave 32/32 → `validated_by: ai:item-review-v1`, `validated_at: 2027-01-02`; 4 ítems corregidos en 3 rondas previas (sin detalle de ítems/claves) y 2 fallos transitorios de JSON del script reintentados. Handoff a **47/60**: incluir `multiple_choice_cloze`/RUE1 (8×4, answer 0–3) en ejercicios nuevos; banco +1 archivo/+4 tareas. Sin migración; no se tocan 47/48/61/Writing/Reading.

**H-703 · Mapa de conocimiento** · L · **Hecha**
Como estudiante, quiero ver el dominio por subdestreza de cada parte con su evidencia a un toque, para saber qué practicar.
- CU: CU-57, CU-57a · ADR-024 · Spec: `docs/specs/practica-examen.md` §4 y `puntuacion.md` §6 · Pantalla: `MyMap` *(ADR-041; antes `TutorMap`)* · Dependencias: H-201, C-03
```gherkin
Escenario: Celda con poca evidencia (RN-40)
  Dado 3 intentos en "UoE 3 · prefijos negativos"
  Cuando abre el mapa
  Entonces la celda dice "Not enough evidence" y no muestra un nivel

Escenario: Accesible (RN-41)
  Cuando se muestra el mapa
  Entonces cada nivel tiene etiqueta de texto además del color

Escenario: Evidencia sin el pasaje privado (v0.8.31, ADR-010)
  Dado un intento de inferencia sobre el pasaje del libro del estudiante
  Cuando abre la evidencia de la celda
  Entonces ve la pregunta y la respuesta, pero no el pasaje
```

> **Hecha.** El mapa se calcula **bajo demanda** en `src/lib/server/knowledge-map.ts` (sin migración, sin worker y sin `analytics.mastery_current`/`mastery_snapshots`; límite anotado en `docs/trazabilidad.md`): `mastery-v1` con los últimos 20 intentos por subdestreza, prior neutro y vida media 45 días; tendencia `p` hoy vs hace 14 días; evidencia de `learner.attempts` y de las bandas vigentes de H-411/H-403 (`banda/5`), con la pregunta y la respuesta de H-501 pero nunca el pasaje. C-03 se lee de `content/subskills/subskills.yaml`; UI `MyMap` en `/app/progress#knowledge-map`.

**H-704 · Progreso y trayectoria** · M
Como estudiante, quiero ver mi estimación por destreza con su rango frente a la meta y una alerta si me salgo de la trayectoria, para saber si voy a tiempo.
- CU: CU-20, CU-48 · Pantalla: `Progress` · Dependencias: H-404, H-702
```gherkin
Escenario: Fuera de trayectoria
  Dado que Listening lleva 2 semanas más de 3 puntos por debajo de lo esperado
  Cuando abre "Progress"
  Entonces ve "Off trajectory" con la destreza y el foco sugerido
  Y la señal entra a su revisión semanal

Escenario: Aviso de no oficial
  Cuando ve cualquier estimación
  Entonces se muestra con su intervalo y el texto "not an official score"
```
- **Notas H-704 (implementación, task-188):** `/app/progress` añade `#progress-trajectory` (por destreza: estimación actual con intervalo 80 %, barra visual 142–210 con banda/estimación/esperada/meta, meta 193, trayectoria esperada hasta la fecha del examen, `Expected today`/brecha, `Provisional` y `"Estimate, not an official score"` en cada tarjeta (la nota de grado usa `not an official Cambridge score`); `#progress-grade` con grado previsto por media global y `Goal 193`; meta fija 193, no hay meta por estudiante en la rama). **Alerta Off trajectory:** `#progress-off-track` con destreza y foco sugerido; se lee de la **última revisión semanal de H-611** (`signals.trajectory`/`offTrack`), no se recalcula una revisión extra; mismo umbral `brecha < −3` en dos revisiones seguidas, media (no límite) y `provisional` no alerta (`src/lib/shared/trajectory.ts`, usado por H-611 y H-704). Sin revisión semanal con trayectoria no hay alerta (nota `Off trajectory is checked in your weekly review.`); no N-L7 (H-611 no lo emite). Foco sugerido = subdestreza con menor `p` con evidencia del mapa H-703 para esa destreza; si no hay, `Suggested focus: build evidence in this skill`. **H-702:** los intentos `uoe_practice` timed/countsForEstimate **no se conectan** a `assessment` en esta rama (no hay flujo de observaciones de parte/worker; no se afirma que muevan la estimación; nota visible). **Sin migración** (no 0040): solo lectura de `assessment.estimates`, `learner.profiles`, `coaching.weekly_reviews` + mapa H-703, en paralelo (sin N+1). H-233/H-703/H-318 intactos. Sin tests/e2e (regla QA); check y límites en trazabilidad. **Tanda 3 (punto 16):** Progress muestra **una sola fila por destreza** (`#progress-estimates li.skill-row`) con nombre/color, estimación entera, intervalo 80 %, meta 193, barra (banda/estimación/esperada/meta), `Expected today`/brecha, `Provisional`, y `Off trajectory` + foco en la propia fila; meta y grado previsto (`#progress-grade`) una vez arriba; se retiran las dos tandas de tarjetas duplicadas (H-233/H-704); mapa H-703 y repertorio H-206 debajo (una vez, en 2 columnas ≥64rem); redondeo solo de presentación (enteros; datos guardados intactos); se conservan `data-readonly`, `#progress-off-track-{skill}`, la nota de práctica de partes y `Estimate, not an official score.`.

> **Fin de R4: MVP completo.** Métricas a 30 días (propuesta §1): retención productiva, adherencia ≥ 5 días por semana y primeras estimaciones de UoE, Reading y Writing.


### Iteración 8 · Listening y Speaking (R5, iteraciones 8 a 10) *(docs-v0.8.74)*

Orden de construcción. Sin tests (`CLAUDE.md`). Voz con los puertos de H-412 (`docs/specs/voz.md`): consentimiento de voz (H-403), presupuesto y, si no hay voz, aviso sin inventar resultados. **Supuesto:** las conversaciones son **por turnos grabados** (pulsar para hablar), no voz en tiempo real: cuesta menos y se construye antes.

**H-801 · Listening auténtico con preguntas de actitud** · L · **Hecha** *(con datos de prueba; C-12 en PR #130)*
Como estudiante, quiero escuchar entrevistas y monólogos con preguntas de actitud, opinión y propósito, para preparar Listening Parts 1, 3 y 4.
- CU: CU-43 · Pantalla: `Practice` (reproductor de H-321) · `ExamTarget`: Listening 1, 3, 4 · Dependencias: H-321, C-12
```gherkin
Escenario: Escuchar y responder
  Dado un audio que no ha hecho
  Cuando lo abre
  Entonces lee las preguntas antes, puede pausar y escuchar dos veces
  Y al entregar ve la corrección, la explicación y la transcripción

Escenario: Guardar palabras
  Dado la transcripción visible
  Cuando selecciona una palabra
  Entonces puede capturarla igual que en el lector
```
- **Notas H-801 (implementación, docs-v0.8.74; C-12 sigue en el PR #130):**
  - **Ruta y entrada.** `/app/practice/listening` (índice) y `/app/practice/listening/[extractId]`; entrada desde Today (`#today-listening-bank-link`). No toca `/app/listening/[taskId]` (H-321), `/app/practice` (H-204) ni `/app/practice/uoe` (H-702). El índice ordena por contenido, marca `done` si hay algún Attempt `listening_practice` del extracto y propone `nextId` = primer extracto no hecho; se puede repetir cualquiera.
  - **Contenido y loader.** `listening-bank-content.ts` valida C-12 (grupo opcional de `content:validate`; si el archivo falta no da error). Por defecto lee `content/listening-bank/` cuando existe; para dev/QA acepta `R5_CONTENT_DIR` (content root o carpeta `listening-bank`). El PR #130 **no se ha mergeado ni copiado**: el fixture versionado mínimo está en `tests/fixtures/r5/listening-bank/` (2 extractos sintéticos + 2 WAV; `status: draft`) y se carga con `R5_CONTENT_DIR=tests/fixtures/r5`. En `validated` exige 12 extractos y los ítems/tareas `validated`; el fixture parcial en `draft` no.
  - **Dos formas.** Parts 1/3: `items` con `prompt/options(4)/answer/explanation/subskill/difficulty`. Part 4: `tasks` con `options(8)` + `answers` array de 5 (un hablante por slot); **no hay `explanation` ni `difficulty`** y no se inventan: la UI muestra solo corrección y la respuesta correcta; la explicación sale cuando el ítem la trae (P1/P3). La Gherkin de “explicación” se cumple donde el contenido la aporta; límite anotado.
  - **Reproducciones.** El `ReviewPlayer` de H-321/H-401 admite `maxPlays` opcional: H-801 pasa `plays` de C-12 (2). Pausar/reanudar no consume; `Start again`/empezar de nuevo sí. El contador es **cliente y por carga de página**: recargar reinicia el límite; no hay enforcement en servidor ni estado de sesión (decisión H-801; no se inventa tabla). H-321 y la review de H-401 no pasan `maxPlays` y mantienen su comportamiento.
  - **Entrega e intento.** `?/finish` exige todas las respuestas, corrige en servidor con las respuestas que nunca salen en el load, registra un `Attempt` `listening_practice` (`examPart` `L1`/`L3`/`L4`, `subskill_codes` de los ítems/tareas, `response.answers`, `result.listeningPractice`, `countsForEstimate:false`, sin LearnerItem/FSRS/ReviewLog; idempotente por `attemptId` UUID del cliente) y devuelve corrección + explicación (si existe) + transcripción + palabras guardadas + `nextId`. **No se conecta a H-704/estimación**: no se afirma que mueva la estimación. Sin migración (tabla `learner.attempts` ya existente).
  - **Captura de palabras.** Solo tras entregar; reutiliza la misma pieza que H-314/H-303 extraída a `src/lib/server/transcript-capture.ts` (placement y H-801 comparten captura/triage; placement conserva su guard de review). El servidor comprueba que existe el Attempt antes de guardar; `origin='listening'`, dedupe por (selección, frase), triage sugerido y `ReaderCaptureTriage` para cambiar triage. La lista de palabras guardadas se filtra a las frases del extracto actual.
  - **Límites y verificación.** Sin tests/e2e (regla QA vigente): solo `pnpm check`; no se probó en navegador 390/1366 ni el audio en runtime. El fixture no pasa por `content:validate --content-dir` (ese CLI exige el content root completo); su validador es el mismo y se ejecuta al cargar con `R5_CONTENT_DIR`. Al mergear #130, `content:validate` suma YAML + 12 audios y el loader usa `content/listening-bank` sin cambios.

**H-802 · Dictogloss** · M
Como estudiante, quiero reconstruir un texto que escuché, para descubrir qué no sé producir todavía.
- CU: CU-12 · Reglas: RN-06, RN-07, RN-105 · Spec: `dictogloss.md` · `r5-contenido.md` §1 · `ExamTarget`: Listening 2 · Dependencias: H-801, C-13
```gherkin
Escenario: Reconstruir y comparar
  Dado un texto de 60 a 120 palabras con targets del catálogo y al menos 0 coincidencias con mi repertorio
  Cuando lo escucha, toma notas y escribe su versión
  Entonces el sistema elige el texto con más coincidencias y marca New los targets que faltan
  Y ve qué targets usé (detección determinista por lema), cuáles parafraseé y cuáles faltaron
  Y solo los targets de mi repertorio quedan reprogramados
  Y los targets New entran al repaso solo si los confirmo

Escenario: Límite de escuchas (RN-07)
  Cuando ya escuchó tres veces
  Entonces no puede volver a reproducir

Escenario: Sin permiso de IA
  Dado que no hay llm_transfer
  Entonces puedo escuchar y escribir, pero no se envía mi reconstrucción a la IA
  Y no se afirma paráfrasis ni se reprograma por IA
```
- **Nota de implementación H-802 (docs-v0.8.79, punto 60):** spec `dictogloss.md`. El mínimo de 3 ítems del repertorio **ya no aplica**: se elige el texto con más coincidencias y los que falten son `New`; solo se reprograman los del repertorio. Los `New` entran con **confirmación propia de H-802** (`POST /app/practice/dictogloss/[textId]?/confirm-new`, `?/decline-new`, idempotente, `dictogloss_attempt_targets.new_status`; crea/reutiliza `LearnerItem` de acepción PHaVE o marco C-07 con `origin='dictogloss'`, dos pistas FSRS y tope RN-01; **no** usa H-48/`error_reviews`/`confirmErrorReview`). Prompt `dictogloss-v1`; detección determinista por lema primero, IA solo para distinguir paráfrasis; 3 escuchas; tarjeta en Practice; sin nota/estimación; C-13 con targets del catálogo y audio regenerado (`r5-contenido.md`).

**H-803 · Compañero IA: Speaking Part 3** · L
Como estudiante, quiero discutir con un compañero una pregunta con varias opciones y decidir juntos, como en el examen.
- CU: CU-34, CU-37 · Reglas: RN-106 · Spec: `companero-ia.md` · `voz.md` · `r5-contenido.md` (C-14) · `ExamTarget`: Speaking 3 · Dependencias: H-403, H-412, C-14
```gherkin
Escenario: Conversación por turnos
  Dado una tarea de Part 3 y consentimiento de voz y de IA
  Cuando grabo un turno
  Entonces veo la transcripción y el compañero responde con voz y texto a lo que dije
  Y la conversación sigue con 2 minutos de discusión y 1 de decisión
  Y la conversación y los turnos quedan guardados para H-804

Escenario: No habla por él (ADR-016)
  Entonces el compañero nunca me dicta qué decir ni completa mis frases
  Y sus respuestas tienen 300 caracteres o menos

Escenario: Sin voz o sin IA
  Dado que falta voice_recording o llm_transfer
  Entonces veo el motivo y no empiezo la conversación

Escenario: Presupuesto de voz agotado
  Dado el presupuesto de voz agotado antes de empezar
  Entonces veo el motivo y no se graba ni se registra puntuación
  Y si se agota a mitad, la conversación se cierra, se conservan los turnos y no se puntúa
```
- **Nota de implementación H-803 (docs-v0.8.79, punto 60):** spec `companero-ia.md`. Exige `voice_recording` + `llm_transfer`; sin presupuesto/voz no empieza; si se agota a mitad se cierra, se conservan los turnos y no se puntúa; respuestas ≤300 caracteres con caché TTS privada; transcripción síncrona por turno con estado y reintento; conversación/turnos persistentes solo del dueño (H-608); prompt `companion-ia-v1` en `content/prompts/`; C-14; sin nota/estimación. La evaluación y Part 4 están en H-804.

**H-804 · Speaking Part 4 y evaluación de la conversación** · M
Como estudiante, quiero que al terminar me evalúen los criterios del examen, para saber qué mejorar al hablar.
- CU: CU-34, CU-37 · Reglas: RN-107 · Spec: `evaluacion-oral.md` · `evaluacion.md` §2.2 · `tutor-ia.md` §5 · `puntuacion.md` §2.3 · `ExamTarget`: Speaking 3, 4 · Dependencias: H-803
```gherkin
Escenario: Evaluación
  Dado una Part 3 y una Part 4 terminadas
  Entonces ve gramática y léxico, discurso, pronunciación, interacción y logro global
  Y cada criterio trae un ejemplo de sus propias palabras y un paso concreto
  Y solo gramática/léxico y discurso muestran banda, marcada Low confidence
  Y interacción y logro global no muestran banda hasta tener anclas
  Y pronunciación queda Not measured yet en v1, sin banda ni métricas

Escenario: Reportar
  Cuando no está de acuerdo
  Entonces puede reportar; en esta versión no hay impugnación ni panel IA
  Y la evaluación no cambia su estimación
```
- **Nota de implementación H-804 (docs-v0.8.79, punto 60):** spec `evaluacion-oral.md`. Bandas 0–5 **solo** en S.GR/S.LR/S.DM, marcadas `Low confidence` (anclas de conversación no aprobadas); S.IC y Global Achievement sin banda hasta anclas; **S.PRON no tiene banda ni medición en v1** (`Not measured yet`; H-804 no llama a `assess`; nunca deducida del LLM); no hay banda global ni nota 0–75. **Sin impugnación** en esta versión: botón `Report`; no se toca `challenge-v1`/panel. No cambia `assessment.estimates` ni crea H-411; las recomendaciones van a la Libreta (H-811) sin audio/transcript completa. Prompt `speaking-oral-eval-v1`; Part 4 en la misma conversación de H-803.

**H-805 · Club de lectura** · M
Como estudiante, quiero conversar sobre lo que leí, para usar en voz alta las palabras nuevas.
- CU: CU-34 · Reglas: ADR-010, ADR-016, RN-108 · Spec: `club-lectura.md` · `companero-ia.md` · `ExamTarget`: Speaking 3, 4 · Dependencias: H-501, H-803
```gherkin
Escenario: Hablar del capítulo
  Dado un libro/capítulo privado con una parte leída y consentimiento para enviar texto a la IA
  Cuando abre el club
  Entonces conversa por turnos sobre la parte que acaba de leer
  Y al terminar ve qué palabras de su repertorio usó

Escenario: Solo la parte leída
  Dado un capítulo de más de 3.000 palabras
  Entonces a la IA solo va el tramo leído de hasta 3.000 palabras
  Y nunca el libro entero, otros capítulos ni los logs
```
- **Nota de implementación H-805 (docs-v0.8.79, punto 60):** spec `club-lectura.md`. Prompt nuevo `club-lectura-v1`; **solo la parte que el estudiante acaba de leer, máximo 3.000 palabras** (parte o últimas 3.000 hasta la posición), con `llm_transfer`; nunca a logs ni al banco; sin copiar el texto del libro a las tablas de conversación. Reutiliza H-803 (voz, presupuesto, transcripción, TTS en caché, persistencia); sin nota/estimación; sin H-804; `Report`. C-14 no cubre el prompt del club: es nuevo de H-805.

**H-806 · Shadowing** · M
Como estudiante, quiero repetir frases siguiendo el audio, para ganar fluidez y pronunciación.
- CU: CU-13 · Reglas: RN-109 · Spec: `shadowing.md` · `r5-contenido.md` §3 · `voz.md` (modo con guion) · `ExamTarget`: Speaking 2 · Dependencias: H-403, H-412, C-15 · **Opcional:** se hace al final
```gherkin
Escenario: Repetir y ver el resultado
  Dado un clip original de 15 segundos o menos con su texto
  Cuando lo escucha y lo graba
  Entonces ve la comprobación automática de pronunciación si el servicio la mide
  Y si no se mide, se le dice y no se inventa nota
  Y puede repetirla y comparar

Escenario: Sin medición de pronunciación
  Dado que el servicio no mide pronunciación
  Entonces no ve precisión, fluidez ni palabras mal pronunciadas inventadas
```
- **Nota de implementación H-806 (docs-v0.8.79, punto 60):** spec `shadowing.md`. C-15 (clips originales ≤15 s con texto y voz sintética; no existe aún; `r5-contenido.md` §3). Escuchar, grabar y comparar; reutiliza la grabación/estados/presentación de feedback de H-403/H-807 (punto 44) y H-412 `assess` con guion; **sin nota ni métricas inventadas** si el servicio no mide (fallback Google/pending/unavailable): se dice y se puede repetir; sin banda, `assessment.estimates` ni H-411; el audio sigue la retención de H-412; no se guarda audio en tablas propias. Tarjeta en Practice (opcional al final).

**H-807 · Speaking Parte 1 dentro de la app, con feedback** · M
Como estudiante, quiero grabar mi respuesta de Speaking Parte 1 en la app y recibir feedback, para practicar la tarea guiada sin grabarme por fuera.
- CU: CU-62 · Spec: `docs/specs/speaking-guiado.md` · Pantalla: `SpeakingGuided` (`/app/speaking/[taskId]`, `speak-01`) · `ExamTarget`: Speaking 1 · Dependencias: H-403, H-410, H-412, H-321, H-108 · nota-para-dev 44
```gherkin
Escenario: Grabar, escuchar y recibir feedback
  Dado la tarea guiada speak-01 y consentimiento de voz y de IA
  Cuando graba un minuto y pulsa comprobar
  Entonces se escucha, se evalúan razones, ejemplos, vocabulario y gramática
  Y recibe feedback breve sin nota ni banda

Escenario: Sin permiso
  Dado que no ha dado consentimiento de voz o de IA
  Entonces ve el aviso con enlace para activarlo
  Y no se sube audio ni se llama a la IA
  Y puede marcar la tarea como hecha

Escenario: Pronunciación solo si se mide
  Cuando el servicio de voz no devuelve medidas de pronunciación
  Entonces no se muestra una pronunciación inventada
  Y si las devuelve, se muestran como comprobación automática, no como nota oficial

Escenario: Repetir una vez
  Cuando elige grabar otra vez
  Entonces puede grabar un segundo intento y comparar ambos
  Y puede saltar la repetición y marcar la tarea como hecha
```
- **Notas previstas H-807 (nota-para-dev 44; `speaking-guiado.md`):** ruta `/app/speaking/[taskId]` solo para `speak-01` (las demás Speaking siguen externas); Today expone `speakingHref`/«Practise here» + opción externa; grabación 1 min con el patrón de H-403 y H-412 (`context='speaking_eval'`, `scripted=false`); feedback de contenido con prompt nuevo `speaking-practice-v1` (`purpose='speaking_practice'`), **no** H-411/bandas/estimación/Attempts/FSRS; pronunciación solo si H-412 la mide (`accuracy/fluency/completeness/prosody`; sin prosodia en en-GB; `unavailable`/`pending` sin inventar); una repetición y comparación; `voice_recording` + `llm_transfer` con avisos/enlaces; presupuesto de voz: H-807 se pausa al 100 % (práctica, no evidencia; decisión abierta), Done no se bloquea; audio 90 d en H-412, transcripción/feedback privados y borrables; migración aditiva `0040` `learner.speaking_practice_attempts` (audio no; H-412); IDs/copy en la spec; verificar en navegador. Sin ítems/claves. **Actualización Libreta (61, aprobación de Pablo):** el feedback de contenido se **guarda** en `speaking_practice_attempts.feedback` desde 44 (no solo en pantalla) y el prompt pasa a listas `strengths[]`/`nextSteps[]`; H-811 lo proyecta/backfillea a la Libreta como recomendaciones (`You said` = extracto ≤200, sin audio ni transcripción completa); no hay llamada IA nueva ni cambio de `llm_transfer`; H-807 no depende de la UI de la Libreta; ver `libreta.md` §2.

**H-808 · Reading Parte 8 con un artículo que el estudiante pega** · M
Como estudiante, quiero pegar un artículo de varias secciones y practicar Reading Parte 8 con preguntas que emparejan cada una con su sección, para entrenar el escaneo de detalles.
- CU: CU-63 · Spec: `docs/specs/lectura-guiado.md` · Pantalla: `ReadingP8` (`/app/read/practice/[taskId]`, `read-03`) · `ExamTarget`: Reading 8 · Dependencias: H-301, H-302, H-303, H-501, H-321, H-410, H-108 · nota-para-dev 45
```gherkin
Escenario: Pegar un artículo y generar preguntas
  Dado un artículo en inglés con cuatro secciones A–D y consentimiento de IA
  Cuando lo pega y genera
  Entonces recibe 10 preguntas de Reading Parte 8
  Y cada pregunta se corrige contra la sección indicada y una cita literal de esa sección

Escenario: Texto corto o sin secciones
  Cuando pega un texto demasiado corto o sin las cuatro secciones
  Entonces se le explica el motivo antes de llamar a la IA
  Y no se inventan preguntas

Escenario: Responder y capturar palabras
  Cuando responde una pregunta
  Entonces se corrige y se le muestra dónde está la evidencia en el texto
  Y puede capturar una palabra o frase con el lector existente

Escenario: Texto privado
  Cuando pega el artículo
  Entonces solo él lo ve, no se descarga la página ni se comparte
  Y se borra con sus datos
```
- **Notas previstas H-808 (nota-para-dev 45; `lectura-guiado.md`):** ruta `/app/read/practice/[taskId]` solo `read-03` (no choca con `/app/read/[bookId]/[chapterId]`); Today `readingHref`/«Practise here» + opción externa; **artículo privado en tablas nuevas** `content.practice_articles` + `learner.reading_p8_sets`/`reading_p8_answers` (no se reutiliza `books/chapters` ni `comprehension_sets`; justificación en la spec); captura H-302/H-303 con `content.captures.article_id`/`origin='reading_p8'`; migración aditiva `0041`; 4 secciones A–D, 10 preguntas, 400–1200 palabras, URL opcional no descargada ni enviada; prompt nuevo `reading-p8-v1` (`purpose='reading_p8'`), `llm_transfer`; validación de 10 preguntas, sección y evidencia literal; sin respuestas antes de responder; sin estimación (Attempts RUE8 para dominio; no H-704/H-411); captura reutilizada; privacidad/borrado/exportación; sin ítems/claves del banco; verificar en navegador.

### Notas de la entrega final (puntos 50–56; specs `lector-rediseno.md` y `write-pasos.md`)

**Cambios aprobados por Pablo (`respuesta-maquetas.md`, 2027-01-01):** (1) el lector muestra **Finish, Questions y Spot it en cada parte**; (2) **cambiar el significado de una captura guardada reinicia su repaso (SRS)**; (3) en Write los **párrafos dependen del género y se pueden añadir/quitar**; (4) la **Libreta (punto 61)** se mostrará en maqueta y se pedirá aprobación aparte (no se especifica aquí; solo nota).

- **H-301/Lector (50–55, 53):** `docs/specs/lector-rediseno.md`; el PDF entero se procesa en el dispositivo y se guarda como partes = **capítulos** (misma entidad H-301; sin tabla nueva de partes) para que Finish/Questions/Spot it sigan por `chapter_id`; cada parte muestra las tres acciones; posición/página y tamaño de letra en nueva `learner.reading_positions`; paginación tipo e-reader; panel fijo 420/hoja inferior; captura sin mover la lectura; lectura ancha (main fluido 1600 ≥1600, 1366 mantiene 1100–1200, sidebar 220). RN-87/RN-98 actualizadas en `lectura-escritura.md`; H-308 se amplía a importar el libro en partes una vez (el PDF no se sube; solo texto de partes; a la IA solo la parte pedida). Sin cambios de lógica en H-305/H-501; H-303/H-304 no se rediseñan.
- **H-302/H-303/H-305/primer encuentro (51/55):** `docs/specs/primer-encuentro.md` §12 y `lector-rediseno.md` §4–§7; sin `Triage`/`High value`/`Low frequency`/`Book-only` ni `Synced`; la app decide (`Review`/`Don't review`) con una línea; `review_choice`/`review_reason`; legacy `triage_*` mapeado y conservado; significado por POS + elección del estudiante + confirmación IA (`meaning-check-v1`, `purpose='meaning_check'`), pista/reintento, correcto+por qué, guardado correcto o no comprobado; `Change meaning` reinicia SRS (ítem nuevo/reset, anterior retirado si no se comparte); `learner_items.retired_at`; Zipf/fuentes fuera de la tarjeta y `Credits` con atribución (WordNet CC BY 4.0, wordfreq CC BY-SA 4.0). RN-14/RN-15 actualizadas en `casos-de-uso.md`; migración `0039_h50_lector.sql` (aplicada; H-807/H-808 quedan 0040/0041).
- **H-318/53 (ancho):** el lector ancho usa `--reader-main-max: 100rem` (1600), `--reader-page-measure: 52rem`, `--reader-panel-width: 26.25rem` (420), sidebar 220 y breakpoint `--bp-wide: 100rem`; 1366 conserva 1100–1200. Today/Practice/Progress/Write se alinean por composición (sin cambiar reglas/datos); H-318 no se rompe.
- **H-503/H-502/H-315/H-311/H-317 y Write (56):** `docs/specs/write-pasos.md`; pasos 1 pedir tarea (`/app/writing/creative` sin editor/guía) → 2 planificar (`/app/writing/plan`, H-502) → 3 escribir (`/app/writing/creative`, H-503); párrafos según género/plan, añadir (máx 6) y quitar (mín 1); guía plegable por párrafo, inicio sugerido + `Insert starter`; expresiones/chunks y phrasal verbs visibles con `Used`/`To use` por lema (guía visual; H-503 sigue confirmando al enviar); `drafts.text` serializado con línea en blanco; sin migración; H-411 `/app/writing` intacto; H-503/H-311/H-315/H-317 sin cambios de lógica (solo presentación/entrada/redirects del flujo; `?/generate` → paso 2; `?/skip` de H-502 → paso 3). La guía no sustituye la escritura (H-313) y no se crea contenido.
- **Pendiente aparte:** **Libreta (61)** — maqueta en actualización; se mostrará y se pedirá aprobación de Pablo antes de programar; no forma parte de esta spec. Sin tests/e2e en esta tarea (solo documentación); `check-docs-cu-h` verde; sin commit/push.

**H-809 · Errores de práctica y escritura convertidos en repaso** · M · *(Propuesta para Pablo; sin programar)*
Como estudiante, quiero que los errores que cometo en UoE y Writing que valga la pena corregir se conviertan en repaso, para no repetirlos.
- CU: CU-64 · Spec: `docs/specs/errores-repaso.md` · `ExamTarget`: UoE 2–4, Writing (práctica y semanal) · Dependencias: H-702, H-411, H-503, H-504, H-204, H-201
```gherkin
Escenario: Nada entra solo
  Dado que fallo huecos en un ejercicio de UoE
  Cuando termino el ejercicio
  Entonces veo propuestas de error, ninguna seleccionada
  Y no se crea ninguna tarjeta hasta que confirmo

Escenario: Confirmar y repasar
  Dado una propuesta de error de Writing
  Cuando confirmo o edito la corrección
  Entonces entra en FSRS con sus dos pistas
  Y su frase de origen queda como contexto
  Y aparece en la cola diaria y en Practice

Escenario: Tope diario
  Dado que ya confirmé 5 errores nuevos hoy
  Cuando confirmo otro
  Entonces queda para mañana sin perderse
```
- **Notas H-809 (propuesta, nota 48; sin programar):** spec `errores-repaso.md`; **v1 solo UoE Parts 2–4 (H-702) y Writing de práctica/semanal (H-411/H-503)**; fuera evaluación inicial/reevaluación, Listening, Reading, Speaking y simulacros. **Confirmación previa en código:** los `Attempt` de UoE y Listening se guardan con `reviewLog:null` e `itemUpdate:null` (sin `LearnerItem` ni `ReviewLog`); Writing guarda `Attempt` y `assessment.evaluations` con `output/runs/bands`, y las mejoras del feedback (máx. 2) se recalculan al leer en `getEvaluationView`; no hay tabla de errores ni cola de repaso que los consuma. La cola diaria/Practice salen de `LearnerItem` + FSRS + `ReviewLog` (`computeQueue`), por lo que hoy esos fallos no vuelven.
- **Decisiones para Pablo (detalle en §9 de la spec):** (1) entran expresión, preposición, colocación, forma de palabra y estructura; (2) UoE propone determinista al entregar (máx. 5), Writing extrae con IA a petición tras el feedback (máx. 2, `llm_transfer`, solo `completed` y no `low_confidence`), nada entra solo; (3) se repasa en la cola diaria + tarjeta `Errors to review` en Practice, con actividades `error_fix`/`error_choice` (alternativa: reutilizar `fill_blanks`/`multiple_choice`); (4) ítem privado `origin='error_review'` (recomendado) o solo errores que mapean a acepción/estructura existente; (5) contexto = cita/fragmento mínimo del hueco, nunca ítem/pasaje completo ni banco de evaluación; (6) comparte RN-01 (10 nuevos/día) con sub-tope propuesto de 5 errores/día; corrección AI etiquetada y reportable. **Datos:** `learner.error_reviews` nueva, ampliar `origin`/contexto y `LearnerItem` si se aprueba el tercer tipo; prompt `error-review-v1.md`; sin estimación. **Riesgos:** clasificación errónea, volumen de errores frente al núcleo, coste de extracción de Writing, alcance del contexto de UoE. **Relación con la Libreta (H-811/CU-66, punto 61):** H-811 reúne las recomendaciones/errores propuestos y confirmados; "Add to review" de la Libreta usa el flujo de H-809 (propone/confirma, nada entra solo; si no hay ítem de error compatible, no se inventa); H-809 no cambia su alcance v1 por la Libreta (`libreta.md` §5; RN-103).

**H-810 · Ejercicios nuevos cuando se agotan los fijos** · L · *(Propuesta para Pablo; sin programar)*
Como estudiante, quiero seguir practicando cuando ya hice todos los ejercicios fijos, para no quedarme sin material.
- CU: CU-65 · Spec: `docs/specs/generacion-ejercicios.md` · `ExamTarget`: UoE 2–4, Listening 1–3, Speaking 1 · Dependencias: H-702, H-321, H-403, H-410, H-412 (y el flujo del punto 44 si aplica)
```gherkin
Escenario: Primero los fijos
  Dado que quedan ejercicios fijos de UoE Part 2 sin hacer
  Cuando abro esa parte
  Entonces no se me ofrece generar
  Y puedo repetir los fijos que ya hice

Escenario: Generar y validar
  Dado que agoté los fijos de una parte
  Cuando pido un ejercicio nuevo
  Entonces se genera y se valida antes de mostrarlo
  Y si no pasa la validación no se muestra

Escenario: Reportar o quedarme sin presupuesto
  Dado un ejercicio generado visible
  Cuando lo reporto
  Entonces deja de servirse
  Y si no hay presupuesto o conexión, puedo repetir los ya hechos y se me dice por qué
```
- **Notas H-810 (propuesta, nota 47; sin programar):** spec `generacion-ejercicios.md`. **v1:** UoE Parts 2–4 (H-702), Listening guiado H-321 (Parts 1/3 y **Part 2 con 8 huecos**, punto 43) y pregunta de Speaking Part 1 (punto 44); fuera Writing, Reading, H-801 y simulacros. Se genera **solo bajo demanda**, cuando el estudiante agotó los fijos de esa parte; por estudiante, cacheado y privado; nunca en segundo plano. **Doble llamada** generador + validador ciego (una sola respuesta defendible, evidencia, formato, C1, originalidad; TTS obligatorio en Listening); si falla, no se muestra y hay un reintento automático. **AI-generated practice** y **Report**; los reportados dejan de servirse; **sin efecto en estimación/plan**. **Topes:** LLM USD 1/mes y voz USD 3/mes ya existentes; generación discrecional que se pausa al 100 % y si no alcanza el saldo; propuesta de `AI_GENERATION_MAX_PER_DAY=3`, configurable; visible en `/admin` y Practice; sin saldo/sin conexión se ofrecen los fijos y generados ya hechos y se dice el motivo. **Coste orientativo (supuestos, tarifas del repo):** UoE ~USD 0,002–0,003; Speaking ~USD 0,001–0,002; Listening ~USD 0,032–0,049, dominado por TTS (~USD 0,03–0,045 por audio); el tope de voz es el que se agota primero (~USD 1 restante ≈ 20 audios Part 2/mes; el LLM es holgado). **Datos:** `learner.generated_exercises` nueva (precedente `learner.comprehension_sets`), prompts/ledger con propósitos `exercise_generation`/`exercise_validation`, audio TTS en Spaces con retención; sin tocar bancos de content ni estimaciones. **Decisiones para Pablo:** alcance v1; bajo demanda/cacheado; doble llamada de validación; tope diario y visibilidad; consentimiento (v1 no envía texto del estudiante; si se personaliza, exigir `llm_transfer`); etiqueta/reporte. **Riesgos:** calidad/ambigüedad, coste de voz, derechos, bucle de generación, offline no garantizado.

**H-811 · Libreta de recomendaciones** · M · **Entrega 4** (después de 48; aprobada por Pablo el 2027-01-01 con maqueta `notebook-1900`/`notebook-390` y dos cambios: Notebook en el menú + Speaking guarda feedback desde 44)
Como estudiante, quiero que las recomendaciones que me da la IA se guarden solas en una libreta, para repasarlas, marcar lo aprendido y decidir qué añado al repaso.
- CU: CU-66 · Spec: `docs/specs/libreta.md` · Pantalla: `Notebook` (`/app/notebook`, `/app/notebook/print`) · `ExamTarget`: Writing, Listening, Reading, Speaking, Use of English · Dependencias: H-411, H-503, H-321, H-801, H-302, H-51/55, H-702, H-807, H-809/48, H-608, H-318 · nota 61
```gherkin
Escenario: Las recomendaciones se guardan solas
  Dado que recibo feedback de Writing, Listening, Reading, Speaking o UoE
  Cuando el feedback ya existe
  Entonces su recomendación aparece en Notebook con fecha, origen enlazado, lo que escribí/dije/elegí, recomendación y ejemplo si lo hay
  Y está marcada como generada por IA y puedo reportarla
  Y no se hace ninguna llamada nueva a la IA para mostrarla

Escenario: Repetidas y filtros
  Dado que la misma recomendación apareció tres veces en actividades distintas
  Cuando abro Notebook
  Entonces la veo una sola vez con "Appeared 3 times" y puedo ver las apariciones
  Y puedo filtrar por destreza y fecha y buscar en mis recomendaciones

Escenario: Añadir al repaso no entra solo
  Dado una recomendación que puedo convertir en repaso
  Cuando pulso "Add to review"
  Entonces se me pide confirmar (con el flujo de 48) y no se crea nada hasta que confirmo
  Y si confirmo queda "In review"; si no, no cambia el repaso
  Y "Mark as learned" no crea ni cambia ningún ítem de repaso

Escenario: Privada y borrable
  Dado que tengo recomendaciones guardadas
  Cuando abro Notebook, exporto mis datos o los borro
  Entonces solo yo las veo y entran en la exportación/borrado H-608
  Y puedo borrar una entrada y no reaparece
  Y nunca se guardan audio, transcripción completa, texto del libro/artículo ni ítems o claves del banco

Escenario: Entrada propia del menú
  Dado que estoy en la app como aprendiz
  Cuando miro el menú de escritorio o la barra móvil
  Entonces Notebook es el sexto ítem y también hay un enlace en Progress
  Y su estado activo se marca en /app/notebook
```
- **Notas H-811 (nota 61; `libreta.md`):** **H-811 aprobada**; se programa en la entrega 4 después de 48. **Entrada propia en el menú** (sidebar y barra móvil, 6.º ítem: Today, Read, Practice, Write, Progress, Notebook) además de la tarjeta/enlace en Progress; ruta `/app/notebook`, impresión `/app/notebook/print`. **Se guarda sola** la recomendación de feedback ya producido: Writing (H-411/H-503, `evaluations.output.improvements`), Listening (H-321/H-801), Reading (significado H-51/55 y P8), UoE/expresión (H-702/H-809), **Speaking (H-807/44)**; **sin llamadas IA nuevas, sin prompt nuevo, sin `llm_transfer` para leer la Libreta**, sin ítems/claves. **Fuentes/backfill:** Writing (evaluaciones vigentes completed/partial, sin bandas), Speaking (filas de H-807 desde 44, `nextSteps[]`), Reading (`verified`); Listening/H-321/H-801 y P8 no se inventan (no persistían feedback; forward desde la entrega); backfill CLI idempotente `notebook:backfill`, sin LLM. **Datos:** migración aditiva `0042_h811_notebook.sql` (próximo libre; H-807 0040/H-808 0041): `learner.notebook_entries` (agrupada, `dedupe_key` SHA-256, `learned_at`, `reported_at`, `review_kind`/`review_ref`, `low_confidence`), `learner.notebook_occurrences` (fuente, href interno, `You wrote/said/chose`, extracto ≤300/200, fecha; unique por entrada+fuente), `learner.notebook_tombstones` (hash sin texto; Delete real no resucita); **H-608** exporta `notebook.json` y borra entries/occurrences/tombstones; **no sync H-205** (online; offline aviso); **sin worker/outbox**. **Add to review:** usa 48 (H-809) en entradas con error/patrón (`review_kind='error'`; confirma/edita, tope RN-01, `In review`), usa Review/Don't review de la captura en `review_kind='meaning'` (51), y **no se ofrece** en consejo genérico (Listening/Speaking/P8/Writing sin corrección) mientras H-809 v1 no admita un tipo “tip” (decisión abierta para Pablo; no se inventa ítem). **Privacidad:** privada, `no-store`, sin textos en logs/URLs/ledger; actualizar `privacy-notice-v3`; **Speaking/H-807 guarda feedback sin audio y la Libreta copia solo recomendaciones + extracto ≤200**; `mark learned`/`report`/`delete` idempotentes; `delete` no revierte un ítem ya en repaso; **NO** entran bandas/estimaciones/pronunciación/transcripción completa/audio/texto de libro/artículo/ítems/claves. **H-807/H-809:** notas actualizadas arriba; H-807 guarda `feedback` y el prompt usa listas; H-809 sigue siendo el flujo de Add to review de errores. **Sin tests automáticos en la tarea de spec**; DEV hará pruebas propias (unit dedupe/backfill, integración, navegador) y `pnpm check`. **Dudas:** Add to review en cada entrada vs H-809 v1; backfill de Listening; incluir evaluación inicial de Writing; tombstones vs `deleted_at`; límite 500; aviso v3.

---

## 6. Después del MVP (ordenado por el horizonte de un año)

| Release | Historias (resumen) | CU | Por qué en este momento |
|---|---|---|---|
| **R5 · Listening y Speaking** (it. 8–9) | Audio auténtico con preguntas de actitud y opinión; dictogloss; club de lectura con IA; shadowing si el costo de ASR lo permite | CU-43, CU-12, CU-34, CU-13 | El MVP solo estima UoE, Reading y Writing. Listening y Speaking valen 40 % de la nota y necesitan al menos 6 meses de práctica antes del examen. |
| **R6 · Simulacros** (it. 10–11) | Simulacro cronometrado de un paper; reevaluación con versión paralela; estimación por paper; planificador semanal por brechas | CU-38, CU-02a, CU-39, CU-40 | El primer simulacro debe llegar hacia junio de 2027 para tener al menos 5 antes de decidir la inscripción (§7.3). |
| R7 · Comodidad | OCR de la página; importar desde Kindle; recordatorios; reflexión semanal | CU-29a, CU-29b, CU-23, CU-21 | Reducen fricción, pero el ciclo funciona sin ellos. |
| R8 · Escala | Vista de grupo del mapa; calibración del evaluador; diagnóstico adaptativo | CU-58, CU-25, §9C.5 | Necesitan más estudiantes y más datos. |

## 7. Ritmo con un horizonte de un año (supuesto S-D6)

### 7.1 Parámetros del planificador

| Parámetro | Valor | Fuente |
|---|---|---|
| Horizonte | 12 meses (≈ diciembre de 2027), configurable | S-D6 |
| Sesión diaria | 18 min, 6 días por semana | Propuesta §7.2 |
| Ítems nuevos por día | 10 como máximo; la mitad como mucho para el núcleo | RN-01, CU-45 |
| Ritmo PHaVE | 4 acepciones nuevas al día. Con 288 acepciones son unos 72 días de estudio: **las 6 bandas se siembran en unas 12 semanas** y el resto del año se dedica a consolidarlas en la pista productiva. Con un año no hace falta acelerar. | RN-26 |
| Escritura | 1 producción semanal en dos pasadas: unas 45 en el año, con al menos 15 ensayos | RN-18 |
| Reevaluación | Cada 12 semanas: abril, julio y octubre de 2027 | CU-02a |

### 7.2 Fases de preparación

Es lo que el planificador hará con el reparto de tiempo (propuesta §5). Las tres categorías siguen sus límites: formato examen 25–35 %, habilidad subyacente 50–60 %, motivación ≤ 10 %.

| Fase | Meses | Formato examen | Qué domina | Hitos |
|---|---|---|---|---|
| **A · Base** | ene–abr 2027 | 25 % | SRS, lectura extensa, PHaVE bandas 1–6, UoE 1–4 semanal | Evaluación inicial (R1–R2); 1.ª reevaluación en abril |
| **B · Desarrollo** | may–ago 2027 | 30 % | Listening y Speaking con R5; escritura por géneros | 1.er simulacro de un paper en junio y luego uno al mes, rotando papers; 2.ª reevaluación en julio |
| **C · Consolidación** | sep–dic 2027 | 35 % | Práctica por parte cronometrada y estrategia | Simulacro cada 2–3 semanas; examen completo de 5 papers en octubre y noviembre |

### 7.3 Decisión de inscripción (octubre de 2027)

Una regla explícita evita inscribirse "por fe" o aplazar sin fin:

> **Inscribirse si las cinco destrezas están en 193 o más en dos simulacros seguidos, con el límite inferior del intervalo cerca de 185.** Si no, mover la fecha 2 o 3 meses y que el planificador recalcule el ritmo.

Conviene revisar en la web de Cambridge las fechas y los plazos de inscripción del centro elegido, porque suelen cerrar varias semanas antes del examen.

## 8. Pantallas nuevas (v0.2)

Las pantallas que faltaban ya tienen mockup en `mockups/` (números 14 a 20 del lienzo):

| # | Archivo | Pantalla | Historias |
|---|---|---|---|
| 14 | ~~`TutorWeeklyReview.dc.html`~~ | Obsoleto (ADR-041): lo reemplaza `WeeklyReview` | H-611, H-612 |
| 15 | ~~`TutorProductionReview.dc.html`~~ | Obsoleto (ADR-041): la evaluación IA es definitiva | — |
| 16 | `PlacementVocab.dc.html` | Prueba de vocabulario sí/no | H-106 |
| 17 | `SessionClose.dc.html` | Cierre de la sesión diaria | H-204 |
| 18 | `WritingPlan.dc.html` | Planificar antes de escribir | H-502 |
| 19 | `SignIn.dc.html` | Inicio de sesión | H-004 |
| 20 | `MyData.dc.html` | Mis datos: tutor, exportar y borrar | H-608 |

## 9. Riesgos del plan

| Riesgo | Mitigación |
|---|---|
| La pista de contenido (C-01 a C-07) no llega a tiempo y bloquea el código | Empezar C-01 y C-03 ya; en desarrollo usar el banco falso de `pnpm seed`; validar `content/` en CI (ADR-033) |
| El desarrollo va a medio tiempo y el MVP llega en agosto | R1 y R2 siguen siendo útiles por sí solos; el prototipo con Anki cubre el hueco |
| Listening y Speaking llegan tarde para el examen | R5 es la primera release después del MVP; mientras tanto, práctica con material oficial fuera de la app |
| El costo del LLM crece con la escritura semanal y las preguntas del capítulo | Elegir proveedor con H-410 y medir costo por estudiante al cerrar R2 |

## 10. Notas del encargo tanda 3 · Read y Practice (punto 13)

- **Read (`/app/read`):** H-301/H-308 salen de `/app` a su pantalla propia (mismos contratos `?/addBook`/`?/addChapter`, load sin pasaje y mismas acciones); `/app` queda como hub de evaluación/plan. «Reading now» es el último capítulo **sin terminar** de la biblioteca (orden de libros/capítulos del load; no hay timestamp de lectura, no se inventa) y se oculta si no hay ninguno. Se conserva la regla H-301 de abrir la lectura con el bloque 1 completo: antes, estado honesto con CTA a `/app`, sin listar libros. `Questions` sigue solo en capítulos terminados; el Reader vuelve a `/app/read` y Questions al capítulo.
- **Practice (`/app/practice`):** hub con la tarjeta de la sesión diaria (H-204), UoE Parts 1–4 (H-702; Part 1 multiple-choice, RUE1) y Listening auténtico Parts 1/3/4 (H-801), con la nota de que aún no mueven la estimación. La sesión H-204 se movió a `/app/practice/session` sin cambiar load/acciones/estado; redirects internos, enlaces de cierre (`?/close` → `/app/today`), FirstEncounter, offline/sync y Today apuntan a la nueva ruta. `/app/practice` exige plan (bloque 1 completo) como la sesión; sin plan redirige a `/app`.
- **Navegación/Today:** `Read` → `/app/read` y activo en `/app/read/**`; `Practice` → `/app/practice` y activo en `/app/practice/**`; Today conserva sólo lo de hoy (sesión, tareas guiadas incluida Listening in-app, writing, rail, plan changes y recordatorio) y pierde los enlaces sueltos a UoE/Listening y «Reading now». No se tocó la tarjeta weekly writing/H-503 ni `today-writing` (otro worktree).
- **Datos/migración:** sin migración; no se tocó `content/`; `/app/__data.json` ya no incluye libros; las comprobaciones de privacidad se movieron a `/app/read`/`/app/read/__data.json`. Pruebas: se actualizaron las rutas/selectores de H-301/H-302/H-303/H-305/H-308/H-501, H-204/H-207/H-304/H-307/H-309/H-310/H-311/H-312/H-205/PWA/reminder/h233 y helpers; `pnpm check` verde. Pruebas e2e actualizadas (rutas/selectores); H-301 A ejecutada y verde en `5314`/`c1_tanda3`; el intento en `c1_test`/`5317` no llegó al test por la página offline tras login, así que el resto de e2e dirigidos los corre el lead en su QA. `c1`, `c1_pablo`, `mi-app` y `revision` sin tocar.

## 11. Notas del encargo final · entrega 1 (puntos 57 y 58)

- **57 · Vocabulario 0–0:** helper puro `hasVocabEstimate(range)` (`src/lib/shared/vocab-result.ts`; solo `min===0 && max===0` → `false`). En `/app/placement/vocab` (fase result) y en el tile de `/app/placement/result` se muestra «Vocabulary size» + `We couldn't estimate your vocabulary size from these answers.` + `You can still continue. Your plan will start from what it has.`; sin `Between 0 and 0 words`, sin `solid`, sin cifra, sin caption/nota de fiabilidad. El resto de rangos (>0, `unreliable`, amplios), el phrasal verbs, el CTA y el scoring no cambian. Copy en `en.json`; pruebas: unit `tests/unit/shared/vocab-result.test.ts` + e2e dirigida `tests/e2e/nota-final-57-58.e2e.ts` (all-No real hasta vocabulario y resultado H-108).
- **58 · Etiqueta de la meta en Today:** solo CSS de `.today__goal` (sin tocar markup/copy/datos): `--radius-sm`, `--color-primary-soft`/`--color-primary-strong`, `--text-xs`, padding de etiqueta y sin `box-shadow`/`text-align: end`; 390 sin overflow y 1366 a la derecha por el flex de `.today__heading`. Prueba e2e dirigida en el mismo archivo (computed styles + 390/1366). Sin migración ni cambios de datos.
