/** Turns a Linear agent session's activities into a chat a non-technical person can follow. */

export type RawActivity = {
  id: string;
  createdAt: string;
  ephemeral: boolean;
  signal: string | null;
  signalMetadata: { options?: { value: string }[] } | null;
  user: { name: string } | null;
  content: {
    __typename: string;
    body?: string | null;
    action?: string | null;
    parameter?: string | null;
    result?: string | null;
  };
};

export type ChatMessage =
  | { id: string; at: string; kind: "agent" | "you" | "question" | "error"; text: string; author?: string }
  | { id: string; at: string; kind: "steps"; steps: string[] };

export type Chat = {
  messages: ChatMessage[];
  /** The agent's open question, when it is waiting on a person. "Other" is left out: the text box covers it. */
  question: { text: string; options: string[] } | null;
};

const KIND: Record<string, "agent" | "you" | "question" | "error"> = {
  AgentActivityThoughtContent: "agent",
  AgentActivityResponseContent: "agent",
  AgentActivityPromptContent: "you",
  AgentActivityElicitationContent: "question",
  AgentActivityErrorContent: "error",
};

export function toChat(status: string, activities: RawActivity[]): Chat {
  const sorted = activities.filter((a) => !a.ephemeral).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const messages: ChatMessage[] = [];
  for (const a of sorted) {
    if (a.content.__typename === "AgentActivityActionContent") {
      const step = [a.content.action, a.content.parameter].filter(Boolean).join(" ");
      const last = messages.at(-1);
      if (last?.kind === "steps") {
        if (last.steps.at(-1) !== step) last.steps.push(step);
      } else {
        messages.push({ id: a.id, at: a.createdAt, kind: "steps", steps: [step] });
      }
      continue;
    }
    const kind = KIND[a.content.__typename];
    if (!kind) continue;
    messages.push({
      id: a.id,
      at: a.createdAt,
      kind,
      text: a.content.body ?? "",
      ...(kind === "you" && a.user ? { author: a.user.name } : {}),
    });
  }

  let question: Chat["question"] = null;
  const lastElicitation = [...sorted].reverse().find((a) => a.content.__typename === "AgentActivityElicitationContent");
  const answered = lastElicitation && sorted.some((a) => a.content.__typename === "AgentActivityPromptContent" && a.createdAt > lastElicitation.createdAt);
  if (status === "awaitingInput" && lastElicitation && !answered) {
    question = {
      text: lastElicitation.content.body ?? "",
      options: (lastElicitation.signalMetadata?.options ?? []).map((o) => o.value).filter((v) => v !== "Other"),
    };
  }
  return { messages, question };
}
