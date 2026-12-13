# Arquitectura

```
                ┌─────────────────────────────── Central (Next.js 16) ───────────────────────────────┐
 Navegador ───▶ │ proxy.ts → páginas (Server Components) → Server Actions (Zod) → Prisma → PostgreSQL │
                └────────────────────────────────────────────────────────────────────────────────────┘
                         ▲                         ▲                          ▲
       scripts/scan.ts ──┘   /api/cron/uptime ─────┘        src/mcp/server.ts ┘  (stdio)
   (carpetas del Mac)       (servicio «tareas»)           (Claude Desktop, Claude Code, otras apps)
```

## Piezas

- **Runtime**: Bun en local y en producción (`oven/bun`), también para el escáner, los scripts y el MCP.
- **Web**: Next.js App Router. Las páginas consultan Prisma directamente en el servidor. Las escrituras son Server Actions con `requireSession()` y Zod.
- **Sesión**: monousuario. `CENTRAL_PASSWORD` en el entorno; al entrar se crea una cookie `central_session` firmada con HMAC-SHA256 (`CENTRAL_SESSION_SECRET`), 30 días. `proxy.ts` redirige sin cookie; cada página valida la firma.
- **Escáner**: corre donde están las carpetas. Lee metadatos, nunca contenido sensible. Con Central en ese mismo equipo escribe directamente en la BD; con Central en un servidor lo hace un trabajador y sube el resultado.
- **Uptime**: propio, sin dependencia de Screpy. Cada comprobación guarda un `UptimeCheck`; se conservan 30 días. Disparado por cron HTTP o `bun run uptime`.
- **MCP**: servidor stdio que usa el mismo cliente Prisma. Pensado para ejecutarse en el Mac apuntando a la BD.
- **API v1** (`/api/v1`): HTTP JSON para otras apps (AgoraOne) con claves por app y permisos, creadas en Ajustes. Las consultas viven en `src/lib/api/` y las comparte con el MCP; las escrituras (crear y cambiar con `version`, nunca borrar), en `src/lib/api/mutations/`, que usan también las Server Actions correspondientes. Detalle en [API.md](API.md).

## Despliegue en un LXC de Proxmox

Despliegue de este fork: `docker-compose.lxc.yml` en un LXC de la red local, fuera de los servidores que vigila,
con los mismos servicios `web`, `tareas`, `db` y `kuma`. Solo publica la web (3099) y el panel de Uptime Kuma (3098)
en la red local. Pasos en [DESPLIEGUE-LXC.md](DESPLIEGUE-LXC.md).

## Despliegue original (Dokploy, del proyecto del que sale el fork)

- **Código**: repositorio `yosnap/central`; Dokploy despliega el compose `docker-compose.prod.yml` en cada push a `main`.
- **Servicios**: `web` (Next, puerto 3000, dominio), `tareas` (`scripts/tareas-servidor.ts`: servidores cada minuto, uptime y Uptime Kuma cada 10 minutos), `db` (PostgreSQL) y `kuma` (Uptime Kuma); solo `web` se publica. Una sola imagen (`Dockerfile`, Bun) con `openssh-client`.
- **Esquema**: migraciones de Prisma (`prisma/migrations`, línea base `0_init`); `web` aplica `prisma migrate deploy` al arrancar. Para cambios nuevos: `bunx prisma migrate dev --name <cambio>`.
- **Variables**: `bun run produccion:variables` las prepara en el Mac y las copia al portapapeles para pegarlas en Dokploy (Entorno), sin mostrarlas. Usa la misma `CENTRAL_ENCRYPTION_KEY` que el Mac, para que los secretos de la BD sigan valiendo. La clave SSH de solo lectura de infobar y las huellas de los servidores van en base64 (`CENTRAL_SSH_KEY_B64`, `CENTRAL_SSH_KNOWN_HOSTS_B64`); `scripts/docker-entrypoint.sh` las escribe al arrancar; las huellas confirmadas después viven en la BD.
- **Datos**: `bun run produccion:subir` lleva a producción lo trabajado en el Mac (clientes, proyectos con sus carpetas, remotos, servicios, secretos cifrados y avisos, webs, servidores con su huella, enlaces de contenedores y carpetas de escaneo) por `POST /api/importar` con `CENTRAL_API_TOKEN` (`src/lib/data-sync.ts`). Busca cada fila por id y, si no, por su clave natural, y reasigna las referencias; nunca borra y no toca presupuestos, tarifas, marca, correo, agenda ni históricos. `-- --prueba` solo cuenta lo que subiría.
- **Modo producción** (`CENTRAL_RUNTIME=production`): lo que necesita las carpetas o Claude Code va por la cola `WorkerJob`.

## Trabajadores

Lo que necesita las carpetas de los proyectos lo hace `scripts/trabajador.ts` en el equipo que las tiene. Solo sale de él hacia Central (`/api/worker/*` con `CENTRAL_WORKER_TOKEN`): cada 5 s dice que está vivo, qué sabe hacer y qué carpetas ve, recoge trabajos y devuelve el resultado. Puede haber varios, cada uno con su nombre (el del equipo, o `CENTRAL_WORKER_NAME`); Central entrega cada trabajo al que ve la carpeta (`src/lib/worker-routing.ts`) y, si está apagado, el trabajo espera en la cola `WorkerJob`. Pide un escaneo por hora y una revisión de dependencias al día a cada uno.

Solo acepta tipos fijos (`assistant`, `scan`, `audit`, `worktree`), valida cada dato con Zod y nunca ejecuta opciones que vengan de Central: el comando de Claude Code se fija en `src/lib/claude-cli.ts` y las carpetas las decide el equipo (`CENTRAL_WORKER_ROOTS`).

- **Linux** (`sudo scripts/trabajador-linux.sh instalar`): servicio de systemd `central-trabajador`, con un usuario sin privilegios, un ejecutable propio en `/usr/local/lib/central` y la configuración en `/etc/central/trabajador.env`. Ve sus carpetas en solo lectura: escanea y revisa dependencias, pero no hace `git fetch` (el estado frente a GitHub es el del último fetch hecho a mano) ni borra worktrees. No lee lo que esté cerrado a otros usuarios, así que los cambios sin commit de esos ficheros no se cuentan.
- **Mac** (`bun run trabajador:instalar`): launchd, con tu usuario; además hace `git fetch`, borra worktrees y ejecuta el asistente. Configuración en `~/Library/Application Support/Central/trabajador.env`.
