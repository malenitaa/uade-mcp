# Cobertura de WebCampus e Inscripciones

Qué parte de UADE cubre el MCP, sección por sección. Se arma a partir del menú real de WebCampus
(relevado el 18/10/2026; recorrido completo otra vez el 21/10/2026, incluido el sitio de inscripciones
pestaña por pestaña) y se verifica con `uade-mcp doctor`, que prueba cada fila marcada ✅ contra
una cuenta real sin mostrar datos personales.

El mapa completo de lo que publica UADE (incluido lo que el MCP no lee, el sitio oficial y los huecos
priorizados) está en [INVENTARIO.md](INVENTARIO.md), que se regenera con `scripts/inventario.mjs`.

Leyenda: ✅ cubierto · 🟡 parcial · ⏳ pendiente · ⛔ fuera de alcance a propósito · ↗ sitio externo (no aplica)

## Rol alumno

### Mi cursada

| Sección | Estado | Tool |
|---|---|---|
| Mis Cursos (materias del período, horario, aula, notas, fecha de final) | ✅ | `webcampus_current_courses` |
| Asistencia por materia | ✅ | `webcampus_attendance` |
| Mi Semana por materia (parciales, recuperatorio, final) | ✅ | `webcampus_course_calendar`; `webcampus_save_reminders` las guarda como `.ics` en Downloads/uade-mcp (escribe solo en tu disco) |
| Mi Semana general (`Misemanasel.aspx`) | ⛔ | Falla del lado de UADE; se usa la de cada materia |
| Integrantes: equipo docente | ✅ | `webcampus_teachers` (nunca compañeros) |
| Apuntes y materiales de la materia (Teams → "Materiales de clase") | ✅ | `webcampus_course_materials` (API de SharePoint; lee PDF, Word .docx/.doc, Excel .xlsx/.xls, PPT) y `webcampus_save_material` / `webcampus_save_folder` (guardan una copia, o una carpeta entera, en Downloads/uade-mcp) |
| Novedades del canal General de cada materia (Teams): lo que publica el equipo docente | ✅ | `teams_channel_news` (experimental; navegador propio, `login-teams`) |
| Novedades de cada curso (WebCampus, `NovedadHist.aspx?IdAula=`) | ⏳ | Relevada: en todas las aulas vistas dice "Sin Novedades cargadas", así que no hay un ejemplo con contenido del que escribir el parser. Lo que el docente publica llega por Teams (`teams_channel_news`) |
| Novedades y agenda generales | ✅ | `webcampus_news`: novedades (con adjuntos), agenda completa (`allEvents`) y detalle de cada evento (`eventId`: fecha, hora, sede, texto). Inscribirse al evento queda fuera (escritura) |
| Clases de consulta (`MenuItemId=333`) | ✅ | `webcampus_consultation_classes`: carrera → materias con clases de consulta → grilla. Relevado con la grilla vacía ("Sin Resultados"): las filas se devuelven con los encabezados que tenga |
| Mis actividades (`AgendaEventos/MisActividades.aspx`) | ⛔ | Vacía en las cuentas vistas; son las inscripciones a eventos (escritura) |
| Encuestas | ⛔ | Escritura |
| Consultas (`Atencion.aspx`) | ⛔ | Formulario que manda un mail a soporte: escritura |

### Académico

