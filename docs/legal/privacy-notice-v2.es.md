# Aviso de privacidad — versión legal en español

_Borrador para revisión de Pablo — no es asesoría legal ni está aprobado._

Este documento es la versión legal en español del aviso de privacidad de la aplicación. La interfaz de estudio muestra una versión en inglés sencillo; esta versión en español es la referencia legal y se sirve fuera de la interfaz de estudio. La versión vigente es `privacy-notice-v2`.

## 1. Responsable y marco aplicable

La aplicación es una herramienta de estudio privada y no comercial, operada por Pablo como responsable y operador. No es una sociedad ni una empresa. En la actualidad se usa de forma privada y el diseño sigue las reglas de este documento (consentimiento previo, expreso e informado; finalidad declarada; derechos de acceso, rectificación, supresión y revocación; transferencia internacional autorizada; seguridad; y aviso de incidentes).

Si la aplicación se abre a otros estudiantes, la norma de referencia será la Ley Orgánica de Protección de Datos Personales (LOPDP) de Ecuador (2021), con la revisión legal previa correspondiente. Este texto es un borrador para revisión de Pablo y no constituye asesoría legal ni ha sido aprobado legalmente.

## 2. Datos que se recogen y finalidades

Se recogen únicamente los datos necesarios para prestar el servicio de estudio y su seguimiento:

- **Identidad y acceso:** correo electrónico, nombre y rol; sesiones y tokens de acceso, para autenticar la cuenta y protegerla.
- **Perfil y plan:** zona horaria, fecha del examen, metas, preferencias, variedad de habla y ajustes del recordatorio, para construir y ajustar el plan de estudio.
- **Aprendizaje:** ítems de práctica, respuestas, progreso, estimaciones, plan de estudio y sesiones de práctica, para programar el repaso y calcular estimaciones.
- **Lectura privada:** títulos de libros, capítulos, pasajes y palabras de captura que el estudiante añade. El pasaje es privado de su dueño: solo lo lee el estudiante y, con su consentimiento `llm_transfer`, el evaluador de IA. Nunca se incorpora al banco compartido de preguntas y ningún tutor humano lo lee.
- **Producciones:** borradores, ensayos, transcripciones de Speaking, evaluaciones y retroalimentación de IA, para evaluar y dar feedback.
- **Audio entregado:** grabaciones de Speaking, solo si el estudiante acepta `voice_recording`; se conservan 90 días.
- **Uso de IA:** tokens y costo por llamada, con fines operativos; se conservan 13 meses y después solo quedan totales anónimos sin `learner_id`.
- **Consentimientos:** qué texto se aceptó, su versión exacta y la fecha; son prueba de que se pidió permiso.
- **Auditoría y seguridad:** qué ocurrió y cuándo; se conservan 24 meses con identificadores que no incluyen el correo electrónico (el correo se trata como HMAC).
- **Copias de seguridad:** copias cifradas de la base de datos y de los archivos, con retención de 30 días.

No se usan los datos para publicidad ni se venden a terceros. No hay tutor humano: ninguna persona revisa el trabajo del estudiante ni lo califica.

## 3. Encargados, proveedores y transferencias internacionales

- **DigitalOcean:** alojamiento de la aplicación, de la base de datos y de las copias de seguridad cifradas.
- **Azure (Microsoft):** servicios de voz y habla (reconocimiento de voz y retroalimentación de pronunciación); procesa el audio en Estados Unidos. Azure no conserva el audio ni el texto en tiempo real una vez atendida la solicitud.
- **DeepSeek:** evaluador de IA; procesa y almacena datos en la República Popular China. Es el único supuesto en que los textos del estudiante salen de los servidores propios de la aplicación. Con el consentimiento `llm_transfer`, se envían a DeepSeek los textos necesarios para la evaluación: producciones escritas, transcripciones de Speaking, pasajes de capítulos que el estudiante decida enviar y las instrucciones necesarias. Antes del envío se elimina la dirección de correo electrónico del estudiante (minimización). DeepSeek conserva lo que recibe mientras exista la cuenta de API y no permite borrar por estudiante; por eso, una vez enviado un texto, no se puede recuperar de DeepSeek.
- **Google:** únicamente si el despliegue utiliza Google para copias de seguridad, inicio de sesión o envío de correo; si no se utiliza, los datos no se envían a Google.

