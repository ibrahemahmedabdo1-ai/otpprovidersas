// Integration test of the OTP template lifecycle against a REAL Postgres with all migrations applied.
// Runs only when OTP_TEST_DATABASE_URL points at a disposable database whose name ends with "test"
// (CI provides one). It never runs against production.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { OtpTemplatesService } from "./otp-templates.service";

const url = process.env.OTP_TEST_DATABASE_URL ?? "";
const enabled = url !== "" && /test$/.test(new URL(url).pathname.replace(/^\//, ""));
const skip = enabled ? false : "set OTP_TEST_DATABASE_URL to a disposable *test database to run";

let pool: Pool; let svc: OtpTemplatesService;
const run = randomUUID().slice(0, 8);
let admin: AuthContext, cust1: AuthContext, cust2: AuthContext; let proj1 = "", proj2 = "";

async function makeUser(role: string, tag: string): Promise<string> {
  const mfa = role === "customer" ? "false" : "true";
  const r = await pool.query(`INSERT INTO users(email,role,status,mfa_required) VALUES ($1,$2,'active',${mfa}) RETURNING id`, [`${tag}-${run}@tpl-test.local`, role]);
  return r.rows[0].id as string;
}
async function makeOrg(owner: string, name: string): Promise<{ org: string; project: string }> {
  const o = await pool.query("INSERT INTO organizations(name,owner_user_id) VALUES ($1,$2) RETURNING id", [`${name}-${run}`, owner]);
  const p = await pool.query("INSERT INTO projects(organization_id,name) VALUES ($1,$2) RETURNING id", [o.rows[0].id, `Proj ${name}`]);
  return { org: o.rows[0].id, project: p.rows[0].id };
}

before(async () => {
  if (!enabled) return;
  pool = new Pool({ connectionString: url, max: 2 });
  const db = { pool, tx: async <T>(fn: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; }
    catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
  } } as unknown as DbService;
  svc = new OtpTemplatesService(db);
  const adminId = await makeUser("super_admin", "admin");
  const u1 = await makeUser("customer", "c1"); const u2 = await makeUser("customer", "c2");
  const o1 = await makeOrg(u1, "Org1"), o2 = await makeOrg(u2, "Org2");
  proj1 = o1.project; proj2 = o2.project;
  admin = { userId: adminId, role: "super_admin" } as unknown as AuthContext;
  cust1 = { userId: u1, role: "customer", organizationId: o1.org } as unknown as AuthContext;
  cust2 = { userId: u2, role: "customer", organizationId: o2.org } as unknown as AuthContext;
});
after(async () => { if (pool) await pool.end(); });

const body = (over: Record<string, unknown> = {}) => ({ projectId: proj1, channel: "email", locale: "en", name: "Login code", subject: "Your code", body: "Your {app_name} code is {code}. Valid {expiry_minutes} min.", ...over });
const ids = {} as { v1: string; v2: string; ar: string };

test("admin queue loads on the real schema (empty for this run, no SQL error)", { skip }, async () => {
  const rows = await svc.adminList(admin, "pending");
  assert.ok(Array.isArray(rows));
  assert.ok(!rows.some((r: { createdBy: string }) => r.createdBy.endsWith(`-${run}@tpl-test.local`)));
});

test("customer creates a template: pending v1, audited", { skip }, async () => {
  const r = await svc.customerCreate(cust1, body());
  assert.equal(r.status, "pending"); assert.equal(r.version, 1); ids.v1 = r.id;
  const a = await pool.query("SELECT 1 FROM audit_events WHERE action='otp_template.submitted' AND subject_id=$1", [r.id]);
  assert.equal(a.rowCount, 1);
});

test("editing = submitting the same template again creates v2 (v1 untouched)", { skip }, async () => {
  const r = await svc.customerCreate(cust1, body({ body: "Code {code} for {app_name}" }));
  assert.equal(r.version, 2); ids.v2 = r.id;
  const v1 = await pool.query("SELECT body,status FROM otp_message_templates WHERE id=$1", [ids.v1]);
  assert.match(v1.rows[0].body, /Valid \{expiry_minutes\}/); assert.equal(v1.rows[0].status, "pending");
});

test("invalid templates are rejected: no {code}, unknown placeholder, bad channel, control chars", { skip }, async () => {
  await assert.rejects(() => svc.customerCreate(cust1, body({ body: "no placeholder here" })), BadRequestException);
  await assert.rejects(() => svc.customerCreate(cust1, body({ body: "Code {code} {password}" })), BadRequestException);
  await assert.rejects(() => svc.customerCreate(cust1, body({ channel: "sms" })), BadRequestException);
  await assert.rejects(() => svc.customerCreate(cust1, body({ body: "Code {code}\u0007" })), BadRequestException);
});

test("a customer cannot create in another organization's project", { skip }, async () => {
  await assert.rejects(() => svc.customerCreate(cust2, body()), NotFoundException);
});

test("admin sees both pending versions with organization, project and creator", { skip }, async () => {
  const rows = await svc.adminList(admin, "pending") as Array<Record<string, string>>;
  const mine = rows.filter((r) => r.id === ids.v1 || r.id === ids.v2);
  assert.equal(mine.length, 2);
  assert.ok(mine.every((r) => String(r.organization).endsWith(run) && r.projectName === "Proj Org1" && String(r.createdBy).startsWith("c1-")));
});

test("permissions: customers cannot use admin endpoints, staff cannot use customer endpoints", { skip }, async () => {
  await assert.rejects(() => svc.adminList(cust1, "pending"), ForbiddenException);
  await assert.rejects(() => svc.review(cust1, ids.v1, { decision: "approve" }), ForbiddenException);
  await assert.rejects(() => svc.customerCreate(admin, body()), ForbiddenException);
});

test("approving v1 then v2 keeps exactly one default; re-review is refused", { skip }, async () => {
  const a1 = await svc.review(admin, ids.v1, { decision: "approve", note: "ok" });
  assert.deepEqual([a1.status, a1.isDefault], ["approved", true]);
  const a2 = await svc.review(admin, ids.v2, { decision: "approve" });
  assert.equal(a2.isDefault, true);
  const defaults = await pool.query("SELECT id FROM otp_message_templates WHERE project_id=$1 AND channel='email' AND locale='en' AND is_default=true AND status='approved'", [proj1]);
  assert.deepEqual(defaults.rows.map((r) => r.id), [ids.v2]);
  await assert.rejects(() => svc.review(admin, ids.v1, { decision: "reject" }), BadRequestException);
});

test("live selection returns only the approved default; pending/rejected are never used", { skip }, async () => {
  const pending = await svc.customerCreate(cust1, body({ locale: "ar", name: "كود الدخول", subject: "رمزك", body: "رمزك {code}" })); ids.ar = pending.id;
  assert.equal(await svc.approved(proj1, "email", "ar"), null);
  const got = await svc.approved(proj1, "email", "en");
  assert.equal(got?.body, "Code {code} for {app_name}");
  await svc.review(admin, ids.ar, { decision: "reject", note: "policy" });
  assert.equal(await svc.approved(proj1, "email", "ar"), null);
});

test("customer lists only its own project's templates; others get 404", { skip }, async () => {
  const mine = await svc.customerList(cust1, proj1);
  assert.ok(mine.length >= 3);
  await assert.rejects(() => svc.customerList(cust2, proj1), NotFoundException);
  assert.deepEqual(await svc.customerList(cust2, proj2), []);
});

test("delete: default is protected, other org cannot delete, owner and admin can; audited", { skip }, async () => {
  await assert.rejects(() => svc.remove(cust1, ids.v2), BadRequestException);       // live default
  await assert.rejects(() => svc.remove(cust2, ids.v1), NotFoundException);          // someone else's
  assert.deepEqual(await svc.remove(cust1, ids.v1), { id: ids.v1, deleted: true });  // superseded version, owner
  assert.deepEqual(await svc.remove(admin, ids.ar), { id: ids.ar, deleted: true });  // rejected one, staff
  const gone = await pool.query("SELECT 1 FROM otp_message_templates WHERE id = ANY($1::uuid[])", [[ids.v1, ids.ar]]);
  assert.equal(gone.rowCount, 0);
  const still = await pool.query("SELECT 1 FROM otp_message_templates WHERE id=$1", [ids.v2]);
  assert.equal(still.rowCount, 1);
  const audits = await pool.query("SELECT 1 FROM audit_events WHERE action='otp_template.deleted' AND subject_id = ANY($1::text[])", [[ids.v1, ids.ar]]);
  assert.equal(audits.rowCount, 2);
});

test("setDefault only works for approved templates of the caller's own organization", { skip }, async () => {
  const p = await svc.customerCreate(cust1, body({ name: "Second", locale: "de" }));
  await assert.rejects(() => svc.setDefault(cust1, p.id), NotFoundException);       // not approved yet
  await svc.review(admin, p.id, { decision: "approve" });
  await assert.rejects(() => svc.setDefault(cust2, p.id), NotFoundException);       // other org
  assert.deepEqual(await svc.setDefault(cust1, p.id), { id: p.id, isDefault: true });
});