| Sección | Estado | Tool |
|---|---|---|
| Historial académico y promedio | ✅ | `webcampus_transcript` |
| Correlativas / Planes de estudio | ✅ | `uade_eligible_subjects` lee la página de correlativas del plan; el historial trae el plan completo |
| Asignaturas previas | ✅ | `webcampus_transcript`: por materia, cada acta (cursadas, exámenes, recursa, ausente, final desaprobado) y la "Fecha De Vencimiento" oficial de la regularidad de los finales pendientes (`uade_eligible_subjects` la usa en vez de calcular dos años) |
| Exámenes previos (Excel de novedades) | ✅ | `webcampus_exam_schedule` |
| Calendario académico (PDFs por sede y cuatrimestre) | ✅ | `uade_academic_calendar` |
| Cronogramas de inscripción (PDFs) | ✅ | `uade_academic_calendar` (topic inscripciones). Los cinco PDFs de nivel 1 (info general, MRI, verano, previos, libres) están hechos en Illustrator con fuentes sin mapa de caracteres: pdf.js devuelve un código de control por letra y no hay forma de recuperar el texto (los glifos se llaman `gidNNNNN` hasta dentro de la fuente). Se detecta con `textoLegible` y se devuelven como imagen de sus páginas (pdf.js sobre `@napi-rs/canvas`, dependencia opcional); sin el módulo, con el link. Las listas de materias de nivel 2 (CV por sede, Progra MRI) sí tienen texto; con `query` (nombres de materia: las listas no traen la carrera) y `filter` (sede o tipo) vuelven solo los fragmentos alrededor de cada aparición, y los documentos sin apariciones solo con nombre y link. Los que son imagen o no se pudieron leer vuelven siempre, también con `query`: un PDF que falla se reintenta una vez y, si sigue fallando, viene con el motivo y el link, y la copia local de esa respuesta dura 10 min en vez de una semana |
| Materias Regulares Intensivas (MRI) | ✅ | `webcampus_section` |
| Carreras – Materias | ✅ | `webcampus_section` |
| Información de Materias (programas, `MenuItemId=98`) | ✅ | `webcampus_course_program`: el programa oficial (PDF) de cualquier materia, por código o por nombre dentro del plan propio, sin pasar por los combos de Telerik: `Contenidos/DownloadPrograma.aspx?IdMateria=<código>&VieneDe=P` redirige al PDF (`EsVirtual=True` para la modalidad virtual). Con `query` vuelven las secciones enteras que la mencionan (bibliografía, evaluación, cronograma). La página de la sección en sí (combos) no se lee |
| Materias optativas, Minors, Mención de honor | ✅ | `webcampus_section` (PDFs) |
| Normativa académica, Guía institucional, Lineamientos de IA | ✅ | `webcampus_section` |
| Intercambio estudiantil | ✅ | `webcampus_section` |
| Simulación de equivalencias | ✅ | `pia_equivalence_simulation`: recorre el simulador de PIA en una ventana visible (el acceso seguro lo completa la persona) y devuelve, por año del plan de destino, qué materias se reconocerían, cuáles tienen origen sin aprobar y cuáles no tienen equivalencia. No escribe el legajo ni toca "Imprimir Reporte" |
| Sistema de Admisión (SIA/ENI/ENE) | ✅ | `webcampus_section admision_sia`: nivel de inglés (ENI), avisos de SIA/ENE y la guía de ingreso (PDF) |
| Lista de interesados en abrir una materia | ⛔ | Escritura |

### Inscripciones (inscripciones.uade.edu.ar)

