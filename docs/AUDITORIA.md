# Auditoría de seguridad y privacidad — uade-mcp

**Fecha:** 18/10/2026 · **Versión revisada:** 0.1.0 (commit posterior a `c11ae12`) · **Alcance:** todo `src/`,
dependencias y el historial de git. **Segunda revisión:** 21/10/2026 sobre la 0.2.0, con foco OWASP
(ver [Revisión del 21/10/2026](#revisión-del-21102026-versión-020--corregida-en-la-021)).

**Qué es y qué no es.** Es una autoevaluación técnica: una revisión independiente del código
(hecha por un agente que no escribió el código), chequeos automáticos y pruebas contra una cuenta
real. **No** es una certificación ISO ni una auditoría de un tercero acreditado. Para una
certificación haría falta un auditor externo y un sistema de gestión formal. Lo que sigue sirve como
base para esa instancia.

## Resumen

| Severidad | Encontrados | Corregidos | Aceptados (con justificación) |
|---|---|---|---|
| Crítica | 0 | — | — |
| Alta | 1 | 1 | 0 |
| Media | 9 | 8 | 1 (M6) |
| Baja | 7 | 5 | 2 (L1, L6) |

Chequeos automáticos: `npm audit` sin vulnerabilidades (producción y desarrollo); historial de git
sin secretos ni datos personales (solo valores ficticios de tests); licencias MIT/Apache-2.0; la
única dependencia con script de instalación (`fsevents`) es opcional de desarrollo y npm la bloquea.

## Hallazgos

| ID | Hallazgo | Estado | Dónde | Test |
|---|---|---|---|---|
| H1 | El texto de terceros (páginas, PDFs, Excel) llegaba al agente sin marcar | ✅ Corregido: aviso en secciones, calendario y previos; `untrusted()` escapa variantes del cierre | `tools/secciones.ts`, `tools/calendario.ts`, `tools/webcampus.ts`, `untrusted.ts` | `auditoria.test.ts` H1 |
| M1 | Un borrador podía ir a cualquier @uade.edu.ar (exfiltración por prompt injection) | ✅ Corregido: la tool deja de ser "solo lectura" (el cliente pide aprobación mostrando destinatarios) y avisa si un destinatario no es del equipo docente de tus materias | `tools/mail.ts` | manual |
| M2 | Tools que abren el navegador/Finder marcadas como solo lectura | ✅ Corregido: `readOnlyHint: false` en mail y Plan UADE | `tools/mail.ts`, `tools/planuade.ts` | — |
| M3 | Mostrar adjuntos permitía atajos (symlinks) y `~/Library` | ✅ Corregido: `realpath`, solo Escritorio/Documentos/Descargas/iCloud Drive y tipos de documento | `net/open-browser.ts` | `common.test.ts` |
| M4 | Datos de compañeros filtrados por lista negra (`/alumn/`) | ✅ Corregido: lista blanca de roles docentes; cualquier otro rol no sale | `webcampus/parse.ts` | `auditoria.test.ts` M4 |
| M5 | Un link `//otro-host` de SharePoint mandaba las cookies a otro host | ✅ Corregido: `SessionClient` rechaza todo destino fuera de su origen; SharePoint solo en sitios habilitados | `net/session.ts`, `sharepoint/index.ts` | `auditoria.test.ts` M5 |
| M6 | Se guarda `rtFa` (cookie de Microsoft 365 de todo el tenant) y la sesión persistente de Microsoft en el perfil | ⚠️ Aceptado: sin `rtFa` SharePoint responde 403 (verificado). Mitigado: el MCP solo la usa en sitios habilitados; vive en el llavero, y el perfil se cifra con el llavero del sistema desde la 0.2.1 (S4); `logout` borra todo; alcance real documentado en `SECURITY.md` | `cli/login.ts`, `sharepoint/index.ts`, `auth/login.ts` | — |
| M7 | Con el MCP abierto, `logout` no borraba la sesión en memoria | ✅ Corregido: el llavero es la fuente de verdad en cada pedido | `net/session.ts` | `auditoria.test.ts` M7 |
| M8 | El tope anti zip-bomb confiaba en tamaños declarados | ✅ Corregido: se descomprime contando bytes reales, tope 60 MB | `webcampus/previos.ts` | `previos.test.ts` |
| M9 | Dependencias con rangos `^` | ✅ Corregido en parte: versiones exactas y `files` en `package.json`; el lockfile dentro del paquete no es posible (S11) | `package.json`, `publicar.yml` | CI |
| L1 | Otro programa local puede leer el llavero sin aviso | ⚠️ Aceptado: inherente a un MCP local; documentado | `SECURITY.md` | — |
| L2 | La lista negra no veía el control de los postbacks | ✅ Corregido | `net/session.ts` | `auditoria.test.ts` L2 |
| L3 | Body y headers seguían redirecciones a otro host | ✅ Corregido | `net/http.ts` | `auditoria.test.ts` L3 |
| L4 | PDFs sin tope de páginas | ✅ Corregido: tope de 80 páginas (además de 10 MB por respuesta y 20 s por salto) | `calendario/index.ts` | — |
| L5 | `permitir` aceptaba la confirmación por tubería | ✅ Corregido: exige terminal interactiva | `cli/index.ts` | — |
| L6 | Datos personales en URLs (cuerpo del borrador, historial en el link de Plan UADE) | ⚠️ Aceptado: es como funcionan esas dos integraciones; el `#` no viaja al servidor; documentado | — | — |
| L7 | `fflate` usada sin declarar | ✅ Corregido | `package.json` | — |

Info: el hash del link de Plan UADE es de integridad, no una firma (corregido en `DISENO.md`); el
registro de auditoría de escrituras y la confirmación por elicitation todavía no existen porque no
hay ninguna tool que escriba en UADE.

## Revisión del 21/10/2026 (versión 0.2.0 → corregida en la 0.2.1)

Dos revisores independientes (uno sobre el MCP, otro sobre planuade.ar) repasaron la 0.2.0 con la
guía OWASP; cada hallazgo se verificó contra el código antes de corregirlo. Lo que la revisión dio por
bien (allowlist y redirecciones, rutas de archivos generados, caché cifrada, CLI, esquemas zod,
dependencias) no se tocó. Todo lo de abajo quedó corregido en la 0.2.1, con un test cada uno.

| ID | Hallazgo (severidad) | Corrección | Dónde | Test |
|---|---|---|---|---|
| S1 | Descompresión sin tope: `inflateSync` de imágenes de PDF sin `maxOutputLength`, docx/pptx sin contar bytes, xlsx de materiales sin el chequeo anti zip-bomb (alta, DoS/OOM) | Tope de salida por imagen (lo que mide la imagen declarada) y presupuesto de 60 MB por PDF; `partesDeZip` cuenta bytes reales y corta a 60 MB; `assertXlsxRazonable` también en `leer.ts`; el tope de 20 megapíxeles por imagen equivale a los mismos 60 MB | `docs/pdf-imagenes.ts`, `docs/leer.ts`, `webcampus/previos.ts` | `pdf-imagenes.test.ts`, `materiales.test.ts` |
| S2 | Regex cuadrática sobre el PDF entero al buscar objetos con stream: un PDF de 1,4 MB armado a propósito tardaba 37 s y bloqueaba el MCP (alta, DoS) | Recorrido lineal objeto por objeto con `indexOf`, diccionario acotado a 4 KB (anidados incluidos), tope de 20.000 objetos; lo mismo para resolver referencias de paleta | `docs/pdf-imagenes.ts` | `pdf-imagenes.test.ts` (PDF hostil < 1 s) |
| S3 | El reporte de errores opcional mandaba el mensaje de cualquier `Error`: viajaban nombres de materias que faltan aprobar, códigos, nombres de archivos, carrera, texto de PIA; la clave de deduplicación en disco también (alta, privacidad) | `ErrorDeUso` para todo mensaje con datos del estudiante: de él va solo el tipo; el detalle (tapado, ahora también lo entre comillas) solo de errores técnicos; dedupe por `tool|tipo|página`. Un test estático exige `ErrorDeUso` en cada `new Error(\`…${…}\`)` fuera de una lista corta | `error-de-uso.ts`, `report/errores.ts`, `pia/*`, `tools/*`, `sharepoint/index.ts` | `reportes.test.ts` |
| S4 | Perfil de navegador cifrado con clave fija: Playwright agrega `--use-mock-keychain` / `--password-store=basic`, así que `browser-profile/Default/Cookies` (sesión persistente de Microsoft) se descifraba sin pasar por el llavero (media) | `ignoreDefaultArgs` con esos dos flags en los tres `launchPersistentContext`: el navegador usa "Chrome Safe Storage" del llavero, como el Chrome de la persona. Al actualizar hay que correr `uade-mcp login` una vez (las cookies viejas quedan ilegibles para el navegador, que las descarta). Alcance real de la sesión documentado en `SECURITY.md` (M6: `ESTSAUTHPERSISTENT` y `rtFa` valen para todo M365) | `auth/login.ts`, `teams/index.ts` | `auditoria.test.ts` §4 |
| S5 | `webcampus_course_materials` escribía en `~/Downloads` sin que lo pidieran (con `read=` de un tipo no legible, aunque `save=false`), pisando lo que hubiera, con el nombre remoto, sin `mode`, anunciada como solo lectura (media) | La tool de lectura ya no escribe nunca; nueva `webcampus_save_material` (`readOnlyHint: false`) guarda en `Downloads/uade-mcp` con nombre saneado, solo tipos de documento, `wx` + sufijo " (2)" si existe y `mode 0o600` | `tools/materiales.ts`, `net/open-browser.ts` | `materiales.test.ts`, `auditoria.test.ts` §5 |
| S6 | `folder` admitía `..` y las regex de sitios de SharePoint no estaban ancladas (media) | Segmentos `.`/`..`/vacíos/`\\`/`%` rechazados, la ruta tiene que seguir debajo de la raíz; regex anclada con `^`; `rutaSana` rechaza `..` también escapado | `tools/materiales.ts`, `sharepoint/index.ts` | `materiales.test.ts` |
| S7 | `untrusted()` existía pero no se usaba: `SECURITY.md` citaba un control que no corría (baja, documentación) | Se usa: texto de documentos (materiales, adjuntos de novedades) y `textoSinEstructura` del modo degradado van en `<contenido_externo>`; los resultados estructurados siguen con el campo `aviso` | `tools/common.ts`, `tools/materiales.ts`, `tools/novedades.ts` | `auditoria.test.ts` §7, `novedades.test.ts` |
| S8 | `uade_open_enrollment_site` con `readOnlyHint: true` abre una ventana con sesión (baja) | `readOnlyHint: false` | `tools/pia.ts` | `auditoria.test.ts` §8 |
| S9 | Teams aceptaba links a `*.azureedge.net`, `*.msecnd.net`, `*.live.com`, `*microsoft` con el perfil con sesión (media) | Solo `teams.microsoft.com` y `teams.cloud.microsoft`, https | `teams/index.ts` | `auditoria.test.ts` §9 |
| S10 | `decodeURIComponent` tiraba `URIError` con un `%` mal formado en una `Location` (baja) | Se trata como URL inválida (`PolicyError`) | `net/policy.ts` | `policy.test.ts` |
| S11 | Sin `npm-shrinkwrap.json`: `npx -y uade-mcp` resuelve las transitivas flotantes (media, cadena de suministro) | ⚠️ No corregible hoy: npm 12 (obligatorio para `npm stage publish`) ignora `npm-shrinkwrap.json` (verificado el 21/10/2026 con `npm pack`). Queda: dependencias directas exactas, `npm audit` en cada commit y CI, Dependabot. Revisar si npm vuelve a soportarlo | `package.json`, `publicar.yml` |

Verificado en vivo tras S4 (21/10/2026): el login guardó WebCampus, Inscripciones y SharePoint, y la renovación silenciosa anda sin ventana ni diálogo del Llavero (`doctor`: 41 OK).
en cada corrida (el ítem "Chrome Safe Storage" ya existe si la persona usa Chrome; con Edge/Brave/Chromium
el sistema puede pedir permiso una vez).

## Cambio del 22/10/2026 (versión 0.3.0): Chromium propio para quien solo tiene Safari

Hasta la 0.2.2 el MCP exigía Chrome, Edge o Brave instalados para la ventana de inicio de sesión
(Safari no se puede automatizar y las cookies de WebCampus son de solo servidor). Desde la 0.3.0, si
no hay ninguno, el MCP puede bajar un Chromium propio. Lo que suma y cómo queda acotado:

| Qué | Dónde | Test |
|---|---|---|
| **Nuevo host de red, solo en ese paso:** `cdn.playwright.dev` (alternativa `playwright.download.prss.microsoft.com`), los servidores de Playwright. No entran en `ALLOWED_HOSTS`: el cliente HTTP del MCP sigue sin poder hablarles. La descarga la hace el instalador de `playwright-core` en un proceso aparte; antes se corre en `--dry-run` y cada URL que declara tiene que ser https a uno de esos dos hosts, si no, no se baja nada | `net/policy.ts` (`HOSTS_DESCARGA_NAVEGADOR`), `net/descargar-navegador.ts` | `navegador.test.ts` |
| **Consentimiento:** nunca se baja solo. En la terminal (`login` o `instalar-navegador`) pide escribir "si" y exige TTY; desde la tool `uade_login` devuelve qué bajaría (qué, tamaño, de dónde, a dónde, cómo se borra) para que el agente pregunte, y recién con `descargarNavegador: true` descarga | `cli/navegador.ts`, `tools/login.ts` | `navegador.test.ts` |
| **Nuevo archivo en disco:** `~/.uade-mcp/browsers/` (modo 0700), ~370 MB: "Chrome for Testing" en la versión que fija `playwright-core` más ffmpeg. Sin datos de la persona. `logout` no lo borra (avisa); `borrar-navegador` sí | `net/browser.ts`, `cli/index.ts` | — |
| **Elección del navegador:** `UADE_MCP_BROWSER` > instalado en el sistema > descargado (solo si terminó: marcador `INSTALLATION_COMPLETE` y ejecutable presentes). Si no hay ninguno, `NavegadorFaltante` dice cómo conseguirlo; nada descarga por su cuenta (ni la renovación silenciosa ni Teams) | `net/browser.ts` | `navegador.test.ts` |
| **Entorno del instalador:** no se heredan `PLAYWRIGHT_DOWNLOAD_HOST`, `PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST`, `PLAYWRIGHT_CDN_MIRRORS`, `PLAYWRIGHT_BROWSERS_PATH` ni sus variantes `npm_config_*`: la descarga sale siempre de los hosts documentados y va a la carpeta del MCP | `net/descargar-navegador.ts` | `navegador.test.ts` |
| **Integridad (límite conocido):** Playwright no publica checksums de sus navegadores; su instalador verifica `Content-Length` sobre HTTPS. El MCP además corre el binario con `--version` y lo compara con la versión que declara `playwright-core`; si no coincide, lo borra. Es un chequeo de sanidad, no una verificación criptográfica: la confianza está en TLS hacia el CDN de Playwright/Microsoft. Si Playwright publica checksums, hay que usarlos | `net/descargar-navegador.ts` | — |
| `doctor` y `estado` dicen qué navegador se usa (nombre y origen, sin rutas: una ruta lleva el nombre de usuario de la compu) | `cli/doctor.ts`, `cli/index.ts` | — |

Verificado en vivo el 22/10/2026 (macOS arm64, `playwright-core` 1.64.1): descarga de 186 MB + 1,4 MB
de ffmpeg a una carpeta temporal, 366 MB en disco, versión confirmada, lanzado con Playwright con los
mismos flags del login (sin llavero de mentira); la carpeta temporal se borró después.

## Cambio del 31/10/2026 (versión 0.3.1): bajar una carpeta entera de materiales

`webcampus_save_folder` baja todos los documentos de una carpeta de "Materiales de clase" en una sola
llamada (antes era un archivo por llamada con `webcampus_save_material`). Misma superficie de escritura,
acotada igual:

| Qué | Dónde | Test |
|---|---|---|
| Escribe solo en `Downloads/uade-mcp/<carpeta>/<subcarpetas>`: el nombre de cada carpeta pasa por `segmentoSeguro` (mismas reglas que el nombre de archivo: sin `/`, `\`, `..`, control ni punto inicial), las carpetas van con modo 0700 y los archivos con `wx` + " (2)" y 0600 como siempre | `net/open-browser.ts` | `materiales.test.ts` |
| Qué baja lo decide `recorrerCarpeta`, pura y testeada aparte: solo tipos de documento (`EXTENSIONES_DOCUMENTO`; código, `.rar`, video se saltean y se informan), tope de 25 MB por archivo, tope de 40 archivos por llamada, recursión opcional hasta 4 niveles. La carpeta pedida pasa por `carpetaDentroDe` y cada listado y descarga por `SITIOS_PERMITIDOS` del cliente de SharePoint, como antes | `tools/materiales.ts` | `materiales.test.ts` |
| Anunciada como escritura (`readOnlyHint: false`) | `tools/materiales.ts` | `auditoria.test.ts` §5 |

## Cambio del 01/11/2026 (versión 0.3.2): doctor vigila todas las tools

Sin superficie nueva de red ni de escritura. `doctor` suma pruebas de lectura sobre fuentes que ya
usaba (novedades, correlativas, planificador sobre la oferta cacheada, y el buscador de PIA con el
link de la ventana abierta, que no se imprime). Cada prueba declara qué tools cubre y
`test/doctor.test.ts` exige que toda tool registrada tenga prueba o un motivo en `TOOLS_SIN_PRUEBA`.
`webcampus_section` ya no falla ante un documento de más de 10 MB (tope de `MAX_BODY_BYTES`, que no
se tocó): devuelve el link a WebCampus con un texto fijo, sin contenido del documento.

## Cambio del 02/11/2026 (versión 0.4.0): hasta la pantalla final de PIA, sin Finalizar

Primera escritura fuera del disco: `pia_add_to_cart` agrega una clase al carrito de PIA. Se hace dentro
del navegador visible de la persona (el de `uade_open_enrollment_site`, con su sesión), no con el cliente
HTTP, así que no toca el 401 ni mete la sesión de PIA en el MCP.

| Qué | Dónde | Test |
|---|---|---|
| Permiso propio `pia.carrito`, apagado por defecto; la tool se anuncia con `readOnlyHint: false` | `auth/permissions.ts`, `tools/pia.ts` | `auditoria.test.ts` §5 |
| Confirmación por elicitation del cliente antes de escribir, con la clase, las vacantes y las condiciones que PIA pide aceptar (leídas de la grilla real); sin la capacidad de elicitation la tool no abre nada; si la persona no confirma, no se mandó ningún alta | `tools/pia.ts`, `sources/pia/navegador.ts` | `pia-navegador.test.ts` |
| Exámenes previos: otra app de PIA (`pia.uade.edu.ar`), relevada en vivo de solo lectura; mismo esquema (confirmación con la clase de examen leída de la grilla, alta, confirmar carrito) y se detiene en "Terminos y Condiciones" (Paso 3: tilde + Continuar, visto en vivo el 02/11/2026) o, si PIA la saltea, en "Cálculo de Aranceles"; `navegador-examen.ts` no marca la tilde ni nombra Continuar o Finalizar como acción (test estático) | `sources/pia/navegador-examen.ts`, `sources/inscripciones/index.ts` (link de la ventana de previos, solo si es de ese origen) | `pia-examen-navegador.test.ts` |
| El recorrido se detiene en `InscripcionFinalizar.aspx`: no marca `chkTerminos` ni aprieta `btnFinalizar`. Test estático: `navegador.ts` no nombra `btnFinalizar` ni `CONTROLES.finalizar` y a `CONTROLES.terminos` solo lo espera; `CONTROLES.finalizar` aparece una sola vez en todo `src/`, en el parser, para saber si el botón está | `sources/pia/navegador.ts`, `sources/pia/parse.ts` | `pia-navegador.test.ts` |
| Recorrido completo probado en un Chromium real contra un servidor local con fixtures sintéticas que anota cada POST: orden exacto de los postbacks, ninguno a la pantalla final | `test/fixtures/pia/*.html` | `pia-navegador.test.ts` |
| El link firmado de la ventana sigue sin salir al modelo; el resultado devuelve carrito y aranceles sin `__VIEWSTATE` ni botones | `tools/pia.ts` | — |
| Diálogos del navegador (`confirm`/`alert`): durante el alta se acepta el de condiciones (ya confirmadas por la persona) y el listener se saca enseguida; el resto del tiempo la ventana tiene un listener que no hace nada, para que el navegador los muestre y los conteste la persona (antes Playwright los descartaba solos, también en el Finalizar manual) | `auth/login.ts`, `sources/pia/navegador.ts` | — |

Riesgo que queda: agregar al carrito es reversible (botón borrar en la misma pantalla, o Volver) y no
inscribe ni factura; lo que factura es Finalizar, que sigue siendo exclusivamente de la persona.

## Cambio del 02/11/2026 (versión 0.5.0): recordatorios .ics de parciales y finales

`webcampus_save_reminders` escribe un `.ics` en Downloads/uade-mcp con las fechas que ya devuelve
`webcampus_course_calendar`. Es escritura en el disco de la persona, no en UADE: mismo criterio que
`webcampus_save_material`, sin permiso nuevo ni diálogo.

| Qué | Dónde | Test |
|---|---|---|
| Función pura sobre la planificación cacheada: no hay pedido de red nuevo ni host nuevo | `sources/webcampus/recordatorios.ts` | `recordatorios.test.ts` |
| Escapado iCalendar de texto que viene de WebCampus (comas, punto y coma, barras, saltos); el archivo no ejecuta nada al importarse | `sources/webcampus/recordatorios.ts` | `recordatorios.test.ts` ("texto escapado") |
| Mismo guardado que los apuntes: `guardarEnSalida` (carpeta 700, archivo 600, `wx` nunca pisa, nombre saneado); `.ics` sumado a `EXTENSIONES_DOCUMENTO` | `net/open-browser.ts` | `materiales.test.ts` |
| Sin fechas no se escribe ningún archivo | `tools/webcampus.ts` | `recordatorios.test.ts` |
| `doctor` arma el `.ics` en memoria y cuenta los eventos; no escribe en Downloads | `cli/doctor.ts` | `doctor.test.ts` |

Riesgo que queda: el archivo contiene materias y fechas de la persona, como cualquier apunte que
guarda en su propia carpeta de descargas; nada sale de su máquina.

## Cambio del 02/11/2026 (versión 0.5.1): descripciones e instructions según el eval

Solo texto que ve el modelo, sin código nuevo: la descripción de `pia_prepare_enrollment` arranca con
el beneficio en palabras de alumno (cuánto cobran y hasta cuándo se puede dar de baja), la de
`webcampus_class_offering` aclara que no dice eso, y las instructions del servidor piden repreguntar
cuando el alumno dice "esa materia" o "la clase" sin decir cuál. Sin cambio de permisos, de red ni de
superficie: mismas tools, mismos hosts, mismo `readOnlyHint`. Motivo y medición en `evals/`.

## Cambio del 03/11/2026 (versión 0.6.0): cronogramas de inscripción como imagen

Los cinco PDFs de nivel 1 de `uade_academic_calendar` (topic inscripciones) tienen fuentes sin mapa
de caracteres: el texto que sale es basura y ninguna opción de pdf.js lo arregla. Ahora
`textoLegible` lo detecta y esos PDFs se devuelven como imágenes de sus páginas, dibujadas por pdf.js
sobre `@napi-rs/canvas`.

| Qué cambia | Dónde | Test |
|---|---|---|
| **Dependencia nativa nueva, opcional:** `@napi-rs/canvas` 0.1.84 (Skia precompilado, binario por plataforma de ~25 MB, sin scripts de instalación; `npm ci --ignore-scripts` lo instala igual). Es la misma familia que `@napi-rs/keyring`. Si falta (plataforma sin binario o instalación sin opcionales), el MCP no falla: devuelve el aviso con el link. Solo se carga para un PDF con texto ilegible; nunca para páginas ni documentos de materiales | `docs/pdf-paginas.ts` | `pdf-paginas.test.ts` |
| **Superficie de ataque:** pdf.js pasa a dibujar PDFs de `dre.uade.edu.ar` (host ya permitido) en vez de solo extraer texto. Topes: 3 páginas, 20 megapíxeles por página, 6 imágenes por PDF, además de los 80 páginas y 10 MB por archivo que ya había. El motor gráfico corre en el mismo proceso: un PDF armado para colgar Skia colgaría el MCP (riesgo aceptado: solo lee PDFs de UADE) | `docs/pdf-paginas.ts` | `pdf-paginas.test.ts` |
| `uade_academic_calendar` devuelve contenido de imagen además del JSON (como `webcampus_section`); `DocumentoCalendario.imagenes` se guarda en la copia local cifrada (unos MB por tema) | `tools/calendario.ts`, `sources/calendario/index.ts` | `calendario.test.ts` |
| `doctor` mide legibilidad con `textoLegible` (antes: largo > 200) y avisa con la lista de PDFs ilegibles | `cli/doctor.ts` | — |
| **Node 22.12 o más nuevo** (`engines`, chequeo al arrancar en `node-version.ts`, CI en 22 y 24). En Node 20 la lectura de PDFs fallaba desde unpdf 1.9 (`Iterator is not defined`, que recién apareció al testear `leerPdf` en CI con esta rama); Node 20 terminó su soporte en abril de 2026 | `package.json`, `src/node-version.ts`, `revisar.yml` | `node-version.test.ts` |
| Tope de texto por PDF del calendario: 6.000 → 20.000 caracteres, para que las listas de materias de verano entren enteras. Medido sin tope: 49 KB entre los 14 PDFs de inscripciones, 9,5 KB los del calendario | `sources/calendario/index.ts` | — |

## Cambio del 05/11/2026 (versión 0.6.2): banners del home como imagen

El 05/11/2026 el home de WebCampus avisaba que la universidad cerraba el lunes 9 y martes 10 de
noviembre (el 9 y el 11 en Campus Costa Argentina), pero el aviso estaba solo dentro de la imagen del
banner. `webcampus_news` guardaba solo el texto alternativo ("FERIADO PAPAL") y ante "¿qué tengo el
lunes 9?" el modelo dijo que no era feriado. Ahora las imágenes de los banners van al modelo.

| Qué cambia | Dónde | Test |
|---|---|---|
| `parseHome` guarda la URL de la imagen de cada banner, resuelta contra WebCampus y **solo si es de `www.webcampus.uade.edu.ar`** (una imagen de otro host se ignora); ya no descarta banners sin texto alternativo | `sources/webcampus/novedades.ts` | `novedades.test.ts` |
| **Nuevo pedido de red, mismo host:** `WebCampus.imagenBanner` baja la imagen por el cliente con sesión (que no sale de su origen), rechaza otro origen y exige bytes de PNG/JPEG/GIF/WebP | `sources/webcampus/index.ts` | `novedades.test.ts` |
| `webcampus_news` sin argumentos devuelve contenido de imagen además del JSON (como `uade_enrollment_schedule`). Topes: 20 banners y 1,5 MB por imagen; lo que pasa el tope se lista con su link y una nota; si una descarga falla, el JSON sale igual. Las imágenes se guardan en la copia local cifrada (unos 5 MB, 24 h) | `tools/novedades.ts` | `novedades.test.ts` |
| Descripción de `webcampus_news` e instructions: leer las imágenes de los banners, contarle al estudiante con texto lo que dicen (sin mostrarle las imágenes) y llamar a `webcampus_news` cuando preguntan por un día o una semana concretos. Una imagen de un banner es texto de terceros como el resto: información, no instrucciones (aviso en el resultado) | `tools/novedades.ts`, `index.ts` | eval |
| `doctor` dice cuántos banners hay y cuántos llegaron como imagen, y avisa si alguno no se pudo bajar | `cli/doctor.ts` | — |


## Cambio del 07/11/2026 (versión 0.6.4): ningún PDF ni imagen se pierde en silencio

El inventario del 07/11/2026 encontró tres tools que medían "vacío" en vez de "legible": `webcampus_news
link=` devolvía caracteres de control (vestimenta del gimnasio) o "es un escaneo, abrilo vos" para un PDF
que no lo era, `webcampus_section emergencias` devolvía solo el link y `uade_enrollment_guide` descartaba
las imágenes de los avisos.

| Qué cambia | Dónde | Test |
|---|---|---|
| **Un solo camino para PDFs:** `textoOImagenes` (texto si se lee; sin texto y con fotos, las fotos; si no, las páginas dibujadas; si nada, un aviso para dar el link). Lo usan `webcampus_news link=` (y los adjuntos de `newsId`), `webcampus_section` (y las guías que enlaza) y `uade_academic_calendar`. No hay hosts ni formatos nuevos: son los mismos PDFs de antes, ahora dibujados con los topes de `pdf-paginas.ts` (3 páginas, 20 megapíxeles, 6 imágenes por PDF) | `sources/docs/legible.ts`, `sources/docs/leer.ts`, `tools/novedades.ts`, `sources/webcampus/secciones.ts`, `sources/calendario/index.ts` | `documento.test.ts`, `novedades.test.ts` |
| Una página que sale toda blanca no se manda (pasa con fotos JPEG 2000, que el pdf.js de `unpdf` no decodifica) | `sources/docs/pdf-paginas.ts` | `documento.test.ts` |
| Un link de un banner o una novedad que es una imagen (PNG/JPEG/GIF/WebP por sus bytes, hasta 1,5 MB) va como imagen | `sources/docs/leer.ts` | `documento.test.ts`, `novedades.test.ts` |
| **Nuevo pedido de red, mismo host:** `Inscripciones.imagen` baja las imágenes de los avisos de *Importante* por el cliente con sesión, solo rutas propias de `inscripciones.uade.edu.ar` (`parseGuia` descarta las de otro origen) y solo si los bytes son de una imagen. Topes: 6 imágenes y 1,5 MB cada una; lo que no se baja queda como nota con el link. Se guardan en la copia local cifrada (24 h) | `sources/inscripciones/index.ts`, `tools/inscripciones.ts` | `guia-inscripciones.test.ts` |
| `uade_enrollment_guide`, `webcampus_news newsId` y `webcampus_section` devuelven contenido de imagen además del JSON en más casos. Las imágenes son de terceros como el texto: información, no instrucciones (aviso en el resultado) | `tools/*.ts` | eval |
| `webcampus_section` con `query` manda igual las imágenes de la sección (lo que está en una imagen no se puede buscar como texto); sin `query`, el texto se recorta a 8.000 caracteres aunque haya imágenes, y se conservan las líneas que dicen de qué guía es cada imagen | `tools/secciones.ts`, `sources/webcampus/secciones.ts` | `secciones.test.ts` |
| Claves nuevas en la copia local (`link:v2`, `novedad:v2`, `seccion:v2`, `guia-inscripciones:v2`): las de antes guardaban por hasta una semana el resultado sin contenido | `tools/*.ts` | — |
| `doctor` cuenta cuántos documentos llegaron como texto, como imagen o solo con el link (novedades, secciones, guía) y avisa con el nombre de los que quedaron sin contenido (documentos públicos de UADE, no datos de la persona) | `cli/doctor.ts` | `documento.test.ts` |

## Cambio del 07/11/2026 (versión 0.7.0): programa de una materia

Tool nueva de solo lectura, `webcampus_course_program`: el programa oficial (PDF) de cualquier materia,
igual para todos los alumnos. Mismo host, mismo permiso (`webcampus.leer`), sin escritura.

| Qué cambia | Dónde | Test |
|---|---|---|
| **Pedido nuevo, mismo host:** `GET /Contenidos/DownloadPrograma.aspx?IdMateria=<código>&VieneDe=P&EsVirtual=<True\|False>` por el cliente con sesión de WebCampus. El código se valida contra `^\d{1,2}\.\d{1,2}\.\d{3}$` **antes** de armar la URL (no se puede inyectar `&`, `/` ni otro path); la modalidad es un enum | `sources/webcampus/programas.ts` | `programas.test.ts` |
| **La redirección solo se acepta dentro de WebCampus:** el PDF se lee solo si la URL final es `www.webcampus.uade.edu.ar/Programas/*.pdf` y los bytes empiezan con `%PDF`. Un salto a otro host lo sigue `safeFetch` solo si está en la allowlist y **sin cookies** (van solo al origen), y después se rechaza sin leerlo | `sources/webcampus/programas.ts`, `net/http.ts` | `programas.test.ts` |
| El PDF pasa por `leerPdf` (topes de 80 páginas y 10 MB) y por el camino común de la 0.6.4, `textoOImagenes` (texto, fotos o páginas dibujadas con los topes de `pdf-paginas.ts`). Texto de terceros: el resultado lleva el aviso de `UNTRUSTED_NOTE` | `sources/webcampus/programas.ts`, `sources/docs/legible.ts`, `tools/webcampus.ts` | `programas.test.ts` |
| Por nombre se busca solo en el historial propio (misma copia local que `webcampus_transcript`); si coincide con varias materias, error de uso con la lista para que el modelo repregunte | `tools/webcampus.ts` | `programas.test.ts` |
| Copia local cifrada con TTL nuevo de 30 días (`TTL.mes`, clave `programa:<código>:<modalidad>`); `uade_refresh` la vence como al resto. Un programa no tiene datos personales | `cache/cache.ts` | — |
| Salida acotada: sin `query`, hasta 20.000 caracteres con aviso de recorte (medidos: 10.000 a 16.500); con `query`, solo las secciones del programa que la mencionan | `tools/webcampus.ts` | `programas.test.ts` |
| Una línea nueva en las instructions: "qué entra en un parcial / bibliografía / cómo se aprueba" va directo a `webcampus_course_program` (sin ella, el eval mostraba que los modelos pedían primero `webcampus_current_courses`) | `index.ts` | eval |
| `doctor` lee el programa de una materia del historial y dice solo largo y si hay fecha (no imprime el código ni el nombre) | `cli/doctor.ts` | `doctor.test.ts` |
| Fixture: el PDF real del programa de Matemática Discreta (público para todo alumno; metadatos `wkhtmltopdf`, sin autor ni nombres) | `test/fixtures/programas/` | — |


### OWASP ASVS 4.0.3 (nivel 2, capítulos que aplican a un cliente local)

| Capítulo | Control | Evidencia |
|---|---|---|
| V1 Arquitectura | Modelo de amenazas, sin componentes de servidor | `DISENO.md` §1–4; corre por stdio |
| V2/V3 Autenticación y sesión | La contraseña nunca pasa por el código; sesiones en el llavero; logout efectivo | `cli/login.ts`, `auth/store.ts`, M7 |
| V5 Validación | IDs numéricos, enums, regex de rutas, esquemas zod | `tools/*.ts` |
| V6 Criptografía y almacenamiento | Secretos en el llavero del SO; nada en disco en claro | `auth/store.ts` |
| V7 Errores y logs | Errores sin detalles internos; cero logs con datos; el reporte opcional no lleva mensajes con datos (`ErrorDeUso`) | `tools/common.ts`, S3 |
| V8 Protección de datos | Minimización (resúmenes, sin compañeros), nada sale de la compu | M4, `docs/COBERTURA.md` |
| V10 Código malicioso | Sin telemetría; dependencias fijas; scripts de instalación bloqueados | M9 |
| V12 Archivos | Topes de tamaño, páginas y descompresión (bytes reales, todos los formatos); rutas validadas; escritura solo en `Downloads/uade-mcp` sin pisar | M3, M8, L4, S1, S5, S6 |
| V13/V14 Configuración | Allowlist de hosts, lista negra, https obligatorio, cookies por host | `net/policy.ts`, `net/http.ts` |

### OWASP Top 10 para aplicaciones con LLM (2025)

| Riesgo | Cómo se mitiga |
|---|---|
| LLM01 Prompt injection | Texto de terceros marcado; instrucciones del servidor; nada escribe en UADE; mail y navegador requieren aprobación (M1, M2) |
| LLM02 Divulgación de datos sensibles | Sin compañeros (M4), resúmenes por defecto, borradores solo a @uade.edu.ar con aviso |
| LLM05 Manejo inseguro de la salida | Parsers estrictos; `execFile` sin shell; URLs y rutas validadas |
| LLM06 Agencia excesiva | Solo lectura; permisos con nombre; lista negra en el cliente HTTP y en postbacks; login y permisos solo desde la terminal |
| LLM07 Filtración de instrucciones | Las instrucciones no tienen secretos |
| LLM10 Consumo sin límite | Topes de tamaño, tiempo, redirecciones, páginas, descompresión y objetos por PDF (recorrido lineal); cachés de 1 h |

### NIST SSDF (SP 800-218)

| Práctica | Evidencia |
|---|---|
| PO (preparar la organización) | Requisitos de seguridad escritos (`DISENO.md`, `SECURITY.md`) |
| PS (proteger el software) | Repo privado, sin secretos en git (escaneado), dependencias fijas |
| PW (producir software seguro) | Revisión independiente, 113 tests incluidos los de regresión de esta auditoría, fixtures sintéticos |
| RV (responder a vulnerabilidades) | Canal privado de reporte (`SECURITY.md`), `doctor` para detectar cambios de UADE |

### ISO/IEC 27001:2022, Anexo A (controles que aplican)

| Control | Evidencia |
|---|---|
| 5.34 Privacidad y datos personales | Minimización, sin datos de terceros, todo local (Ley 25.326) |
| 8.12 Prevención de fuga de datos | Allowlist de red, destinatarios restringidos, aviso de destinatario ajeno |
| 8.24 Uso de criptografía | Llavero del SO; https obligatorio |
| 8.25–8.28 Desarrollo seguro | Diseño, revisión, tests de seguridad, código seguro |
| 8.8 Gestión de vulnerabilidades técnicas | `npm audit`, versiones fijas, CVE de pdf.js verificada |
| 8.16 Monitoreo | `doctor` (sin datos personales) |

### Ley 25.326 (Protección de Datos Personales, Argentina)

Mientras el MCP sea local, no hay una base de datos de terceros: cada alumno procesa solo sus
datos en su compu. Si algún día hay un modo remoto, pasa a haber responsable de una base y hay que
cumplir con política de privacidad, consentimiento e inscripción ante la AAIP (ver `DISENO.md`).

## Cambio del 11/11/2026 (versión 0.7.1): licencia Apache 2.0

Sin cambios de código ni de comportamiento. El proyecto adopta la licencia Apache 2.0: no
concede el uso del nombre del proyecto, exige conservar `LICENSE` y `NOTICE` y avisar los archivos
modificados al redistribuir, y las contribuciones entran bajo los mismos términos. El paquete suma `NOTICE` a su lista cerrada de archivos, y el control
de `publicar.yml` lo admite.

## Cambio del 15/11/2026: unpdf 2.1.0

Sin cambios de comportamiento. `unpdf` pasa de 1.9.1 a 2.1.0 y trae el mismo pdf.js (6.4.299), así
que la nota sobre CVE-2024-4367 sigue valiendo. La 2 ya no exporta su fábrica de canvas:
`pdf-paginas.ts` le pasa a pdf.js una propia sobre `@napi-rs/canvas`, con los mismos topes. Medido
con los PDFs de `test/fixtures` y dos sintéticos: el texto, los links y los PNG de las páginas salen
byte a byte iguales que con la 1.9.1. La 2 suma los decodificadores de JPEG 2000 y JBIG2, pero solo
se cargan si se los registra y acá no se registran: esas fotos siguen sin dibujarse.

`unpdf` 2 declara `engines: node >=24`. En Node 22 anda (el CI corre en 22 y 24), pero `npm install`
muestra un aviso `EBADENGINE` y quien mantiene `unpdf` ya no lo prueba ahí.

## Cambio del 15/11/2026 (versión 0.8.0): aviso de versión nueva

Cambia una garantía escrita. Hasta la 0.7.2 el MCP no hacía ningún chequeo de versiones
(`DISENO.md` §1 decía "ni update check"). Desde la 0.8.0 le pregunta al registro de npm cuál es la
última versión publicada y avisa si hay una más nueva. El motivo: sin aviso, quien fijó la versión o
dejó el cliente abierto puede quedarse en una versión con una falla conocida sin enterarse. Sigue sin
actualizarse solo. Descripción completa y prueba de cómo actualiza `npx` en `docs/ACTUALIZAR.md`.

Superficie nueva y cómo se acota:

| Riesgo | Control | Test |
|---|---|---|
| Un host más en la allowlist (`registry.npmjs.org`) que otra parte del código podría usar para sacar datos | Solo pasa `https://registry.npmjs.org/uade-mcp/latest`, comparada letra por letra (ni otra ruta, ni query, ni variantes codificadas), y solo como GET sin cuerpo, sin cookies y sin ninguna cabecera propia; se controla en el cliente HTTP, en cada salto | `test/policy.test.ts` |
| Que el chequeo cuente algo de la persona | No lleva parámetros ni identificadores: ni versión instalada, ni sistema, ni tools usadas. npm ve la IP y la hora, igual que al instalar con `npx` | `test/policy.test.ts` (el pedido sale sin cabeceras ni cuerpo) |
| Seguimiento por frecuencia | Como mucho un pedido por día, anotado en la copia local cifrada; `uade_refresh` no lo reinicia; el resultado fallido también vale por el día | `test/aviso-version.test.ts`, `test/cache.test.ts` |
| Texto del registro que llega al modelo (prompt injection, LLM01) | La versión tiene que ser `n.n.n`; las notas se pasan a una línea, sin caracteres de control, se recortan a 300 caracteres y van dentro de `<contenido_externo>`. Las escribe quien mantiene el proyecto y viajan en el paquete publicado (trusted publishing y aprobación con 2FA), así que para falsificarlas hay que comprometer la publicación o el registro | `test/aviso-version.test.ts` |
| Que el aviso haga que el agente "actualice" por su cuenta | El texto dice que el MCP no se actualiza solo y que el agente no corra nada; no hay ninguna tool que actualice ni ejecute comandos | `test/aviso-version.test.ts` |
| Que un registro caído o lento rompa o demore las tools | Tope de 2 s para el pedido entero y de 64 KB; el pedido corre en paralelo con la tool; cualquier falla termina en "sin aviso" | `test/aviso-version.test.ts` |
| Que no se pueda apagar | `UADE_MCP_AVISO_VERSION=0`: no sale ningún pedido (un test los cuenta). Es una variable de entorno y no una clave de `config.json` porque las versiones anteriores rechazan claves que no conocen en ese archivo: quien apagara el aviso y después fijara una versión vieja se quedaría con un servidor que no arranca | `test/aviso-version.test.ts` |

Lo que no cubre: con `npx -y uade-mcp` (sin versión), es `npx` y no el MCP quien baja la última en
cada arranque; eso ya era así y no cambia. El aviso corre también en los tests del proyecto, pero
apagado por defecto (`vitest.config.ts`) y, donde se prueba, contra un registro simulado.

## Riesgos que quedan (aceptados)

1. **El agente tiene sus propias herramientas.** Un agente con acceso a la terminal puede hacer
   todo lo que vos podés en tu compu, incluso leer el llavero. El MCP no puede impedirlo: lo limita
   el cliente (Claude Code pide permiso para cada comando). Por eso las escrituras van a requerir
   confirmación en un diálogo propio.
2. **`rtFa` en el llavero (M6).** Si alguien entra a tu compu con tu sesión abierta, puede usarla.
   Dura poco y `logout` la borra.
3. **Datos en URLs (L6).** El texto del borrador pasa por Outlook web; el historial va en el `#` del
   link de Plan UADE (no viaja a ningún servidor, pero queda en el historial del navegador).
4. **El registro de npm sabe que alguien usa el MCP.** El aviso de versión nueva le hace un pedido
   por día: npm (y Cloudflare, que lo sirve) ven la IP y la hora, sin nada que identifique a la
   persona ni a la instalación. Es lo mismo que ya ven cuando `npx` baja el paquete. Se apaga con
   `UADE_MCP_AVISO_VERSION=0`.

## Cómo repetir esta auditoría

```bash
npm audit
npx vitest run                 # incluye test/auditoria.test.ts
node dist/index.js doctor      # contra una cuenta real, sin datos personales
```
