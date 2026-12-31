import { LinearClient } from "@linear/sdk";
import type { AgentIssue } from "./runs";
import { toChat, type Chat, type RawActivity } from "./chat";

import { orgById } from "./registry";

// One client per company: each Linear workspace needs its own key.
const clients = new Map<string, LinearClient>();

function apiKeyFor(org: string): string {
  const key = process.env[`LINEAR_API_KEY_${org.toUpperCase().replace(/-/g, "_")}`] || (org === "acme" ? process.env.LINEAR_API_KEY : "");
  if (!key) throw new Error(`No Linear key for ${org}: set LINEAR_API_KEY_${org.toUpperCase()}`);
  return key;
}

function linear(org: string): LinearClient {
  let c = clients.get(org);
  if (!c) clients.set(org, (c = new LinearClient({ apiKey: apiKeyFor(org) })));
  return c;
}

async function gql<T>(org: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await linear(org).client.rawRequest<T, Record<string, unknown>>(query, variables);
  return res.data as T;
}

// Ids never change, so cache them for the life of the server.
const teamCache = new Map<string, { id: string }>();
const labelCache = new Map<string, string>();
const userCache = new Map<string, string>();

/** The team new runs go to: the org's linearTeam, else the first team its key can see. */
export async function agentsTeam(org: string): Promise<{ id: string }> {
  const hit = teamCache.get(org);
  if (hit) return hit;
  const key = orgById(org)?.linearTeam;
  const data = key
    ? await gql<{ teams: { nodes: { id: string }[] } }>(org, `query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id } } }`, { key })
    : await gql<{ teams: { nodes: { id: string }[] } }>(org, `query { teams(first: 1) { nodes { id } } }`);
  const team = data.teams.nodes[0];
  if (!team) throw new Error(`Linear team ${key ?? "(any)"} not found for ${org}`);
  teamCache.set(org, team);
  return team;
}

export async function labelId(org: string, name: string): Promise<string> {
  const cacheKey = `${org}/${name}`;
  const hit = labelCache.get(cacheKey);
  if (hit) return hit;
  const team = await agentsTeam(org);
  const data = await gql<{ issueLabels: { nodes: { id: string; team: { id: string } | null }[] } }>(
    org,
    `query($name: String!) { issueLabels(filter: { name: { eq: $name } }) { nodes { id team { id } } } }`,
    { name },
  );
  // Prefer the team's own label, else a workspace label.
  const label = data.issueLabels.nodes.find((l) => l.team?.id === team.id) ?? data.issueLabels.nodes.find((l) => !l.team);
  if (!label) throw new Error(`Linear label "${name}" not found in ${org}`);
  labelCache.set(cacheKey, label.id);
  return label.id;
}

/** OAuth app actors ("Cyrus") show up as users with app = true. */
export async function assigneeIdByName(org: string, name: string): Promise<string> {
  const cacheKey = `${org}/${name}`;
  const hit = userCache.get(cacheKey);
  if (hit) return hit;
  type Users = { users: { nodes: { id: string; app: boolean }[] } };
  const q = (field: "displayName" | "name") =>
    gql<Users>(org, `query($n: String!) { users(filter: { ${field}: { eq: $n } }) { nodes { id app } } }`, { n: name });
  const nodes = [...(await q("displayName")).users.nodes, ...(await q("name")).users.nodes];
  const user = nodes.find((u) => u.app) ?? nodes[0];
  if (!user) throw new Error(`Linear user "${name}" not found in ${org} (is the OAuth app installed?)`);
  userCache.set(cacheKey, user.id);
  return user.id;
}

export async function createIssue(org: string, input: {
  teamId: string;
  title: string;
  description?: string;
  labelIds?: string[];
  assigneeId?: string;
  parentId?: string;
}): Promise<{ id: string; identifier: string; url: string }> {
  const data = await gql<{ issueCreate: { success: boolean; issue: { id: string; identifier: string; url: string } | null } }>(
    org,
    `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }`,
    { input },
  );
  if (!data.issueCreate.success || !data.issueCreate.issue) throw new Error("Linear issueCreate failed");
  return data.issueCreate.issue;
}

