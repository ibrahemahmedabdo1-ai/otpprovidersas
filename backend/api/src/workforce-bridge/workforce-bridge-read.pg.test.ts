// Real-Postgres test of aggregate-only k>=3 views: grant gating, least privilege, no sensitive columns, write denial.
// NOTE: these files share one database and the grant-gating tests need exclusive control of active requests: run with --test-concurrency=1.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Pool, type PoolClient } from "pg";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { WorkforceBridgeService } from "./workforce-bridge.service";

const url = process.env.OTP_TEST_DATABASE_URL ?? "";
const enabled = url !== "" && /test$/.test(new URL(url).pathname.replace(/^\//, ""));
const skip = enabled ? false : "set OTP_TEST_DATABASE_URL to a disposable *test database to run";
let pool: Pool; let svc: WorkforceBridgeService; let owner: AuthContext;
const run = randomUUID().slice(0, 8);
const V = ["otp_delivery_daily", "provider_health_latest", "ticket_status_summary"];

/** Run a query as the restricted role (superuser SET ROLE), always rolled back. */
async function asReader<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("BEGIN"); await c.query("SET LOCAL ROLE workforce_bridge_reader"); return await fn(c); }
  finally { await c.query("ROLLBACK").catch(() => undefined); c.release(); }
}
const counts = () => asReader(async (c) => { const o: Record<string, number> = {}; for (const v of V) o[v] = (await c.query(`SELECT * FROM workforce_bridge_read.${v}`)).rowCount ?? 0; return o as { otp_delivery_daily: number; provider_health_latest: number; ticket_status_summary: number }; });
async function approvedGrant(): Promise<string> {
  const a = await svc.request(owner); await svc.recordWorkforceDecision(a.id, "approve", randomUUID()); await svc.decide(owner, a.id, { decision: "approve" }); return a.id;
}

before(async () => {
  if (!enabled) return;
  pool = new Pool({ connectionString: url, max: 2 });
  const db = { pool, tx: async <T>(fn: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; }
    catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
  } } as unknown as DbService;
  svc = new WorkforceBridgeService(db);
  // isolate from other test files: no other request may be active during this file
  await pool.query("ALTER TABLE workforce_bridge_requests DISABLE TRIGGER workforce_bridge_requests_guard");
  await pool.query("UPDATE workforce_bridge_requests SET status='revoked', revoked_at=now(), revoked_by=(SELECT id FROM users LIMIT 1) WHERE status IN ('pending','approved')");
  await pool.query("ALTER TABLE workforce_bridge_requests ENABLE TRIGGER workforce_bridge_requests_guard");
  const u = (await pool.query("INSERT INTO users(email,role,status,mfa_required) VALUES ($1,'super_admin','active',true) RETURNING id", [`own-${run}@bridge-read.local`])).rows[0].id as string;
  owner = { userId: u, role: "super_admin", mfaVerified: true, mfaPending: false } as unknown as AuthContext;
  const org = (await pool.query("INSERT INTO organizations(name,owner_user_id) VALUES ($1,$2) RETURNING id", [`Org-${run}`, u])).rows[0].id;
  const proj = (await pool.query("INSERT INTO projects(organization_id,name) VALUES ($1,'P') RETURNING id", [org])).rows[0].id;
  const wal = (await pool.query("INSERT INTO wallets(organization_id) VALUES ($1) RETURNING id", [org])).rows[0].id;
  const prov = (await pool.query("INSERT INTO providers(key,channel,kind,enabled,maintenance,priority,weight,cost_micro_usd,config) VALUES ($1,'email','RESEND',true,false,1,1,0,'{\"api_key\":\"SECRET-CONFIG\"}') RETURNING id", [`prov-${run}`])).rows[0].id;
  await pool.query("INSERT INTO provider_health(provider_id,status,success_rate,p95_latency_ms,circuit_state) VALUES ($1,'healthy',0.99,420,'closed')", [prov]);
  const req = (await pool.query("INSERT INTO otp_requests(project_id,wallet_id,mode,channel,recipient_hash,recipient_encrypted,code_hash,correlation_id,max_attempts,expires_at) VALUES ($1,$2,'test','email','HASH-SECRET','ENC-SECRET','CODE-HASH-SECRET',$3,5,now()+interval '1 hour') RETURNING id", [proj, wal, `c-${run}`])).rows[0].id;
  await pool.query("INSERT INTO otp_deliveries(otp_request_id,provider_id,attempt_no,status) VALUES ($1,$2,1,'delivered'),($1,$2,2,'delivered'),($1,$2,3,'delivered'),($1,$2,4,'failed'),($1,$2,5,'failed')", [req, prov]);
  await pool.query("INSERT INTO tickets(organization_id,created_by,subject,status,priority,sla_due_at) VALUES ($1,$2,'CUSTOMER-PRIVATE-SUBJECT','open','high',now()-interval '1 hour'),($1,$2,'CUSTOMER-PRIVATE-SUBJECT-2','open','high',now()-interval '1 hour'),($1,$2,'CUSTOMER-PRIVATE-SUBJECT-3','open','high',now()-interval '1 hour')", [org, u]);
});
after(async () => { if (pool) await pool.end(); });

