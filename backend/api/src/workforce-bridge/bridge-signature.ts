import { createHmac, timingSafeEqual } from "node:crypto";

export const BRIDGE_MAX_SKEW_MS = 5 * 60 * 1000;
export type BridgeSignatureResult = "ok" | "bridge_auth_required" | "bridge_signature_expired" | "bridge_signature_invalid";
function mac(secret: string, value: string): string { return createHmac("sha256", secret).update(value).digest("hex"); }
function validMac(secret: string, value: string, signature: string): boolean {
  const a=Buffer.from(mac(secret,value),"hex"),b=Buffer.from(signature,"hex");
  return a.length===b.length && timingSafeEqual(a,b);
}
function validTimestamp(ts: string | undefined, now: number): BridgeSignatureResult | "valid" {
  if(!ts || !/^\d{10,13}$/.test(ts)) return "bridge_auth_required";
  const stamp=Number(ts),millis=stamp<1e12?stamp*1000:stamp;
  return Math.abs(now-millis)>BRIDGE_MAX_SKEW_MS?"bridge_signature_expired":"valid";
}
/** Decision signatures bind the immutable Workforce owner reference as well as the decision and request. */
export function signBridgeDecision(secret: string,id: string,decision: string,actorRef: string,ts: string): string {
  return mac(secret,[id,decision,actorRef,ts].join("."));
}
export function verifyBridgeSignature(secret: string|undefined,id: string,decision: unknown,actorRef: unknown,ts: string|undefined,signature: string|undefined,now=Date.now()): BridgeSignatureResult {
  if(!secret||!ts||!signature||!/^\d{10,13}$/.test(ts)||! /^[0-9a-f]{64}$/i.test(signature)||! /^[0-9a-f-]{36}$/i.test(id)||typeof actorRef!=="string"||! /^[0-9a-f-]{36}$/i.test(actorRef)||(decision!=="approve"&&decision!=="reject"))return "bridge_auth_required";
  const time=validTimestamp(ts,now);if(time!=="valid")return time;
  return validMac(secret,[id,decision,actorRef,ts].join("."),signature)?"ok":"bridge_signature_invalid";
}
export function signBridgeList(secret:string,ts:string):string { return mac(secret,["GET","requests",ts].join(".")); }
export function verifyBridgeListSignature(secret:string|undefined,ts:string|undefined,signature:string|undefined,now=Date.now()):BridgeSignatureResult {
  if(!secret||!ts||!signature||!/^\d{10,13}$/.test(ts)||! /^[0-9a-f]{64}$/i.test(signature))return "bridge_auth_required";
  const time=validTimestamp(ts,now);if(time!=="valid")return time;
  return validMac(secret,["GET","requests",ts].join("."),signature)?"ok":"bridge_signature_invalid";
}

/** The signed Workforce actor must match the immutable owner UUID configured by the OTPProvider operator. */
export function isExpectedBridgeOwnerRef(expected: string | undefined, actorRef: unknown): boolean {
  return typeof expected === "string" && /^[0-9a-f-]{36}$/i.test(expected) &&
    typeof actorRef === "string" && /^[0-9a-f-]{36}$/i.test(actorRef) &&
    expected.toLowerCase() === actorRef.toLowerCase();
}
