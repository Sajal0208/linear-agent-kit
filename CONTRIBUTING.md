# Contributing

1. Pick an item from [`docs/ROADMAP.md`](docs/ROADMAP.md) or open an issue first.
2. Branch from `main`. One change per pull request.
3. Before you push, in the folder you changed (`console/` or `dashboard/`):

   ```bash
   pnpm test && npx tsc --noEmit && pnpm lint && pnpm build
   ```

4. Open a pull request to `main`. CI runs the same checks.

## Rules

- **Never commit secrets.** No keys, tokens, `.env` files, real hostnames, real IPs or real log
  lines. Test data must be made up. Use `acme`, `globex`, `example.com` and `203.0.113.x`.
- Any code that shows agent logs must pass them through the redactor first, with a test.
- The agent must never be able to merge. Do not add a path that lets it.

By contributing you agree that your work is released under the [MIT license](LICENSE).
