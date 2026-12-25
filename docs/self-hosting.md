# Autohospedar Nyspero

Nyspero corre como dos contenedores Docker: el servicio `nyspero` (API + app web) y el
servicio `nyspero-db` (PostgreSQL 18), cada uno con su volumen (`nyspero-data` para el secreto
de sesión y `nyspero-db-data` para la base). Cualquier máquina que pueda correr contenedores
todo el tiempo y conservar un disco puede alojarlo.

Para un recorrido completo, desde crear el servidor hasta HTTPS en tu dominio, backups y
actualizaciones, ver [Desplegar en una VM de Azure paso a paso](deploy-azure.md); desde el
paso 3 en adelante sirve para cualquier servidor Ubuntu.

## Qué necesitás

- Una máquina siempre encendida: un VPS, una VM cloud o una computadora en casa.
- Docker con Docker Compose.
- Para desarrollo desde el código, **Node.js >= 24** y npm.
- Un dominio o subdominio (por ejemplo `nyspero.com.ar` o `reservas.tucomercio.com.ar`)
  para HTTPS. El login y la verificación antibot de la página pública requieren conexión
  segura fuera de `localhost`.
- Unos 200 MB de RAM libres (app ~150 MB, PostgreSQL ~50 MB) y algunos cientos de MB de disco.

Las plataformas serverless (Vercel, Netlify, Cloudflare Pages…) **no** pueden correr Nyspero:
no hay disco persistente para la base ni un proceso que quede vivo para enviar recordatorios.
Los tiers gratuitos de PaaS sin disco persistente (por ejemplo los web services gratis de
Render) pierden la base en cada reinicio.

## Instalación

### Con Docker

```bash
git clone https://github.com/yonyrmz/nyspero.git
cd nyspero
cp .env.example .env   # definí APP_URL y un POSTGRES_PASSWORD fuerte
docker compose up -d
```

La contraseña de la base solo toma efecto la primera vez que arranca PostgreSQL, así que
definila antes. La base no se publica en ningún puerto: solo `nyspero` puede alcanzarla.
Si el puerto 3000 está ocupado, cambiá `NYSPERO_PORT` en `.env`.

Abrí `APP_URL` y creá la cuenta de propietario. Hacelo enseguida: hasta que existe un
propietario, quien abra la página primero puede crearlo.

### Desde el código (sin Docker)

```bash
npm ci
npm run dev
```

Sin `DATABASE_URL` se usa PGlite embebido en `DATA_DIR` (`./data` por defecto); con
`DATABASE_URL` se usa PostgreSQL. La API corre en 4100 y Vite sirve la app en 5173.

## HTTPS con Caddy

