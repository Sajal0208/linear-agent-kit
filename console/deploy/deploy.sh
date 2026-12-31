#!/usr/bin/env bash
# Run on the Mac from the agent-console folder: deploy/deploy.sh
# Copies the source to the VM (no GitHub repo yet), builds there, swaps the build, restarts.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=${VM_SSH_KEY:-$HOME/.ssh/agent-vm.pem}
HOST=ubuntu@${VM_HOST:-203.0.113.10}

rsync -az --delete -e "ssh -i $KEY" \
  --exclude node_modules --exclude '.next*' --exclude '.env*' --exclude .git --exclude coverage \
  ./ "$HOST:agent-console/"

ssh -i "$KEY" "$HOST" 'bash -s' <<'REMOTE'
set -euo pipefail
cd ~/agent-console
pnpm install --frozen-lockfile
# Build beside the live build so the running server keeps working until the restart.
rm -rf .next-build
NEXT_DIST_DIR=.next-build pnpm build
rm -rf .next.old
[ -d .next ] && mv .next .next.old
mv .next-build .next
sudo systemctl restart agent-console
rm -rf .next.old
sleep 4
systemctl is-active agent-console
curl -s -o /dev/null -w 'login page HTTP %{http_code}\n' http://127.0.0.1:3458/login
REMOTE
