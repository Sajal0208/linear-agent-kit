import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Hex only, no "$": Next's dotenv expansion would mangle a bcrypt hash in .env.local.
function derive(pw: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pw, salt, 32, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** "<saltHex>.<keyHex>" */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}.${(await derive(pw, salt)).toString("hex")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const m = /^([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(stored);
  if (!m) return false;
  const want = Buffer.from(m[2], "hex");
  const got = await derive(pw, Buffer.from(m[1], "hex"));
  return timingSafeEqual(want, got);
}
