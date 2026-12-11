import { createHmac, timingSafeEqual } from "node:crypto";

export const BRIDGE_MAX_SKEW_MS = 5 * 60 * 1000;
export type BridgeSignatureResult = "ok" | "bridge_auth_required" | "bridge_signature_expired" | "bridge_signature_invalid";

/** HMAC-SHA256 over `requestId.decision.timestamp`. Fail-closed: any missing or malformed input is rejected before comparing. */
export function signBridgeDecision(secret: string, id: string, decision: string, ts: string): string {
  return createHmac("sha256", secret).update(`${id}.${decision}.${ts}`).digest("hex");
}

export function verifyBridgeSignature(secret: string | undefined, id: string, decision: unknown, ts: string | undefined, signature: string | undefined, now = Date.now()): BridgeSignatureResult {
  if (!secret || !ts || !signature || !/^\d{10,13}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(signature) || (decision !== "approve" && decision !== "reject")) return "bridge_auth_required";
  const stamp = Number(ts); const millis = stamp < 1e12 ? stamp * 1000 : stamp;
  if (Math.abs(now - millis) > BRIDGE_MAX_SKEW_MS) return "bridge_signature_expired";
  const a = Buffer.from(signBridgeDecision(secret, id, decision, ts), "hex"), b = Buffer.from(signature, "hex");
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "bridge_signature_invalid";
}
