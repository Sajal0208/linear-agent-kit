#!/usr/bin/env bash
# Apply the safety rules to ~/.cyrus/config.json. Run as the cyrus user. Edit the email first.
set -euo pipefail
CFG=~/.cyrus/config.json
cp "$CFG" "$CFG.bak-$(date +%F)"
jq '
    .userAccessControl = { allowedUsers: [ { email: "you@example.com" } ], blockBehavior: "comment" }
  | .defaultDisallowedTools = ["WebFetch", "WebSearch", "Bash(gh pr merge:*)", "Bash(gh api:*)", "Bash(git push --no-verify:*)"]
  | .sandbox = { enabled: true, networkPolicy: { preset: "trusted" }, systemWideCert: true }
' "$CFG.bak-$(date +%F)" > /tmp/cyrus-config.json && mv /tmp/cyrus-config.json "$CFG"
chmod 600 "$CFG"
jq '{repos: [.repositories[] | {name, baseBranch, routingLabels}], acl: .userAccessControl, disallowed: .defaultDisallowedTools, sandbox}' "$CFG"
