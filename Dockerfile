# Quizby on Node: the API server plus the built editor.
# Used by docker-compose.yml (see docs/SELF-HOSTING.md). Cloudflare Workers uses wrangler instead.

FROM node:24-bookworm-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# Manifests first, so the dependency layers are cached until they change.
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/editor/package.json apps/editor/
COPY apps/server/package.json apps/server/
COPY packages/moodle/package.json packages/moodle/
COPY packages/schema/package.json packages/schema/

# Build the editor.
FROM manifests AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# Runtime: only the server and the workspace packages it imports, production dependencies only.
FROM manifests AS runtime
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --filter "@quizby/server..." && rm -rf /root/.cache /root/.local/share/pnpm
COPY . .
COPY --from=build /app/apps/editor/dist apps/editor/dist
# uid 1000 (node) matches the owner of a bind-mounted data folder on the host.
RUN mkdir -p apps/server/data && chown -R node:node apps/server/data
USER node
WORKDIR /app/apps/server
EXPOSE 3101
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3101)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/index.ts"]