test("no approved grant -> every view returns zero rows", { skip }, async () => {
  assert.deepEqual(await counts(), { otp_delivery_daily: 0, provider_health_latest: 0, ticket_status_summary: 0 });
});

test("one-sided approval still returns nothing", { skip }, async () => {
  const a = await svc.request(owner); await svc.recordWorkforceDecision(a.id, "approve", randomUUID());
  assert.equal((await counts()).otp_delivery_daily, 0);
  await svc.revoke(owner, a.id);
});

test("after both approvals the reader sees aggregates only", { skip }, async () => {
  const id = await approvedGrant(); (globalThis as { __g?: string }).__g = id;
  const rows = await asReader(async (c) => (await c.query("SELECT * FROM workforce_bridge_read.otp_delivery_daily WHERE deliveries > 0")).rows);
  assert.ok(rows.some((r) => r.status === "delivered" && r.deliveries >= 3));
  assert.ok(!rows.some((r) => r.status === "failed" && r.deliveries < 3), "small OTP bucket must be suppressed");
  const provider = await asReader(async (c) => (await c.query("SELECT * FROM workforce_bridge_read.provider_health_latest")).rows);
  assert.equal(provider.length, 1); assert.ok(provider[0].total_providers >= 1); assert.ok(provider[0].healthy >= 1); assert.equal(provider[0].total_providers, provider[0].healthy + provider[0].unhealthy + provider[0].maintenance);
  const all = await asReader(async (c) => JSON.stringify([...(await c.query("SELECT * FROM workforce_bridge_read.otp_delivery_daily")).rows, ...(await c.query("SELECT * FROM workforce_bridge_read.provider_health_latest")).rows, ...(await c.query("SELECT * FROM workforce_bridge_read.ticket_status_summary")).rows]));
  for (const leak of ["SECRET", "PRIVATE-SUBJECT", "@bridge-read.local", "api_key"]) assert.ok(!all.includes(leak), `leaked ${leak}`);
  const t = await asReader(async (c) => (await c.query("SELECT * FROM workforce_bridge_read.ticket_status_summary")).rows);
  assert.deepEqual(t, [{ status: "open", priority: "high", tickets: 3 }]);
});

test("view columns contain no identifiers, contacts, secrets or money", { skip }, async () => {
  const cols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='workforce_bridge_read' AND table_name = ANY($1)", [V])).rows.map((r) => r.column_name as string);
  assert.ok(cols.length > 0);
  for (const c of cols) assert.ok(!/(^id$|_id$|email|recipient|code|hash|secret|key$|token|password|name$|subject|amount|balance|cost|price|config|ip$|enabled|success_rate|latency|circuit|checked_at|past_sla)/.test(c), `forbidden column ${c}`);
  assert.deepEqual((await pool.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='workforce_bridge_read' AND table_name = ANY($1) ORDER BY table_name,ordinal_position", [V])).rows, [
    {table_name:"otp_delivery_daily",column_name:"day"},{table_name:"otp_delivery_daily",column_name:"channel"},{table_name:"otp_delivery_daily",column_name:"status"},{table_name:"otp_delivery_daily",column_name:"deliveries"},
    {table_name:"provider_health_latest",column_name:"total_providers"},{table_name:"provider_health_latest",column_name:"healthy"},{table_name:"provider_health_latest",column_name:"unhealthy"},{table_name:"provider_health_latest",column_name:"maintenance"},
    {table_name:"ticket_status_summary",column_name:"status"},{table_name:"ticket_status_summary",column_name:"priority"},{table_name:"ticket_status_summary",column_name:"tickets"}
  ]);
});

test("least privilege: reader cannot touch any base table or the internal helper", { skip }, async () => {
  for (const t of ["otp_requests", "otp_deliveries", "users", "wallets", "providers", "provider_health", "tickets", "audit_events", "workforce_bridge_requests", "api_keys"]) {
    await asReader(async (c) => { await assert.rejects(() => c.query(`SELECT * FROM public.${t} LIMIT 1`), /permission denied|does not exist/i, t); });
  }
  await asReader(async (c) => { await assert.rejects(() => c.query("SELECT * FROM workforce_bridge_read.grant_state"), /permission denied/i); });
});

