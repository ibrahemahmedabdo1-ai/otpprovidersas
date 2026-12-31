// Real-Postgres lifecycle test for the dual-owner bridge approval ledger. Runs only against a disposable *test database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { WorkforceBridgeService } from "./workforce-bridge.service";

const url = process.env.OTP_TEST_DATABASE_URL ?? "";
const enabled = url !== "" && /test$/.test(new URL(url).pathname.replace(/^\//, ""));
const skip = enabled ? false : "set OTP_TEST_DATABASE_URL to a disposable *test database to run";
let pool: Pool; let svc: WorkforceBridgeService; let owner: AuthContext, noMfa: AuthContext, customer: AuthContext;
const run = randomUUID().slice(0, 8);

before(async () => {
  if (!enabled) return;
  pool = new Pool({ connectionString: url, max: 2 });
  const db = { pool, tx: async <T>(fn: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; }
    catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
  } } as unknown as DbService;
  svc = new WorkforceBridgeService(db);
  const mk = async (role: string, tag: string, mfa: boolean) => (await pool.query(`INSERT INTO users(email,role,status,mfa_required) VALUES ($1,$2,'active',$3) RETURNING id`, [`${tag}-${run}@bridge-test.local`, role, mfa])).rows[0].id as string;
  const o = await mk("super_admin", "owner", true), n = await mk("super_admin", "nomfa", true), c = await mk("customer", "cust", false);
  owner = { userId: o, role: "super_admin", mfaVerified: true, mfaPending: false } as unknown as AuthContext;
  noMfa = { userId: n, role: "super_admin", mfaVerified: false, mfaPending: true } as unknown as AuthContext;
  customer = { userId: c, role: "customer", mfaVerified: false, mfaPending: false } as unknown as AuthContext;
});
after(async () => { if (pool) await pool.end(); });

const workforceActor = "22222222-2222-4222-8222-222222222222";
const events = async (id: string) => (await pool.query("SELECT event FROM workforce_bridge_audit WHERE request_id=$1 ORDER BY id", [id])).rows.map((r) => r.event as string);
const status = async (id: string) => (await pool.query("SELECT status FROM workforce_bridge_requests WHERE id=$1", [id])).rows[0].status as string;

test("only a Super Admin with completed MFA may request, list, decide or revoke", { skip }, async () => {
  for (const who of [noMfa, customer]) {
    await assert.rejects(() => svc.request(who), ForbiddenException);
    await assert.rejects(() => svc.list(who), ForbiddenException);
    await assert.rejects(() => svc.decide(who, randomUUID(), { decision: "approve" }), ForbiddenException);
    await assert.rejects(() => svc.revoke(who, randomUUID()), ForbiddenException);
  }
});

test("a request is created pending, fixed scope, no credential, audited", { skip }, async () => {
  const r = await svc.request(owner);
  assert.deepEqual([r.status, r.scope, r.credentialIssued], ["pending", "aggregate_status_read", false]);
  assert.deepEqual(await events(r.id), ["requested"]);
});

test("OTPProvider owner alone cannot approve; Workforce owner alone is not enough either", { skip }, async () => {
  const a = await svc.request(owner);
  await assert.rejects(() => svc.decide(owner, a.id, { decision: "approve" }), ConflictException);
  assert.equal(await status(a.id), "pending");
  await svc.recordWorkforceDecision(a.id, "approve", "22222222-2222-4222-8222-222222222222");
  assert.equal(await status(a.id), "pending"); // second approval still required
});

test("both approvals -> approved, Workforce actor identity is persisted, still no credential", { skip }, async () => {
  const a = await svc.request(owner);
  await svc.recordWorkforceDecision(a.id, "approve", "22222222-2222-4222-8222-222222222222");
  const d = await svc.decide(owner, a.id, { decision: "approve" });
  assert.deepEqual([d.status, d.credentialIssued, d.nextStep], ["approved", false, "credential_provisioning_not_implemented"]);
  assert.deepEqual(await events(a.id), ["requested", "workforce_approved", "otp_approved"]);
  const identity = await pool.query("SELECT actor_ref FROM workforce_bridge_audit WHERE request_id=$1 AND event='workforce_approved'", [a.id]);
  assert.equal(identity.rows[0]?.actor_ref, workforceActor);
  const platformAudit = await pool.query("SELECT metadata FROM audit_events WHERE action='workforce_bridge.workforce_owner_approve' AND subject_id=$1", [a.id]);
  assert.equal(platformAudit.rowCount, 1);
  assert.equal(platformAudit.rows[0].metadata.actorRef, workforceActor);
  await assert.rejects(() => svc.recordWorkforceDecision(a.id, "reject", "33333333-3333-4333-8333-333333333333"), ConflictException); // replay / flip
  await assert.rejects(() => svc.decide(owner, a.id, { decision: "approve" }), ConflictException);     // no second grant
  assert.equal(await status(a.id), "approved");
});

test("rejection by either party is terminal", { skip }, async () => {
  const a = await svc.request(owner);
  await svc.recordWorkforceDecision(a.id, "reject", "22222222-2222-4222-8222-222222222222");
  await assert.rejects(() => svc.decide(owner, a.id, { decision: "approve" }), ConflictException);
  const b = await svc.request(owner);
  await svc.recordWorkforceDecision(b.id, "approve", "22222222-2222-4222-8222-222222222222");
  assert.equal((await svc.decide(owner, b.id, { decision: "reject" })).status, "rejected");
  await assert.rejects(() => svc.revoke(owner, b.id), ConflictException);
});

test("invalid decision payloads and malformed ids are rejected", { skip }, async () => {
  const a = await svc.request(owner);
  for (const body of [null, {}, { decision: "maybe" }, { decision: ["approve"] }]) await assert.rejects(() => svc.decide(owner, a.id, body), BadRequestException);
  await assert.rejects(() => svc.decide(owner, "not-a-uuid", { decision: "approve" }), NotFoundException);
  await assert.rejects(() => svc.recordWorkforceDecision(randomUUID(), "approve", "44444444-4444-4444-8444-444444444444"), NotFoundException);
});

test("expired requests cannot be approved and are listed as expired", { skip }, async () => {
  const a = await svc.request(owner);
  await pool.query("ALTER TABLE workforce_bridge_requests DISABLE TRIGGER workforce_bridge_requests_guard");
  await pool.query("UPDATE workforce_bridge_requests SET expires_at=now()-interval '1 minute' WHERE id=$1", [a.id]);
  await pool.query("ALTER TABLE workforce_bridge_requests ENABLE TRIGGER workforce_bridge_requests_guard");
  await assert.rejects(() => svc.recordWorkforceDecision(a.id, "approve", "44444444-4444-4444-8444-444444444444"), ConflictException);
  await assert.rejects(() => svc.decide(owner, a.id, { decision: "approve" }), ConflictException);
  const listed = (await svc.list(owner)).requests.find((r: { id: string }) => r.id === a.id);
  assert.equal(listed?.status, "expired");
});

test("immediate revocation of an approved grant; irreversible; audited", { skip }, async () => {
  const a = await svc.request(owner);
  await svc.recordWorkforceDecision(a.id, "approve", "22222222-2222-4222-8222-222222222222"); await svc.decide(owner, a.id, { decision: "approve" });
  assert.equal((await svc.revoke(owner, a.id)).status, "revoked");
  assert.equal(await status(a.id), "revoked");
  await assert.rejects(() => svc.revoke(owner, a.id), ConflictException);
  await assert.rejects(() => svc.decide(owner, a.id, { decision: "approve" }), ConflictException);
  assert.equal((await events(a.id)).at(-1), "revoked");
  const audit = await pool.query("SELECT 1 FROM audit_events WHERE action='workforce_bridge.revoked' AND subject_id=$1", [a.id]);
  assert.equal(audit.rowCount, 1);
});

test("database guards: scope/expiry immutable, revoked cannot be reopened, bridge audit is append-only", { skip }, async () => {
  const a = await svc.request(owner); await svc.revoke(owner, a.id);
  await assert.rejects(() => pool.query("UPDATE workforce_bridge_requests SET scope='aggregate_status_read', expires_at=expires_at+interval '30 days' WHERE id=$1", [a.id]), /immutable/);
  await assert.rejects(() => pool.query("UPDATE workforce_bridge_requests SET status='approved' WHERE id=$1", [a.id]), /terminal_state|check/i);
  await assert.rejects(() => pool.query("UPDATE workforce_bridge_audit SET event='requested' WHERE request_id=$1", [a.id]), /append_only/);
  await assert.rejects(() => pool.query("DELETE FROM workforce_bridge_audit WHERE request_id=$1", [a.id]), /append_only/);
  await assert.rejects(() => pool.query("INSERT INTO workforce_bridge_requests(requested_by,scope) VALUES ($1,'full_db_read')", [owner.userId]), /check/i);
});
