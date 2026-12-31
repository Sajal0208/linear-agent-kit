# Agent Console

Local web app to start, watch, answer and merge Cyrus agent runs on Acme (`acme-org/*`) and
Globex (`globex-org/*`) repos. Runs on the Mac only, at `http://127.0.0.1:3000`, no login.

Setup guide: [`../docs/SETUP.md`](../docs/SETUP.md).

## Run

```bash
pnpm i
cp .env.example .env.local   # then fill LINEAR_API_KEY
pnpm test
pnpm dev                      # http://127.0.0.1:3000
```

## Env (`.env.local`, gitignored)

| Key | Value |
|---|---|
| `LINEAR_API_KEY` | Linear personal API key (Acme workspace). |
| `LINEAR_AGENTS_TEAM_KEY` | `AGT` |
| `VM_HOST` | `203.0.113.10` |
| `VM_SSH_KEY` | absolute path to the VM key (`.pem`) |

The app also uses the Mac's own `gh` logins (`acme-org` and `globex-org`). Merges switch to the
repo's merge account and always switch back to `acme-org`, even when the merge fails.

## How it works

- **New run** creates a Linear issue in team `AGT`, labelled with the repo's label, assigned to
  "Cyrus" (Acme) or "Cyrus Globex" (Globex). Cyrus on the VM picks it up.
- **Run page** streams `journalctl -u <service> -o json -f` over SSH, keeps lines for that issue,
  redacts tokens on the server, and sends them as SSE. Replies post Linear comments.
- **PRs** lists open PRs by the bot accounts that carry `<!-- generated-by-cyrus -->`. Merge only
  works on PRs in that list.

## Add a repo

1. Add it to `config/orgs.json` (the label must be unique across both orgs).
2. Give the bot account write access (Acme: invite `acme-bot`; Globex: add the repo to
   the fine-grained `globex-org` token).
3. Create the Linear label in team `AGT`.
4. On the VM, as the agent user, `cyrus self-add-repo https://github.com/<owner>/<repo>.git` and set
   `baseBranch` + `routingLabels` (see `../docs/SETUP.md`, "Add a repo").

## Office IP caveat

SSH to the VM is allowed from one IP. When it changes, the run page shows a "VM unreachable"
banner with this fix (then revoke the old rule):

```bash
aws ec2 authorize-security-group-ingress --region us-east-1 --group-id sg-0123456789abcdef0 \
  --protocol tcp --port 22 --cidr $(curl -s https://checkip.amazonaws.com)/32
```