| Sección | Estado | Tool |
|---|---|---|
| Ventanas de inscripción con fechas | ✅ | `uade_enrollment_windows` |
| Novedades, banners y agenda del home | ✅ | `webcampus_news` (+ lectura de lo enlazado). Los banners van como imagen (hasta 20, 1,5 MB cada una): muchos avisos, como cierres de la universidad, están solo en la imagen. Los PDFs enlazados sin texto legible (vestimenta del gimnasio) y los adjuntos de novedades también llegan como imagen. 🟡 *Requisitos de promociones y previos* son fotos JPEG 2000 que el pdf.js de `unpdf` no decodifica: se avisa y se da el link |
| Avisar al proyecto cuando algo se rompe | ✅ opt-in | permiso `reportes.errores`; endpoint `api/mcp-error` en planuade.ar que manda el mail |
| UADE cambia una página | 🟡 | modo degradado: la tool devuelve el texto plano marcado como sin estructura; `doctor --json` programable para detectarlo, y dice qué tools quedaron afectadas (`toolsRotas`) |
| Sesión vencida (cada ~3 h) | ✅ | renovación automática sin ventana desde el perfil del navegador; `uade_login` / `/uade:login` si Microsoft pide algo |
| Aranceles por carrera y turno | ✅ | `uade_tuition` (tabla parseada del PDF oficial; `webcampus_section aranceles_pdf` para el texto) |
| Programación / disponibilidad de clases | ✅ | `webcampus_class_offering` |
| Armar la semana sin solapamientos | ✅ | `webcampus_schedule_planner` (combinaciones de hasta 6 materias, filtros, conflictos). Sin docentes: la programación no los publica |
| Cronograma de inscripción por turno y cantidad de aprobadas (imagen) | ✅ | `uade_enrollment_schedule`: baja la imagen con la sesión y la devuelve como contenido de imagen del MCP (el modelo la lee con visión), con el link, la cantidad de aprobadas de la persona (historial), su turno actual (inferido de los horarios) y las ventanas abiertas; `file=true` la guarda en Descargas para clientes sin visión. OCR local descartado: `tesseract.js` leyó mal los números grandes de la grilla ("12"→"1", "29"→"9", "11"→"Tl") y además baja sus datos de idioma de un host externo. Nada hardcodeado: UADE la cambia cada cuatrimestre y los PDFs de cronogramas (`uade_academic_calendar`) no traen estas fechas |
| Importante, Instructivos y Preguntas Frecuentes del sitio de inscripciones | ✅ | `uade_enrollment_guide`: avisos del momento (con sus imágenes: parte del aviso está solo en la imagen; hasta 6, 1,5 MB cada una), links a los tutoriales y las preguntas frecuentes oficiales (cuándo inscribirse, "adeuda correlativas", "las reglas de validación impiden continuar", packs, optativas, MRI, inglés/ENI); `query` filtra |
| Ayuda (`help.uade.edu.ar`) | ↗ | Aplicación aparte (Angular) cuya API (`helpapi.uade.edu.ar`) responde 401 sin una sesión propia, con Google Analytics y Hotjar. Se devuelve el link |
| Disponibilidad de Clases (`MenuItemId=148`) | ↗ | Solo dice que está en el sitio de inscripciones (la Programación de Clases, `webcampus_class_offering`) |
| Buscar clases en PIA (vacantes, condiciones) | 🟡 | `pia_class_search`: mapeado a partir de un registro de red de la autora (búsqueda, materias, clases, carrito, pantalla de finalizar con el resumen arancelario). Parsers y cliente con tests sobre fixtures; en vivo PIA responde 401 (HTTP Basic, realm uade.edu.ar) al link firmado: falta identificar qué credencial manda el navegador |
| Armar el cuatrimestre y ver la semana | ✅ | `uade_plan_next_term`: elegibilidad + oferta + combinaciones; `view` abre planuade.ar/misemana (datos en el fragmento), `file` deja HTML + `.ics` en `~/Downloads/uade-mcp`. Avisa si la programación publicada es la del cuatrimestre en curso. La misma página arma la semana sin MCP (pegando la Programación de Clases), con el mismo planificador portado a JS |
| Qué puedo cursar / rendir | ✅ | `uade_eligible_subjects` (historial + correlativas de WebCampus) |
| Packs anuales en PIA | ✅ | `pia_pack_search`: abre la ventana de packs como el sitio (`window.open`; el cartel de usuario y clave de PIA lo completa la persona), busca turno y año y abre la lupa de cada pack: vacantes y sus clases (número, materia, día, horario, fechas, cuatrimestre, régimen de evaluación). Nunca toca el carrito (test estático). Probado en vivo el 07/12/2026 y contra fixtures en un Chromium real |
| Inscripción en PIA | 🟡 por diseño | `pia_prepare_enrollment` (resumen de materia o previo) + `uade_open_enrollment_site` (ventana con sesión) + `pia_add_to_cart` (permiso `pia.carrito`: recorre PIA en esa ventana, pide confirmación con lo que PIA muestra y agrega al carrito; materias → se detiene en la pantalla final con el Resumen Arancelario (`inscripcionespia`); exámenes previos → en "Terminos y Condiciones", un Continuar antes de "Cálculo de Aranceles" (`pia.uade.edu.ar`, otra app, probada en vivo el 02/11/2026)). Los términos, Continuar y Finalizar los aprieta la persona, siempre; no hay código que lo haga. Probado contra fixtures en un Chromium real |
| Bajas y cambios | ⛔ | Decisión de producto |

### Administrativo

| Sección | Estado | Tool |
|---|---|---|
| Cuenta corriente | ✅ | `webcampus_account_balance`: deuda vencida, "Facturado a Vencer" (vencimiento, monto, desglose de la factura y total), pagos con desglose. Una tabla de cuenta con un id desconocido sale cruda en `otras` y `doctor` la marca como aviso |
| Aranceles | ✅ | `webcampus_section` |
| Mis comprobantes | ✅ | `webcampus_section` |
| Marcaciones (ingresos al edificio) | ✅ | `webcampus_section` |
| Becas, Ayuda al estudiante (con los PDFs de talleres de AYUES), Deportes, Housing | ✅ | `webcampus_section` (sigue los PDFs públicos de `dre.uade.edu.ar` que enlaza la página, también detrás del link corto `comunicacion.short.gy`: la guía de Becas) |
| Wi-Fi (página y guías por sistema operativo) | ✅ | `webcampus_section` (wifi) |
| Códigos de conducta y vestimenta, Compromiso UADE, Protocolo | ✅ | `webcampus_section` |
| Números ante emergencias | ✅ | `webcampus_section emergencias`: el PDF está dibujado (trazos, sin texto ni fotos), así que va como imagen de sus páginas. Es el mismo camino que todo PDF sin texto legible en `webcampus_section`, `webcampus_news link=` y `uade_academic_calendar`: texto si se lee; si no, las fotos de un escaneo o las páginas dibujadas; si nada sale, un aviso con el link |
| Certificado de alumno regular (`MenuItemId=128`) | ⛔ | Genera el PDF con un postback (acción con efecto, no lectura). El agente explica cómo sacarlo: Administrativo > Certificado de Alumno Regular, elegir la carrera, "Imprimir certificado"; solo con al menos una materia en curso |
| Pagos, débito automático, datos personales, trámites, documentación | ⛔ | Lista negra |
| Buscador de personas | ⛔ | Datos de terceros |
| Reservas de turnos (Media Labs, láser, fotografía) | ⛔ | Escritura |
| Mail UADE, Biblioteca, Videoclases, Parking, UADE Hub, CV | ↗ | Sitios externos |

