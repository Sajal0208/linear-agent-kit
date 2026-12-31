import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import os from "node:os";
import tls from "node:tls";
import { promisify } from "node:util";
import { cached } from "./cache";
import type { Health } from "./types";

const run = promisify(execFile);
const CERT_HOSTS = (process.env.CERT_HOSTS ?? "cyrus.example.com,agents.example.com").split(",");

let lastCpu = os.cpus().map((c) => c.times);

function cpuPct(): number {
  const now = os.cpus().map((c) => c.times);
  let idle = 0;
  let total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i] ?? t;
    const d = (k: keyof typeof t) => t[k] - p[k];
    idle += d("idle");
    total += d("user") + d("nice") + d("sys") + d("idle") + d("irq");
  });
  lastCpu = now;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}

async function cyrusUnit(): Promise<Health["cyrus"]> {
  try {
    const { stdout } = await run("systemctl", [
      "show",
      process.env.CYRUS_UNIT ?? "cyrus",
      "-p",
      "ActiveState,SubState,ActiveEnterTimestamp",
    ], { env: { ...process.env, TZ: "UTC" } }); // Date.parse can't read zone names like IST
    const kv = Object.fromEntries(
      stdout
        .trim()
        .split("\n")
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    const since = Date.parse(kv.ActiveEnterTimestamp);
    return { active: kv.ActiveState ?? "unknown", sub: kv.SubState ?? "", since: since || null };
  } catch {
    return { active: "unknown", sub: "", since: null };
  }
}

async function cyrusBusy(): Promise<Health["cyrusBusy"]> {
  try {
    const res = await fetch(`${process.env.CYRUS_URL ?? "http://127.0.0.1:3456"}/status`, {
      signal: AbortSignal.timeout(1000),
    });
    const { status } = await res.json();
    return status === "busy" ? "busy" : "idle";
  } catch {
    return null;
  }
}

function certExpiry(host: string): Promise<Health["certs"][number]> {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port: 443, servername: host, timeout: 5000 }, () => {
      const cert = sock.getPeerCertificate();
      sock.end();
      resolve({ host, validTo: cert?.valid_to ? Date.parse(cert.valid_to) : null });
    });
    const fail = (error: string) => {
      sock.destroy();
      resolve({ host, validTo: null, error });
    };
    sock.on("error", (e) => fail(e.message));
    sock.on("timeout", () => fail("timeout"));
  });
}

export async function health(spendMonthUsd: number): Promise<Health> {
  const [disk, cyrus, busy, certs] = await Promise.all([
    statfs("/").catch(() => null),
    cyrusUnit(),
    cyrusBusy(),
    cached("certs", 3_600_000, () => Promise.all(CERT_HOSTS.map(certExpiry))),
  ]);
  return {
    cpuPct: cpuPct(),
    load1: os.loadavg()[0],
    memUsed: os.totalmem() - os.freemem(),
    memTotal: os.totalmem(),
    diskUsed: disk ? (disk.blocks - disk.bfree) * disk.bsize : null,
    diskTotal: disk ? disk.blocks * disk.bsize : null,
    cyrus,
    cyrusBusy: busy,
    certs,
    spendMonthUsd,
  };
}
