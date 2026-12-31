import type { Repo } from "./registry";

export type RunTask = { repo: Repo; title: string; description: string };
export type RunPlan = { parent: { title: string; description: string } | null; children: RunTask[] };

/**
 * One repo → one task for Cyrus. Several repos → a parent issue (not given to Cyrus) plus one
 * sub-issue per repo, each told which sibling repos share the feature so the changes line up.
 */
export function planRun(title: string, details: string, repos: Repo[]): RunPlan {
  const unique = [...new Map(repos.map((r) => [r.id, r])).values()];
  if (unique.length === 0) throw new Error("pick at least one repo");
  if (new Set(unique.map((r) => r.org)).size > 1) throw new Error("all repos must belong to one company");
  if (unique.length === 1) return { parent: null, children: [{ repo: unique[0], title, description: details }] };

  const names = unique.map((r) => r.name).join(", ");
  return {
    parent: {
      title,
      description: [details, `This feature spans ${unique.length} repos: ${names}. Each has its own sub-issue and PR.`]
        .filter(Boolean)
        .join("\n\n"),
    },
    children: unique.map((repo) => {
      const others = unique.filter((r) => r.id !== repo.id).map((r) => `\`${r.name}\``).join(", ");
      return {
        repo,
        title: `${title} (${repo.name})`,
        description: [
          details,
          `This is one part of a feature that spans ${names}. Only change \`${repo.name}\` here; ` +
            `${others} are handled in sibling sub-issues of the same parent. Keep shared names, API routes and ` +
            `payloads consistent with them, and say in your plan what this repo expects from the others.`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      };
    }),
  };
}
