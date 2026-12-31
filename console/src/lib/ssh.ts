import { spawn, type ChildProcess } from "node:child_process";

export { VM_FIX_COMMAND } from "./vm";

/** Runs a fixed command on the VM: over SSH from the Mac, or directly when hosted on the VM
 *  (CONSOLE_LOCAL_JOURNAL=1). Callers only pass commands built from registry values. */
export function sshToVm(cmd: string): ChildProcess {
  if (process.env.CONSOLE_LOCAL_JOURNAL === "1") {
    return spawn("bash", ["-c", cmd], { stdio: ["ignore", "pipe", "pipe"] });
  }
  const host = process.env.VM_HOST;
  const key = process.env.VM_SSH_KEY;
  if (!host || !key) throw new Error("VM_HOST and VM_SSH_KEY must be set in .env.local");
  return spawn(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=30", "-i", key, `ubuntu@${host}`, cmd],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

/** Runs a command on the VM and resolves with stdout; rejects with the exit code (255 = unreachable). */
export function sshOutput(cmd: string, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = sshToVm(cmd);
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout!.on("data", (c: Buffer) => chunks.push(c));
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"));
      else reject(Object.assign(new Error(`ssh exited ${code}`), { code }));
    });
  });
}
