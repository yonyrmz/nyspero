# Cómo contribuir a Nyspero

¡Gracias por ayudar! Nyspero es un fork de OpenTurnly v1.5.1 (MIT) pensado para comercios
argentinos. Si algo de esta guía no se entiende, es un bug: abrí un issue.

**Repositorio previsto:** `https://github.com/yonyrmz/nyspero` (definir URL definitiva y permisos
antes de publicar). **Correo de contacto:** `[PENDIENTE: definir correo de mantenimiento de Nyspero]`.

## Formas de ayudar

- **Probarlo** y reportar lo que se rompe o confunde.
- **Tomar un issue** etiquetado `good first issue` o `help wanted` en el repositorio previsto.
- **Traducir** la interfaz (ver [Traducciones](#traducciones)).
- **Mejorar la documentación**, en especial las guías de despliegue y self-hosting.

Para cambios grandes, abrí un issue primero para acordar el enfoque antes de escribir código.

## Correrlo en local

Necesitás **Node.js >= 24** (ver `.nvmrc`) y npm. No hace falta servidor de base de datos,
Redis ni Docker: sin `DATABASE_URL`, desarrollo y tests usan
[PGlite](https://pglite.dev), PostgreSQL real compilado a WebAssembly dentro de Node.

```bash
npm ci
npm run dev
```

Abrí <http://localhost:5173>. La primera visita pide crear la cuenta de propietario.

- La API corre en el puerto 4100 y recarga al guardar. Vite sirve la app web en 5173 y
  redirige `/api` a la API.
- Los datos quedan en `./data/pglite`. Borrá `./data` para empezar de nuevo desde la pantalla
  de configuración.
- Para desarrollar contra PostgreSQL real, definí `DATABASE_URL` en un `.env` en la raíz, por
  ejemplo `DATABASE_URL=postgres://nyspero:change-me@localhost:5432/nyspero`.

## Estructura del proyecto

```
apps/
  server/        API Hono, autenticación, esquema y migraciones de base de datos
  web/           App React: setup, panel de administración y páginas públicas
packages/
  core/          Reglas de dominio compartidas por server y web (validación, slugs…). Sin I/O.
docs/            Arquitectura, guías de despliegue y registros de decisiones (adr/)
scripts/dev.ts   Arranca la API y Vite juntos
```

El servidor ejecuta TypeScript directamente con el type stripping de Node, así que no hay paso
de compilación del servidor. Usá solo sintaxis erasable (sin `enum` ni parámetros de constructor
con modificadores) e importá archivos locales con extensión `.ts`.

## Comandos

| Comando               | Qué hace                                       |
| --------------------- | ---------------------------------------------- |
| `npm ci`              | Instala dependencias de forma reproducible     |
| `npm run dev`         | API + app web con recarga automática           |
| `npm test`            | Tests unitarios y de API (Vitest)              |
| `npm run typecheck`   | Chequeos de TypeScript de todos los paquetes   |
| `npm run lint`        | Lint y chequeo de formato (Biome)              |
| `npm run format`      | Corrige formato y problemas seguros de lint    |
| `npm run build`       | Compila la app web en `apps/web/dist`          |
| `npm start`           | Ejecuta el servidor sirviendo la app compilada |
| `npm run db:generate` | Crea una migración tras cambiar el esquema     |

Antes de abrir un pull request, ejecutá `npm run lint && npm run typecheck && npm test`.
CI corre las mismas verificaciones.

## Cambios en la base de datos

1. Editá [`apps/server/src/db/schema.ts`](apps/server/src/db/schema.ts).
2. Ejecutá `npm run db:generate` y nombrá la migración con claridad cuando te lo pida.
3. Incluí los archivos generados en `apps/server/drizzle/`.

Las migraciones corren automáticamente al arrancar el servidor. Nunca edites una migración ya
publicada; agregá una nueva.

## Traducciones

Los textos de la interfaz viven en [`apps/web/src/i18n/`](apps/web/src/i18n/). `es.ts` es la
referencia para `es-AR`; los demás idiomas están tipados contra él, así que TypeScript avisa
si faltan claves. Para agregar un idioma, copiá `en.ts`, traducilo y registralo en
`i18n/index.ts`.

Los errores de la API se envían con códigos estables (`slug_taken`, `invitation_invalid`…) y se
traducen en la app web bajo `errors`.

## Convenciones

- **Código, nombres y comentarios en inglés.** Las discusiones pueden ser en inglés o español;
  la documentación de producto y la interfaz de Nyspero son en español `es-AR`.
- **Pull requests chicos** que hagan una sola cosa, con tests para cambios de comportamiento.
- **Mensajes de commit** siguen [Conventional Commits](https://www.conventionalcommits.org):
  `feat: add holiday import`, `fix(booking): handle DST gaps`.
- **Firmá tus commits** (`git commit -s`). Es el
  [Developer Certificate of Origin](https://developercertificate.org): confirmás que tenés
  derecho a enviar el código bajo la licencia del proyecto.
- **Gana la simplicidad.** Si una feature hace más difícil instalar o usar Nyspero, probablemente
  no corresponda al núcleo.
- **Aislamiento multi-tenant**: nunca aceptes `businessId` desde body, query ni header editable;
  el tenant se resuelve por `Host` o sesión/API key validada contra ese host.

## Notas locales y guarda pre-commit

Guardá notas y borradores personales en `work/`, `internal/` o un archivo `*.local.md`: git los
ignora. Activá la guarda pre-commit una vez por clone para que no se suban por accidente:

```bash
git config core.hooksPath .githooks
```

Detiene commits que fuercen esas rutas o agreguen textos marcados como no commiteables (los
marcadores están en `.githooks/pre-commit`). También bloquea los términos listados en
`work/forbidden-words.txt`, uno por línea.

## Scripts de instalación de npm

npm bloquea los scripts de instalación de dependencias salvo que estén aprobados en
`package.json` (`allowScripts`). Solo `esbuild` está aprobado. Si una dependencia nueva necesita
uno, explicá por qué en el pull request.

## Versiones y releases

Nyspero sigue [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`, con historial
compartido con OpenTurnly v1.5.1.

- **Patch** (`1.0.1`): solo correcciones de bugs y seguridad.
- **Minor** (`1.1.0`): funcionalidades compatibles con instalaciones, ajustes, webhooks y
  clientes MCP existentes.
- **Major** (`2.0.0`): cualquier cambio que obligue a modificar la configuración, un payload
  de webhook, una herramienta MCP o un paso manual de migración.

Las migraciones corren al arrancar, así que actualizar dentro de una versión major es solo
actualizar la imagen. Todo cambio mencionable va bajo `## [Unreleased]` en
[CHANGELOG.md](CHANGELOG.md) en el mismo pull request.

Para publicar un release (mantenedores):

1. Mové las entradas de `[Unreleased]` bajo un nuevo `## [x.y.z] - YYYY-MM-DD` y actualizá los
   enlaces al pie del changelog.
2. Actualizá `"version"` en los `package.json` raíz y de workspaces, y ejecutá `npm install`
   para sincronizar `package-lock.json`.
3. Hacé commit (`chore: release vx.y.z`), etiquetá `vx.y.z` y pusheá la etiqueta al repo propio
   `https://github.com/yonyrmz/nyspero` (nunca al repositorio de origen).
4. Creá el release de GitHub desde la etiqueta con la sección correspondiente del changelog.

## Código de conducta

Quien participa en Nyspero sigue el [Código de Conducta](CODE_OF_CONDUCT.md).
