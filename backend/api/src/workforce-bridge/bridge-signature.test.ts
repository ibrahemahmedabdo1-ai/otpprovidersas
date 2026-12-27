import assert from "node:assert/strict";
import { test } from "node:test";
import { signBridgeDecision,verifyBridgeSignature,signBridgeList,verifyBridgeListSignature,isExpectedBridgeOwnerRef } from "./bridge-signature";
const secret="unit-test-secret-not-real",id="11111111-1111-4111-8111-111111111111",actor="22222222-2222-4222-8222-222222222222";
const now=1_800_000_000_000,ts=String(now),good=signBridgeDecision(secret,id,"approve",actor,ts);
test("valid owner-bound decision signature is accepted",()=>assert.equal(verifyBridgeSignature(secret,id,"approve",actor,ts,good,now),"ok"));
test("owner identity is cryptographically bound",()=>{
 assert.equal(verifyBridgeSignature(secret,id,"approve","33333333-3333-4333-8333-333333333333",ts,good,now),"bridge_signature_invalid");
 assert.equal(verifyBridgeSignature(secret,id,"reject",actor,ts,good,now),"bridge_signature_invalid");
});
test("seconds timestamps work and replay window is enforced",()=>{
 const s=String(Math.floor(now/1000)),sig=signBridgeDecision(secret,id,"approve",actor,s);
 assert.equal(verifyBridgeSignature(secret,id,"approve",actor,s,sig,now),"ok");
 assert.equal(verifyBridgeSignature(secret,id,"approve",actor,s,sig,now+5*60_000+1),"bridge_signature_expired");
});
test("signed request-list endpoint rejects forged or stale calls",()=>{
 const sig=signBridgeList(secret,ts);
 assert.equal(verifyBridgeListSignature(secret,ts,sig,now),"ok");
 assert.equal(verifyBridgeListSignature("other",ts,sig,now),"bridge_signature_invalid");
 assert.equal(verifyBridgeListSignature(secret,ts,sig,now+5*60_000+1),"bridge_signature_expired");
});
test("malformed or missing data fails closed",()=>{
 assert.equal(verifyBridgeSignature(undefined,id,"approve",actor,ts,good,now),"bridge_auth_required");
 assert.equal(verifyBridgeSignature(secret,id,"approve","owner",ts,good,now),"bridge_auth_required");
 assert.equal(verifyBridgeSignature(secret,id,"maybe",actor,ts,good,now),"bridge_auth_required");
 assert.equal(verifyBridgeListSignature(secret,undefined,good,now),"bridge_auth_required");
});

test("callback accepts only the configured immutable Workforce owner UUID",()=>{
 assert.equal(isExpectedBridgeOwnerRef(actor,actor),true);
 assert.equal(isExpectedBridgeOwnerRef(actor,"33333333-3333-4333-8333-333333333333"),false);
 assert.equal(isExpectedBridgeOwnerRef(undefined,actor),false);
 assert.equal(isExpectedBridgeOwnerRef("not-a-uuid",actor),false);
 assert.equal(isExpectedBridgeOwnerRef(actor,"owner"),false);
});