### Microsoft 365

| Sección | Estado | Tool |
|---|---|---|
| Borradores de mail (Outlook web) | ✅ | `email_compose_draft` (no envía) |
| Leer mail, tareas de Teams | ⏳ | Depende de que UADE permita autorizar una app de Microsoft |

### Sitio público (www.uade.edu.ar)

| Sección | Estado | Cómo |
|---|---|---|
| Cronograma de becas, reinscripciones, preguntas frecuentes, pasantías, búsquedas laborales, intercambio, admisión, carreras | ✅ | `uade_website`: busca la página en el sitemap y la lee, con hasta 3 PDFs del sitio o de `dre.uade.edu.ar` (los que no tienen texto legible van como imagen). Si no coincide con WebCampus, vale WebCampus y la respuesta agrega "en uade.edu.ar indica …, mejor consultarlo" |
| Modalidades de pago y otras páginas de pagos | ⛔ | La lista negra del MCP no deja pedirlas |

## Rol docente

⏳ **Sin relevar.** Hace falta una sesión con una cuenta docente real (que inicie sesión la persona
docente, nunca con credenciales prestadas). Hay señales de vistas por rol en WebCampus
(`VistaAlumno=true`, `EsAlumno=1`, botón "Director de Carrera"). Plan: primero solo lectura (cursos,
alumnos inscriptos, asistencia y notas cargadas); la carga de notas y asistencia, recién después,
con permiso propio y confirmación por cada acción.

## Cómo se mantiene

- Cada parser exige un elemento de la página que siempre está: si UADE cambia el HTML, el MCP
  responde "UADE cambió la página X" en vez de devolver datos vacíos (`test/guards.test.ts`).
- Requiere Node 22.12 o más nuevo: el bundle de pdf.js que trae unpdf 1.9 usa `Iterator` (Node 22+), así
  que en Node 20 ningún PDF se leía desde ese bump y no se notó porque ningún test ejercitaba `leerPdf`
  en CI. Ahora sí (`legible.test.ts`), el CI corre en Node 22 y 24, y el CLI y el servidor frenan al
  arrancar con un mensaje claro si Node es más viejo (`src/node-version.ts`).
- `uade-mcp doctor` prueba todo lo marcado ✅ contra una cuenta real y muestra solo conteos. Cada prueba dice qué tools cubre; un test (`test/doctor.test.ts`) exige que toda tool registrada tenga prueba o un motivo para no tenerla (`TOOLS_SIN_PRUEBA`), así una tool nueva no queda sin vigilar.
- `npm run evals` (`evals/preguntas.json` + `evals/correr.mjs`) mide si un modelo elige la tool y los
  argumentos correctos ante preguntas de alumno, incluidas las de frontera entre tools parecidas y las que no
  deberían llamar ninguna. Corre con más de un modelo y señala las preguntas donde el chico falla y el capaz
  no: ahí hay que mejorar nombres o descripciones. Corre con `ANTHROPIC_API_KEY` (API) o con
  `--motor claude-code` (`claude -p` con la suscripción de Claude Code, tools negadas sin ejecutarse); se
  corre a mano antes de cada versión, no en CI.
- Lo que UADE publica como imagen (cronograma de inscripción, PDFs escaneados) o como PDF sin texto
  legible (cronogramas de inscripción) se devuelve como contenido de imagen del MCP para que el modelo
  lo lea; no se transcribe con OCR ni se carga a mano. `doctor` mide legibilidad de verdad
  (`textoLegible`) y lista los PDFs que quedaron ilegibles.
- Los fixtures de `test/fixtures/` son sintéticos: reproducen la estructura relevada con datos inventados.
