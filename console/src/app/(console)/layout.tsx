import { Nav } from "@/components/nav";
import { isHosted } from "@/lib/auth";

// The hosted flag is read at request time, so the same build works in both modes.
export const dynamic = "force-dynamic";

export default function ConsoleLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="console-page flex min-h-screen flex-col md:flex-row">
      <Nav workspace={!isHosted()} />
      <main className="min-w-0 flex-1 px-4 py-6 md:px-10 md:py-10">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>
    </div>
  );
}
