// Branding against a REAL Postgres with all migrations applied. Runs only on a disposable database whose name ends with "test".
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { approvedBrandingForProject } from "./branding-lookup";
import { BrandingService } from "./branding.service";

const url = process.env.OTP_TEST_DATABASE_URL ?? "";
const enabled = url !== "" && /test$/.test(new URL(url).pathname.replace(/^\//, ""));
const skip = enabled ? false : "set OTP_TEST_DATABASE_URL to a disposable *test database to run";

let pool: Pool; let svc: BrandingService;
const run = randomUUID().slice(0, 8);
const nameA = `ABC Store ${run.replace(/\d/g, "x")}`, nameB = `Nile Kitchen ${run.replace(/\d/g, "y")}`;
let admin: AuthContext, a: AuthContext, b: AuthContext; let projA = "", projB = "";

async function customer(tag: string): Promise<{ ctx: AuthContext; project: string }> {
  const u = await pool.query("INSERT INTO users(email,role,status,mfa_required) VALUES ($1,'customer','active',false) RETURNING id", [`${tag}-${run}@brand.test.local`]);
  const o = await pool.query("INSERT INTO organizations(name,owner_user_id) VALUES ($1,$2) RETURNING id", [`${tag}-${run}`, u.rows[0].id]);
  const p = await pool.query("INSERT INTO projects(organization_id,name) VALUES ($1,'P') RETURNING id", [o.rows[0].id]);
  return { ctx: { userId: u.rows[0].id, role: "customer", organizationId: o.rows[0].id } as unknown as AuthContext, project: p.rows[0].id };
}

before(async () => {
  if (!enabled) return;
  pool = new Pool({ connectionString: url, max: 3 });
  const db = { pool, tx: async <T>(fn: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; }
    catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
  } } as unknown as DbService;
  svc = new BrandingService(db);
  const ad = await pool.query("INSERT INTO users(email,role,status,mfa_required) VALUES ($1,'super_admin','active',true) RETURNING id", [`admin-${run}@brand.test.local`]);
  admin = { userId: ad.rows[0].id, role: "super_admin" } as unknown as AuthContext;
  ({ ctx: a, project: projA } = await customer("a")); ({ ctx: b, project: projB } = await customer("b"));
});
after(async () => { if (pool) await pool.end(); });

const money = async () => (await pool.query("SELECT (SELECT count(*) FROM ledger_entries)::int AS tx,(SELECT count(*) FROM otp_requests)::int AS req")).rows[0];

test("two customers keep independent names and cannot read or overwrite each other", { skip }, async () => {
  const ledger = await money();
  await svc.save(a, { companyName: nameA, supportEmail: "help@abc.example" });
  // An organization id smuggled into the body is ignored: this only ever writes B's own row.
  await svc.save(b, { companyName: nameB, organizationId: a.organizationId, organization_id: a.organizationId, customer_id: a.organizationId });
  assert.equal((await approvedBrandingForProject(pool, projA))!.companyName, nameA);
  assert.equal((await approvedBrandingForProject(pool, projB))!.companyName, nameB);
  assert.equal((await svc.get(b)).branding.companyName, nameB);
  assert.deepEqual(await money(), ledger, "branding must not touch the ledger or OTP requests");
});

test("missing branding resolves to nothing (fallback)", { skip }, async () => {
  assert.equal(await approvedBrandingForProject(pool, randomUUID()), null);
});

test("staff cannot use the customer endpoints and customers cannot use admin ones", { skip }, async () => {
  await assert.rejects(svc.save(admin, { companyName: "Zed Co" }), ForbiddenException);
  await assert.rejects(svc.adminList(a), ForbiddenException);
  await assert.rejects(svc.review(a, b.organizationId!, { decision: "suspend" }), ForbiddenException);
  await assert.rejects(svc.history(a, b.organizationId!), ForbiddenException);
});

test("invalid values are rejected", { skip }, async () => {
  await assert.rejects(svc.save(a, { companyName: "<script>" }), BadRequestException);
  await assert.rejects(svc.save(a, { companyName: "Fine Co", websiteUrl: "javascript:alert(1)" }), BadRequestException);
});

test("suspicious names wait for review; suspend and restore work and are recorded", { skip }, async () => {
  const held = await svc.save(a, { companyName: "PayPal Security" });
  assert.equal(held.branding.verificationStatus, "pending_review");
  assert.equal((await approvedBrandingForProject(pool, projA))!.companyName, nameA, "the last approved name stays in use");
  const copy = await svc.save(b, { companyName: nameA.toUpperCase() });
  assert.equal(copy.branding.verificationStatus, "pending_review");
  assert.ok(copy.branding.reviewReasons.includes("used_by_another_customer"));

  await svc.review(admin, a.organizationId!, { decision: "suspend", note: "impersonation" });
  assert.equal(await approvedBrandingForProject(pool, projA), null);
  const edit = await svc.save(a, { companyName: nameA });
  assert.equal(edit.branding.verificationStatus, "suspended", "a customer edit cannot lift a suspension");
  assert.equal(await approvedBrandingForProject(pool, projA), null);
  await svc.review(admin, a.organizationId!, { decision: "restore" });
  assert.equal((await approvedBrandingForProject(pool, projA))!.companyName, nameA);
  const actions = (await svc.history(admin, a.organizationId!)).map((h) => h.action);
  for (const x of ["branding.saved", "branding.suspended", "branding.restored"]) assert.ok(actions.includes(x), x);
});
