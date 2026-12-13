#!/bin/sh
# Deploys a Fantasmai app to Fly.io with the repository root as the build context.
# Usage: deploy/fly/deploy.sh api|web|admin [more `fly deploy` flags]
set -eu
cd "$(dirname "$0")/../.."
app="${1:-}"
case "$app" in
    api | web | admin) shift ;;
    *) echo "usage: deploy/fly/deploy.sh api|web|admin [fly deploy flags]" >&2; exit 2 ;;
esac
if grep -Eq '^[^#]*"[^"]*<[^"]*>[^"]*"' "deploy/fly/$app.toml"; then
    echo "Fill in the <…> values in deploy/fly/$app.toml first." >&2
    exit 1
fi
# Staging runs one machine per app (--ha=false only matters when the first machines are created).
exec fly deploy . --config "deploy/fly/$app.toml" --dockerfile "deploy/fly/$app.Dockerfile" --ha=false "$@"
