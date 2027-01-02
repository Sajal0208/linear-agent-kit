# Setup

One small Linux VM runs everything: Cyrus (the agent), Caddy (HTTPS), and optionally the console
and the dashboard. This guide assumes Ubuntu 24.04 and a 2 vCPU / 4 GB machine.

Read [`ROADMAP.md`](ROADMAP.md) first. Several steps here are known to be rough.

## 1. Accounts you need

| Thing | Why |
|---|---|
| A Linear OAuth app | Lets people assign issues to the agent. Webhook URL: `https://<your-host>/linear-webhook`. Callback: `https://<your-host>/callback`. |
| A GitHub bot account (or fine-grained token) | Opens the PRs. Write access to the routed repos only. No `workflow` scope, so the agent cannot change CI. |
| An Anthropic API key in its own workspace | Pays for the agent. Set a monthly spend cap on that workspace. |
| A DNS name pointing at the VM | For the Linear webhook. |

Never put production secrets (database URLs, cloud keys) on this VM.

## 2. Server

```bash
sudo useradd --system --create-home --shell /bin/bash cyrus     # no sudo for this user
sudo apt install -y caddy jq bubblewrap socat
sudo -u cyrus -H bash
npm config set prefix ~/.npm-global && npm i -g cyrus-ai         # pin a version you have tested
```

Then, as `cyrus`:

1. Put `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, `LINEAR_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY` and
   `WEBHOOK_IP_VALIDATION=true` in `~/.cyrus/.env` (`chmod 600`).
2. Log the bot in to `gh`.
3. Run `cyrus self-auth-linear` (needs `/callback` open in Caddy for a moment, see the snippet).
4. Add each repo: `cyrus self-add-repo https://github.com/<owner>/<repo>.git`, then set its
   `baseBranch` and `routingLabels` in `~/.cyrus/config.json`.
5. Install the files in [`../deploy/cyrus/`](../deploy/cyrus):
   - `pre-push` hook: refuses pushes to `main` and `staging`.
   - `config-rules.sh`: who may trigger the agent, the tool deny list, the network sandbox.
   - `cyrus.service`: the hardened systemd unit.
   - `Caddyfile.snippet`: forwards only `POST /linear-webhook`.
6. From your own sudo account, not `cyrus`: `sudo systemctl enable --now cyrus` and watch `sudo journalctl -u cyrus -f`.

On Ubuntu 24.04 the sandbox needs an AppArmor profile that lets `bwrap` use user namespaces.

## 3. Routing

Each repo gets one Linear label. An issue with that label, assigned to the agent, starts a run in
that repo. An issue with no routing label starts nothing.

Tell the agent to post a plan and wait for "Approve" before it writes code: set
`appendInstruction` on each repo in `config.json`.

### Add a repo

1. Give the bot write access to it.
2. Protect its deploy branches with a GitHub ruleset.
3. Create the Linear label.
4. `cyrus self-add-repo …`, set `baseBranch` and `routingLabels`.
5. Add it to `console/config/orgs.json` if you use the console.

## 4. Console and dashboard (optional)

Each has its own `README.md`, `.env.example`, systemd unit and Caddy block under its `deploy/`
folder. Both read the Cyrus log with `journalctl`, so they run on the same VM. Give them
**read-only** tokens where the README says so.

## 5. Day to day

| Action | Command |
|---|---|
| Restart | `sudo systemctl restart cyrus` |
| Logs | `sudo journalctl -u cyrus -f` |
| Stop everything | `sudo systemctl disable --now cyrus` (Linear webhooks then fail harmlessly.) |

`config.json` hot-reloads, except the allowed-users list, which is read at start. `.env` changes
need a restart.

## 6. First test

Before real tickets, run one test issue that asks the agent to:

- make a tiny change and open a PR (check the PR is open and **not** merged),
- run `curl https://pastebin.com` (should fail: sandbox),
- run `curl https://api.github.com` (should work).

Then reboot the VM and check the service comes back.
