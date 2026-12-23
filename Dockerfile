# syntax=docker/dockerfile:1
# C1 Advanced — imagen de producción de la app (H-003).
#
# Multi-stage: instala dependencias, construye con adapter-node y deja un runner
# mínimo con SOLO dependencias de producción, la salida build/, drizzle/ y los
# scripts de runtime (scripts/migrate.mjs). Usuario no root. Healthcheck en
# /api/health (comprueba la base de datos).
#
# La imagen se construye y publica en CI como ghcr.io/pajaro5/c1app:<sha>.
# El Droplet solo hace `docker compose pull`; nunca construye aquí.
#
# Migraciones: `node scripts/migrate.mjs` (mismo script que `pnpm db:migrate`).
# No se necesita drizzle-kit ni el resto de devDependencies en runtime.

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
# pnpm sale de packageManager (package.json) para no desincronizar versiones.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN set -eu; \
    spec="$(node -p "require('./package.json').packageManager || ''")"; \
    spec="${spec%%+*}"; \
    [ -n "$spec" ] || spec="pnpm@latest"; \
    npm install -g "$spec"; \
    pnpm --version

FROM base AS deps
RUN pnpm install --frozen-lockfile

FROM deps AS build
# Placeholders SOLO para el build: SvelteKit importa los módulos de servidor al
# analizar el build y el cliente de BD falla si falta DATABASE_URL. No son
# secretos ni se usan en runtime (el runner no los hereda; el .env de Compose manda).
ENV DATABASE_URL=postgres://build:build@localhost:5432/build \
    AUTH_SECRET=build-time-placeholder-not-used-at-runtime \
    AUTH_URL=http://localhost:3000 \
    ORIGIN=http://localhost:3000 \
    AUTH_TRUST_HOST=true \
    AI_MODE=fake
# .dockerignore excluye .env*, node_modules, .git, docs y tests.
COPY . .
# Puede no haber migraciones todavía (R0): la carpeta vacía es válida y
# scripts/migrate.mjs informa "no hay migraciones".
RUN mkdir -p drizzle && pnpm build

FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod

FROM node:${NODE_VERSION}-bookworm-slim AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
# pnpm queda disponible para scripts de runtime (p. ej. `pnpm worker` cuando exista).
COPY --from=base /usr/local/lib/node_modules /usr/local/lib/node_modules
COPY --from=base /usr/local/bin/pnpm /usr/local/bin/pnpm
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/drizzle ./drizzle
# scripts/ y src/ hacen falta para los scripts de runtime con tsx:
#   pnpm admin:bootstrap  (scripts/admin-bootstrap.ts importa ../src/...)
#   pnpm seed             (solo para entornos de prueba; nunca en producción)
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/src ./src
# Bancos de contenido versionados (H-101/H-106): la app los lee en runtime.
COPY --from=build --chown=node:node /app/content ./content
# Fuente oficial de PHaVE para `pnpm content:import phave` en el deploy.
COPY --from=build --chown=node:node /app/docs/referencias/phave/phave-list-2014.json ./docs/referencias/phave/phave-list-2014.json
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
# La imagen solo tiene deps de producción. En pnpm 12 la configuración vive en
# pnpm-workspace.yaml: se desactiva verifyDepsBeforeRun para que `pnpm <script>`
# (admin:bootstrap, worker) no intente reinstalar/verificar el lockfile completo
# con devDependencies antes de ejecutar. También necesita escribir en /app.
RUN printf '\nverifyDepsBeforeRun: false\n' >> /app/pnpm-workspace.yaml \
 && chown node:node /app /app/pnpm-workspace.yaml
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "build"]
