# Build from the repository root so the workspace packages resolve:
#   docker build -f apps/api/Dockerfile -t soloops-api .
FROM node:22-alpine AS build
WORKDIR /repo

# Manifests first, so a dependency install is cached across source edits.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/tokens/package.json packages/tokens/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @soloops/api --workspace @soloops/web --include-workspace-root

COPY packages/shared packages/shared
COPY packages/tokens packages/tokens
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build --workspace @soloops/api
# The SPA is served by the API from the same origin, so there is no separate
# web host and no CORS between them. Paths in the client are relative, so the
# build needs no API base URL.
RUN npm run build --workspace @soloops/web

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# The bundle is self-contained, so the runtime image carries no node_modules.
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/db ./db
# app.ts resolves this as ../web from dist/ and skips static serving if absent.
COPY --from=build /repo/apps/web/dist ./web

# Never run the server as root.
USER node
EXPOSE 8080

# Cloud Run sets PORT; the app reads it. /api/health is the liveness probe and
# deliberately does not touch the database.
CMD ["node", "dist/index.js"]
