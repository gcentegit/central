# Central

Central es un CRM personal para desarrolladores: un único sitio para todo lo que hoy está repartido entre carpetas,
servidores, paneles y correo. Reúne los proyectos de código, los clientes, las webs y los servidores donde se
despliegan, los presupuestos, la agenda y las notas, y lo expone por MCP para que Claude y otras apps lo consulten.

Es monousuario y no es un SaaS.

## Qué hace

- **Proyectos**: inventario automático de las carpetas del Mac (versión, framework, stack, git, worktrees, copias),
  qué es cada proyecto, su estado frente a origin (GitHub, GitLab, Gitea), sus entornos (local, pruebas, producción)
  con sus servicios y dominios, despliegues detectados y versión publicada.
- **Secretos**: variables de cada entorno cifradas, con copias versionadas, también leídas del entorno desplegado.
- **Seguridad**: auditoría diaria de dependencias, en producción y en desarrollo por separado (osv-scanner y endoflife.date), con avisos y exportación como issue.
- **Respaldos**: copias de Dokploy y Zerobyte vigiladas, con aviso si fallan, se retrasan o faltan, y bases de datos SQLite sin copia. Copia diaria y cifrada de Central en MinIO o R2 y prueba semanal de restauración.
- **Webs**: de clientes, propias y servicios centralizados, vigiladas con Uptime Kuma y un comprobador propio.
- **Servidores**: estado y protección de cada VPS por SSH de solo lectura (modelo infobar), servicios Docker
  enlazados con los proyectos y puertos medidos desde fuera.
- **Clientes, presupuestos y agenda**: presupuestos por fases con PDF y Word y un asistente con Claude Code,
  Google Calendar y Gmail en solo lectura ligados a clientes y proyectos.
- **Alertas y pendientes**: un único sitio que decide qué necesita atención.
- **MCP**: servidor stdio para consultar y anotar Central desde Claude Desktop, Claude Code y otras apps.

## Cómo funciona

- **En un LXC de Proxmox** (recomendado): web, tareas programadas, PostgreSQL y Uptime Kuma en un compose
  (`docker-compose.lxc.yml`), en la red local y fuera de los servidores que vigila. Se usa desde el navegador de
  cualquier equipo. Guía en [docs/DESPLIEGUE-LXC.md](docs/DESPLIEGUE-LXC.md).
- **Trabajador**: lo que necesita las carpetas de los proyectos (escanear, `git fetch`, revisar dependencias de
  desarrollo) se pide por una cola a un trabajador en el equipo donde están; el trabajador solo hace conexiones de
  salida.
- **En local**: el mismo Central puede correr en un equipo de desarrollo, con acceso directo a las carpetas.

Detalle en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Stack

Bun, Next.js 16 (App Router, Server Components, Server Actions), TypeScript estricto, Zod, Prisma 7 con
PostgreSQL, Tailwind CSS 4 y el SDK de MCP. Docker en local y en producción.

## Arranque local

```bash
cp .env.example .env          # y rellena los valores
docker compose up -d          # PostgreSQL, SeaweedFS y Uptime Kuma
bun install                   # genera el cliente de Prisma
bunx prisma migrate deploy    # crea las tablas
bun run scan                  # importa las carpetas de SCAN_ROOTS
bun run dev                   # http://localhost:3099
```

Los demás comandos (servidores, uptime, auditoría, copias de secretos, tareas de launchd, trabajador del Mac,
variables y datos de producción) están en [CLAUDE.md](CLAUDE.md).

## MCP

```json
"central": {
  "command": "bun",
  "args": ["/ruta/a/Central/src/mcp/server.ts"],
  "env": { "DATABASE_URL": "postgresql://usuario:contraseña@localhost:5435/central" }
}
```

Herramientas y uso en [docs/MCP.md](docs/MCP.md).

## API para apps conectadas

Otras apps (AgoraOne…) leen Central por `/api/v1` con una clave creada en Ajustes → Apps conectadas y, con el permiso de escritura, crean y cambian clientes, notas, proyectos y fases de presupuestos (nunca borran). Rutas, permisos y ejemplos en [docs/API.md](docs/API.md).

## Documentación

- [Visión](docs/VISION.md) y [hoja de ruta](docs/ROADMAP.md)
- [Arquitectura](docs/ARQUITECTURA.md), [modelo de datos](docs/MODELO-DATOS.md) y [decisiones](docs/DECISIONES.md)
- [Escáner](docs/ESCANER.md), [servidores y uptime](docs/SERVIDORES.md) e [integraciones](docs/INTEGRACIONES.md)
- [Interfaz](docs/UI.md), [MCP](docs/MCP.md) y [API v1](docs/API.md)
- Cambios por versión en [CHANGELOG.md](CHANGELOG.md)
