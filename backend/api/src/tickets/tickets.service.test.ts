import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { TicketsService } from "./tickets.service";

const ticketId = "11111111-1111-4111-8111-111111111111";
const support = { userId: "22222222-2222-4222-8222-222222222222", role: "support_staff" } as unknown as AuthContext;

test("support ticket queue is limited to unassigned or self-assigned tickets", async () => {
  let query = "";
  let params: unknown[] = [];
  const db = { pool: { query: async (sql: string, values: unknown[]) => { query = sql; params = values; return { rows: [] }; } } } as unknown as DbService;
  await new TicketsService(db).staffList(support, null);
  assert.match(query, /t\.assignee_id IS NULL OR t\.assignee_id = \$3::uuid/);
  assert.deepEqual(params, [null, true, support.userId]);
});

test("support cannot open a ticket assigned to another staff member", async () => {
  let query = "";
  const db = { pool: { query: async (sql: string) => { query = sql; return { rows: [] }; } } } as unknown as DbService;
  await assert.rejects(
    () => new TicketsService(db).staffGet(support, ticketId),
    (error: { getStatus?: () => number }) => error.getStatus?.() === 404,
  );
  assert.match(query, /t\.assignee_id IS NULL OR t\.assignee_id = \$3::uuid/);
});

test("support cannot post to a ticket assigned to another staff member", async () => {
  const calls: string[] = [];
  const db = {
    tx: async (work: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) =>
      work({ query: async (sql: string) => { calls.push(sql); return { rows: [] }; } }),
  } as unknown as DbService;
  await assert.rejects(
    () => new TicketsService(db).staffPost(support, ticketId, false, { body: "Hello" }, undefined),
    (error: { getStatus?: () => number }) => error.getStatus?.() === 404,
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? "", /assignee_id IS NULL OR assignee_id = \$3::uuid/);
});


test("Inbound webhook refuses to reuse the transactional send-only Resend key", async () => {
  const originalInboxKey = process.env.RESEND_INBOX_API_KEY;
  const originalSendKey = process.env.RESEND_API_KEY;
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  delete process.env.RESEND_INBOX_API_KEY;
  process.env.RESEND_API_KEY = "re_send_only";
  globalThis.fetch = (async () => {
    fetchCalls++;
    return { ok: true, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
  try {
    const db = {} as DbService;
    await assert.rejects(
      () => new TicketsService(db).handleInboundResendEvent(
        { type: "email.received", data: { email_id: "eml_test_123" } },
        "svix_test_123",
      ),
      (error: { getStatus?: () => number; getResponse?: () => unknown }) => {
        assert.equal(error.getStatus?.(), 503);
        assert.deepEqual(error.getResponse?.(), { error: "inbound_email_not_configured" });
        return true;
      },
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalInboxKey === undefined) delete process.env.RESEND_INBOX_API_KEY; else process.env.RESEND_INBOX_API_KEY = originalInboxKey;
    if (originalSendKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = originalSendKey;
  }
});

test("Resend support inbox event uses Svix ID and fetches the inbound thread message", async () => {
  const originalFetch = globalThis.fetch;
  const originalInboxKey = process.env.RESEND_INBOX_API_KEY;
  const originalInbox = process.env.RESEND_SUPPORT_INBOX_ID;
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  let fetchedUrl = "";
  process.env.RESEND_INBOX_API_KEY = "re_inbox_test";
  process.env.RESEND_SUPPORT_INBOX_ID = "68c9e270-af05-4298-b80e-7377b0fe019e";
  globalThis.fetch = (async (input: unknown) => {
    fetchedUrl = String(input);
    return { ok: true, json: async () => ({ from: "customer@example.com", subject: "Help", text: "Please help", message_id: "<test-message@example.com>" }) };
  }) as unknown as typeof fetch;
  const db = {
    tx: async (work: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) =>
      work({ query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("INSERT INTO support_inbound_emails")) return { rows: [{ id: "33333333-3333-4333-8333-333333333333" }] };
        return { rows: [] };
      } }),
  } as unknown as DbService;
  try {
    const result = await new TicketsService(db).handleInboundResendEvent({
      type: "inbox.email.received",
      data: {
        email_id: "eml_test_123",
        inbox_id: "68c9e270-af05-4298-b80e-7377b0fe019e",
        thread_id: "thr_test_123",
        email: { direction: "inbound", from: "customer@example.com", subject: "Help" },
      },
    }, "msg_verified_svix_123") as { unmatched?: boolean };
    assert.equal(result.unmatched, true);
    assert.match(fetchedUrl, /inboxes\/68c9e270-af05-4298-b80e-7377b0fe019e\/threads\/thr_test_123\/emails\/eml_test_123$/);
    assert.equal(calls[0]?.values[1], "msg_verified_svix_123");
    assert.equal(calls[0]?.values[5], "68c9e270-af05-4298-b80e-7377b0fe019e");
    assert.equal(calls[0]?.values[6], "thr_test_123");
    assert.equal(calls[0]?.values[7], "<test-message@example.com>");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalInboxKey === undefined) delete process.env.RESEND_INBOX_API_KEY; else process.env.RESEND_INBOX_API_KEY = originalInboxKey;
    if (originalInbox === undefined) delete process.env.RESEND_SUPPORT_INBOX_ID; else process.env.RESEND_SUPPORT_INBOX_ID = originalInbox;
  }
});


const admin = { userId: "33333333-3333-4333-8333-333333333333", role: "admin_staff" } as unknown as AuthContext;
const conversationId = "44444444-4444-4444-8444-444444444444";
const messageId = "55555555-5555-4555-8555-555555555555";

function makeReplyDb(recipient: Record<string, unknown>) {
  const poolCalls: Array<{ sql: string; values: unknown[] }> = [];
  const txCalls: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    tx: async (work: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) =>
      work({ query: async (sql: string, values: unknown[] = []) => {
        txCalls.push({ sql, values });
        if (sql.startsWith("SELECT status, assignee_id")) return { rows: [{ status: "open", assignee_id: admin.userId }] };
        if (sql.startsWith("SELECT id FROM conversations")) return { rows: [{ id: conversationId }] };
        if (sql.startsWith("INSERT INTO messages")) return { rows: [{ id: messageId }] };
        return { rows: [] };
      } }),
    pool: { query: async (sql: string, values: unknown[] = []) => {
      poolCalls.push({ sql, values });
      if (sql.startsWith("SELECT u.email,t.subject")) return { rows: [recipient] };
      return { rows: [] };
    } },
  } as unknown as DbService;
  return { db, poolCalls, txCalls };
}

