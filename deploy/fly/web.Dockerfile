# syntax=docker/dockerfile:1.20
# Fantasmai web app: upstream's static build served by nginx, in cloud mode. Build context: the repository
# root (deploy/fly/deploy.sh web). The cloud settings are build args because Vite writes them into the
# page; they are public values (the browser sees them anyway), set in deploy/fly/web.toml.

FROM node:24-bookworm-slim AS build
RUN npm install --global pnpm@12.6.0
WORKDIR /app
# Keep source-only changes out of the dependency layer. Match pnpm-workspace.yaml.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents apps/*/package.json packages/*/package.json plugins/*/package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir=/pnpm/store
COPY . .
ARG VITE_SENTRY_DSN
ARG VITE_API_URL
ARG VITE_WEB_URL
ARG VITE_AGENT_PLUGIN_REPO
ARG VITE_DOCS_URL
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_SPEECH_MODELS_URL
ARG VITE_REVIEW_EMAIL
RUN test -n "$VITE_API_URL" && test -n "$VITE_SUPABASE_URL" && test -n "$VITE_SUPABASE_PUBLISHABLE_KEY" \
    || { echo "Set the build args VITE_API_URL, VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (deploy/fly/web.toml)." >&2; exit 1; }
RUN pnpm --filter @infinite-canvas/web build

FROM nginx:1.27-alpine
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
# Fantasmai's nginx config: upstream's plus security headers (CSP, no framing).
COPY deploy/fly/web-nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/fly/web-security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY apps/web/docker-entrypoint.sh /docker-entrypoint.d/40-runtime-config.sh
RUN chmod +x /docker-entrypoint.d/40-runtime-config.sh
EXPOSE 3000
