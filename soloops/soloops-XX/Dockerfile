# SoloOps: API + web client in one image (one origin, one IAP login).

# ---- build: Debian so the lockfile's native build tools (esbuild, rollup) match
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY apps apps
# Web builds into apps/api/public; the API bundles to a single dist/index.js.
RUN npm run build -w @soloops/web && npm run build -w @soloops/api

# ---- runtime: the bundle has no node_modules dependency
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/api/public ./public
COPY --from=build /src/apps/api/db ./db
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