La transferencia internacional a DeepSeek (China) solo se realiza con el consentimiento `llm_transfer` del estudiante. Las transferencias a Azure se realizan para las funciones de voz descritas. Las copias cifradas se alojan en DigitalOcean Spaces (o en el proveedor de respaldo configurado, incluido Google si así se configura).

## 4. Evaluación con IA y consentimiento `llm_transfer`

La evaluación de IA es la evaluación definitiva: fija las bandas de Writing y Speaking. El estudiante puede impugnarla; si no está de acuerdo con una banda, puede solicitar una revisión y decide un panel de revisores de IA.

No hay tutor humano en esta aplicación. Ninguna persona lee las respuestas del estudiante ni las califica, y ninguna evaluación queda pendiente de que una persona la confirme. Si el estudiante no otorga el consentimiento `llm_transfer`, sus textos no se envían a DeepSeek, no se evalúan con IA y no reciben banda; no hay un tutor humano que los evalúe en su lugar. Sin ese consentimiento pueden seguir usándose las prácticas que no requieren IA, escribir las propias preguntas o usar práctica con formato de examen, pero no se generan evaluaciones de IA.

Con el consentimiento `llm_transfer`, los textos necesarios se envían a DeepSeek (China), que los procesa y almacena. El estudiante puede revocar este consentimiento en cualquier momento: se detienen los envíos futuros, pero lo que ya se envió a DeepSeek no se puede borrar. La revocación no cambia las evaluaciones ya emitidas.

## 5. Plazos de conservación

- Mientras exista la cuenta se conservan los datos necesarios para el estudio.
- Los consentimientos se conservan durante la vida de la cuenta y 5 años más; tras el borrado de la cuenta se guardan sin correo ni nombre, solo con el `user_id`.
- La auditoría se conserva 24 meses con identificadores sin persona.
- El uso de IA se conserva 13 meses; después solo quedan totales sin `learner_id`.
- El audio de Speaking se conserva 90 días.
- Las copias de seguridad cifradas se conservan 30 días y no se editan. Toda restauración vuelve a aplicar los borrados registrados en `identity.erasure_log` antes de abrir la aplicación.
- Las sesiones caducan a los 30 días sin uso; los tokens de acceso, a los 15 minutos.
- Si el estudiante no entra durante 3 meses, la cuenta se borra automáticamente y sin aviso, con el borrado de la sección 6 y sin periodo de gracia.

## 6. Derechos del estudiante y cómo ejercerlos

El estudiante puede ejercer estos derechos dirigiéndose al operador. Los botones de la aplicación para exportar, borrar y rectificar que se describen abajo todavía no están construidos: hasta entonces se piden al operador. El borrado automático de cuentas inactivas tampoco está activo todavía.

Así funcionarán:

