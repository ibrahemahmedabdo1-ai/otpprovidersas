import { test } from "node:test";
import assert from "node:assert/strict";
import { triageTicket } from "./triage";

const run = async (priority: string) => {
  const updates: unknown[] = [];
  const client = { query: async (sql: string) => ({ rows: sql.startsWith("SELECT subject") ? [{ subject: "s", priority: "normal", created_by: "u" }] : sql.includes("AS same") ? [{ same: 0, today: 0 }] : sql.startsWith("SELECT m.body") ? [{ body: "help" }] : [], rowCount: 0 }) };
  const db = { tx: async (f: (c: unknown) => unknown) => f(client), pool: { query: async (_s: string, v: unknown[]) => { updates.push(v[1]); return { rowCount: 1 }; } } };
  const result = await triageTicket(db as never, "t", "o", { SUPPORT_AUTO_REPLY_ENABLED: "true" }, async () => ({ draft: "summary", language: "ar", employee: { name: "n", role: "r" }, model: null, purpose: "triage", priority }));
  return { result, updates };
};

test("triage raises priority and never lowers it", async () => {
  assert.deepEqual(await run("urgent"), { result: "raised", updates: ["urgent"] });
  assert.deepEqual(await run("low"), { result: "unchanged", updates: [] });
});

test("triage stays off with the automatic assistant", async () => {
  assert.equal(await triageTicket({} as never, "t", "o", {}), "skipped");
});
