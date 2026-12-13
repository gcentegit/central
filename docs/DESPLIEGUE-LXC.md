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
  secretos cifrados de la base de datos ni restaurar una copia.

## 4. Arrancar

```bash
docker compose -f docker-compose.lxc.yml up -d --build
```

| Servicio | Qué hace | Puerto en la red local |
|---|---|---|
| `web` | Central (Next.js); aplica las migraciones al arrancar | 3099 |
| `tareas` | Lee los servidores cada minuto, comprueba las webs y sincroniza Uptime Kuma cada 10 minutos | — |
| `db` | PostgreSQL 17 | — (no sale del compose) |
| `kuma` | Uptime Kuma, avisos de webs caídas | 3098 |

Entra en `http://<ip-del-lxc>:3099` con la contraseña del paso 3. En Ajustes, la conexión con Uptime Kuma usa
`http://kuma:3001`.

## 5. Actualizar

```bash
cd /opt/central && git pull && docker compose -f docker-compose.lxc.yml up -d --build
```

## Acceso y seguridad

- No abras los puertos 3099 ni 3098 en el router. Para entrar desde fuera de casa se usará Tailscale.
- El asistente de presupuestos está apagado (`CENTRAL_ASSISTANT=on` lo enciende, pero necesita Claude Code en un
  trabajador).
- Las tareas que necesitan las carpetas de proyectos (escaneo, revisión de dependencias de desarrollo) las hace un
  trabajador en el VPS de desarrollo, que se conecta a Central por Tailscale.
