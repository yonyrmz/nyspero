# Desplegar Nyspero en una VM de Azure, paso a paso

Esta guía pone Nyspero en una máquina virtual chica de Azure con dominio propio y HTTPS:
Ubuntu, Docker, el servicio `nyspero` con su `nyspero-db` (PostgreSQL 18) y
[Caddy](https://caddyserver.com) adelante para los certificados. Toma unos 20 minutos.
Los mismos pasos sirven en cualquier servidor Ubuntu (DigitalOcean, Hetzner, AWS…) desde
el [paso 3](#3-conectar-por-ssh) en adelante.

Necesitás:

- Una suscripción de Azure y la [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli)
  iniciada (`az login`).
- Un dominio cuyo DNS administres. Esta guía usa Cloudflare; cualquier proveedor de DNS
  funciona igual.

## 1. Crear la máquina virtual

Dos vCPUs y 4 GB de RAM alcanzan: Nyspero y PostgreSQL usan unos 200 MB, y el resto da
margen para compilar la imagen y alojar varios comercios. Tamaños convenientes:
`Standard_B2als_v2` (burstable, más barato) o `Standard_D2als_v6` / `Standard_D2als_v7`
(rendimiento estable). Elegí una región cercana a tus clientes.

Guardá esto como `cloud-init.yaml`. Instala Docker desde el repositorio oficial de Docker,
activa actualizaciones automáticas de seguridad, agrega 2 GB de swap para compilar la imagen,
bloquea contraseñas SSH y login de root, y banea direcciones que fallan al iniciar sesión
(fail2ban):

```yaml
#cloud-config
package_update: true
package_upgrade: true
packages: [ca-certificates, curl, git, fail2ban, unattended-upgrades]

write_files:
  - path: /etc/ssh/sshd_config.d/10-nyspero.conf
    content: |
      PasswordAuthentication no
      KbdInteractiveAuthentication no
      PermitRootLogin no

runcmd:
  - fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  - echo '/swapfile none swap sw 0 0' >> /etc/fstab
  - install -m 0755 -d /etc/apt/keyrings
  - curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  - chmod a+r /etc/apt/keyrings/docker.asc
  - echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
  - apt-get update
  - apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  - usermod -aG docker nyspero
  - systemctl enable --now docker fail2ban
  - systemctl reload ssh
```

Creá una clave SSH para este servidor, después la VM y por último abrí los puertos web:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/nyspero_azure -C nyspero-azure

az group create --name nyspero --location eastus2

az vm create --resource-group nyspero --name nyspero --location eastus2 \
  --image Canonical:ubuntu-24_04-lts:server:latest --size Standard_B2als_v2 \
  --admin-username nyspero --authentication-type ssh \
  --ssh-key-values ~/.ssh/nyspero_azure.pub \
  --public-ip-sku Standard --public-ip-address-dns-name nyspero-<algo-unico> \
  --storage-sku StandardSSD_LRS --os-disk-size-gb 32 \
  --nsg-rule SSH --custom-data cloud-init.yaml

az vm open-port --resource-group nyspero --name nyspero --port 80,443 --priority 1010
```

La salida muestra la `publicIpAddress` (fija) y un nombre como
`nyspero-<algo-unico>.eastus2.cloudapp.azure.com`. Anotá ambos.

Si Azure responde `SkuNotAvailable`, ese tamaño no tiene capacidad en esa región ahora:
probá otro tamaño de la lista o una región cercana. Si falla, no se crea ni se cobra nada.

## 2. Apuntar tu dominio al servidor (Cloudflare)

Elegí la dirección que usarán los clientes, por ejemplo `reservas.tucomercio.com.ar`.

1. En Cloudflare abrí tu dominio y andá a **DNS → Records → Add record**.
2. Completá:
   - **Type**: `A`
   - **Name**: `reservas` (solo la parte antes del dominio; usá `@` para el dominio pelado)
   - **IPv4 address**: la IP pública de la VM
   - **Proxy status**: **DNS only** (nube gris)
   - **TTL**: Auto
3. Guardá.

Mantenelo en **DNS only**. Con el proxy de Cloudflare (nube naranja) adelante, todos los
visitantes llegan a Nyspero desde una IP de Cloudflare y los límites de login y antibot los
tratan como una sola persona; además la configuración de certificados necesita llegar al
servidor directamente.

Verificá desde tu computadora después de un minuto; debe imprimir la IP de la VM:

```bash
dig +short reservas.tucomercio.com.ar
```

¿Todavía no tenés dominio? Podés usar el nombre de Azure del paso 1
(`nyspero-<algo-unico>.eastus2.cloudapp.azure.com`) en todos los pasos y cambiarlo después.

## 3. Conectar por SSH

```bash
ssh -i ~/.ssh/nyspero_azure nyspero@<IP pública o nombre de Azure>
```

Revisá que `cloud-init` terminó y Docker funciona:

```bash
cloud-init status --wait
docker run --rm hello-world
```

## 4. Instalar Nyspero

```bash
git clone https://github.com/yonyrmz/nyspero.git
cd nyspero
```

Creá `.env` con tu dirección y una contraseña fuerte de base (definila ahora: solo se aplica
la primera vez que arranca PostgreSQL):

```bash
cat > .env <<EOF
APP_URL=https://reservas.tucomercio.com.ar
POSTGRES_PASSWORD=$(openssl rand -base64 30 | tr -d '/+=')
TRUST_PROXY=true
EOF
```

Creá el `Caddyfile`, que obtiene y renueva el certificado HTTPS solo:

```bash
cat > Caddyfile <<EOF
reservas.tucomercio.com.ar {
  reverse_proxy nyspero:3000
}
EOF
```

Y `compose.override.yml`, que agrega Caddy en los puertos 80 y 443 y deja `nyspero`
alcanzable solo a través de él:

```bash
cat > compose.override.yml <<'EOF'
services:
  nyspero:
    ports: !reset []
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
    depends_on: [nyspero]
volumes:
  caddy-data:
EOF
```

Compilá y arrancá todo (la primera compilación tarda unos minutos):

```bash
docker compose up -d --build
docker compose ps
```

Abrí `https://reservas.tucomercio.com.ar` y **creá la cuenta de propietario enseguida**:
hasta que existe un propietario, quien abra la página primero puede crearlo.

Si vas a servir `{slug}.nyspero.com.ar` y dominios propios de comercios, además definí
`APP_DOMAIN=nyspero.com.ar`, `NYSPERO_PORT` si hace falta y el ingress comodín de tu túnel
hacia `http://nyspero:3000` con `TRUST_PROXY=true` (ver [PLAN-NYSPERO.md](../PLAN-NYSPERO.md)).

## 5. Backups

Los turnos viven en PostgreSQL (volumen `nyspero-db-data`). Esto guarda una copia cada noche
a las 3:00 y conserva las últimas 14:

```bash
mkdir -p ~/backups
( crontab -l 2>/dev/null; echo '0 3 * * * cd ~/nyspero && docker compose exec -T nyspero-db pg_dump -U nyspero -Fc nyspero > ~/backups/nyspero-$(date +\%F).dump && ls -t ~/backups/*.dump | tail -n +15 | xargs -r rm' ) | crontab -
```

Las copias en la misma VM no sobreviven si se pierde la VM: bajalas de vez en cuando
(`scp -i ~/.ssh/nyspero_azure nyspero@<servidor>:backups/*.dump .`) o mandalas a almacenamiento
como Azure Blob, Backblaze B2 o Cloudflare R2. La restauración está en
[self-hosting.md](self-hosting.md#backups).

## 6. Actualizaciones

```bash
cd ~/nyspero
docker compose exec -T nyspero-db pg_dump -U nyspero -Fc nyspero > ~/backups/antes-de-actualizar.dump
git pull
docker compose up -d --build
```

Las migraciones corren solas cuando arranca Nyspero. Ubuntu instala sus actualizaciones de
seguridad automáticamente; reiniciá de vez en cuando con `sudo reboot` cuando exista
`/var/run/reboot-required`. Los contenedores vuelven a arrancar solos.

## Resolución de problemas

- **El navegador dice que el certificado no es válido**: el registro DNS todavía no apunta
  al servidor o está proxied (nube naranja). Corregilo y después
  `docker compose restart caddy`. `docker compose logs caddy` muestra qué respondió
  Let's Encrypt.
- **502 Bad Gateway**: `nyspero` todavía está arrancando o falló. Mirá
  `docker compose logs -f nyspero`.
- **Los links de invitación o reserva muestran la dirección equivocada**: corregí `APP_URL`
  en `.env` y ejecutá `docker compose up -d`.
- **Cambio a otro dominio**: agregá el registro DNS nuevo, cambiá `APP_URL` y el
  `Caddyfile`, después `docker compose up -d` y `docker compose restart caddy`.
- **Cambió tu IP y SSH dejó de funcionar**: solo si habías limitado SSH a tu IP. Actualizá
  la regla `default-allow-ssh` del grupo de seguridad de red de la VM en el portal de Azure.
