import { expect, it, vi } from "vitest";
import { hostProblem } from "./net";

const names: Record<string, string[]> = { "docs.example.com": ["93.184.215.14", "2606:2800:21f:cb07::1"], "sneaky.example.com": ["93.184.215.14", "127.0.0.1"], "mapped.example.com": ["::ffff:10.0.0.1"] };
vi.mock("node:dns/promises", () => ({
  lookup: async (name: string) => {
    if (!names[name]) throw new Error("ENOTFOUND");
    return names[name].map((address) => ({ address }));
  },
}));

it.each([
  "localhost", "LOCALHOST.", "app.localhost", "printer.local", "router", "db.internal", "127.0.0.1", "127.1", "0x7f.0.0.1", "2130706433", "0.0.0.0",
  "10.1.2.3", "172.20.0.1", "192.168.1.4", "169.254.169.254", "100.64.0.1", "::1", "[::1]", "::", "::ffff:127.0.0.1", "fe80::1", "fd00::1",
  "sneaky.example.com", "mapped.example.com",
])("refuses %s", async (host) => {
  expect(await hostProblem(host)).toMatch(/off limits/);
});

it("lets ordinary hosts be asked about, and refuses names that lead nowhere", async () => {
  expect(await hostProblem("docs.example.com")).toBeNull();
  expect(await hostProblem("8.8.8.8")).toBeNull();
  expect(await hostProblem("gone.example.com")).toMatch(/could not be found/);
  expect(await hostProblem("a b")).toMatch(/not a host/);
});
