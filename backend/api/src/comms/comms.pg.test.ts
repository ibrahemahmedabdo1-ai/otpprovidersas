// Communications against a REAL Postgres with all migrations applied, with the email provider replaced by a recorder.
// Runs only on a disposable database whose name ends with "test".
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import type { AuthContext } from "../auth/auth.service";
import type { AppConfig } from "../config";
import type { DbService } from "../db.service";
import { CommsPreferencesService } from "./comms-preferences.service";
import { CommsWorkerService } from "./comms-worker.service";
import { CommsService } from "./comms.service";

const url = process.env.OTP_TEST_DATABASE_URL ?? "";
const enabled = url !== "" && /test$/.test(new URL(url).pathname.replace(/^\//, ""));
const skip = enabled ? false : "set OTP_TEST_DATABASE_URL to a disposable *test database to run";

let pool: Pool, svc: CommsService, worker: CommsWorkerService, prefs: CommsPreferencesService;
const run = randomUUID().slice(0, 8);
const mail: any[] = []; let providerStatus = 200, sequence = 0; const realFetch = globalThis.fetch;
let owner: AuthContext, staff: AuthContext;
const people: Record<string, { ctx: AuthContext; email: string; wallet: string; org: string }> = {};

async function person(tag: string) {
  const email = `${tag}-${run}@comms.test.local`;
  const u = (await pool.query("INSERT INTO users(email,display_name,role,status,mfa_required,email_verified_at,locale) VALUES($1,$2,'customer','active',false,now(),$3) RETURNING id", [email, tag, tag === "arabic" ? "ar" : "en"])).rows[0].id;
  const org = (await pool.query("INSERT INTO organizations(name,owner_user_id,country) VALUES($1,$2,'EG') RETURNING id", [`${tag} co`, u])).rows[0].id;
  const wallet = (await pool.query("INSERT INTO wallets(organization_id) VALUES($1) RETURNING id", [org])).rows[0].id;
  people[tag] = { ctx: { userId: u, role: "customer", email, organizationId: org } as unknown as AuthContext, email, wallet, org };
}
const token = async (tag: string) => (await pool.query("SELECT token FROM comm_preferences WHERE user_id=$1", [people[tag]!.ctx.userId])).rows[0].token as string;
const mine = (tag: string) => mail.filter((m) => m.to[0] === people[tag]!.email);
const content = { en: { subject: "News for {{customer_name}}", body: "# Hi\n\n[[Open|{{dashboard_url}}]]" }, ar: { subject: "جديدنا", body: "# مرحبًا {{customer_name}}" } };
// A segment that only contains this run's accounts.
const segment = { countries: ["EG"], registeredWithinDays: 1 };

before(async () => {
  if (!enabled) return;
  process.env.RESEND_API_KEY = "re_test"; process.env.EMAIL_FROM = "OTPProvider <no-reply@mail.test.local>";
  globalThis.fetch = (async (_u: string, o: any) => {
    const id = `msg-${run}-${sequence++}`;
    if (providerStatus === 200) mail.push({ ...JSON.parse(o.body), headersSent: o.headers, id });
    return { ok: providerStatus === 200, status: providerStatus, json: async () => ({ id }) };
  }) as never;
  pool = new Pool({ connectionString: url, max: 4 });
  const db = { pool, tx: async <T>(fn: (c: PoolClient) => Promise<T>) => { const c = await pool.connect(); try { return await fn(c); } finally { c.release(); } } } as unknown as DbService;
  worker = new CommsWorkerService(db, { appBaseUrl: "https://console.test.local" } as AppConfig);
  svc = new CommsService(db, worker); prefs = new CommsPreferencesService(db, worker);
  await pool.query("DELETE FROM comm_messages");
  await pool.query(`UPDATE comm_settings SET value='{"sendHourFrom":0,"sendHourTo":24,"dailyLimit":1000,"batchSize":50}'`);
  const mk = async (role: string) => (await pool.query("INSERT INTO users(email,role,status,mfa_required) VALUES($1,$2,'active',true) RETURNING id", [`${role}-${run}@comms.test.local`, role])).rows[0].id;
  owner = { userId: await mk("super_admin"), role: "super_admin", email: `super_admin-${run}@comms.test.local`, displayName: "Owner" } as unknown as AuthContext;
  staff = { userId: await mk("admin_staff"), role: "admin_staff", email: "s@x.test" } as unknown as AuthContext;
  for (const t of ["subscribed", "arabic", "silent", "bouncer", "leaver"]) await person(t);
});
after(async () => { globalThis.fetch = realFetch; if (pool) await pool.end(); });

const launch = async (name: string, extra: Record<string, unknown> = {}) => {
  const c = await svc.create(owner, { name, kind: "marketing", category: "product", content, segment, ...extra });
  await svc.act(owner, c.id, { action: "submit" }); await svc.act(owner, c.id, { action: "approve" });
  await svc.act(owner, c.id, { action: "send", confirm: true });
  await worker.tick();
  return c.id as string;
};

test("registration is not consent; opting in needs confirmation from the inbox", { skip }, async () => {
  assert.equal((await prefs.get(people.silent!.ctx)).preference.status, "none");
  for (const t of ["subscribed", "arabic", "bouncer", "leaver"]) await prefs.save(people[t]!.ctx, { categories: ["product"] });
  assert.equal((await prefs.get(people.subscribed!.ctx)).preference.status, "pending");
  await worker.tick();
  assert.ok(mine("subscribed")[0].html.includes(await token("subscribed")), "confirmation email carries the link");
  for (const t of ["subscribed", "arabic", "bouncer", "leaver"]) assert.equal((await prefs.confirm(await token(t))).status, "granted");
  mail.length = 0;
});

test("only staff, and only a Super Admin can approve or send", { skip }, async () => {
  await assert.rejects(svc.list(people.silent!.ctx), ForbiddenException);
  const c = await svc.create(staff, { name: "Draft", content });
  await assert.rejects(svc.act(staff, c.id, { action: "send", confirm: true }), ForbiddenException);
  await svc.act(staff, c.id, { action: "submit" });
  await assert.rejects(svc.act(staff, c.id, { action: "approve" }), ForbiddenException);
  await assert.rejects(svc.act(owner, c.id, { action: "send", confirm: true }), BadRequestException, "not approved yet");
  await svc.act(owner, c.id, { action: "approve" });
  await assert.rejects(svc.act(owner, c.id, { action: "send" }), BadRequestException, "needs confirmation");
  const edited = await svc.update(owner, c.id, { name: "Draft 2", content });
  assert.equal(edited.status, "draft", "editing removes the approval");
  await svc.act(owner, c.id, { action: "cancel" });
});

let first = "";
test("a campaign reaches consenting customers only, once, with unsubscribe headers", { skip }, async () => {
  const audience = await svc.audience(owner, { kind: "marketing", category: "product", segment });
  assert.ok(audience.eligible >= 4 && audience.matching > audience.eligible);
  assert.ok(!JSON.stringify(audience).includes("@"), "no addresses are exposed");
  first = await launch("First");
  await worker.tick(); await worker.tick();
  for (const t of ["subscribed", "arabic", "bouncer", "leaver"]) assert.equal(mine(t).length, 1, t);
  assert.equal(mine("silent").length, 0);
  assert.match(mine("subscribed")[0].headers["List-Unsubscribe"], /\/api\/v1\/public\/email\/unsubscribe\/[0-9a-f]{64}/);
  assert.equal(mine("subscribed")[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.ok(mine("arabic")[0].html.includes('dir="rtl"'));
});

test("webhooks update analytics; bounces and complaints are suppressed; repeats are ignored", { skip }, async () => {
  const ev = async (tag: string, type: string, bounceType?: string) => worker.handleEvent({ id: `${run}-${tag}-${type}`, type, messageId: mine(tag)[0].id, bounceType });
  await ev("subscribed", "email.delivered"); await ev("subscribed", "email.opened"); await ev("subscribed", "email.clicked"); await ev("subscribed", "email.clicked");
  await ev("bouncer", "email.bounced", "Permanent");
  await ev("arabic", "email.delivery_delayed");
  assert.equal(await worker.handleEvent({ id: `${run}-x`, type: "email.delivered", messageId: "not-ours" }), false);
  const { stats } = await svc.report(owner, first);
  assert.deepEqual([stats.accepted >= 4, stats.delivered, stats.opened, stats.clicked, stats.hardBounces, stats.softBounces], [true, 1, 1, 1, 1, 1]);
  assert.ok((await svc.suppressions(owner)).some((s: any) => s.email === people.bouncer!.email));
});

test("one-click unsubscribe works without signing in and takes effect at once", { skip }, async () => {
  const t = await token("leaver");
  assert.match((await prefs.publicState(t)).email, /\*\*\*@/);
  assert.equal((await prefs.unsubscribe(t)).status, "withdrawn");
  assert.equal((await prefs.confirm(t)).status, "withdrawn", "an old link cannot subscribe again");
  assert.equal((await svc.report(owner, first)).stats.unsubscribed, 1);
});

test("frequency limit, then suppression and unsubscribes are respected on the next campaign", { skip }, async () => {
  mail.length = 0;
  const second = await launch("Second");
  assert.equal(mail.length, 0, "recipients emailed in the last 3 days wait");
  await svc.act(owner, second, { action: "cancel" });
  await pool.query("UPDATE comm_messages SET accepted_at=now()-interval '10 days' WHERE accepted_at IS NOT NULL");
  await launch("Third");
  assert.equal(mine("subscribed").length, 1); assert.equal(mine("bouncer").length, 0); assert.equal(mine("leaver").length, 0);
});

test("scheduling and cancellation", { skip }, async () => {
  mail.length = 0;
  const c = await svc.create(owner, { name: "Later", kind: "seasonal", category: "product", content, segment });
  await svc.act(owner, c.id, { action: "submit" }); await svc.act(owner, c.id, { action: "approve" });
  await assert.rejects(svc.act(owner, c.id, { action: "schedule", confirm: true, scheduledAt: "2020-01-01T00:00:00Z" }), BadRequestException);
  await svc.act(owner, c.id, { action: "schedule", confirm: true, scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });
  await worker.tick(); assert.equal(mail.length, 0);
  assert.equal((await svc.act(owner, c.id, { action: "cancel" })).status, "cancelled");
});

test("temporary provider errors are retried later, permanent ones are not", { skip }, async () => {
  mail.length = 0;
  await pool.query("UPDATE comm_messages SET accepted_at=now()-interval '10 days' WHERE accepted_at IS NOT NULL");
  providerStatus = 503; const c = await launch("Retry");
  const waiting = await pool.query("SELECT count(*)::int AS n FROM comm_messages WHERE campaign_id=$1 AND status='queued' AND next_attempt_at>now()", [c]);
  assert.ok(waiting.rows[0].n >= 1);
  providerStatus = 422; await pool.query("UPDATE comm_messages SET next_attempt_at=now() WHERE campaign_id=$1", [c]); await worker.tick();
  const failed = await pool.query("SELECT count(*)::int AS n FROM comm_messages WHERE campaign_id=$1 AND status='failed'", [c]);
  assert.ok(failed.rows[0].n >= 1); providerStatus = 200;
});

test("automations start from the moment they are enabled and follow real events only", { skip }, async () => {
  mail.length = 0;
  await pool.query("SELECT post_ledger_entry($1,'deposit','paid',5000000,$2)", [people.silent!.wallet, `before-${run}`]);
  await new Promise((r) => setTimeout(r, 20));
  await svc.setAutomation(owner, "deposit_received", { enabled: true });
  await worker.tick(); assert.equal(mine("silent").length, 0, "no email about an older deposit");
  await pool.query("SELECT post_ledger_entry($1,'deposit','paid',5000000,$2)", [people.silent!.wallet, `after-${run}`]);
  await worker.tick(); await worker.tick();
  assert.equal(mine("silent").length, 1, "one confirmation, and it does not need marketing consent");
  await svc.setAutomation(owner, "service_suspended", { enabled: true }); await svc.setAutomation(owner, "service_restored", { enabled: true });
  await pool.query("UPDATE organizations SET status='suspended',updated_at=now() WHERE id=$1", [people.silent!.org]); await worker.tick();
  await pool.query("UPDATE organizations SET status='active',updated_at=now() WHERE id=$1", [people.silent!.org]); await worker.tick();
  assert.equal(mine("silent").length, 3);
  for (const key of ["welcome", "account_activated", "api_ready", "first_delivery", "invoice_generated", "low_balance", "send_failures"]) await svc.setAutomation(owner, key, { enabled: true });
  await assert.doesNotReject(worker.runAutomations());
  for (const key of ["deposit_received", "service_suspended", "service_restored", "welcome", "account_activated", "api_ready", "first_delivery", "invoice_generated", "low_balance", "send_failures"]) await svc.setAutomation(owner, key, { enabled: false });
});

test("the daily limit is never exceeded, and the dashboard reports", { skip }, async () => {
  mail.length = 0;
  await pool.query(`UPDATE comm_settings SET value=value||'{"dailyLimit":0}'::jsonb`);
  await pool.query("UPDATE comm_messages SET accepted_at=now()-interval '10 days' WHERE accepted_at IS NOT NULL");
  await launch("Capped"); assert.equal(mail.length, 0);
  const d = await svc.dashboard(owner);
  assert.ok(d.byLocale.length >= 2 && d.health.accepted > 0);
  assert.ok((await svc.calendar(owner)).occasions.length >= 10);
  await pool.query("UPDATE comm_campaigns SET status='cancelled' WHERE status='sending'");
  await pool.query("UPDATE comm_messages SET status='skipped' WHERE status='queued'");
});
