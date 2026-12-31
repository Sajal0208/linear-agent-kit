# agent-dashboard

Read-only live view of the Cyrus coding agent, served at `agents.example.com`.

- Local: `pnpm dev`. To replay sample logs instead of `journalctl`:
  `JOURNAL_CMD="cat lib/fixtures/journal.jsonl" CYRUS_HOME=/path/to/fake/.cyrus pnpm dev`
- Tests: `pnpm test` (redactor + log parser).
- Deploy (on the VM): `~/agent-dashboard/deploy.sh`.
- Config: `.env.example`. Setup guide: [`../docs/SETUP.md`](../docs/SETUP.md).