- **Exportar (acceso y portabilidad):** en "My Data", "Download my data". Se genera en menos de 1 hora un archivo ZIP con un README y archivos JSON por módulo (perfil, ítems, intentos, producciones, evaluaciones, estimaciones, plan y consentimientos), además del audio que aún exista. La descarga exige una sesión activa, el enlace caduca a las 24 horas y se permite como máximo una exportación al día. Cada exportación queda registrada en la auditoría.
- **Borrar la cuenta (supresión):** en "My Data", "Delete my account". La pantalla explica qué se borra y qué se conserva y ofrece exportar antes. El estudiante escribe DELETE y confirma con un enlace mágico. La cuenta queda desactivada con un periodo de gracia de 7 días y se puede cancelar entrando con el enlace. Al día 7, cada módulo borra sus propias tablas. Se conservan sin correo ni nombre los consentimientos y la auditoría. Las copias caducan en 30 días. DeepSeek no puede borrar lo que ya ha recibido.
- **Rectificar:** el estudiante corrige en la aplicación su nombre, zona horaria, fecha de examen, variedad de habla y preferencias. Una banda o una estimación son un juicio, no un dato personal erróneo: se impugnan, no se rectifican.
- **Revocar consentimientos:** en "Account", "Privacy & consents". El consentimiento `llm_transfer` se puede revocar en cualquier momento; se detienen los envíos futuros a DeepSeek (lo ya enviado no se puede recuperar). Si se revoca `voice_recording`, el audio guardado se borra en menos de 24 horas; las transcripciones y bandas quedan como evidencia, salvo que el estudiante pida borrarlas. Si el estudiante autorizó que un texto suyo se usara como ancla, puede retirar esa autorización: el texto sale del conjunto y se recalibra. El consentimiento `privacy_notice` es obligatorio para usar la aplicación: sin él no hay cuenta, por lo que retirarlo equivale a cerrar la cuenta.
- Cada consentimiento guarda la versión exacta del texto aceptado (`document_version`). No se edita nunca: revocar pone `revoked_at` y volver a otorgarlo crea una nueva fila.

Para ejercer estos derechos o plantear una duda de privacidad se puede usar la propia aplicación o el canal de contacto que se indique en la invitación. La dirección de contacto de privacidad se confirmará antes de la aprobación de este aviso.

## 7. Seguridad, acceso del operador e incidentes

El acceso a la base de datos y a las copias está limitado al operador y a los proveedores indicados. Las copias están cifradas y la clave privada se guarda fuera del repositorio y del panel de trabajo.

El operador (Pablo) solo accede directamente a la base de datos o a las copias para incidentes, soporte solicitado por el estudiante o restauraciones; cada acceso directo se anota en un registro de operación fuera de la aplicación (fecha, motivo y tablas). Nunca se consultan producciones ni lecturas privadas para otro fin.

Si ocurre un incidente de seguridad: se detecta y contiene (revocación de sesiones, rotación de claves); en menos de 72 horas se evalúa qué datos y de quién se vieron afectados y se anota; se avisa a los afectados sin demora; si la aplicación se abre a terceros, también se avisa a la autoridad en el plazo de la LOPDP; y se hace una revisión posterior sin culpables.

## 8. Cuentas inactivas

Tras 3 meses sin entrar, la cuenta se borra automáticamente y sin aviso, con el borrado de la sección 6 y sin periodo de gracia. Este aviso lo indica desde el primer día.

## 9. Cambios y versionado

Este aviso está versionado. Una versión nueva del aviso con cambios de fondo se vuelve a pedir al entrar. Cada consentimiento guarda la versión exacta del texto aceptado y las filas anteriores no se editan. La versión vigente de este documento es `privacy-notice-v2`; si el arquitecto o el revisor legal cambian el texto, se publicará una versión nueva (por ejemplo, `privacy-notice-v2`) y se volverá a pedir el consentimiento.

## 10. Naturaleza de este documento

Este es un borrador preparado para revisión de Pablo. No es asesoría legal y no ha sido aprobado legalmente. Antes de abrir la aplicación a otros estudiantes, los textos deberán ser revisados por un abogado y el aviso podrá cambiar a una versión nueva. La versión en inglés sencillo que se muestra en la interfaz es la versión de referencia para el estudiante; esta versión legal en español es su equivalente y se sirve fuera de la interfaz de estudio.

## 11. Contacto

Las cuestiones de privacidad y el ejercicio de los derechos pueden dirigirse al operador a través del canal de contacto indicado en la invitación o en la propia aplicación. La dirección de contacto definitiva se publicará antes de la aprobación de este aviso.
