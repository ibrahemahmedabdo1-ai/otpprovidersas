// Parallel sends against a REAL Postgres. Runs only when OTP_TEST_DATABASE_URL points at a disposable *test database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Pool, type PoolClient } from "pg";
import { enforceSendLimits, RECIPIENT_DAY_LIMIT, RECIPIENT_WINDOW_LIMIT } from "./send-limits";

const url = process.env.OTP_TEST_DATABASE_URL ?? "";
const enabled = url !== "" && /test$/.test(new URL(url).pathname.replace(/^\//, ""));
const skip = enabled ? false : "set OTP_TEST_DATABASE_URL to a disposable *test database to run";

let pool: Pool; let project = "", wallet = "";

before(async () => {
  if (!enabled) return;
  pool = new Pool({ connectionString: url, max: 12 });
  const run = randomUUID().slice(0, 8);
  const u = await pool.query("INSERT INTO users(email,role,status) VALUES ($1,'customer','active') RETURNING id", [`lim-${run}@limits-test.local`]);
  const o = await pool.query("INSERT INTO organizations(name,owner_user_id) VALUES ($1,$2) RETURNING id", [`lim-${run}`, u.rows[0].id]);
  wallet = (await pool.query("INSERT INTO wallets(organization_id) VALUES ($1) RETURNING id", [o.rows[0].id])).rows[0].id;
  project = (await pool.query("INSERT INTO projects(organization_id,name) VALUES ($1,'p') RETURNING id", [o.rows[0].id])).rows[0].id;
});
after(async () => { if (pool) await pool.end(); });

async function insert(c: PoolClient, hash: string, age = "0 seconds") {
  await c.query(
    `INSERT INTO otp_requests(project_id,wallet_id,mode,channel,recipient_hash,recipient_encrypted,code_hash,status,max_attempts,expires_at,correlation_id,created_at)
     VALUES ($1,$2,'test','email',$3,'e','c','sent',3,now()+interval '5 minutes','corr',now()-$4::interval)`, [project, wallet, hash, age]);
}

/** Same shape as the service: check limits and insert in one transaction. */
async function send(hash: string, dailyLimit: number | null = null): Promise<string> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await enforceSendLimits(c, { projectId: project, recipientHash: hash, dailyLimit, mode: "test" });
    await insert(c, hash);
    await c.query("COMMIT");
    return "sent";
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    const body = (e as { getResponse?: () => { error: string } }).getResponse?.();
    if (!body) throw e;
    return body.error;
  } finally { c.release(); }
}

test("30 parallel sends to one recipient stop at the window limit", { skip }, async () => {
  const out = await Promise.all(Array.from({ length: 30 }, () => send("same")));
  assert.equal(out.filter((x) => x === "sent").length, RECIPIENT_WINDOW_LIMIT);
  assert.equal(out.filter((x) => x === "recipient_rate_limited").length, 30 - RECIPIENT_WINDOW_LIMIT);
});

test("the 24 hour cap applies even when the 10 minute window is empty", { skip }, async () => {
  const c = await pool.connect();
  try { for (let i = 0; i < RECIPIENT_DAY_LIMIT; i++) await insert(c, "daily", "1 hour"); } finally { c.release(); }
  assert.equal(await send("daily"), "recipient_daily_limit");
});

test("parallel sends to different recipients cannot exceed the project daily limit", { skip }, async () => {
  const before = (await pool.query("SELECT count(*)::int AS n FROM otp_requests WHERE project_id=$1 AND created_at >= date_trunc('day', now())", [project])).rows[0].n;
  const out = await Promise.all(Array.from({ length: 20 }, (_, i) => send(`r${i}`, before + 3)));
  assert.equal(out.filter((x) => x === "sent").length, 3);
});
