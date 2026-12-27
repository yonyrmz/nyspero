# syntax=docker/dockerfile:1

FROM node:26-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/

# --- Compila la app web (necesita todas las dependencias de desarrollo) ---
FROM base AS build
RUN npm ci
COPY . .
RUN npm run build

# --- Solo lo que el servidor necesita en produccion ---
FROM base AS server-deps
# better-auth lista react, vitest, drizzle-kit… como peers opcionales. Como otros workspaces
# los usan, el lockfile los marca "devOptional": se omiten los paquetes opcionales y peers.
RUN npm ci --omit=dev --omit=optional --omit=peer --workspace=@nyspero/server \
  # npm puede dejar algunos paquetes junto al workspace (altcha-lib, por sus peers opcionales).
  && mkdir -p apps/server/node_modules

# --- Runtime: Node ejecuta las fuentes TypeScript directamente (type stripping) ---
FROM node:26-alpine
ENV NODE_ENV=production \
  DATA_DIR=/data \
  PORT=3000
WORKDIR /app

COPY --from=server-deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/core ./packages/core
COPY apps/server ./apps/server
COPY --from=server-deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=build /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000

# El servidor resuelve el tenant por Host: con 127.0.0.1 desnudo /api/health da 404.
# Mandamos el Host del apex para que el chequeo pase tambien dentro del contenedor.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "const http=require('node:http');const r=http.request({host:'127.0.0.1',port:process.env.PORT,path:'/api/health',headers:{Host:process.env.APP_DOMAIN||'nyspero.com.ar'}},s=>process.exit(s.statusCode===200?0:1));r.on('error',()=>process.exit(1));r.end()"

CMD ["node", "apps/server/src/index.ts"]
