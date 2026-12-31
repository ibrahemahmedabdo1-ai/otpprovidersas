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

test("a ready gateway with no enabled phone is not reported as healthy", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ ready: true, database: "ok" }) })) as never;
  const saved: unknown[][] = [];
  const db = { pool: { query: async (sql: string, args: unknown[]) => {
    if (sql.startsWith("SELECT p.id")) return { rows: [{ id: "p1", url: "https://gw.example.com" }] };
    if (sql.startsWith("INSERT")) saved.push(args);
    return { rows: [] };
  } } } as never;
  try { await refreshWhatsAppProviderHealth(db, { WA_CUSTOMER_SEND_ENABLED: "true" }); } finally { globalThis.fetch = original; }
  assert.equal(saved[0]?.[1], "degraded");
  assert.equal(saved[0]?.[5], "no_enabled_phone");
});