test("write attempts (views, tables, DDL, functions) are denied", { skip }, async () => {
  await asReader(async (c) => {
    for (const sql of ["INSERT INTO workforce_bridge_read.otp_delivery_daily(day,channel,status,deliveries) VALUES (now()::date,'email','x',1)",
      "UPDATE workforce_bridge_read.ticket_status_summary SET tickets=0", "DELETE FROM workforce_bridge_read.provider_health_latest",
      "UPDATE public.wallets SET id=id", "INSERT INTO public.ledger_entries DEFAULT VALUES", "UPDATE public.otp_deliveries SET status='delivered'",
      "CREATE TABLE public.zz(a int)", "CREATE VIEW workforce_bridge_read.zz AS SELECT 1", "ALTER ROLE workforce_bridge_reader LOGIN"]) {
      await assert.rejects(() => c.query(sql), /permission denied|must be owner|does not exist|cannot insert|cannot update|cannot delete/i, sql);
      await c.query("ROLLBACK"); await c.query("BEGIN"); await c.query("SET LOCAL ROLE workforce_bridge_reader");
    }
  });
});

test("the role cannot log in and holds no ownership or elevated attribute", { skip }, async () => {
  const r = (await pool.query("SELECT rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname='workforce_bridge_reader'")).rows[0];
  assert.deepEqual(r, { rolcanlogin: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false, rolbypassrls: false });
  const privs = (await pool.query("SELECT table_schema,table_name,privilege_type FROM information_schema.role_table_grants WHERE grantee='workforce_bridge_reader'")).rows;
  assert.ok(privs.length > 0 && privs.every((p) => p.table_schema === "workforce_bridge_read" && p.privilege_type === "SELECT" && V.includes(p.table_name)), JSON.stringify(privs));
});

test("immediate revocation closes the data path with no credential rotation", { skip }, async () => {
  const id = (globalThis as { __g?: string }).__g as string;
  assert.ok((await counts()).otp_delivery_daily > 0);
  await svc.revoke(owner, id);
  assert.deepEqual(await counts(), { otp_delivery_daily: 0, provider_health_latest: 0, ticket_status_summary: 0 });
});

test("an expired approved grant returns nothing", { skip }, async () => {
  const a = await approvedGrant();
  await pool.query("ALTER TABLE workforce_bridge_requests DISABLE TRIGGER workforce_bridge_requests_guard");
  await pool.query("UPDATE workforce_bridge_requests SET expires_at=now()+interval '1500 milliseconds' WHERE id=$1", [a]);
  await pool.query("ALTER TABLE workforce_bridge_requests ENABLE TRIGGER workforce_bridge_requests_guard");
  assert.ok((await counts()).otp_delivery_daily > 0);
  await new Promise((r) => setTimeout(r, 1800));
  assert.equal((await counts()).otp_delivery_daily, 0);
});

test("a grant cannot be forged by direct INSERT or by flipping decisions without evidence", { skip }, async () => {
  await assert.rejects(() => pool.query("INSERT INTO workforce_bridge_requests(requested_by,scope,otp_owner_status,workforce_owner_status,status) VALUES ($1,'aggregate_status_read','approved','approved','approved')", [owner.userId]), /must_start_pending/);
  const p = await svc.request(owner);
  await assert.rejects(() => pool.query("UPDATE workforce_bridge_requests SET status='approved', otp_owner_status='approved', workforce_owner_status='approved' WHERE id=$1", [p.id]), /check/i); // no decider / evidence recorded
  await assert.rejects(() => pool.query("UPDATE workforce_bridge_requests SET status='revoked' WHERE id=$1", [p.id]), /check/i);          // revocation must name an actor
  assert.equal((await counts()).otp_delivery_daily, 0);
  await svc.revoke(owner, p.id);
});

