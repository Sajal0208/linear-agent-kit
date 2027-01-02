import { redirect } from "next/navigation";
import { WorkspaceShell } from "@/components/workspace/shell";
import { isHosted } from "@/lib/auth";

// The hosted flag is read at request time, so the same build works in both modes.
export const dynamic = "force-dynamic";

export default function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The workspace runs agents on the owner's own machine. The hosted console has only runs and PRs.
  if (isHosted()) redirect("/runs");
  return <WorkspaceShell>{children}</WorkspaceShell>;
}
