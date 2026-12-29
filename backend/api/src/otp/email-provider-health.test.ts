import { test } from "node:test";
import assert from "node:assert/strict";
import { probeResendSender, refreshEmailProviderHealth } from "./email-provider-health";

const env = { RESEND_API_KEY: "k", EMAIL_FROM: "OTP <no-reply@mail.example.com>", RESEND_WEBHOOK_SECRET: "s" };
const reply = async (status: number, body: unknown) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: status < 300, status, json: async () => body })) as never;
  try { return await probeResendSender(env); } finally { globalThis.fetch = original; }
};

test("a verified sender domain is healthy, a failed one is down", async () => {
  assert.equal((await reply(200, { data: [{ name: "mail.example.com", status: "verified" }] })).status, "healthy");
  assert.deepEqual(await reply(200, { data: [{ name: "mail.example.com", status: "failed" }] }), { status: "down", detail: "sender_domain_not_verified" });
});

test("a sending-only key counts as usable, a rejected key does not", async () => {
  assert.equal((await reply(401, { name: "restricted_api_key" })).status, "healthy");
  assert.equal((await reply(401, { name: "validation_error" })).status, "down");
});

test("nothing is checked while customer email sending is closed", async () => {
  await refreshEmailProviderHealth({ pool: { query: () => { throw new Error("must not query"); } } } as never, env);
});
