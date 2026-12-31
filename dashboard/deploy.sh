#!/usr/bin/env bash
# Run on the VM as ubuntu: ~/agent-dashboard/deploy.sh
set -euo pipefail
cd "$(dirname "$0")"

# Pull with the dashboard's read-only PAT, without writing it to .git/config or the process list.
GITHUB_TOKEN=$(grep -m1 '^GITHUB_TOKEN=' ~/.agent-dashboard/.env | cut -d= -f2- | tr -d "\"' ")
AUTH=$(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w0)
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0="Authorization: Basic $AUTH" \
  git pull --ff-only

pnpm install --frozen-lockfile
# Build beside the live build so the running server keeps working until the restart.
rm -rf .next-build
NEXT_DIST_DIR=.next-build pnpm build
rm -rf .next.old
[ -d .next ] && mv .next .next.old
mv .next-build .next
sudo systemctl restart agent-dashboard
rm -rf .next.old
sleep 3
systemctl is-active agent-dashboard
curl -sf -o /dev/null -w 'snapshot HTTP %{http_code}\n' http://127.0.0.1:3457/api/snapshot