type IssueNode = {
  identifier: string;
  title: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  state: { name: string; type: string };
  labels: { nodes: { name: string }[] };
};

/** Only issues given to a bot, across the org's whole workspace: Cyrus shows up as the
 *  delegate (or assignee) with app = true. */
export async function listAgentIssues(org: string, limit = 50): Promise<AgentIssue[]> {
  const data = await gql<{ issues: { nodes: IssueNode[] } }>(
    org,
    `query($first: Int!) {
      issues(
        filter: { or: [{ assignee: { app: { eq: true } } }, { delegate: { app: { eq: true } } }] }
        first: $first
        orderBy: createdAt
      ) {
        nodes { identifier title url createdAt updatedAt state { name type } labels { nodes { name } } }
      }
    }`,
    { first: limit },
  );
  return data.issues.nodes
    .map((n) => ({
      org,
      identifier: n.identifier,
      title: n.title,
      url: n.url,
      stateName: n.state.name,
      stateType: n.state.type,
      labels: n.labels.nodes.map((l) => l.name),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The issue's id when it lives in this org's workspace, else null. Used as an access check. */
export async function issueInOrg(org: string, identifier: string): Promise<string | null> {
  const found = await gql<{ issue: { id: string } | null }>(org, `query($id: String!) { issue(id: $id) { id } }`, {
    id: identifier,
  }).catch(() => ({ issue: null }));
  return found.issue?.id ?? null;
}

export async function comment(org: string, identifier: string, body: string): Promise<void> {
  const issueId = await issueInOrg(org, identifier);
  if (!issueId) throw new Error(`issue ${identifier} not found`);
  const data = await gql<{ commentCreate: { success: boolean } }>(
    org,
    `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`,
    { input: { issueId, body } },
  );
  if (!data.commentCreate.success) throw new Error("Linear commentCreate failed");
}

/** The newest agent session on the issue, as a chat. Null when the agent has not started on it.
 *  Two queries: Linear refuses sessions × activities in one (complexity limit). */
export async function agentChat(org: string, identifier: string): Promise<(Chat & { sessionId: string; status: string }) | null> {
  const list = await gql<{ issue: { agentSessions: { nodes: { id: string; createdAt: string }[] } } | null }>(
    org,
    `query($id: String!) { issue(id: $id) { agentSessions(first: 20) { nodes { id createdAt } } } }`,
    { id: identifier },
  );
  const newest = list.issue?.agentSessions.nodes.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!newest) return null;
  const data = await gql<{ agentSession: { id: string; status: string; activities: { nodes: RawActivity[] } } }>(
    org,
    `query($id: String!) {
      agentSession(id: $id) {
        id status
        activities(first: 250) {
          nodes {
            id createdAt ephemeral signal signalMetadata user { name }
            content {
              __typename
              ... on AgentActivityThoughtContent { body }
              ... on AgentActivityResponseContent { body }
              ... on AgentActivityElicitationContent { body }
              ... on AgentActivityPromptContent { body }
              ... on AgentActivityErrorContent { body }
              ... on AgentActivityActionContent { action parameter result }
            }
          }
        }
      }
    }`,
    { id: newest.id },
  );
  const session = data.agentSession;
  return { sessionId: session.id, status: session.status, ...toChat(session.status, session.activities.nodes) };
}

/** Sends a message into the agent's own conversation, the same way Linear's agent panel does.
 *  Cyrus gets it as a "prompted" event: an answer to its open question, or a new instruction. */
export async function promptAgent(org: string, agentSessionId: string, body: string): Promise<void> {
  const data = await gql<{ agentActivityCreatePrompt: { success: boolean } }>(
    org,
    `mutation($input: AgentActivityCreatePromptInput!) { agentActivityCreatePrompt(input: $input) { success } }`,
    { input: { agentSessionId, content: { type: "prompt", body } } },
  );
  if (!data.agentActivityCreatePrompt.success) throw new Error("Linear agentActivityCreatePrompt failed");
}
