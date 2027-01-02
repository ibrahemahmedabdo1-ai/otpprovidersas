import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Sign-up proof of work: the browser must find a nonce such that SHA-256(challenge:email:nonce) starts with POW_BITS zero
 * bits. Stateless (HMAC-signed, short lived) and bound to the e-mail, so a solution cannot be reused for another address.
 * It makes scripted mass sign-ups costly; it is not a human test.
 */
export const POW_BITS = 16;
const TTL_MS = 10 * 60_000;
const sign = (payload: string, secret: string) => createHmac("sha256", `signup-pow:${secret}`).update(payload).digest("hex");

export function issueChallenge(secret: string, now = Date.now()): { challenge: string; bits: number } {
  const payload = `${now + TTL_MS}.${randomBytes(12).toString("hex")}`;
  return { challenge: `${payload}.${sign(payload, secret)}`, bits: POW_BITS };
}

export function leadingZeroBits(digest: Buffer): number {
  let n = 0;
  for (const byte of digest) {
    if (byte === 0) { n += 8; continue; }
    return n + Math.clz32(byte) - 24;
  }
  return n;
}

export function checkProof(proof: unknown, email: string, secret: string, now = Date.now()): boolean {
  const { challenge, nonce } = (proof ?? {}) as { challenge?: unknown; nonce?: unknown };
  if (typeof challenge !== "string" || challenge.length > 200 || !Number.isSafeInteger(nonce)) return false;
  const [expires, rand, mac, extra] = challenge.split(".");
  if (!expires || !rand || !mac || extra !== undefined || !(Number(expires) > now)) return false;
  const want = Buffer.from(sign(`${expires}.${rand}`, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
  return leadingZeroBits(createHash("sha256").update(`${challenge}:${email}:${String(nonce)}`).digest()) >= POW_BITS;
}
