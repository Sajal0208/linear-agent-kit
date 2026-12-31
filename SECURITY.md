# Security

This kit runs an AI agent that can run shell commands and holds a GitHub token. Treat the server
it runs on as untrusted-code territory.

## Report a problem

Do not open a public issue. Use GitHub's **Report a vulnerability** button on the Security tab of
this repo (private advisory).

## Known limits

- The tool deny rules and the `pre-push` hook stop accidents, not attacks. A prompt-injected
  session can get around them. Use GitHub branch rulesets as the real guard.
- The network sandbox limits where the agent can connect. It does not fully stop data leaving.
- Keep production secrets off the agent server.

More in [`docs/ROADMAP.md`](docs/ROADMAP.md).
