/** Solves the sign-up challenge: SHA-256(challenge:email:nonce) with `bits` leading zero bits. Takes about a second. */
export async function solveChallenge(challenge: string, bits: number, email: string): Promise<number> {
  const enc = new TextEncoder();
  const zeros = (d: Uint8Array) => { let n = 0; for (const b of d) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; } return n; };
  for (let start = 0; start < 5_000_000; start += 512) {
    const batch = await Promise.all(Array.from({ length: 512 }, (_, i) =>
      crypto.subtle.digest("SHA-256", enc.encode(`${challenge}:${email}:${start + i}`))));
    const hit = batch.findIndex((d) => zeros(new Uint8Array(d)) >= bits);
    if (hit >= 0) return start + hit;
  }
  throw new Error("challenge_failed");
}
