# Contribuir a uade-mcp

Cómo preparar el entorno, abrir un PR y cómo sale una versión. Para usar el MCP, ver el [README](README.md); para la arquitectura, [docs/DISENO.md](docs/DISENO.md).

Issues y pull requests son bienvenidos. Para algo más grande que un arreglo, abrí un issue primero así acordamos el enfoque. Un error del MCP va siempre por acá, con un [issue](https://github.com/malenitaa/uade-mcp/issues/new/choose) o un PR, y no como un arreglo solo en tu compu.

## Preparar el entorno

Necesitás Node.js 22 o más nuevo.

```sh
git clone https://github.com/malenitaa/uade-mcp.git && cd uade-mcp
npm install
git config core.hooksPath .githooks
npm run revisar
```

`npm run revisar` es el pipeline entero: tipos, tests, e2e, estrés, tiempos, `npm audit` y búsqueda de secretos. El hook de pre-commit lo corre solo. Ningún test toca a UADE: corren contra páginas sintéticas en `test/fixtures/`, así que no hace falta una cuenta.

Para probar un cambio contra tu propia cuenta:

```sh
npm run build
node dist/index.js login
node dist/index.js doctor
```

`doctor` prueba cada función y muestra solo cantidades, sin datos personales.

## Pull requests

- **Un cambio por PR, con tests.** `npm run revisar` en verde. Un arreglo trae un test que da rojo sin él.
- **PR a `main`, con squash.** `main` está protegida: solo entra por PR con el CI en verde.
- **Título:** el área y qué cambia para quien usa, por ejemplo `Calendario: las tools nombran el pack anual de materias`. Es el mensaje del squash.
- **Todo en castellano:** código, comentarios, mensajes y docs. Los comentarios dicen por qué.
- **No subas la versión:** eso lo hace la release.

## Reglas que el CI no perdona

- **Nunca commitees HTML, HAR, capturas ni cookies reales.** Los fixtures van anonimizados en `test/fixtures/`, con nombres, notas y montos inventados.
- **Sin dependencias que hagan llamadas de red propias** (analytics, chequeo de versiones, reporte de errores). Las dependencias directas van con versión exacta.
- **Toda tool que escriba algo** necesita un permiso propio en `PERMISSIONS`, apagado por defecto, y la confirmación de la persona en un diálogo que el agente no pueda contestar.
- **Un host nuevo** se suma a la allowlist de `src/net/policy.ts` en el mismo PR, con su test en `test/policy.test.ts` y su fila en la tabla de [SECURITY.md](SECURITY.md).

## Si UADE cambió una página

Es el arreglo más común. `doctor` dice qué capacidad se rompió. El parser está en `src/sources/<sitio>/` y su test lee una fixture de `test/fixtures/<sitio>/`. Actualizá la fixture con la estructura nueva, anonimizada, y después el parser hasta que el test pase.

## CI

Todo está en `.github/workflows/`. [docs/CI.md](docs/CI.md) explica cada etapa y cómo leer una falla.

| Workflow | Cuándo | Qué hace |
|---|---|---|
| `revisar` | push a `main` y cada PR | Lo mismo que `npm run revisar`, en Node 22 y 24, sin credenciales |
| `publicar` | tag `vX.Y.Z` | Corre la revisión y deja la versión en espera en npm |
| `evals` | solo a mano | Evals de elección de tool; sin una clave que el repo no guarda, no corre nada |

## Release (quien mantiene)

1. Subí la versión en `package.json`, `package-lock.json` y `src/index.ts`. `publicar` falla si el tag no coincide con `package.json` o si `src/index.ts` dice otra.
2. Corré los evals: `npm run evals -- --motor claude-code`.
3. Mergeá a `main` y después `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. Aprobá la versión en npmjs.com con tu segundo factor. Hasta ese paso no sale al público.

Nunca muevas ni borres un tag publicado: una release mala se arregla con la siguiente.

## Conducta y seguridad

Este proyecto sigue el [Contributor Covenant](CODE_OF_CONDUCT.md). No abras un issue público por una vulnerabilidad: ver [SECURITY.md](SECURITY.md).
