# Despliegue en un LXC de Proxmox

Central corre en la red local, fuera de los servidores que vigila: si cae un VPS, Central y Uptime Kuma siguen
vivos y avisan. Se usa desde el navegador de cualquier equipo de la red (Mac, Windows o Linux).

## 1. Crear el LXC

En Proxmox, un contenedor **Debian 12 sin privilegios** con:

- 2 núcleos, 4 GB de RAM y 20 GB de disco.
- Opciones › Características: `nesting=1` y `keyctl=1` (las necesita Docker dentro del LXC).
- IP fija en la red local (en el LXC o con una reserva en el router).

Equivale a `pct set <id> --features nesting=1,keyctl=1` desde la consola del host.

## 2. Instalar Docker y Git

```bash
apt update && apt install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sh
```

## 3. Descargar Central y generar el `.env`

```bash
git clone https://github.com/gcentegit/central.git /opt/central && cd /opt/central
docker run --rm -v "$PWD":/app -w /app oven/bun:1.4 bun scripts/lxc-env.ts
chown "$(id -u):$(id -g)" .env && chmod 600 .env
```

El script crea el `.env` con secretos aleatorios y muestra una sola vez la contraseña para entrar. No sobrescribe un
`.env` que ya exista. Después:

- Rellena `CENTRAL_OWNERS` con tus cuentas u organizaciones de git, separadas por comas. Sirve para distinguir tus
  repositorios de los de terceros.
- Guarda una copia de `CENTRAL_ENCRYPTION_KEY` fuera del LXC (gestor de contraseñas). Sin ella no se pueden leer los
  secretos cifrados de la base de datos, tampoco después de restaurar una copia.
- Guarda también fuera `CENTRAL_BACKUP_KEY`: cifra las copias de la base de datos y sin ella no se pueden abrir.

## 4. Arrancar

```bash
docker compose -f docker-compose.lxc.yml up -d --build
```

| Servicio | Qué hace | Puerto en la red local |
|---|---|---|
| `web` | Central (Next.js); aplica las migraciones al arrancar | 3099 |
| `tareas` | Lee los servidores cada minuto, comprueba las webs y sincroniza Uptime Kuma cada 10 minutos, mira los respaldos cada hora, guarda una copia de Central cada día y prueba las copias cada semana, copia las variables de los contenedores cada día | — |
| `db` | PostgreSQL 17 | — (no sale del compose) |
| `kuma` | Uptime Kuma, avisos de webs caídas | 3098 |

Entra en `http://<ip-del-lxc>:3099` con la contraseña del paso 3. En Ajustes, la conexión con Uptime Kuma usa
`http://kuma:3001`.

## 5. Conectar los servidores

En **Servidores › Dar de alta**, con cada VPS:

1. Escribe el nombre, el host y el puerto SSH.
2. Compara la huella que muestra la ficha con la del servidor
   (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) y confírmala.
3. Pulsa «Instalar infobar». Lo recomendado es autorizar antes la clave de Central: «Mostrar la clave de Central»,
   copiarla al final de `~/.ssh/authorized_keys` del usuario administrador e instalar con la contraseña vacía.
   También puedes escribir la contraseña o pegar una clave privada, pero Central va por HTTP en tu red local y ese
   dato viaja sin cifrar entre tu navegador y el LXC.
   Si el SSH del VPS limita quién entra (`AllowUsers`, `AllowGroups`…), Central no instala nada y te dice qué línea
   cambiar para permitir `infobar`.

Las claves SSH se crean solas la primera vez y viven en el volumen `central-ssh`. La de administración
(`central_admin_ed25519`) abre los VPS como administrador: quien entre en el LXC entra en ellos. Si borras el volumen,
hay que volver a instalar infobar en cada servidor. Para retirar el acceso, quita la línea `central-admin` de
`~/.ssh/authorized_keys` en el VPS.

Cada día, y al arrancar, `tareas` copia cifradas las variables de los contenedores enlazados a proyectos. El resultado
se ve con `docker compose -f docker-compose.lxc.yml logs tareas | grep variables`.

## 6. Instalar el trabajador en el VPS de desarrollo

Escanea las carpetas de proyectos y revisa sus dependencias. Solo lee y solo salen conexiones hacia Central.

1. El VPS tiene que llegar a Central por Tailscale: o un nodo de tu red publica la red local (subnet router) y el VPS
   acepta rutas (`sudo tailscale set --accept-routes`), o instalas Tailscale en el LXC. Se comprueba desde el VPS:
   `curl -s -o /dev/null -w '%{http_code}\n' http://<ip-del-lxc>:3099/login` tiene que decir `200`.
