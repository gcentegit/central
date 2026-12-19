# Servidores y uptime

Tres piezas:

0. **Uptime Kuma** *(montado en el Mac: servicio `kuma` del `docker-compose.yml`, http://localhost:3098)*: la herramienta open source que vigila todas las webs y **avisa en cuanto una cae**. Ver §0.

1. **Webs y servicios** *(hecho)*: cada URL de un servicio de proyecto (o web suelta) se comprueba por HTTP desde Central: en línea/caída, código, tiempo de respuesta, histórico de 30 días. Ver `src/lib/uptime.ts`. Un servicio que se llama api, backend o server cuenta como en línea con 2xx-4xx (su raíz no tiene página); la web de un servicio se llama «Proyecto · servicio» y se pone al día sola (`src/lib/website-label.ts`).
2. **Servidores** *(hecho, fase 3b)*: el estado de cada VPS donde están desplegados los proyectos, con el mismo enfoque que **CostGuard / infobar** (guía en `docs/guia-servidores.md` del repositorio de CostGuard). **Central es la fuente**: los servidores se dan de alta en Central y CostGuard los lee de `GET /api/servidores` (con `Authorization: Bearer $CENTRAL_API_TOKEN`); no se importa nada de CostGuard. Código en `src/lib/servers/`, scripts del servidor en `remote/`, lectura con `bun run servidores` (tarea del Mac cada minuto).

---

## 0. Uptime Kuma: vigilancia de webs y avisos

### Elección

| Opción | Open source | Por qué sí / no |
|---|---|---|
| **Uptime Kuma 2.x** | Sí (MIT) | **Elegida.** Autoalojada en Docker/Easypanel, panel web cómodo, HTTP/keyword/TCP/ping/DNS/certificado SSL/Docker/push, decenas de canales de aviso (Telegram, correo SMTP, Discord, Slack, ntfy, webhook…), páginas de estado públicas por cliente. La 2.0 trae soporte de MariaDB y Docker sin root. |
| Gatus | Sí | Buena alternativa si se quiere todo por fichero YAML generado desde Central y una API REST de lectura; menos cómoda para gestionar a mano. |
| Better Stack | No (SaaS de pago) | Descartada: no es open source. |

### Dónde se instala

- **Fuera de los servidores que vigila**: si Uptime Kuma vive en el mismo VPS que las webs y ese VPS cae, no avisa. Opciones: un VPS pequeño aparte (otro proveedor o al menos otra máquina) o el Mac en local durante la fase 1 (solo vigila mientras el Mac está encendido).
- En producción corre con la imagen oficial `louislam/uptime-kuma:2` como servicio `kuma` del compose de Central en Dokploy (sin puertos publicados); en local, en el `docker-compose.yml` del Mac.

### Avisos

- Canal principal: **Telegram** (bot propio) para avisos inmediatos; **correo** como respaldo. Opcional: ntfy para notificaciones push en el móvil, webhook a n8n para automatizar (p. ej. abrir una incidencia en Central).
- Aviso al caer y al recuperarse, con reintentos (p. ej. 2 fallos seguidos antes de avisar) para evitar falsas alarmas.
- Aviso de caducidad del certificado SSL (Uptime Kuma lo trae) 14 y 7 días antes.

### Integración con Central

- **Central es la fuente de verdad** de qué se vigila: cada `ProjectService` con URL y "Vigilar", y cada web suelta de Webs.
- **Alta automática de monitores**: al guardar un servicio con URL, Central crea/actualiza el monitor en Uptime Kuma (nombre `Proyecto · servicio`, etiqueta con el cliente y el tipo de web) y guarda su id (`Website.kumaMonitorId`). Uptime Kuma no tiene API REST oficial de escritura; se usa su API de socket.io (como la librería comunitaria `uptime-kuma-api`) desde un pequeño módulo `src/lib/kuma.ts`. Si da problemas, plan B: alta manual en Uptime Kuma y enlace por nombre.
- **Lectura del estado**: Central lee el endpoint `/metrics` (Prometheus, con clave de API de Uptime Kuma) para mostrar en Webs y en la ficha el estado, el tiempo de respuesta y los días de SSL que quedan.
- El comprobador propio de Central (`src/lib/uptime.ts`) se queda como respaldo y para el histórico de la ficha; los **avisos** los manda Uptime Kuma.
- Ajustes de Central guardará la conexión: URL de Uptime Kuma, usuario/clave y clave de API de métricas, cifrados (`IntegrationConnection`, proveedor `UPTIME_KUMA`).
- **Páginas de estado por cliente** (opcional): una página pública de Uptime Kuma con las webs de cada cliente para compartirla.

### Vulnerabilidades y parches de seguridad (monitores push)

- **Qué se audita**: dos ámbitos con resultados separados (`src/lib/audit-import.ts`), cada proyecto una vez al día en cada uno y, si falla, de nuevo a la hora:
  - **Producción**: los proyectos en producción (despliegue en producción, entorno de producción marcado o algún servicio de producción). Se revisa la rama por defecto del repositorio remoto (`origin`, o el primero que haya). Central no sabe qué commit está desplegado: si la rama va por delante de lo publicado, el resultado es el de la rama.
  - **Desarrollo**: los proyectos con carpeta principal presente, tal como está la carpeta.
- **Con qué**: `osv-scanner` (lockfiles de npm/bun/pnpm/yarn, composer, pip, go, cargo, pub; sin carpetas ocultas ni `node_modules`). El framework se contrasta con endoflife.date: una rama sin soporte cuenta como aviso alto.
- **Dónde se ejecuta**: producción, en el propio Central (servicio `tareas`): clon superficial por HTTPS en una carpeta temporal que se borra siempre, también si falla (`src/lib/git-clone.ts`). Desarrollo, donde están las carpetas: cada trabajador recibe los proyectos de sus `CENTRAL_WORKER_ROOTS` a los que les toca. Con Central en local, `bun run auditoria` hace los dos. `osv-scanner` va en la imagen de Docker y lo instala `trabajador-linux.sh` (versión y huellas en `scripts/osv-scanner.sh`); en Mac, `brew install osv-scanner`.
- **Repositorios privados**: el clon usa el token de Ajustes › Repositorios, que necesita leer el contenido (en GitHub, permiso «Contents: read»). El token no se escribe en la URL, los argumentos, el registro ni el disco. Del repositorio no se ejecuta nada ni se instalan dependencias.
- **Qué avisa** (`ALERT_WHERE` en `src/lib/completeness.ts`): vulnerabilidades críticas o altas, no de desarrollo, con versión corregida, ni resueltas ni ignoradas. Entran en la campana y en Pendientes diciendo el ámbito; la ficha del proyecto las lista todas en «Seguridad», con una pestaña por ámbito, donde se puede ignorar cada una, auditar en el momento o copiar y descargar las abiertas como issue de GitHub en Markdown (`src/lib/audit-markdown.ts`: paquetes a actualizar con casillas, tabla de detalle y pasos para cerrarlo).
- **Uptime Kuma**: `syncKuma()` crea un monitor push por proyecto auditado («Proyecto · dependencias», uno para los dos ámbitos) y por servidor ya leído («Servidor · parches de seguridad», con los `parches_seguridad` de la última lectura). `pushSecurity()` (`src/lib/kuma-push.ts`) envía el estado con cada comprobación de webs (script `uptime` y `/api/cron/uptime`): `down` con el resumen (paquete, versión instalada → versión que lo corrige) o `up`. El monitor espera un envío cada hora, así que también cae si Central deja de enviar; un proyecto sin auditoría en 3 días en alguno de sus ámbitos se pone en rojo. Mientras sigue en rojo, Kuma repite el aviso una vez al día.

---

## 1. Cómo se recoge (modelo infobar, sin agente)

- No se instala ningún agente que envíe datos. Central entra cada pocos minutos por **SSH como el usuario `infobar`** con una clave propia. Esa clave **solo puede ejecutar** `/usr/local/bin/infobar-recoger` (`restrict,command=` en `authorized_keys`).
- `infobar-recoger` (`recoger.sh` versión 4) solo lee y devuelve secciones `### nombre`: sistema, procesos que más consumen, memoria, disco, sesiones, puertos, intentos de acceso SSH, actualizaciones y bastionado.
- Lo que necesita root (servicios de Docker/Swarm, contenedores, fail2ban, configuración efectiva de sshd, cortafuegos) lo lee `recoger-root.sh`, único programa permitido con `sudo` y sin argumentos.
- Desde fuera (desde Central) se miden además las webs y **qué puertos se alcanzan de verdad desde Internet**, porque desde dentro no se ve el cortafuegos del proveedor.
- Ritmo: cada 5 min; si un servidor está en ámbar o rojo pasa a **modo incidencia** y se revisa cada minuto.
- Si el servidor rechaza el usuario o la clave, las tareas no lo reintentan en 24 h y «Leer ahora» pide esperar 5 min: cada rechazo cuenta para su fail2ban, que bloquearía la IP de Central y la de quien comparta su salida a internet. Instalar infobar o cambiar el host o el puerto lo lee al momento (`src/lib/servers/retry.ts`).
- Tiempo máximo por recogida: 20 s; lo que no llega completo se marca "sin dato", nunca como cero.

### Reutilizar lo de CostGuard

Se usan **los mismos scripts remotos** de infobar, copiados en `remote/` (`alta-servidor.sh`, `instalar-en-servidor.sh`, `recoger.sh` versión 4, `recoger-root.sh` versión 8, `cerrar-puerto-docker.sh`, `desinstalar-del-servidor.sh`) y el mismo usuario `infobar`. `bastionar-servidor.sh` es propio de Central: deja de una vez la protección básica (claves de root, sshd sin contraseñas, fail2ban, ufw con las redes de docker, sudo de cloud-init apartado y los puertos de docker que se le pasen cerrados); el modo de lanzarlo desde el Mac está en su cabecera. Un servidor ya instalado para CostGuard no hay que reinstalarlo: Central usa la clave `~/.ssh/infobar_ed25519` del Mac y el `known_hosts` normal.

Decidido (opción A): Central implementa en TypeScript el lado del Mac (`src/lib/servers/`: `ssh.ts`, `parse.ts`, `status.ts`, `external.ts`, `collect.ts`, `match.ts`, `register.ts`) con las mismas reglas y umbrales; la especificación de referencia está en `plans/reports/scout-261026-1303-referencia-costguard-servidores.md`. `alta-servidor.sh` registra en Central (`bun scripts/servidores.ts registrar`), no en CostGuard.

Alta: en **Servidores › Dar de alta** (nombre, host, puerto, proveedor, panel). Central lo lee al momento; si la clave del servidor no es de confianza, la ficha muestra la huella para confirmarla, y si `infobar` no está instalado, el botón «Instalar infobar».

La huella confirmada se guarda en la BD (`Server.hostKey`, la línea de `known_hosts`) y Central la repone en `~/.ssh/known_hosts` antes de cada lectura (`syncKnownHosts` en `register.ts`): así se recuperan aunque se pierda el fichero. Un servidor sin huella guardada toma la que el equipo ya confía.

**Instalar infobar** se hace siempre desde Central, también cuando corre en un servidor: entra con su clave de administración si el servidor ya la acepta o, si no, con la contraseña o la clave privada escritas en la ventana (solo en memoria durante esa conexión). Al terminar, deja autorizada la clave de administración para las próximas veces. Las dos claves de Central (`infobar_ed25519`, solo lectura, y `central_admin_ed25519`, administración) se crean la primera vez en `~/.ssh`; con Docker, esa carpeta es el volumen `central-ssh`.

Antes de tocar nada, la instalación comprueba si sshd dejaría entrar a `infobar` (`AllowUsers`, `AllowGroups`, `DenyUsers` y `DenyGroups`, con los bloques `Match` aplicados). Si no, no instala y dice qué línea cambiar y en qué fichero; Central no modifica la configuración de sshd.

Nunca se copian claves privadas al repo ni a la BD: Central guarda la **ruta** de la clave, no la clave.

---

## 2. Qué se muestra por servidor

| Tarjeta | Verde | Ámbar / rojo |
|---|---|---|
| Webs del servidor | responden en < 1,5 s | lentas / error o 5xx |
| Procesador, memoria, disco | < 80–85 % | > 80–85 % / > 95 % |
| Servicios (Docker/Swarm) | todos con sus réplicas; una tarea puntual (migración) que terminó bien cuenta como «Completada», no como caída; los escalados a cero (0/0) cuentan como «Sin réplicas» y no ni como caídos ni como parados | alguno caído (rojo) |
| Dentro ahora | nadie o IPs conocidas | sesión desde IP desconocida |
| Intentos 1 h | lo normal | pico (> 3× la media) |
| Bloqueadas | fail2ban activo | sin fail2ban |
| Puertos abiertos desde Internet | solo 22, 80, 443 | otro alcanzable (rojo) |
| Protección | 12/12 comprobaciones | lo que falte, con el comando para arreglarlo |
| Mantenimiento | al día | reinicio o parches de seguridad pendientes (las «en espera»: por fases o retenidas, se indican aparte y no cuentan como pendientes) |

Gris = dato viejo (más de 3 ciclos sin leer), con el motivo (`timeout`, `red`, `autenticacion`, `clave de host no confiada`).

**Rendimiento** (tras las tarjetas): gráficas de CPU y memoria con periodo a elegir (24 h, 7, 14 y 30 días; `?rango=` en la URL). Con 24 h y 7 días usa las muestras de cada lectura (cada ~5 min, se conservan 7 días); con 14 y 30, los agregados por hora (90 días): media de CPU, su pico y el pico de memoria. Debajo de la gráfica, «los servicios que más consumen ahora mismo» (CPU % y memoria % de cada servicio Docker/Swarm, de la sección `consumo` del script v7; se actualiza con cada lectura de root). El historial empieza con la versión que lo introdujo: no hay datos previos que recuperar (`src/lib/servers/metrics.ts`).

**Servicios Docker con filtros** (`src/lib/servers/containers-filter.ts`): la tabla se filtra al instante (sin navegar) por estado, tipo (rol), proyecto (con «sin proyecto» y «del servidor»), consumo (CPU ≥ 25 %) y texto (nombre, imagen o dominio); cada filtro lleva su contador, son combinables y el contador de resultados («N de M servicios») con un «Limpiar» van junto a la búsqueda. La columna «Consumo» (CPU % y memoria % por servicio) y el filtro de consumo salen cuando el servidor trae la sección `consumo` del script v7.

Las 13 comprobaciones de protección (las 12 de la guía más «sin reinicio pendiente», como en el código de CostGuard) y sus arreglos son las de `guia-servidores.md` de CostGuard (SSH sin contraseña, sin login interactivo, root sin contraseña, fail2ban, ufw, solo 22/80/443, parches automáticos, sin parches pendientes, sin reinicio pendiente, sudo con contraseña, solo root con UID 0, NTP).

---

## 3. Relación con proyectos y webs

- Cada **servicio de proyecto** (`ProjectService`) puede indicar en qué **servidor** está desplegado y con qué **panel** (Easypanel, Dokploy, Docker a secas).
- Los **servicios de Docker/Swarm** que reporta el servidor se emparejan con los servicios de proyecto (por nombre de servicio/contenedor o dominio), así la ficha del proyecto muestra: web en línea + contenedor con sus réplicas + estado del servidor donde vive.
- El **panel y lo que arranca con él** (`dokploy-postgres`, `easypanel-traefik`, `coolify-redis`…) se reconocen por el nombre como **infraestructura del servidor** (`src/lib/servers/role.ts`, `isInfra`): no son de ningún proyecto, salen al final de la tabla y no cuentan como «sin proyecto» ni en Pendientes. A mano se elige «Infraestructura del servidor» en el desplegable. El dominio propio del panel rellena `panelUrl` si está vacío, y «Vigilar panel» en la ficha lo lleva a Webs centralizadas y a Uptime Kuma.
- **Qué es cada servicio Docker** (`roleOf` en `src/lib/servers/role.ts`), por su imagen o su nombre: aplicación, worker, programador (cron), servidor MCP, base de datos, caché, cola, proxy, automatización, almacenamiento, vigilancia, panel, y además **agente IA** (Hermes, OpenClaw, Paperclip, Flowise, Dify…) y **herramienta** de terceros (Postiz, Plausible, Umami, Listmonk, Chatwoot, Cal.com, Metabase…). Las herramientas y los agentes se enlazan como un servicio más del proyecto al que sirven, con el nombre del producto, su dominio vigilado y su versión; si los usan varios proyectos van a Webs centralizadas.
- La ficha del servidor lista qué proyectos y webs aloja. Si un servidor cae, Pendientes/Resumen muestran qué proyectos afecta.
- **Uptime por proyecto** = el de sus servicios (web, api, admin…) + el estado del servidor que los aloja.

---

## 3b. Versiones y despliegues

- `recoger-root.sh` versión 8 devuelve, por servicio de Swarm o contenedor, su imagen, sus dominios, su arranque (`StartedAt`, o `UpdatedAt` del servicio de Swarm), la versión de su imagen (`org.opencontainers.image.version`), el motivo de Docker cuando está caído (estado y `Error` de la última tarea: imagen no encontrada, despliegue fallado…), su política de reinicio para distinguir tareas puntuales (migraciones con `on-failure`) de servicios de larga duración y su consumo de CPU y memoria (`docker stats --no-stream`, secciones `consumo`; los contenedores de Swarm se llaman «servicio.1.…» y se agrupan por servicio). La v8 corrigió el campo de reinicio de los servicios de Swarm (`.Spec.RestartCondition` no existe en Docker y hacía que la línea entera de `docker service inspect` saliera vacía: sin imagen ni dominios por servicio) y lee los dominios con comillas dobles de las reglas del proxy (`Host("…")`, como escribe Easypanel; Dokploy usa comillas reversas). La ficha del servidor ofrece «Actualizar» si tiene una versión anterior; se instala desde Central con usuario y contraseña (no se guarda) o desde `remote/alta-servidor.sh`.
- **Despliegue** (`Deployment`): si el arranque de un contenedor cambia entre dos lecturas, Central guarda fecha, imagen, versión anterior y nueva, y lee al momento la versión de su servicio. Se ven en las fichas del proyecto y del servidor (se guardan un año).
- **Versión de cada servicio** (`src/lib/deploy-version.ts`): la ruta de versión de su web (la escrita o una encontrada sola entre `/api/version`, `/version`, `/api/health`, `/health`, `/version.json`, `/api/status`, como mucho una vez al día), si no la versión de la imagen de su contenedor, y si no la etiqueta de la imagen cuando parece una versión. Se lee en cada comprobación de webs, tras cada despliegue y al enlazar un contenedor; la del servicio de producción es `Project.deployedVersion`.

## 4. Modelo de datos previsto

| Modelo | Campos principales |
|---|---|
| `Server` | nombre, host, puerto SSH, usuario de recogida (`infobar`), usuario admin (para el botón Terminal), ruta de la clave, proveedor (Hetzner, Contabo, Scaleway…), panel (`easypanel`/`dokploy`/`docker`) y su URL, IPs conocidas, intervalos normal/incidencia, último estado y error |
| `ServerSample` | serverId, fecha, CPU, memoria, disco, carga, servicios ok/total, sesiones, intentos, puertos expuestos, estado global, JSON de secciones |
| `ServerCheck` | serverId, comprobación de protección, ok/no, detalle, fecha |
| `ServerContainer` | serverId, nombre del servicio/contenedor, réplicas deseadas/actuales, imagen, enlace opcional a `ProjectService` |
| `ServerAttackIp` | serverId, IP, intentos, primera/última vez (como `ips_atacantes` de CostGuard) |
| `ProjectService.serverId` | dónde está desplegado cada servicio |

Retención: muestras detalladas 7 días, agregados por hora 90 días (igual que el histórico de CostGuard).

---

## 5. Avisos

- Servidor en rojo o gris → aviso en Resumen y en la navegación, con los proyectos afectados.
- Protección incompleta → aparece en **Pendientes** del servidor con el comando para arreglarlo.
- Web caída o lenta → aviso en Resumen *(hecho para caídas)*.
- **Centro de alertas** (`src/lib/alerts.ts`, calculado al momento, sin tabla propia): campana en la navegación con el número y las más graves, y `/alertas` con todas en una tabla filtrable por tipo. Críticas: web caída, certificado a ≤ 3 días, servidor en rojo (con el motivo: puertos de más, servicios caídos, CPU/memoria/disco, protección crítica) o sin datos, vulnerabilidad crítica por actualizar. Avisos: web lenta (> 1500 ms), certificado a ≤ 14 días, protección incompleta, reinicio pendiente, parches de seguridad, vulnerabilidad alta, auditoría fallida o con más de 3 días. Las de respaldos, en §5b.
- Notificaciones fuera de Central: Uptime Kuma (webs, dependencias y parches de seguridad; ver §0).

## 5b. Respaldos

Central vigila las copias que hacen Dokploy y Zerobyte, guarda la de su propia base de datos y prueba a restaurarlas (`src/lib/backups/`, página `/respaldos`). En Dokploy y Zerobyte solo lee: no lanza, cambia ni borra copias. El servicio `tareas` las mira cada hora.

- **Dokploy**: copias de bases de datos (también las de un compose) y de volúmenes. En las bases de datos comprueba además que el fichero esté en su destino (MinIO, R2), porque Dokploy puede dar por buena una copia que no llegó. Una base de datos sin ninguna copia sale como «Sin respaldo». No se vigila la copia que Dokploy hace de sí mismo: la consulta que la da devuelve también contraseñas.
- **Zerobyte**: cada tarea con su último resultado, destino y programación. Su API da la fecha del último intento, sea bueno o malo, así que tras un fallo Central conserva la última buena que vio.
- **SQLite** (`sqlite.ts`): una vez al día entra por SSH con la clave de administración, mira qué carpetas usan los contenedores y busca en ellas ficheros cuya cabecera sea de SQLite. No lee su contenido. Tienen copia si los incluye un volumen de Dokploy o una carpeta de Zerobyte, con sus exclusiones (`coverage.ts`). Sin infobar instalado desde Central no hay acceso de administración y sale «sin dato».
- **Copia de Central** (`central.ts`, `archive.ts`, `store.ts`): cada día, `pg_dump` cifrado con AES-256-GCM y `CENTRAL_BACKUP_KEY` en cada almacén de Ajustes › Copia de Central. Conserva 7 diarias, 4 semanales y 6 mensuales; cuenta las copias que hay, así que si dejan de hacerse no borra las viejas, y solo borra ficheros con su nombre. El estado sale de lo que hay en el almacén, no de lo que Central recuerda. Cómo conectarla y restaurarla, en `DESPLIEGUE-LXC.md` §7.
- **Prueba de restauración** (`restore-test.ts`, `postgres.ts`): cada semana, y con «Probar ahora», baja la última copia, la restaura y apunta las tablas y filas que trae. Si no sale bien, la repite al día siguiente.
  - Se restaura en un Postgres 18 desechable dentro del contenedor, sin red y con un usuario sin acceso a las claves de Central; nunca en su base de datos. La carpeta se borra siempre, también si falla.
  - La de Central se compara tabla a tabla con las filas que había al hacerla. Las de Dokploy tienen que traer tablas con filas.
  - Las de Dokploy se bajan con un enlace temporal que da su API, sin guardar las claves de sus almacenes. Durante la prueba hay datos de producción en el LXC, sin cifrar.
  - Quedan como «No se puede probar», sin avisar: las que Dokploy cifra, las que usan una extensión de Postgres que Central no trae (sí trae pgvector y las de serie), las que no caben en el disco y las que no se pueden bajar. MySQL, MariaDB y MongoDB no se prueban.
  - Zerobyte no se prueba: su comprobación (`doctor`) también repara el repositorio y Central ahí solo lee. Hay que lanzarla desde Zerobyte.
- **Cuándo avisa** (`rules.ts`): copia fallada, que no pasa la prueba de restauración o base de datos sin respaldo, crítico; atrasada (frecuencia más 2 h: una diaria, a las 26 h), SQLite sin copia o más de 3 h sin poder leer el origen, aviso. Si no se puede leer el origen, sus copias pasan a «Sin dato» en lugar de acusarlas de ir atrasadas. En Pendientes salen los proyectos con una copia mal.
- **Límites**: copiar una SQLite en uso como fichero suelto puede dejarla incoherente; es mejor que la aplicación haga un `VACUUM INTO` o `.backup` antes.

## 6. MCP

Hechas: `list_servers` (estado de cada uno), `get_server` (tarjetas, protección, servicios, proyectos que aloja) y `get_project_health` (webs, contenedor y servidor de cada servicio de un proyecto). Ver `MCP.md`.
