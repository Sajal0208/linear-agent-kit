# Agent Workspace Implementation Plan

**Goal:** A local web workspace in `console/` to chat with coding agents that know the code and can query a database read-only, open pull requests and review pull requests.

**Architecture:** Next.js route handlers run the Claude Agent SDK on the owner's machine, one turn per `query()` call with `resume`. Each thread has its own clones, so agents never touch the owner's checkouts. Saved events go to JSONL on disk and to the browser over SSE. The Linear/Cyrus run pages stay as they are.

**Tech stack:** Next 15, React 19, Tailwind 4, `@anthropic-ai/claude-agent-sdk`, zod, vitest. The contract is `console/src/lib/agent/types.ts`.

## Rules that must hold

1. **Local only.** In hosted mode every workspace route answers 404. Every route also checks that `Host` is loopback and, for writes, that `Origin` matches and the body is JSON. Otherwise any website could drive an agent with a shell.
2. **Never merge, never approve.** No tool or route merges. Reviews are posted as `COMMENT` only.
3. **Own key only.** Needs `ANTHROPIC_API_KEY`. Never fall back to a Claude login: set `CLAUDE_CONFIG_DIR` to the app's own folder and refuse to start without a key.
4. **Spend cap.** `AGENT_BUDGET_USD` (default 20) covers all threads. Each turn reserves from what is left and passes it as `maxBudgetUsd`.
5. **Least secrets.** The agent process gets an allowlisted environment: no GitHub, Linear or AWS values. Sandbox on, fail closed, with credential folders and `.env*` unreadable. `settingSources: []`.
6. **Database is read-only through Daypass.** The app never opens a lease. A query may use only the thread's `dbTarget`.
7. **Redact before save or send.** All event text goes through `redact()`.
8. **PRs need a person.** The agent can ask for a PR, with a one-time approval each time. `AGENT_PR_REPOS` (comma-separated `owner/name`), when set, limits where PRs and reviews can be posted.
9. **Public repo.** Only made-up names in code, tests and docs. Real repos live in gitignored `config/workspace.local.json`.

## Storage

`AGENT_HOME` (default `~/.agent-console`, folders 0700, files 0600):
`threads/<id>/thread.json`, `threads/<id>/events.jsonl`, `threads/<id>/work/<repo>/` (clone), `spend.json`, `claude/` (SDK config).

`config/workspace.local.json`: `{ "repos": [{ "id", "label", "owner", "name", "base", "path" }] }`. `path` is a local checkout to clone from with `git clone --local --no-checkout`; then `origin` is set to GitHub, the base is fetched and branch `agent/<thread>-<slug>` is created. The source checkout is only read.

## API (JSON; errors are `{ "error": string }`)

| Route | Body → result | Owner |
|---|---|---|
| `GET /api/workspace` | → `WorkspaceStatus` | Engine |
| `GET /api/threads` | → `{ threads: Thread[] }` | Engine |
| `POST /api/threads` | `{ repoIds, prompt, model, effort, mode, dbTarget }` → `{ thread }` | Engine |
| `GET /api/threads/:id` | → `{ thread, events }` | Engine |
| `PATCH /api/threads/:id` | `{ title?, model?, effort?, mode?, dbTarget?, archived? }` → `{ thread }` | Engine |
| `GET /api/threads/:id/events?after=seq` | SSE of `StreamMessage`; also honours `Last-Event-ID` | Engine |
| `POST /api/threads/:id/messages` | `{ text }` → `{ ok }`, 409 while busy | Engine |
| `POST /api/threads/:id/stop` | `{}` → `{ ok }` | Engine |
| `POST /api/threads/:id/approvals/:approvalId` | `{ decision, note? }` → `{ ok }` | Engine |
| `GET /api/threads/:id/diff` | → `{ repos: RepoDiff[] }` | GitHub |
| `POST /api/threads/:id/pr` | `{ repoId, title, body, draft, expectedPr?, allowSecrets?, allowWorkflows? }` → `{ pr }`; 422 `code: "secrets" \| "workflows"`, 409 `code: "pr_closed"` | GitHub |
| `GET /api/workspace/prs` | → `{ prs: OpenPr[] }` | GitHub |
| `POST /api/reviews` | `{ repoId, number, model, effort }` → `{ thread }` | GitHub |
| `POST /api/threads/:id/review/post` | `{ findings: number[], seq }` (indexes, and the `seq` of the `review` event they come from) → `{ url, warning }` | GitHub |

## Work split (no shared files)

- **Engine:** `src/lib/agent/{guard,home,store,config,repos,env,policy,spend,daypass,engine,demo-engine,runner}.ts`, its routes.
- **GitHub:** `src/lib/agent/{git,diff,pr,review,tools}.ts`, its routes. `tools.ts` exports the in-process MCP server with `create_pull_request` and `submit_review`.
- **UI:** `src/app/(workspace)/**`, `src/app/(console)/**` (today's pages, moved), `src/components/workspace/**`, nav, layout, `globals.css`.

### Seams

```ts
// guard.ts (Engine). Returns a Response to send back, or null when the request may go on.
export function guard(req: Request): Response | null;
// store.ts (Engine)
export function getThread(id: string): Promise<Thread | null>;
export function getEvents(id: string, after?: number): Promise<ThreadEvent[]>;
export function updateThread(id: string, patch: Partial<Thread>): Promise<Thread>;
export function appendEvent(id: string, event: NewEvent): Promise<ThreadEvent>; // redacts, saves, broadcasts
// home.ts (Engine)
export function repoDir(threadId: string, repoId: string): string;
// config.ts (Engine)
export function workspaceRepos(): (WorkspaceRepo & { path: string })[];
// runner.ts (Engine)
export function createThread(input: NewThread): Promise<Thread>; // NewThread may carry kind, review and a PR ref to check out
export function sendMessage(id: string, text: string): Promise<void>;
// tools.ts (GitHub)
export function githubTools(threadId: string): McpSdkServerConfigWithInstance; // server name "github"
```

## Ideas taken from T3 Code (own code, own look and name)

Thread sidebar with live status, one isolated copy per thread, composer with model, effort and permission pickers, collapsed activity log, inline approvals, plan mode, diff panel, PR from a thread, command palette, shortcuts, saved drafts.

## Checks

`pnpm test && npx tsc --noEmit && pnpm lint && pnpm build`, then a browser pass with `AGENT_ENGINE=demo`, then the same pass with a real key and an open lease.
