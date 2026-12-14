# syntax=docker/dockerfile:1.20
# Fantasmai admin portal (apps/admin): a static Vite build served by nginx. Build context: the repository root
# (deploy/fly/deploy.sh admin). The settings are build args because Vite writes them into the page; they are public
# values (the browser sees them anyway), set in deploy/fly/admin.toml. The API and Supabase origins also go into
# the page's Content-Security-Policy (admin-security-headers.conf).

FROM node:24-bookworm-slim AS build
RUN npm install --global pnpm@12.6.0
WORKDIR /app
# Keep source-only changes out of the dependency layer. Match pnpm-workspace.yaml.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents apps/*/package.json packages/*/package.json plugins/*/package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @fantasmai/admin... --store-dir=/pnpm/store
COPY . .
ARG VITE_SENTRY_DSN
ARG VITE_API_URL
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
RUN test -n "$VITE_API_URL" && test -n "$VITE_SUPABASE_URL" && test -n "$VITE_SUPABASE_PUBLISHABLE_KEY" \
    || { echo "Set the build args VITE_API_URL, VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (deploy/fly/admin.toml)." >&2; exit 1; }
RUN pnpm --filter @fantasmai/admin build
# The headers with this build's origins (scheme://host[:port]) in place of the template's placeholders.
RUN set -eu; \
    origin() { printf '%s\n' "$1" | sed -E 's|^(https?://[^/?#]+).*$|\1|'; }; \
    api="$(origin "$VITE_API_URL")"; supabase="$(origin "$VITE_SUPABASE_URL")"; \
    for value in "$api" "$supabase"; do \
        printf '%s\n' "$value" | grep -Eqx 'https?://[A-Za-z0-9.:-]+' \
            || { echo "VITE_API_URL and VITE_SUPABASE_URL must be http(s) URLs, not: $value" >&2; exit 1; }; \
    done; \
    sentry="$(origin "$VITE_SENTRY_DSN")"; \
    if [ -n "$sentry" ]; then sentry="$(printf '%s' "$sentry" | sed -E 's|^https://[^/@]+@|https://|')"; printf '%s' "$sentry" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?"s|__API_ORIGIN__|$api|g" -e "s|__SUPABASE_ORIGIN__|$supabase|g" \
        deploy/fly/admin-security-headers.conf > /tmp/security-headers.conf; \
    ! grep -q '__[A-Z_]*_ORIGIN__' /tmp/security-headers.conf

FROM nginx:1.27-alpine
COPY --from=build /app/apps/admin/dist /usr/share/nginx/html
COPY deploy/fly/admin-nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /tmp/security-headers.conf /etc/nginx/snippets/security-headers.conf
EXPOSE 3000
 || exit 1; fi; \
    sed -e "s|__SENTRY_ORIGIN__|$sentry|g" -e "s|__API_ORIGIN__|$api|g" -e "s|__SUPABASE_ORIGIN__|$supabase|g" \
        deploy/fly/admin-security-headers.conf > /tmp/security-headers.conf; \
    ! grep -q '__[A-Z_]*_ORIGIN__' /tmp/security-headers.conf

FROM nginx:1.27-alpine
COPY --from=build /app/apps/admin/dist /usr/share/nginx/html
COPY deploy/fly/admin-nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /tmp/security-headers.conf /etc/nginx/snippets/security-headers.conf
EXPOSE 3000
