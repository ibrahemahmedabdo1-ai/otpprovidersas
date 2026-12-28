import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import type { DbService } from "../db.service";
import { ASSISTANT_EMAIL, autoReply } from "./auto-reply";

const url = process.env.OTP_TEST_DATABASE_URL;
const env = { SUPPORT_AUTO_REPLY_ENABLED: "true" } as NodeJS.ProcessEnv;
const good = async () => ({ draft: "Create a project and use a test API key to start.", language: "en", employee: { name: "Kareem", role: "Support" }, model: "m" });

test("auto reply answers general questions once and hands the rest to staff", { skip: !url }, async () => {
  const pool = new Pool({ connectionString: url });
  const db = { pool, tx: async <T>(fn: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const out = await fn(c); await c.query("COMMIT"); return out; }
    catch (e) { await c.query("ROLLBACK"); throw e; }
    finally { c.release(); }
  } } as unknown as DbService;
  try {
    const user = (await pool.query("INSERT INTO users(email,status,email_verified_at) VALUES ($1,'active',now()) RETURNING id", [`${randomUUID()}@example.com`])).rows[0].id as string;
    const org = (await pool.query("INSERT INTO organizations(name,owner_user_id) VALUES ('auto',$1) RETURNING id", [user])).rows[0].id as string;
    const open = async (subject: string, body: string) => {
      const t = (await pool.query("INSERT INTO tickets(organization_id,created_by,subject) VALUES ($1,$2,$3) RETURNING id", [org, user, subject])).rows[0].id as string;
      const c = (await pool.query("INSERT INTO conversations(ticket_id,organization_id) VALUES ($1,$2) RETURNING id", [t, org])).rows[0].id as string;
      const say = (text: string) => pool.query("INSERT INTO messages(conversation_id,author_id,body) VALUES ($1,$2,$3)", [c, user, text]);
      await say(body);
      return { t, say };
    };
    const bodies = async (t: string) => (await pool.query("SELECT m.body FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.ticket_id=$1 ORDER BY m.created_at", [t])).rows.map((r) => r.body as string);

    const general = await open("API question", "How do I integrate the API?");
    assert.equal(await autoReply(db, general.t, org, {} as NodeJS.ProcessEnv, good), "skipped");
    const both = await Promise.all([autoReply(db, general.t, org, env, good), autoReply(db, general.t, org, env, good)]);
    assert.deepEqual(both.sort(), ["answered", "skipped"]);
    assert.match((await bodies(general.t))[1]!, /test API key[\s\S]*AI assistant/);
    assert.equal(await autoReply(db, general.t, randomUUID(), env, good), "skipped");

    await general.say("I want a human please");
    assert.equal(await autoReply(db, general.t, org, env, good), "handed_off");
    await general.say("How do I integrate the API?");
    assert.equal(await autoReply(db, general.t, org, env, good), "skipped");

    const money = await open("Refund", "How do I get my money back?");
    let asked = false;
    assert.equal(await autoReply(db, money.t, org, env, async () => { asked = true; return good(); }), "handed_off");
    assert.equal(asked, false);

    const unsafe = await open("API", "How do I integrate the API?");
    assert.equal(await autoReply(db, unsafe.t, org, env, async () => ({ ...(await good()), draft: "It costs $5." })), "handed_off");

    const bot = await pool.query("SELECT status, password_hash FROM users WHERE email=$1", [ASSISTANT_EMAIL]);
    assert.deepEqual(bot.rows, [{ status: "suspended", password_hash: null }]);
    assert.equal((await pool.query("SELECT status FROM tickets WHERE id=$1", [general.t])).rows[0].status, "open");
  } finally { await pool.end(); }
});
