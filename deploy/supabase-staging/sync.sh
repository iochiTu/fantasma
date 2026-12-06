#!/bin/sh
# Previews or pushes the staging project's sign-in settings (supabase/config.toml next to this script).
# Usage, from anywhere: deploy/supabase-staging/sync.sh diff|push [more supabase flags]
# The CLI only reads files inside this folder, so the email template is copied in from supabase/templates first.
set -eu
cd "$(dirname "$0")/../.."
case "${1:-}" in
    diff | push) action="$1"; shift ;;
    *) echo "usage: deploy/supabase-staging/sync.sh diff|push" >&2; exit 2 ;;
esac
mkdir -p deploy/supabase-staging/supabase/templates
cp supabase/templates/sign-in-code.html deploy/supabase-staging/supabase/templates/
exec supabase config "$action" --workdir deploy/supabase-staging --remote=bnuxjckkbzwigxqetzat "$@"
