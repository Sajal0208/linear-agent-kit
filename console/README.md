# Agent Console

Local web app with two parts:

- **Workspace** (`/`): chat with coding agents that run on your own Mac. See [Agent workspace](#agent-workspace).
- **Runs** (`/runs`): start, watch, answer and merge Cyrus agent runs on Acme (`acme-org/*`) and
  Globex (`globex-org/*`) repos.

It runs at `http://127.0.0.1:3000`. Runs need no login there. The workspace opens only through its private link.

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

## How runs work

- **New run** (`/runs/new`) creates a Linear issue in team `AGT`, labelled with the repo's label, assigned to
  "Cyrus" (Acme) or "Cyrus Globex" (Globex). Cyrus on the VM picks it up.
- **Run page** (`/runs/<issue>`) streams `journalctl -u <service> -o json -f` over SSH, keeps lines for that issue,
  redacts tokens on the server, and sends them as SSE. Replies post Linear comments.
- **PRs** (`/prs`) lists open PRs by the bot accounts that carry `<!-- generated-by-cyrus -->`. Merge only
  works on PRs in that list.

## Agent workspace

Each thread is a chat with a Claude agent. The agent gets its own clone of the repos you pick, so it never touches
your checkouts. It can read and change code, run commands in a sandbox, query a database read-only, ask to open a
pull request, and review somebody else's pull request.

It works on **macOS only** and on **your own machine only**. The hosted console does not have it.

### Set up

1. Put your own Anthropic API key in `.env.local` as `ANTHROPIC_API_KEY`. A Claude login is never used.
2. `cp config/workspace.example.json config/workspace.local.json` and list your repos. `path` is a checkout you
   already have. It is only read. Git ignores this file.
3. Log in with `gh`. The app uses that login to fetch, push, and open or review pull requests.
4. `pnpm workspace`

The last command starts the app and opens a private link once. After that the browser is remembered. If you see "This
browser is locked", run it again. Do not share the link: whoever has it and can reach your machine can use the agents.

To look around with no key and no cost, set `AGENT_ENGINE=demo`. Its answers are scripted.

| Key in `.env.local` | What it does |
|---|---|
| `AGENT_BUDGET_USD` | Spend cap for all threads together. Default 20. |
| `AGENT_TURN_BUDGET_USD` | Spend cap for one turn. Default 5. |
| `AGENT_PR_REPOS` | `owner/name`, comma-separated. When set, pull requests and reviews can go only to these. |
| `AGENT_DB_TARGETS` | Daypass targets to list while they have no open lease. |
| `AGENT_HOME` | Where threads, clones and spend are saved. Default `~/.agent-console`. |

### Database access (optional)

This needs the `daypass` command. Open a lease yourself, then pick the database in the message box:

```bash
daypass open shop-staging -t 8h -r "agent console"
```

The agent can use only the database picked for its thread, only while the lease is open, and it never opens one
itself. The app relies on Daypass to keep queries read-only. Queries do not ask you first. The rows go to Anthropic
as part of the chat and are saved with the thread, so be careful with personal data.

### Permissions

| Mode | Edits | Commands |
|---|---|---|
| Ask first | you approve each one | you approve each one |
| Allow edits | run | you approve each one |
| Auto | run | run |
| Plan only | blocked | run, but cannot change the code |

Reviews are always read-only. "Allow all edits in this thread" and "Always allow this exact command" last for the
whole thread. In every mode you approve each pull request, each web page and search, and each new host that a command
wants to reach. Plan only and reviews give commands no network at all, and reviews cannot open web pages.

### What is blocked, and what is not

Blocked:

- Merging and approving pull requests. Reviews are posted as comments, and only when you press the button.
- Pushing from a command. Only the app pushes, to an `agent/` branch, after you approve.
- Commands reading your home folder, other threads, or `.env` files in the clones. They get no GitHub or API keys.
- Pushing what looks like a secret, or a change to GitHub workflows, unless you choose "Open anyway".

Not blocked, so know this:

- Code, command output and database rows that the agent reads are sent to Anthropic.
- A host you allow can receive anything the agent can read. Allow only hosts you trust.
- Commands can read files outside your home folder, such as installed programs and system settings.
- The secret check looks for known patterns. It can miss one. Read the diff before you open a pull request.
- Text in a repo, pull request, web page or database can try to mislead the agent. Read what you approve.
- Threads are saved on your disk without encryption. Archiving a thread does not delete it.
- A program that runs as you, outside the sandbox, can read the private link's key.

### Spend cap

Each turn sets money aside before it starts, and a new turn is refused when the cap is used up. The cap is a running
total, not a monthly one: raise `AGENT_BUDGET_USD` and restart to go on. A turn can end slightly above its limit,
because the cost is known only after each answer. Set a limit in your Anthropic account as well.

### Good to know

- A message you send while the agent works waits for the turn to end, also after a reload. It is sent at most once. If
  the connection breaks at that moment, the app asks you instead of sending it again.
- After a stop or an error the waiting message is held until you send it.
- Keep a tab open for a waiting message to go out. The agent itself goes on without one, as long as the app runs.

## Add a repo for runs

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
