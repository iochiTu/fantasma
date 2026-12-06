# Fantasmai API. Build context: the repository root (deploy/fly/deploy.sh api, or
# `docker build -f deploy/fly/api.Dockerfile .`). Runs NODE_ENV=production: it needs DATABASE_URL,
# SUPABASE_URL, MEDIA_SIGNING_SECRET and a bucket (S3_* or a Fly Tigris bucket) at start (deploy/fly/README.md).

FROM node:24-bookworm-slim AS build
RUN npm install --global pnpm@12.6.0
WORKDIR /app
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir=/pnpm/store --filter "@fantasmai/api..."
# One bundled file: the API plus the workspace packages it uses.
RUN pnpm --filter @fantasmai/api build

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY --from=build /app/apps/api/dist ./dist
USER node
EXPOSE 8787
CMD ["node", "--enable-source-maps", "dist/index.js"]