test("security properties: no SECURITY DEFINER, pinned search_path, security_barrier views, no RLS on referenced tables, nothing for PUBLIC", { skip }, async () => {
  const fn = (await pool.query("SELECT proname,prosecdef,proconfig FROM pg_proc WHERE proname LIKE 'workforce_bridge%'")).rows;
  assert.ok(fn.length >= 3);
  for (const f of fn) { assert.equal(f.prosecdef, false, f.proname); assert.ok((f.proconfig ?? []).some((c: string) => c.startsWith("search_path=")), `${f.proname} search_path`); }
  const vs = (await pool.query("SELECT c.relname,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='workforce_bridge_read' AND c.relkind='v'")).rows;
  assert.equal(vs.length, 4);
  for (const v of vs) assert.ok((v.reloptions ?? []).includes("security_barrier=true"), v.relname);
  const rls = (await pool.query("SELECT relname FROM pg_class WHERE relname = ANY($1) AND relkind='r' AND (relrowsecurity OR relforcerowsecurity)", [["otp_deliveries","otp_requests","providers","provider_health","tickets","workforce_bridge_requests"]])).rows;
  assert.deepEqual(rls, [], "RLS on a referenced table would be bypassed by owner-run views; review before enabling");
  const pub = (await pool.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a WHERE n.nspname='workforce_bridge_read' AND a.grantee=0")).rowCount;
  assert.equal(pub, 0);
  const schemaPub = (await pool.query("SELECT 1 FROM pg_namespace, aclexplode(nspacl) a WHERE nspname='workforce_bridge_read' AND a.grantee=0")).rowCount;
  assert.equal(schemaPub, 0);
});

test("a genuine limited LOGIN identity (not SET ROLE): no base tables, no writes, no role escape; errors and view text do not leak data", { skip }, async () => {
  const name = `wbr_login_${run}`;
  await pool.query(`CREATE ROLE ${name} LOGIN PASSWORD 'test-only-pw' INHERIT IN ROLE workforce_bridge_reader`);
  const u = new URL(url); u.username = name; u.password = "test-only-pw";
  const lp = new Pool({ connectionString: u.toString(), max: 1 });
  try {
    await approvedGrant();
    const me = (await lp.query("SELECT current_user, (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS su")).rows[0];
    assert.deepEqual([me.current_user, me.su], [name, false]);
    const n = (await lp.query("SELECT count(*)::int AS n FROM workforce_bridge_read.ticket_status_summary")).rows[0].n; assert.ok(n >= 1);
    const daily = (await lp.query("SELECT day,channel,status,deliveries FROM workforce_bridge_read.otp_delivery_daily")).rows;
    assert.ok(daily.some((r) => r.status === "delivered" && r.deliveries >= 3));
    assert.ok(!daily.some((r) => r.status === "failed" && r.deliveries < 3), "LOGIN must not see small OTP buckets");
    const fleet = (await lp.query("SELECT total_providers,healthy,unhealthy,maintenance FROM workforce_bridge_read.provider_health_latest")).rows;
    assert.equal(fleet.length, 1); assert.equal(fleet[0].total_providers, fleet[0].healthy + fleet[0].unhealthy + fleet[0].maintenance);
    for (const sql of ["SELECT 1 FROM public.tickets LIMIT 1", "SELECT 1 FROM public.users LIMIT 1", "UPDATE workforce_bridge_read.ticket_status_summary SET tickets=0", "SET ROLE postgres", "CREATE TABLE public.zz(a int)", "SELECT pg_read_file('/etc/passwd')"])
      await assert.rejects(() => lp.query(sql), /permission denied|cannot update view/i, sql);
    const err = await lp.query("SELECT * FROM public.tickets").catch((e: Error) => e.message);
    assert.ok(!/CUSTOMER-PRIVATE|SECRET/.test(String(err)));
    // caller-supplied predicates that error on a value must not run below the grant gate when no grant exists
    const id = (await pool.query("SELECT id FROM workforce_bridge_requests WHERE status='approved' LIMIT 1")).rows[0].id;
    await svc.revoke(owner, id);
    for (const sql of ["SELECT * FROM workforce_bridge_read.ticket_status_summary", "SELECT * FROM workforce_bridge_read.otp_delivery_daily", "SELECT * FROM workforce_bridge_read.provider_health_latest"]) { const r = await lp.query(sql); assert.equal(r.rowCount, 0, `revocation must close every view: ${sql}`); }
    for (const sql of ["SELECT * FROM workforce_bridge_read.ticket_status_summary WHERE status::int > 0", "SELECT * FROM workforce_bridge_read.otp_delivery_daily WHERE status::int > 0", "SELECT * FROM workforce_bridge_read.provider_health_latest WHERE total_providers::text = 'x'"]) {
      const r = await lp.query(sql); assert.equal(r.rowCount, 0, sql);
    }
    const pgStats = (await lp.query("SELECT 1 FROM pg_stats WHERE tablename IN ('tickets','otp_requests')")).rowCount; assert.equal(pgStats, 0);
  } finally { await lp.end(); await pool.query(`DROP ROLE IF EXISTS ${name}`); }
});