test("Admin ticket reply uses the original Resend inbox thread and records outbound delivery", async () => {
  const inboxId = "68c9e270-af05-4298-b80e-7377b0fe019e";
  const threadId = "thr_test_123";
  const emailId = "eml_test_123";
  const { db, poolCalls } = makeReplyDb({
    email: "customer@example.com",
    subject: "Need help",
    from_email: "customer@example.com",
    resend_inbox_id: inboxId,
    resend_thread_id: threadId,
    resend_email_id: emailId,
  });
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.RESEND_API_KEY;
  const oldFrom = process.env.EMAIL_FROM;
  let url = "";
  let payload: Record<string, unknown> = {};
  process.env.RESEND_API_KEY = "re_test";
  process.env.EMAIL_FROM = "";
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    url = String(input);
    payload = JSON.parse(String(init?.body ?? "")) as Record<string, unknown>;
    return { ok: true, json: async () => ({ id: "resend_reply_123" }) } as Response;
  }) as unknown as typeof fetch;
  try {
    const result = await new TicketsService(db).staffPost(admin, ticketId, false, { body: "We have replied." }, undefined);
    assert.deepEqual(result, { ok: true, id: messageId });
    assert.equal(url, `https://api.resend.com/inboxes/${inboxId}/threads/${threadId}/emails/${emailId}/reply`);
    assert.equal(payload.text, "We have replied.");
    assert.equal(payload.to, undefined);
    const outbound = poolCalls.find(x => x.sql.includes("INSERT INTO support_outbound_emails"));
    assert.ok(outbound);
    assert.equal(outbound?.values[2], "customer@example.com");
    assert.equal(outbound?.values[3], "resend_reply_123");
    assert.equal(outbound?.values[4], "sent");
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = oldKey;
    if (oldFrom === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = oldFrom;
  }
});

test("Admin internal ticket note is not emailed to the customer", async () => {
  const { db, poolCalls } = makeReplyDb({
    email: "customer@example.com",
    subject: "Need help",
    from_email: "customer@example.com",
  });
  const oldFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return { ok: true, json: async () => ({ id: "should_not_send" }) } as Response;
  }) as unknown as typeof fetch;
  try {
    const result = await new TicketsService(db).staffPost(admin, ticketId, true, { body: "Internal only." }, undefined);
    assert.deepEqual(result, { ok: true, id: messageId });
    assert.equal(fetchCalls, 0);
    assert.ok(!poolCalls.some(x => x.sql.includes("SELECT u.email,t.subject")));
    assert.ok(!poolCalls.some(x => x.sql.includes("INSERT INTO support_outbound_emails")));
  } finally {
    globalThis.fetch = oldFetch;
  }
});