2. En el LXC, copia el token: `grep CENTRAL_WORKER_TOKEN /opt/central/.env`.
3. En el VPS, desde una copia de este repositorio con `bun install` hecho:
   `sudo scripts/trabajador-linux.sh instalar`. Pregunta la dirección de Central, el token y las carpetas.

Tiene que terminar con «conectado con Central», y en Ajustes › Trabajadores sale «Conectado». Los proyectos aparecen en
un minuto. Para actualizarlo, `git pull`, `bun install` y repetir `instalar`; `estado` y `quitar` hacen lo que dicen.

## 7. Copia de la base de datos de Central

Cada día Central guarda una copia cifrada de su base de datos en los almacenes S3 que conectes. Qué hace y cuándo
avisa, en `SERVIDORES.md` §5b.

1. Si instalaste Central antes de la versión 0.9.0, añade la clave de las copias (una sola vez: si la cambias, las
   copias anteriores solo se abren con la antigua):

   ```bash
   cd /opt/central
   grep -q '^CENTRAL_BACKUP_KEY=' .env || echo "CENTRAL_BACKUP_KEY=$(openssl rand -base64 32)" >> .env
   docker compose -f docker-compose.lxc.yml up -d
   ```

   Copia esa línea y la de `CENTRAL_ENCRYPTION_KEY` a tu gestor de contraseñas. Si se pierde el LXC, son lo único que
   no está en la copia.
2. Crea en MinIO y en R2 un bucket solo para esto y una clave que únicamente pueda leer, escribir y borrar en él.
   En esta instalación, el bucket de MinIO se llama `s3-central` y el de R2 `central-copias` (jurisdicción UE).
3. En **Ajustes › Copia de Central**, añade cada almacén. Para MinIO usa su dirección de la red local y el puerto de la
   API S3 (normalmente el 9000, no el de la consola). Para R2, `https://<id-de-cuenta>.r2.cloudflarestorage.com`, o `https://<id-de-cuenta>.eu.r2.cloudflarestorage.com` si el bucket
   tiene jurisdicción UE, con región `auto`.
4. En **Respaldos**, pulsa «Copiar Central» y después «Probar ahora» en cada una.

La copia lleva la base de datos completa. No lleva el fichero de variables, las claves SSH (se arregla instalando otra
vez infobar en cada servidor), los documentos subidos (`central-storage`) ni Uptime Kuma.

### Restaurar

Descarga la copia más reciente (`central/central-<fecha>.dump.enc`) desde la consola de MinIO (bucket `s3-central`) o de
R2 (bucket `central-copias`) y déjala en el LXC, por ejemplo en `/root/copia`.

En un LXC nuevo, sigue los pasos 1 a 3 de esta guía y pon en el fichero de variables las `CENTRAL_ENCRYPTION_KEY` y
`CENTRAL_BACKUP_KEY` guardadas. Después, sin haber arrancado Central todavía:

```bash
cd /opt/central
docker compose -f docker-compose.lxc.yml up -d --wait db
docker compose -f docker-compose.lxc.yml run --rm --no-deps -v /root/copia:/copia web \
  bun scripts/restaurar-central.ts /copia/central-<fecha>.dump.enc
docker compose -f docker-compose.lxc.yml up -d --build
```

En un Central que ya tiene datos, aparta antes la base de datos actual. El script se niega a escribir encima de otra:

```bash
docker compose -f docker-compose.lxc.yml stop web tareas
docker compose -f docker-compose.lxc.yml exec db psql -U central -d postgres \
  -c 'ALTER DATABASE central RENAME TO central_anterior' -c 'CREATE DATABASE central'
```

Sigue con los dos últimos comandos de arriba. Cuando hayas comprobado que todo está, `central_anterior` se puede borrar.

## 8. Actualizar

```bash
cd /opt/central && git pull && docker compose -f docker-compose.lxc.yml up -d --build
docker buildx prune -af --max-used-space 2GB
```

La segunda línea borra la caché de compilación antigua, que crece con cada actualización y puede llenar el disco. Deja
la más reciente para que la siguiente compilación sea rápida, y no toca los volúmenes con los datos ni las imágenes.

## Acceso y seguridad

- No abras los puertos 3099 ni 3098 en el router. Para entrar desde fuera de casa se usará Tailscale.
- El asistente de presupuestos está apagado (`CENTRAL_ASSISTANT=on` lo enciende, pero necesita Claude Code en un
  trabajador).
- Las tareas que necesitan las carpetas de proyectos (escaneo, revisión de dependencias de desarrollo) las hace un
  trabajador en el VPS de desarrollo, que se conecta a Central por Tailscale.
