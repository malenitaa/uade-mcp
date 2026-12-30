# Seguridad

## Reportar un problema

Usá el [formulario privado de GitHub](https://github.com/malenitaa/uade-mcp/security/advisories/new).
No abras un issue público para temas de seguridad.

## Qué garantiza el servidor

| Garantía | Dónde | Test |
|---|---|---|
| Solo HTTPS a la allowlist de UADE y Microsoft (más dos destinos cerrados, cada uno en su fila: el reporte de errores opt-in y el aviso de versión nueva); cada redirección se revalida | `src/net/policy.ts`, `src/net/http.ts` | `test/policy.test.ts` |
| Bloqueos fijos (pagos, bajas, desvincularse, datos personales, buscador de personas, cerrar sesión) en URLs y postbacks | `src/net/policy.ts`, `src/net/session.ts` | `test/policy.test.ts`, `test/auditoria.test.ts` |
| Cookies y headers solo al host que corresponde; nada sale del origen de cada sitio | `src/net/http.ts`, `src/net/session.ts` | `test/webcampus-client.test.ts` |
| Nunca ve la contraseña: el login lo hace la persona en la página de Microsoft | `src/auth/login.ts` | `test/auditoria.test.ts` |
| Sesiones en el llavero; perfil de navegador propio en `~/.uade-mcp/browser-profile`, cifrado con el llavero del sistema (sin el llavero de mentira de Playwright); `logout` borra todo, también la copia local que un MCP abierto tenía en memoria, y un pedido o una renovación que estaba en curso no vuelve a guardar la sesión (se comprueba justo antes de guardar: el llavero no permite hacer las dos cosas en un solo paso, así que queda un instante sin cubrir); `revocar` vale desde la consulta siguiente | `src/auth/`, `src/cli/index.ts`, `src/cache/cache.ts` | `test/auditoria.test.ts`, `test/cache.test.ts`, `test/logout-mcp-abierto.test.ts`, `test/sesion-y-permisos-al-dia.test.ts` |
| Renovación automática de sesión: una por pedido vencido, sin bucles; si no alcanza, no se vuelve a intentar por dos minutos y `uade_login` abre la ventana directamente | `src/net/session.ts` | `test/login.test.ts`, `test/renovacion-repetida.test.ts` |
| Navegador: Chrome, Edge o Brave instalados, o un Chromium propio que el MCP baja solo si no hay ninguno y la persona lo confirma (en la terminal o diciéndoselo al agente); las URLs de descarga se verifican antes de bajar (https a `cdn.playwright.dev` o `playwright.download.prss.microsoft.com`, fuera de la allowlist del cliente HTTP); queda en `~/.uade-mcp/browsers` y se borra con `borrar-navegador` | `src/net/browser.ts`, `src/net/descargar-navegador.ts`, `src/net/policy.ts` | `test/navegador.test.ts` |
| Copia local cifrada (AES-256-GCM, clave en el llavero) | `src/cache/cache.ts` | `test/cache.test.ts` |
| Nunca datos de compañeros (lista blanca de roles docentes; si la página de Integrantes cambia, el aviso va sin el texto de la página) | `src/sources/webcampus/parse.ts` | `test/auditoria.test.ts` |
| Del canal General de Teams (`teams_channel_news`) salen solo los mensajes de quienes figuran en el equipo docente de la materia; los mensajes de los demás no se entregan ni se guardan, solo cuántos son (si el nombre coincide también con alguien del curso que no es docente, tampoco; lo que un docente cite o mencione dentro de su mensaje sí sale); si no se puede saber quiénes son los docentes, no se entrega ninguno | `src/tools/teams.ts`, `src/sources/teams/index.ts` | `test/teams.test.ts`, `test/teams-lectura.test.ts` |
| Texto de terceros marcado como información, no instrucciones: campo `aviso` en los resultados estructurados y bloque `<contenido_externo>` alrededor del texto plano (documentos, adjuntos, modo degradado) | `src/untrusted.ts`, `src/tools/*` | `test/auditoria.test.ts` |
| No envía inscripciones. `pia_add_to_cart` (permiso `pia.carrito`, apagado por defecto) recorre PIA en la ventana visible de la persona hasta la pantalla final, después de que ella confirme en un diálogo la clase y sus condiciones (tiene 5 minutos; al aceptar se vuelve a leer la pantalla y, si ya no muestra ese examen, no se agrega nada; si las condiciones de la clase no se pueden leer o cambiaron tampoco, y si PIA pide aceptar algo que no se mostró no se acepta; una sola operación a la vez maneja la ventana); ahí se detiene: ningún código del repo marca los términos ni aprieta Finalizar, y un test estático lo exige | `src/sources/pia/navegador.ts`, `src/sources/pia/navegador-examen.ts`, `src/sources/pia/alta.ts`, `src/tools/pia.ts` | `test/pia-navegador.test.ts`, `test/pia-examen-navegador.test.ts`, `test/pia.test.ts`, `test/pia-carrito-confirmado.test.ts`, `test/pia-confirmacion-lenta.test.ts` |
| El sitio público `www.uade.edu.ar` (`uade_website`) se pide sin cookies y solo por GET; solo acepta direcciones de ese sitio y sigue PDFs suyos o de `dre.uade.edu.ar`, también después de una redirección (si la página termina en otro host no se lee y el error da la dirección final; si es un PDF, queda su link); la lista negra vale igual (pagos) | `src/sources/sitio/index.ts`, `src/net/policy.ts` | `test/sitio.test.ts` |
| Mails solo como borrador a @uade.edu.ar; adjuntos solo de carpetas de documentos | `src/sources/mail/draft.ts`, `src/net/open-browser.ts` | `test/common.test.ts` |
| Lo único que escribe en tu disco va a `Downloads/uade-mcp`: nombre saneado, solo tipos de documento, nunca pisa un archivo, legible solo por vos; las tools que escriben o abren una ventana no se anuncian como solo lectura | `src/net/open-browser.ts`, `src/tools/materiales.ts`, `src/tools/inscripciones.ts`, `src/tools/pia.ts` | `test/materiales.test.ts`, `test/guardar-no-pisa.test.ts`, `test/auditoria.test.ts`, `test/etapas/e2e.test.ts` |
| Rutas de SharePoint ancladas a la carpeta habilitada; `folder` no acepta `..`, `.` ni segmentos vacíos | `src/sources/sharepoint/index.ts`, `src/tools/materiales.ts` | `test/materiales.test.ts` |
| Topes: 10 MB por respuesta, 5 redirecciones por pedido y 20 s por salto (el pedido y cada redirección tienen sus 20 s), 80 páginas por PDF, 60 MB descomprimidos por archivo contando bytes reales (xlsx, docx, pptx) y por PDF escaneado (imágenes, con tope por imagen); en un Excel, además, 1.000 hojas y 5 millones de celdas contando las vacías, y si el cronograma de previos trae más texto del que se puede leer entero, es un error y no un recorte; 3 páginas y 20 megapíxeles por página al dibujar un PDF sin texto legible; 1,5 MB por imagen suelta (banners, avisos de inscripción, links); los PDFs se recorren en tiempo lineal | `src/net/http.ts`, `src/sources/calendario/index.ts`, `src/sources/docs/`, `src/sources/webcampus/previos.ts` | `test/policy.test.ts`, `test/calendario.test.ts`, `test/etapas/estres.test.ts`, `test/previos.test.ts`, `test/materiales.test.ts`, `test/documento.test.ts`, `test/pdf-imagenes.test.ts` |
| Reporte de errores opt-in (`reportes.errores`): campos fijos (versión, tool, tipo, página); el mensaje viaja solo de errores técnicos y tapado (mails, números largos, rutas, comillas, y de las URLs lo que va después de `?` o `#`; eso último tampoco le llega al modelo en un mensaje de error); de los errores que nombran materias, archivos o carreras (`ErrorDeUso`) va solo el tipo; un envío por tool, tipo y página por día; único path permitido en planuade.ar | `src/report/errores.ts`, `src/error-de-uso.ts`, `src/net/policy.ts`, `src/tools/common.ts` | `test/reportes.test.ts`, `test/common.test.ts` |
| Aviso de versión nueva (desde la 0.8.0): como mucho una vez por día, un GET a una única URL del registro de npm (`https://registry.npmjs.org/uade-mcp/latest`), sin cookies, sin cabeceras propias, sin cuerpo y sin ningún dato de la persona ni de la instalación; cualquier otra ruta, método, cabecera, cookie o cuerpo hacia ese host se rechaza antes de salir; tope de 2 s y 64 KB, y si falla la tool responde normal; la versión se valida con formato estricto y las notas se recortan a 300 caracteres y llegan como `<contenido_externo>`; solo avisa: nunca actualiza ni ejecuta nada; se apaga con `UADE_MCP_AVISO_VERSION=0` y apagado no sale ningún pedido ([docs/ACTUALIZAR.md](docs/ACTUALIZAR.md)) | `src/aviso-version.ts`, `src/net/policy.ts`, `src/net/http.ts`, `src/tools/common.ts` | `test/aviso-version.test.ts`, `test/policy.test.ts`, `test/etapas/e2e.test.ts` |
| Sin telemetría: ningún pedido lleva datos de uso, de la persona ni de la instalación. Los únicos pedidos que no van a UADE ni a Microsoft son el aviso de versión nueva (fila de arriba, prendido por defecto), el reporte de errores (opt-in) y la descarga del Chromium propio (con confirmación); dependencias directas con versión exacta (npm 12 ignora `npm-shrinkwrap.json`, así que las transitivas las fija el lockfile solo en desarrollo y CI); `npm audit` en cada commit | `package.json`, `.github/workflows/publicar.yml`, `scripts/revisar.mjs` | hook pre-commit, CI |

La auditoría completa (hallazgos, controles OWASP, NIST y ISO 27001, riesgos aceptados) está en
[docs/AUDITORIA.md](docs/AUDITORIA.md).

## Cadena de suministro (que lo que instalás sea lo que está en el repo)

- **Publicación solo desde GitHub Actions** (`.github/workflows/publicar.yml`), al crear un tag `vX.Y.Z`
  que coincida con `package.json`. Usa *trusted publishing* (OIDC): no existe ningún token de npm guardado
  que se pueda robar, y cada versión sale con **provenance** firmada que apunta a este repo y a este commit.
- **Nada sale al público sin una persona:** GitHub solo deja la versión *en espera* en npm; la publica quien
  mantiene el paquete, aprobándola en npmjs.com con su segundo factor. Un repo o una cuenta de GitHub
  comprometidos no alcanzan para publicar.
- **Las notas de versión tienen la misma protección que el código:** el aviso de versión nueva las lee
  del `package.json` publicado (campo `notasDeVersion`), así que nadie puede escribir un aviso sin pasar
  por la publicación desde GitHub y la aprobación con segundo factor. `publicar.yml` no publica una
  versión sin sus notas.
- **Verificar lo instalado:** `npm audit signatures` en una carpeta con `uade-mcp` instalado comprueba la
  firma y la provenance contra el registro.
- **CI en cada push y PR** (`revisar.yml`): tipos, tests, `npm audit` y búsqueda de secretos en todo el
  repo, más las etapas e2e, estrés y tiempos contra una UADE simulada ([docs/CI.md](docs/CI.md)), en
  Node 22 y 24, sin credenciales de nadie.
- **Commits firmados:** `main` solo acepta commits con firma verificada (clave SSH de quien mantiene el
  proyecto, registrada en GitHub, o la firma de GitHub en los merges). Un commit que no sea de esa clave no entra.
- **Rama `main` protegida:** sin force-push ni borrado, historial lineal, y solo por PR con el CI en verde;
  la regla aplica también a quien administra el repo.
- **Dependabot** avisa (y propone el PR) ante vulnerabilidades en dependencias o acciones; el escaneo de
  secretos de GitHub, con protección al push, bloquea tokens que intenten entrar.
- **Dependencias con versión exacta** y `package-lock.json`; `npm ci --ignore-scripts` en CI: ninguna
  dependencia corre código al instalarse. Límite conocido: npm 12, que es el que exige la publicación
  en staging, no incluye ni respeta `npm-shrinkwrap.json`, así que `npx -y uade-mcp` fija las
  dependencias directas (versión exacta en `package.json`) pero resuelve las transitivas al instalar.
  `npm audit` corre en cada commit y en CI.
- **Avisos conocidos (dependencias de `cheerio`, que lee el HTML):** `npm audit` en una carpeta con
  `uade-mcp` instalado muestra avisos de `css-what`, `parse5` y `domutils`. La última versión de
  `cheerio` (1.2.0) todavía pide las versiones con la falla, y npm ignora los `overrides` de un paquete
  instalado como dependencia. Se van cuando `cheerio` se actualice. Qué puede pasar con cada una:
  - `css-what` (corregida en el repo con `overrides`): hace falta un selector CSS malicioso, y el MCP no
    arma selectores con datos de las páginas ni de quien lo usa.
  - `parse5` (corregida en el repo con `overrides`): hacen falta dos surrogates sueltos seguidos. En lo
    que baja de la red no llegan: `TextDecoder` los reemplaza antes de leer el HTML (`src/net/http.ts`).
  - `domutils` (**sin corregir tampoco en el repo**: la versión nueva rompe `cheerio` 1.2.0): una página con
    miles de elementos anidados puede hacer lenta o hacer fallar esa lectura con un error, sin tirar el
    proceso. Tendría que venir de un sitio de la allowlist.
- **Excepción en el CI:** por eso `scripts/auditar.mjs` acepta seis avisos de `domutils`, uno por uno:
  [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf),
  [GHSA-qx47-vpjg-465w](https://github.com/advisories/GHSA-qx47-vpjg-465w),
  [GHSA-f3vc-4w2g-4762](https://github.com/advisories/GHSA-f3vc-4w2g-4762),
  [GHSA-5pwf-qwq7-cwxj](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj),
  [GHSA-pvqx-4ghw-x6gp](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp) y
  [GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr). Cualquier otro aviso frena, también
  uno nuevo de `domutils`. La lista se vacía cuando `cheerio` se actualice.

## Lo que queda fuera de estas garantías

- **`experimentos/`**: el servidor no carga nada de esa carpeta, no se compila ni se testea con el resto
  y git la ignora. Lo que corras ahí corre con tus credenciales y bajo tu responsabilidad.
- **Teams** se lee corriendo el Teams web real en el navegador del MCP: contacta dominios de Microsoft,
  como si lo abrieras vos, y puede dejar de funcionar si Microsoft cambia la interfaz.
- **El Chromium propio** (solo si no tenés Chrome, Edge ni Brave y lo confirmás): se baja "Chrome for
  Testing" en la versión que fija `playwright-core` (`browsers.json`), más el ffmpeg que su instalador
  agrega siempre, desde los servidores de Playwright (`cdn.playwright.dev`, con
  `playwright.download.prss.microsoft.com` como alternativa), unos 190 MB (~370 MB en disco), a
  `~/.uade-mcp/browsers`. Playwright no publica checksums de esos archivos: su instalador verifica el
  tamaño sobre HTTPS, y el MCP además corre el binario con `--version` y compara con la versión
  declarada (si no coincide, lo borra). Lo baja el instalador de `playwright-core` en un proceso aparte,
  sin heredar las variables con las que Playwright cambiaría de host o de carpeta. No tiene datos tuyos;
  `logout` no lo toca, `uade-mcp borrar-navegador` lo borra.
- **La sesión persistente de Microsoft** ("¿Mantener la sesión iniciada?" → Sí) vive en el perfil de
  navegador del MCP, cifrada con el llavero del sistema. Esa sesión (`ESTSAUTHPERSISTENT`) y la cookie
  `rtFa` de SharePoint no son solo de WebCampus: valen para todo Microsoft 365 de tu cuenta de UADE (mail,
  Teams, OneDrive). El MCP solo las usa en los sitios de su allowlist, pero quien controle tu usuario de la
  compu puede usarlas igual que vos. Por eso `uade-mcp logout` borra el perfil y el llavero, y conviene
  correrlo en una compu compartida.

## Reglas para contribuir

- **Nunca** commitees HTML, HAR, capturas o cookies reales. Los fixtures van anonimizados en `test/fixtures/`.
- No se agregan dependencias que hagan llamadas de red propias (analytics, chequeo de versiones, reporte de errores).
  El aviso de versión nueva es código de este repo, pasa por el cliente HTTP y su política, y no suma ninguna.
- Toda tool que escriba algo necesita un permiso propio en `PERMISSIONS`, apagado por defecto, y la
  confirmación de la persona en un diálogo que el agente no pueda contestar.
- `npm run revisar` tiene que pasar antes de cada commit (el hook lo corre solo).