[Caddy](https://caddyserver.com) obtiene y renueva los certificados automáticamente. Para un
dominio propio de Nyspero (por ejemplo `reservas.tucomercio.com.ar` apuntando al apex o al
host del tenant, según tu despliegue):

1. Apuntá el registro `A` del dominio a la IP pública del servidor.
2. Creá un `Caddyfile` junto a `docker-compose.yml`:

   ```
   reservas.tucomercio.com.ar {
     reverse_proxy nyspero:3000
   }
   ```

3. Creá `compose.override.yml`:

   ```yaml
   services:
     nyspero:
       ports: !reset []
       environment:
         APP_URL: https://reservas.tucomercio.com.ar
         TRUST_PROXY: "true"
     caddy:
       image: caddy:2
       restart: unless-stopped
       ports: ["80:80", "443:443"]
       volumes:
         - ./Caddyfile:/etc/caddy/Caddyfile:ro
         - caddy-data:/data
   volumes:
     caddy-data:
   ```

4. Ejecutá `docker compose up -d`.

`TRUST_PROXY=true` le dice a Nyspero que lea la IP del visitante del proxy, para aplicar los
límites de login y antibot por persona. Ponelo solo cuando Nyspero sea alcanzable
**únicamente** a través del proxy. Si un proxy reenvía pedidos con esto apagado, el panel
muestra un aviso al propietario.

Si usás Cloudflare Tunnel, el ingress `hostname = "*"` apunta a `http://nyspero:3000`,
`TRUST_PROXY=true` y los Custom Hostnames resuelven los dominios propios de los comercios
(con `APP_DOMAIN=nyspero.com.ar` para `{slug}.nyspero.com.ar`). Ver
[PLAN-NYSPERO.md](../PLAN-NYSPERO.md).

## Opciones de hosting gratuito

Las condiciones de los tiers gratuitos cambian; verificallas al darte de alta.

| Opción                                          | Qué da                                                          | A tener en cuenta                                                                                                                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Oracle Cloud Always Free**                    | VM ARM, hasta 4 cores y 24 GB RAM, 200 GB disco                 | Pide tarjeta para verificar. Las regiones se quedan sin capacidad. Las instancias Always Free inactivas pueden recuperarse; pasar la cuenta a Pay As You Go lo evita y sigue gratis dentro de los límites. |
| **Google Cloud `e2-micro`**                     | VM chica (1 GB RAM, 30 GB disco) en algunas regiones de EE. UU. | Pide tarjeta para verificar. Unos 1 GB de tráfico saliente gratis por mes.                                                                                                                                 |
| **Una computadora en casa + Cloudflare Tunnel** | HTTPS en tu dominio sin abrir puertos del router                | Los turnos se detienen si se corta la luz o internet.                                                                                                                                                      |

En cualquiera: instalá Docker, seguí [Instalación](#instalación) y
[HTTPS con Caddy](#https-con-caddy) (o Cloudflare Tunnel), y configurá
[backups](#backups): las VMs gratuitas pueden desaparecer.

## Backups

Los turnos viven en PostgreSQL (volumen `nyspero-db-data`); `nyspero-data` solo guarda el
secreto de sesión. Respaldá la base con `pg_dump`, que funciona mientras Nyspero está corriendo:

```bash
docker compose exec -T nyspero-db pg_dump -U nyspero -Fc nyspero > nyspero-$(date +%F).dump
```

Copiá el archivo a otro lugar (otra máquina, Backblaze B2, Cloudflare R2…). Para restaurar
en una instalación vacía:

```bash
docker compose exec -T nyspero-db pg_restore -U nyspero -d nyspero --clean --if-exists < nyspero-2026-12-25.dump
```

Correrlo una vez por día desde `cron` alcanza para la mayoría de los comercios. Recordá
aplicar la misma política de retención a los backups, porque contienen datos personales de
clientes.

## Usar tu propio PostgreSQL

También funciona un PostgreSQL administrado (Neon, Supabase, tu proveedor): quitá el servicio
`nyspero-db` de `docker-compose.yml` y definí `DATABASE_URL` con tu URL de conexión. En
producción multi-tenant, las migraciones corren con `DATABASE_MIGRATE_URL` y la aplicación
usa un rol de runtime `NOBYPASSRLS` para Row Level Security.

Corré un solo contenedor `nyspero` por base: los límites antibot viven en su memoria y es
el proceso que envía los workflows, así que varias copias no los compartirían.

## Actualización

Respaldá primero, después traé la imagen nueva y reiniciá:

```bash
docker compose pull
docker compose up -d
```

Si instalaste desde un clone y compilás la imagen vos, ejecutá `git pull` y
`docker compose up -d --build`. Las migraciones corren automáticamente al arrancar.
Verificá la imagen que usa `docker-compose.yml` (el registro define el fork propio) y leé el
[changelog](../CHANGELOG.md) antes de saltar a una versión major.

Las actualizaciones mayores de PostgreSQL (por ejemplo 18 a 19) no son automáticas: hacé
`pg_dump`, cambiá la imagen de `nyspero-db`, arrancá con el volumen `nyspero-db-data` vacío y
restaurá.

## Contraseñas olvidadas

Con una cuenta de email configurada (**Canales → Email** o `.env`, ver
[email.md](email.md)), cualquiera vuelve a entrar solo: **¿Olvidaste tu contraseña?** en la
pantalla de login envía un link que permite definir una nueva. El link sirve una vez, por una
hora, y al guardar cierra la sesión en todos los dispositivos.

Sin email, la pantalla indica pedir ayuda. Un admin puede definir una nueva contraseña a
alguien de su equipo desde **Usuarios**. Para el propietario, quien administra el servidor
define una contraseña temporal por línea de comandos y el propietario la cambia en
**Mi cuenta**:

```bash
docker compose exec nyspero node apps/server/src/reset-password.ts owner@tucomercio.com.ar
```

Desde un clone, `npm run reset-password -w @nyspero/server -- owner@tucomercio.com.ar` hace
lo mismo. Con la base de desarrollo embebida, detené el servidor primero: solo un proceso
puede abrirla.

## Solución de problemas

- **El puerto 3000 ya está en uso**: definí `NYSPERO_PORT=8080` (o cualquier puerto libre).
- **Los links de invitación apuntan a localhost**: definí `APP_URL` con tu URL pública y
  reiniciá.
- **Logs**: `docker compose logs -f nyspero`.
- **Certificado no válido o 530 en el túnel**: revisá DNS, proxy de Cloudflare y el
  runbook de reconexión del túnel en [PLAN-NYSPERO.md](../PLAN-NYSPERO.md).
