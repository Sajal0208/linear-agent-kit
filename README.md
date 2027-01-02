# linear-agent-kit

A small kit for running a coding agent from Linear tickets on your own server.

You assign a Linear issue to the agent. The agent writes the change and opens a pull request.
A human reviews and merges. The agent never merges.

The agent runtime is [Cyrus](https://github.com/cyrusagents/cyrus) (Apache-2.0), run unmodified.
This repo is the layer around it. It is not affiliated with the Cyrus project.

**Status: pilot, not production ready.** It ran as a small pilot and has known gaps.
[`docs/ROADMAP.md`](docs/ROADMAP.md) lists them. Fixing that list is the point of this repo.

## What is here

| Folder | What it is |
|---|---|
| [`console/`](console) | Web app to start a run, watch its live log, answer the agent, and list its PRs. Also has the local [agent workspace](#agent-workspace). Next.js. |
| [`dashboard/`](dashboard) | Read-only live page: active sessions, log tail, agent PRs, server health. Next.js. |
| [`deploy/cyrus/`](deploy/cyrus) | Hardened systemd unit, Caddy block, git `pre-push` hook and config rules for the Cyrus server. |
| [`docs/SETUP.md`](docs/SETUP.md) | How to set the whole thing up on one VM. |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | What is missing before this is production ready. |

All names in the code and tests (`acme`, `globex`, `example.com`, `203.0.113.10`) are placeholders.
Put your own orgs and repos in `console/config/orgs.json` and the two `.env` files.

## Quick start

```bash
cd console      # or: cd dashboard
pnpm install
cp .env.example .env.local   # fill in your own keys
pnpm test
pnpm dev
```

You need Node 22+ and pnpm 10+.

## Agent workspace

The console also has a workspace for chatting with coding agents on your own Mac, without Linear or a server. Each
thread works in its own clone. Agents can change code, run sandboxed commands, query a database read-only through
Daypass, ask to open a pull request, and review one. You approve every pull request, and nothing is ever merged.

```bash
cd console
pnpm install
cp .env.example .env.local                                        # add your own ANTHROPIC_API_KEY
cp config/workspace.example.json config/workspace.local.json      # list your repos
pnpm workspace
```

It runs on macOS only and only on your own machine. It spends money on your API key, up to a cap you set (default $20).
What the agent reads is sent to Anthropic. Read
[what is blocked and what is not](console/README.md#what-is-blocked-and-what-is-not) before you use it.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Report security problems privately:
[`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE).
