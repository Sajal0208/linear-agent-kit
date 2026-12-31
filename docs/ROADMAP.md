# Roadmap to production ready

This kit ran as a small pilot. These are the known gaps, worst first. Pick one, open an issue,
send a pull request.

## Must fix

- [ ] **Agent shell fails inside the sandbox.** With the Cyrus sandbox on, `bwrap` could not write
      `repos/<repo>/.git/config.lock`, so Bash calls failed. Needs a config fix or an upstream fix.
- [ ] **Tokens die silently.** The Linear OAuth token went stale and the GitHub token expired; the
      agent just stopped answering. Need token health checks and an alert.
- [ ] **No end-to-end test has passed.** The first-test list in `SETUP.md` has never run clean.
- [ ] **Guards are advisory.** The tool deny list and the `pre-push` hook can be bypassed by a
      prompt-injected session. Document and script GitHub rulesets as the real guard.
- [ ] **Network sandbox is unverified** and its `trusted` preset still allows some file hosts.

## Console

- [ ] Real user accounts and roles (today: one shared password per org).
- [ ] Orgs and repos from a database or admin page (today: `config/orgs.json` and `.env`).
- [ ] Remove hard-coded defaults (`HOME_ACCOUNT` in `src/lib/gh.ts`, the default org in
      `src/lib/linear.ts`).
- [ ] A proper deploy (today: `rsync` from a laptop).

## Dashboard

- [ ] Log parser is tested on made-up lines only. Add tests from real (scrubbed) log shapes.
- [ ] More than one agent / tenant.
- [ ] Login better than proxy basic auth.

## Ops

- [ ] One-command install for the server (`deploy/cyrus` is copy-paste today).
- [ ] Upgrade check: pin a Cyrus version and run a regression test before each bump.
- [ ] Cost per run and merge rate, recorded per ticket.
- [ ] Reboot test and backup of `~/.cyrus`.
