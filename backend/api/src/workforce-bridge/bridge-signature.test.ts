import assert from "node:assert/strict";
import { test } from "node:test";
import { signBridgeDecision, verifyBridgeSignature } from "./bridge-signature";

const secret = "unit-test-secret-not-real";
const id = "11111111-1111-4111-8111-111111111111";
const now = 1_800_000_000_000; const ts = String(now);
const good = signBridgeDecision(secret, id, "approve", ts);

test("valid signature is accepted", () => assert.equal(verifyBridgeSignature(secret, id, "approve", ts, good, now), "ok"));
test("accepts second-resolution timestamps", () => {
  const s = String(Math.floor(now / 1000));
  assert.equal(verifyBridgeSignature(secret, id, "approve", s, signBridgeDecision(secret, id, "approve", s), now), "ok");
});
test("wrong secret / tampered decision / other request id are rejected", () => {
  assert.equal(verifyBridgeSignature("other", id, "approve", ts, good, now), "bridge_signature_invalid");
  assert.equal(verifyBridgeSignature(secret, id, "reject", ts, good, now), "bridge_signature_invalid");
  assert.equal(verifyBridgeSignature(secret, id.replace("1111", "2222"), "approve", ts, good, now), "bridge_signature_invalid");
});
test("expired and future timestamps are rejected (replay window 5 min)", () => {
  assert.equal(verifyBridgeSignature(secret, id, "approve", ts, good, now + 5 * 60_000 + 1), "bridge_signature_expired");
  assert.equal(verifyBridgeSignature(secret, id, "approve", ts, good, now - 5 * 60_000 - 1), "bridge_signature_expired");
  assert.equal(verifyBridgeSignature(secret, id, "approve", ts, good, now + 4 * 60_000), "ok");
});
test("fails closed on missing secret, headers, malformed values or bad decision", () => {
  assert.equal(verifyBridgeSignature(undefined, id, "approve", ts, good, now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature("", id, "approve", ts, good, now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature(secret, id, "approve", undefined, good, now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature(secret, id, "approve", ts, undefined, now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature(secret, id, "approve", "abc", good, now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature(secret, id, "approve", ts, "zz", now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature(secret, id, "maybe", ts, good, now), "bridge_auth_required");
  assert.equal(verifyBridgeSignature(secret, id, { $ne: 1 }, ts, good, now), "bridge_auth_required");
});
test("the secret never appears in a verdict", () => {
  for (const v of [verifyBridgeSignature("other", id, "approve", ts, good, now), verifyBridgeSignature(secret, id, "approve", "1", good, now)]) assert.ok(!v.includes(secret));
});
