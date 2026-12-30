import { test } from "node:test";
import assert from "node:assert/strict";
import { probeWhatsAppGateway, refreshWhatsAppProviderHealth } from "./email-provider-health";

const probe = async (ok: boolean, body: unknown) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok, status: ok ? 200 : 503, json: async () => body })) as never;
  try { return (await probeWhatsAppGateway("https://gw.example.com")).status; } finally { globalThis.fetch = original; }
};

test("the gateway is healthy only when ready with a working database", async () => {
  assert.equal(await probe(true, { ready: true, database: "ok" }), "healthy");
  assert.equal(await probe(true, { ready: false, database: "ok" }), "degraded");
  assert.equal(await probe(false, {}), "down");
});

test("nothing is checked while customer WhatsApp sending is closed", async () => {
  await refreshWhatsAppProviderHealth({ pool: { query: () => { throw new Error("must not query"); } } } as never, {});
});
