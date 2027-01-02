import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// This machine, its network, and ranges that are not ordinary internet hosts. The IPv4 rules also cover IPv4
// addresses written as IPv6.
const LOCAL = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) LOCAL.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 9], ["ff00::", 8]] as const) LOCAL.addSubnet(net, bits, "ipv6");

const localIp = (ip: string) => LOCAL.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
const NO = "Hosts on this machine or its network are off limits.";

/** The normal form of a host: URL turns odd spellings of an address, such as 0x7f.1 or 2130706433, into the usual one. */
function plain(host: string): string | null {
  try {
    return new URL(`http://${isIP(host) === 6 ? `[${host}]` : host}`).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Why a host may not even be asked about, or null. Looks only at the name: a lookup would already send it out. */
export function nameProblem(host: string): string | null {
  const name = plain(host);
  if (!name) return "That is not a host name.";
  if (isIP(name)) return localIp(name) ? NO : null;
  return !name.includes(".") || /\.(localhost|local|internal|lan|home|corp|intranet|home\.arpa)$/.test(name) ? NO : null;
}

/**
 * Why an approved host may not be reached after all, or null. This app and other local services listen on local
 * addresses. A name can point elsewhere a moment later: the access key covers that for this app.
 */
export async function hostProblem(host: string): Promise<string | null> {
  const bad = nameProblem(host);
  const name = plain(host);
  if (bad || !name || isIP(name)) return bad;
  const found = await lookup(name, { all: true }).catch(() => []);
  if (!found.length) return `${name} could not be found.`;
  return found.some((a) => localIp(a.address.split("%")[0])) ? NO : null;
}
