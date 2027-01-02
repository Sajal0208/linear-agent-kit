"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Bot, GitPullRequest, LogOut, MessagesSquare, Plus } from "lucide-react";
import { useRegistry } from "@/lib/use-registry";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/runs/new", label: "New run", icon: Plus },
  { href: "/runs", label: "Runs", icon: Activity },
  { href: "/prs", label: "Pull requests", icon: GitPullRequest },
];

export function Nav({ workspace }: { workspace: boolean }) {
  const path = usePathname();
  const reg = useRegistry();
  if (path === "/login") return null;
  const active = (href: string) => (href === "/runs" ? path.startsWith("/runs") && path !== "/runs/new" : path.startsWith(href));
  const company = reg?.me ? reg.orgs.find((o) => o.id === reg.me)?.label ?? reg.me : null;

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }

  return (
    <nav className="sticky top-0 z-10 flex items-center gap-1 border-b bg-sidebar/80 px-4 py-3 backdrop-blur md:h-screen md:w-60 md:flex-col md:items-stretch md:border-r md:border-b-0 md:px-3 md:py-5">
      <div className="mr-auto flex items-center gap-2.5 px-2 md:mr-0 md:mb-6">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
          <Bot className="size-4.5" />
        </span>
        <span className="leading-tight">
          <span className="block text-sm font-semibold">Agent Console</span>
          <span className="hidden text-xs text-muted-foreground md:block">{company ?? "All companies"}</span>
        </span>
      </div>
      {/* "/" is only ever the workspace, so this link is never the active one here. */}
      {(workspace ? [{ href: "/", label: "Workspace", icon: MessagesSquare }, ...LINKS] : LINKS).map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          className={cn(
            "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors",
            href !== "/" && active(href)
              ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
              : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
          )}
        >
          <Icon className="size-4" />
          <span className="hidden sm:inline">{label}</span>
        </Link>
      ))}
      <div className="mt-auto hidden md:block">
        {company && (
          <button
            onClick={logout}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground"
          >
            <LogOut className="size-4" /> Log out
          </button>
        )}
      </div>
      {company && (
        <button onClick={logout} aria-label="Log out" className="rounded-lg p-2 text-muted-foreground hover:text-foreground md:hidden">
          <LogOut className="size-4" />
        </button>
      )}
    </nav>
  );
}
