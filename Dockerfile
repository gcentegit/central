# Central en producción (Dokploy). Una imagen y dos servicios del compose: «web» (Next) y «tareas» (servidores y uptime).
FROM oven/bun:1.4 AS build
WORKDIR /app
COPY package.json bun.lock prisma.config.ts ./
COPY prisma ./prisma
RUN bun install --frozen-lockfile
COPY . .
RUN bunx prisma generate && bun --bun next build

FROM oven/bun:1.4
# ssh para leer los servidores (infobar); git y osv-scanner para revisar las dependencias de lo que está en producción
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client ca-certificates git curl && rm -rf /var/lib/apt/lists/*
# Postgres 18 para copiar la base de datos de Central y probar restauraciones en un servidor desechable (sin crear ninguno aquí)
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-common \
  && echo 'create_main_cluster = false' > /etc/postgresql-common/createcluster.conf \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y --no-install-recommends postgresql-18 postgresql-18-pgvector && rm -rf /var/lib/apt/lists/*
COPY scripts/osv-scanner.sh /tmp/
RUN bash /tmp/osv-scanner.sh /usr/local/bin && rm /tmp/osv-scanner.sh
WORKDIR /app
COPY --from=build /app ./
ENV NODE_ENV=production CENTRAL_RUNTIME=production PORT=3000 HOSTNAME=0.0.0.0
EXPOSE 3000
ENTRYPOINT ["sh", "scripts/docker-entrypoint.sh"]
CMD ["sh", "-c", "bunx prisma migrate deploy && bun --bun next start -p 3000"]
