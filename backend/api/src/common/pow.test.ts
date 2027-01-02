import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { checkProof, issueChallenge, leadingZeroBits, POW_BITS } from "./pow";

const secret = "s".repeat(32);
const solve = (challenge: string, email: string) => {
  for (let nonce = 0; ; nonce++) if (leadingZeroBits(createHash("sha256").update(`${challenge}:${email}:${nonce}`).digest()) >= POW_BITS) return nonce;
};

test("a solved challenge is accepted only for its e-mail, signature and lifetime", () => {
  const { challenge } = issueChallenge(secret, 1_000);
  const proof = { challenge, nonce: solve(challenge, "a@b.co") };
  assert.equal(checkProof(proof, "a@b.co", secret, 2_000), true);
  assert.equal(checkProof(proof, "a@b.co", secret, 1_000 + 11 * 60_000), false);
  assert.equal(checkProof(proof, "a@b.co", "x".repeat(32), 2_000), false);
  assert.equal(checkProof(undefined, "a@b.co", secret), false);
  assert.equal(checkProof({ challenge: "9999999999999.aa.bb", nonce: 1 }, "a@b.co", secret), false);
  assert.equal(leadingZeroBits(Buffer.from([0, 0x1f])), 11);
});
