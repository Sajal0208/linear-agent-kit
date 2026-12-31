import { z } from "zod";
import raw from "../../config/orgs.json";

const RepoConfig = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  base: z.string().min(1),
  label: z.string().min(1),
});

const OrgSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  ghOwner: z.string().min(1),
  mergeAccount: z.string().min(1),
  botLogin: z.string().min(1),
  cyrusAssignee: z.string().min(1),
  service: z.string().min(1),
  /** Linear team key for new runs; when absent, the first team the org's key can see. */
  linearTeam: z.string().min(1).optional(),
  repos: z.array(RepoConfig).min(1),
});

const ConfigSchema = z.object({ orgs: z.array(OrgSchema).min(1) });

export type Org = z.infer<typeof OrgSchema>;

export type Repo = {
  id: string;
  org: string;
  owner: string;
  name: string;
  base: string;
  label: string;
  service: string;
  mergeAccount: string;
  botLogin: string;
  cyrusAssignee: string;
};

export const ORGS: Org[] = ConfigSchema.parse(raw).orgs;

export const REPOS: Repo[] = ORGS.flatMap((org) =>
  org.repos.map((repo) => ({
    id: `${org.id}/${repo.id}`,
    org: org.id,
    owner: org.ghOwner,
    name: repo.name,
    base: repo.base,
    label: repo.label,
    service: org.service,
    mergeAccount: org.mergeAccount,
    botLogin: org.botLogin,
    cyrusAssignee: org.cyrusAssignee,
  })),
);

const byId = new Map(REPOS.map((r) => [r.id, r]));
if (byId.size !== REPOS.length) throw new Error("config/orgs.json: duplicate repo ids");

export function repoById(id: string): Repo | undefined {
  return byId.get(id);
}

export function orgById(id: string): Org | undefined {
  return ORGS.find((o) => o.id === id);
}

/** One company's repos, or all of them when org is null (Mac mode). */
export function reposFor(org: string | null): Repo[] {
  return org === null ? REPOS : REPOS.filter((r) => r.org === org);
}

export function mergeAccountFor(repo: Repo): string {
  return repo.mergeAccount;
}

export function cyrusAssigneeFor(repo: Repo): string {
  return repo.cyrusAssignee;
}
