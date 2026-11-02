# PIA: dejar a la persona en la última pantalla

> **Estado (02/11/2026, 0.4.0):** hecho por el camino A. `pia_add_to_cart` (`src/sources/pia/navegador.ts`,
> `src/tools/pia.ts`, permiso `pia.carrito`) recorre PIA en la ventana visible hasta `InscripcionFinalizar.aspx`
> y se detiene; `kind: "exam"` hace lo mismo en el PIA de exámenes (`pia.uade.edu.ar`, `navegador-examen.ts`,
> relevado en vivo el 01/11/2026) hasta "Terminos y Condiciones" (Paso 3) o, si PIA la saltea, "Cálculo de
> Aranceles"; probado en vivo con una cuenta real el 02/11/2026 (llegó a términos sin marcar nada). Probado contra fixtures en `test/pia-navegador.test.ts` y `test/pia-examen-navegador.test.ts`. Lo que sigue abierto: la verificación
> en vivo de los selectores del diálogo de condiciones (`abrirDialogConfirmacionOfertaAmpliada`) cuando haya
> una clase con condiciones.
>
> **Novedad importante (02/11/2026, rama `pia-busqueda-navegador`, hacia 0.4.1):** al pasar `pia_class_search`
> a leer en la ventana visible (`lector.ts`), se descubrió que **`inscripcionespia.uade.edu.ar` (materias)
> también devuelve 401 dentro del navegador del MCP**, no solo con el cliente HTTP. Es una puerta de **HTTP
> Basic** (`WWW-Authenticate: Basic realm="uade.edu.ar"`) delante de ese host. Esto bloquea por igual la
> lectura de materias y el carrito de materias (`pia_add_to_cart kind "class"`, que nunca se probó en vivo).
> El flujo de **exámenes** (`pia.uade.edu.ar`) **no tiene esa puerta** y por eso sí anda. Detalle y qué
> necesita un ingeniero, abajo en "Qué está trabado" §1. El resto del documento es el plan original.

Doc interno para quien tome este trabajo. Qué hay hecho, qué está trabado, cómo destrabarlo y qué
no se puede tocar. Leer antes `DISENO.md` (sección "PIA, mapeado del registro de red") y `SECURITY.md`.

## Objetivo

Hoy el MCP arma el resumen exacto de una inscripción (`pia_prepare_enrollment`) y abre Inscripciones
con la sesión iniciada (`uade_open_enrollment_site`), **en la lista de ventanas**. Desde ahí la persona
hace todo a mano: entrar a la ventana, buscar la materia, agregar la clase al carrito, confirmar,
aceptar términos y recién ahí Finalizar.

Lo que se quiere: que el MCP recorra PIA hasta la pantalla final (`InscripcionFinalizar.aspx`, la que
muestra el carrito, el **Resumen Arancelario** con importes y vencimientos reales, `chkTerminos` y
`btnFinalizar`) y **se detenga ahí**, con la ventana visible y la sesión de la persona. Finalizar lo
aprieta la persona, siempre. Esto no cambia.

## Límites que no se negocian

- **Nunca** se dispara `btnFinalizar` ni nada equivalente. Ni con confirmación, ni con permiso, ni
  "para probar". El test estático de `test/pia.test.ts` ("no hay ninguna función que envíe nada a PIA")
  hay que mantenerlo y extenderlo: ninguna función del repo manda `CONTROLES.finalizar`.
- El link firmado de la ventana (`?param=`) **no sale al modelo**: se usa adentro de las tools.
- Toda escritura nueva (agregar al carrito) va con permiso propio apagado por defecto (`pia.carrito`,
  igual que los otros permisos en `src/auth/permissions.ts`), anunciada con `readOnlyHint: false`, y con
  elicitation mostrando el resumen de `pia_prepare_enrollment` antes de tocar nada.
- Sin datos reales en el repo: fixtures sintéticas (`test/fixtures/pia/`), nunca un HAR ni HTML real.
  `npm run revisar` corre en el pre-commit y busca cookies y datos personales; no saltearlo.
