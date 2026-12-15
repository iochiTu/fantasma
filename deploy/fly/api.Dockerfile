# syntax=docker/dockerfile:1.20
# Fantasmai API. Build context: the repository root (deploy/fly/deploy.sh api, or
# `docker build -f deploy/fly/api.Dockerfile .`). Runs NODE_ENV=production: it needs DATABASE_URL,
# SUPABASE_URL, MEDIA_SIGNING_SECRET and a bucket (S3_* or a Fly Tigris bucket) at start (deploy/fly/README.md).

FROM node:24-bookworm-slim AS build
RUN npm install --global pnpm@12.6.0
WORKDIR /app
# Keep source-only changes out of the dependency layer. Match pnpm-workspace.yaml.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents apps/*/package.json packages/*/package.json plugins/*/package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir=/pnpm/store --filter "@fantasmai/api..."
COPY . .
# One bundled file: the API plus the workspace packages it uses.
RUN pnpm --filter @fantasmai/api build

FROM node:24-bookworm-slim
# Renders (apps/api/src/render.ts): FFmpeg (Debian's build has libx264 and libass for captions) and Noto Sans
# CJK, the caption font, which also covers Latin, Cyrillic and Greek, so captions in every locale have glyphs.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends ffmpeg fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY --from=build /app/apps/api/dist ./dist
USER node
EXPOSE 8787
CMD ["node", "--enable-source-maps", "dist/index.js"]
