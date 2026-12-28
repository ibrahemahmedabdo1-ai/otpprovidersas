import { test } from "node:test";
import assert from "node:assert/strict";
import type { DbService } from "../db.service";
import { ALERTS_PER_HOUR, alertStaffOfNewTicket } from "./staff-ticket-alert";

const env = { RESEND_API_KEY: "k", EMAIL_FROM: "OTP <no-reply@example.com>" } as NodeJS.ProcessEnv;
const fakeDb = (recent: number) => ({ pool: { query: async (sql: string) => sql.startsWith("SELECT subject")
  ? { rows: [{ subject: "Help\r\nBcc: x@y.z", priority: "normal", recent }] }
  : { rows: [{ email: "a@example.com" }, { email: "b@example.com" }] } } }) as unknown as DbService;
const recorder = (ok = true) => {
  const sent: { to: string[]; subject: string; text: string }[] = [];
  return { sent, send: async (_url: string, init: Record<string, unknown>) => { sent.push(JSON.parse(init.body as string)); return { ok, status: ok ? 200 : 500 }; } };
};

test("mails each staff member separately with a portal link and a one-line subject", async () => {
  const r = recorder();
  await alertStaffOfNewTicket(fakeDb(1), "t1", env, r.send);
  assert.deepEqual(r.sent.map((m) => m.to), [["a@example.com"], ["b@example.com"]]);
  assert.equal(r.sent[0]!.subject, "New support ticket: Help Bcc: x@y.z");
  assert.match(r.sent[0]!.text, /https:\/\/support\.otpprovider\.com\/tickets\/t1/);
});

test("stays quiet without mail settings or above the hourly limit", async () => {
  const r = recorder();
  await alertStaffOfNewTicket(fakeDb(1), "t1", {} as NodeJS.ProcessEnv, r.send);
  await alertStaffOfNewTicket(fakeDb(ALERTS_PER_HOUR + 1), "t1", env, r.send);
  assert.equal(r.sent.length, 0);
});

test("never throws when mail or the database fails", async () => {
  await alertStaffOfNewTicket(fakeDb(1), "t1", env, recorder(false).send);
  await alertStaffOfNewTicket({ pool: { query: async () => { throw new Error("db down"); } } } as unknown as DbService, "t1", env, recorder().send);
});