- Al terminar hay que actualizar lo que hoy promete otra cosa: `SECURITY.md` ("No envía
  inscripciones"), `README.md`, `docs/COBERTURA.md` (fila "Inscripción en PIA"), `docs/AUDITORIA.md`
  (sección nueva, con tests) y en el sitio `mcp/index.html` ("Te inscribe ni aprieta Finalizar: te
  deja en Inscripciones con tu sesión" pasa a "te deja en la última pantalla, con los términos y el arancel a la vista").

## Qué hay hecho

| Qué | Dónde |
|---|---|
| Lectura de PIA en la ventana visible: materias de la ventana y búsqueda de clases (0.4.1; reemplazó al cliente HTTP `PiaClient`, que recibía 401) | `src/sources/pia/lector.ts` (`leerMaterias`, `buscarClases`) |
| Parsers: buscador, materias por año, grilla de clases (con `ClaseId`, `HashConsistencia`, `btnAlta`), deltas de MS AJAX, pantalla Finalizar | `src/sources/pia/parse.ts` (`parseBuscador`, `parseMaterias`, `parseClases`, `parseDelta`, `htmlDe`, `parseFinalizar`) |
| Nombres de controles del formulario (`btnSeleccionarMaterias`, `btnBuscar`, `btnCarritoAlta`, `btnConfirmarCarrito`, `chkTerminos`, `btnFinalizar`, `btnVolver`) | `CONTROLES` en `parse.ts` |
| Resumen de lectura de materia y de previo | `src/sources/pia/alta.ts` |
| Tools `pia_class_search`, `pia_prepare_enrollment`, `uade_open_enrollment_site` | `src/tools/pia.ts` |
| Cómo se obtiene el link firmado de cada ventana abierta (`data-linkid`) | `src/sources/inscripciones/index.ts` (`linkPia`, `ventanas()`) |
| Ventana visible con la sesión de Microsoft (Playwright, perfil propio del MCP) | `abrirInscripciones` en `src/auth/login.ts` |
| Fixtures sintéticas y tests de parsers y de la lectura en un Chromium real | `test/fixtures/pia/{buscar,materias,clases,finalizar}.html`, `test/pia-parse.test.ts`, `test/pia-lector.test.ts`, `test/pia.test.ts` |

Flujo de PIA tal como se observó (WebForms + UpdatePanels), paso por paso, en `DISENO.md`.

## Qué está trabado

1. **`inscripcionespia.uade.edu.ar` está detrás de HTTP Basic (realm `uade.edu.ar`).** Esto es lo que
   hay que resolver para que el MCP lea materias. Probado el 02/11/2026 en la ventana visible del MCP
   (Playwright headed, perfil propio con la sesión de Microsoft), navegando el link firmado real de una
   ventana abierta (Verano 2027):

   - Toda primera request a `InscripcionClaseBuscar.aspx` responde **`401` con
     `WWW-Authenticate: Basic realm="uade.edu.ar"`** y Playwright corta con `ERR_INVALID_AUTH_CREDENTIALS`.
   - **No es filtro de User-Agent ni de automatización:** pasa igual con el UA del perfil y con un UA de
     Chrome normal. No hay headers `server` ni `location` en el 401 (es un edge/proxy, no la app).
   - El perfil del navegador del MCP **no tiene ninguna cookie** para `inscripcionespia.uade.edu.ar`. Sí
     tiene cookies de sesión (`.AspNet.ApplicationCookie`, `sessionuade`) para `pia.uade.edu.ar` y para
     `loginpiaaad.uade.edu.ar` (el login AAD de PIA): por eso el flujo de exámenes entra y materias no.
   - En el navegador propio de la persona (Safari/Brave) **sí abre**, sin pedir usuario/clave: ese
     navegador tiene la credencial Basic del realm `uade.edu.ar` **cacheada** (se tipeó alguna vez). El
     perfil separado del MCP nunca la tuvo, y **Playwright auto-cancela los diálogos de HTTP auth**, así
     que tampoco se le puede pedir a la persona que la tipee en la ventana del MCP.

   **Resuelto el 02/11/2026 (Claude in Chrome, en el Brave de la persona): es Basic en el edge, Camino A.**
   Una navegación pelada a `https://inscripcionespia.uade.edu.ar/` (sin link firmado) devuelve **503**
   (llega al origen) en el Brave de la persona, mientras que el navegador del MCP recibe **401** en el
   edge con el mismo host. Es decir: el edge exige HTTP Basic (realm `uade.edu.ar`); el navegador de la
   persona manda esa credencial cacheada y pasa, el perfil separado del MCP no la tiene. No es cookie ni
   SSO: el `WWW-Authenticate` es `Basic` y una request sin ningún link ya pasa la puerta en su navegador.
   (El `503` del 02/11 es el origen caído o en mantenimiento ese día; no cambia la conclusión de auth.)

   **DECISIÓN (02/11/2026): la credencial Basic es PERSONAL → materias queda bloqueado por seguridad.**
   Se verificó con la persona: su acceso a UADE es una sola contraseña personal (`usuario@uade.edu.ar`),
   la misma para WebCampus, Teams, Microsoft 365 e inscripciones; no existe ninguna credencial
   institucional/de servicio. La puerta Basic del realm `uade.edu.ar` se pasa con esa credencial personal.
   Por `SECURITY.md` ("el MCP nunca ve tu contraseña"), **no se configura `httpCredentials`** y el flujo de
   materias (`pia_class_search` y `pia_add_to_cart kind:"class"`) no se habilita desde el MCP. El único
   camino para destrabarlo en el futuro es que UADE provea una credencial de servicio para ese Basic. El
   flujo de **exámenes** (`pia.uade.edu.ar`, sin esa puerta) no está afectado. La parte de abajo (Camino A
   concreto, checklist) queda como referencia por si aparece esa credencial de servicio.

   **Camino A, concreto para el ingeniero:** configurar `httpCredentials` en el contexto de Playwright
   que crea `paginaInscripciones()` (`src/auth/login.ts`), con la credencial Basic del realm `uade.edu.ar`.
   Playwright lo maneja nativo (mejor que inyectar el header con `page.route`). Lo único que falta decidir,
   y es de la persona / UADE, no del código: **qué credencial Basic es**.

   - Si es una credencial **del sitio (compartida)** → se guarda en el llavero como los demás secretos y
     se pasa a `httpCredentials`. Con eso, la lectura de materias y el carrito de materias quedan andando
     (hoy solo anda exámenes).
   - Si es la **credencial personal** de la persona → choca con `SECURITY.md` ("nunca ve la contraseña"):
     no se guarda. En ese caso materias se queda sin MCP y se usa el navegador propio.

   Cómo averiguar cuál es (de la persona, no del MCP): ver en el navegador que funciona si alguna vez pidió
   un usuario/clave para `inscripcionespia` (quedó en el administrador de contraseñas / llavero del SO), o
   preguntarle a Sistemas de UADE qué es el Basic del realm `uade.edu.ar`.

   `uade-mcp doctor` prueba "PIA (buscador)" abriendo esa ventana: hoy avisa por el 401.

   **Próximos pasos (rama `pia-busqueda-navegador`, hacia una futura versión que habilita materias):**
   - [ ] Averiguar si la Basic del realm `uade.edu.ar` es del sitio (compartida) o personal: administrador
         de contraseñas de Brave / Keychain de macOS (entrada para `inscripcionespia.uade.edu.ar` o el
         realm), o preguntarle a Sistemas de UADE. Decisión de producto/seguridad, no de código.
   - [ ] Si es del sitio: `httpCredentials` en el contexto que crea `paginaInscripciones()`
         (`src/auth/login.ts`), con la credencial leída del llavero. Si es personal: no se hace (choca con
         `SECURITY.md`), materias se queda en el navegador propio.
   - [ ] Test unitario que verifique que el contexto de Playwright se crea con `httpCredentials` (mockeando
         el llavero).
   - [ ] Probar en vivo `pia_add_to_cart kind: "class"` completo hasta `InscripcionFinalizar.aspx`, **con
         una ventana de inscripción abierta y el 503 del host resuelto** (un 503 es el host caído, no un
         problema de auth: no confundirlo con el 401).
   - [ ] Un solo PR con el bloque completo (lector + carrito de materias + `httpCredentials` + docs) y bump
         de versión; tag/merge recién cuando se haya probado en vivo el carrito de materias.
2. **Solo se puede probar con una ventana de inscripción abierta.** Fuera de esas fechas PIA no
   muestra nada; el calendario está en `uade_enrollment_windows`.
3. **El alta al carrito nunca se ejecutó desde código.** `btnCarritoAlta` → `btnConfirmarCarrito` →
   `InscripcionFinalizar.aspx` está mapeado del registro de red de la autora, pero no hay cliente que
   lo recorra. Y no hay registro de `btnFinalizar` (a propósito: no hace falta).

## Dos caminos para implementarlo

**A. Navegador visible (recomendado).** Hacer todo el recorrido dentro de la ventana que ya abre
`uade_open_enrollment_site` (Playwright sobre el perfil propio del MCP, que ya tiene la sesión de
Microsoft): entrar a la ventana, `btnSeleccionarMaterias`, tildar la materia, `btnBuscar`, en la fila
de la clase elegida `btnCarritoAlta` (y aceptar el diálogo de "oferta ampliada" si aparece, mostrando
antes esas condiciones a la persona), `btnConfirmarCarrito`, y **frenar** al llegar a
`InscripcionFinalizar.aspx`. Dejar la ventana abierta y devolver al modelo el texto del Resumen
Arancelario (`parseFinalizar`) para que lo repita.
- Ventajas: esquiva el 401 (es el navegador real), el carrito queda en la misma sesión que ve la
  persona, y Finalizar está a un clic de ella, con la pantalla adelante.
- Cuidados: selectores por `name` de los controles (`CONTROLES`), timeouts, y si algo no coincide
  con lo esperado (otra clase, otro importe) frenar y decirlo en vez de seguir. Nunca `click` en
  `btnFinalizar`: un test estático debe buscar `finalizar` en el código de Playwright y fallar.

**B. Cliente HTTP + pasar la sesión al navegador.** Resolver el 401 en `PiaClient`, implementar el
alta con `postback` (como `Pia.buscar`), y después abrir en la ventana visible la URL de
`InscripcionFinalizar.aspx?param=…` que devuelve el `pageRedirect`. Problema: el carrito vive en la
sesión de PIA (cookies en memoria del MCP), que no es la del navegador; habría que inyectar esas
cookies en el contexto de Playwright. Más frágil que A, y A ya tiene todo lo que necesita.

## Cómo relevar lo que falta, sin filtrar datos

- Con una ventana abierta, en el navegador propio: DevTools → Network → "Preserve log", y hacer el
  recorrido hasta la pantalla final **sin apretar Finalizar**. Mirar la primera request a
  `InscripcionClaseBuscar.aspx?param=`: headers `Cookie` (nombres, no valores) y `Authorization`.
  Eso responde la hipótesis del 401.
- Un HAR trae cookies, el `param` firmado y datos personales. No se commitea, no se pega en un chat,
  no se comparte. Lo que sirve se pasa a fixtures sintéticas con valores inventados, como las que hay.
- Las fixtures nuevas que harían falta: la respuesta de `btnCarritoAlta` (delta), la de
  `btnConfirmarCarrito` (delta con `pageRedirect`) y la pantalla de Finalizar con un carrito de dos
  items (`finalizar.html` tiene uno).

## Orden sugerido (2 a 4 días, con una ventana abierta)

1. Relevar el 401 y la secuencia del carrito en DevTools (medio día).
2. Camino A en un módulo nuevo `src/sources/pia/navegador.ts`: recorrido hasta
   Finalizar, con `parseFinalizar` sobre el HTML de la ventana. Tests con Playwright apuntando a un
   servidor local que sirva las fixtures (hay un servidor simulado en `test/pia-parse.test.ts` para
   el cliente HTTP; se puede reusar la idea).
3. Tool nueva `pia_fill_cart` (nombre tentativo): permiso `pia.carrito`, elicitation con el resumen,
   `readOnlyHint: false`, y respuesta que repite el Resumen Arancelario y dice "Finalizar lo apretás
   vos". `uade_open_enrollment_site` queda como está para quien prefiera hacerlo a mano.
4. Test estático: ninguna función del repo dispara `CONTROLES.finalizar` (extender el de `pia.test.ts`).
5. Docs y sitio (lista de arriba), `npm run revisar`, versión nueva (`package.json`, `src/index.ts`,
   `src/report/errores.ts`) y tag.
