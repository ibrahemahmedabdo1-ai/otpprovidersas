import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { InvoiceService } from "./invoice.service";

const invoiceId = "55555555-5555-4555-8555-555555555555";
const superAdmin = { userId: "22222222-2222-4222-8222-222222222222", role: "super_admin" } as unknown as AuthContext;
const admin = { userId: "33333333-3333-4333-8333-333333333333", role: "admin_staff" } as unknown as AuthContext;

const invoice = {
  id: invoiceId,
  invoice_number: "OTP-2026-000001",
  status: "draft",
  items: [{ description: "OTP service credits", quantity: 1, unitPriceMinor: 1000 }],
  currency: "USD",
  organization: "Example Customer",
  email: "customer@example.com",
  issue_date: "2026-12-05",
  due_date: "2026-12-12",
  subtotal_minor: "1000",
  discount_minor: "0",
  tax_minor: "0",
  total_minor: "1000",
  paid_minor: "0",
  notes: "",
};

function makeService(paymentRow = { total_minor: "1000", paid_minor: "0", status: "sent" }) {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const poolQuery = async (sql: string, values: unknown[] = []) => {
    statements.push({ sql, values });
    if (sql.includes("FROM customer_invoices i") && sql.includes("JOIN organizations")) return { rows: [invoice] };
    return { rows: [] };
  };
  const txQuery = async (sql: string, values: unknown[] = []) => {
    statements.push({ sql, values });
    if (sql.startsWith("SELECT total_minor,paid_minor,status FROM customer_invoices")) {
      return { rows: [paymentRow], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  };
  const db = {
    pool: { query: poolQuery },
    tx: async (fn: (client: { query: typeof txQuery }) => unknown) => fn({ query: txQuery }),
  } as unknown as DbService;
  return { service: new InvoiceService(db), statements };
}

test("sending an invoice emails a valid PDF attachment and does not credit the wallet", async () => {
  const { service, statements } = makeService();
  const oldFetch = globalThis.fetch;
  const oldApiKey = process.env.RESEND_API_KEY;
  const oldFrom = process.env.EMAIL_FROM;
  let requestBody: Record<string, unknown> | undefined;
  process.env.RESEND_API_KEY = "unit-test-key";
  process.env.EMAIL_FROM = "billing@otpprovider.com";
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    requestBody = JSON.parse(String(args[1]?.body ?? "")) as Record<string, unknown>;
    return { ok: true, status: 200 } as Response;
  }) as typeof fetch;
  try {
    const result = await service.send(superAdmin, invoiceId);
    assert.deepEqual(result, { sent: true, invoiceNumber: "OTP-2026-000001" });
    assert.equal(requestBody?.to instanceof Array ? requestBody.to[0] : null, "customer@example.com");
    const attachments = requestBody?.attachments as Array<{ filename: string; content: string }>;
    const attachment = attachments[0];
    assert.ok(attachment);
    assert.equal(attachment.filename, "OTP-2026-000001.pdf");
    assert.ok(Buffer.from(attachment.content, "base64").toString("ascii").startsWith("%PDF-1.4"));
    assert.ok(statements.some(({ sql }) => sql.includes("UPDATE customer_invoices SET status=CASE")));
    assert.ok(!statements.some(({ sql }) => /wallets|ledger_entries|reserve_for_delivery/i.test(sql)));
  } finally {
    globalThis.fetch = oldFetch;
    if (oldApiKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = oldApiKey;
    if (oldFrom === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = oldFrom;
  }
});

test("invoice payment confirmation requires Super Admin and records a verified payment", async () => {
  const { service, statements } = makeService();
  const result = await service.payment(superAdmin, invoiceId, {
    amount: "10.00",
    method: "bank_transfer",
    reference: "BANK-REF-42",
    note: "Verified against the receiving bank statement.",
  });
  assert.deepEqual(result, { status: "paid", paidMinor: "1000", remainingMinor: "0" });
  assert.ok(statements.some(({ sql, values }) => sql.includes("INSERT INTO customer_invoice_payments") && values[1] === 1000));
  assert.ok(statements.some(({ sql, values }) => sql.startsWith("UPDATE customer_invoices SET paid_minor") && values[2] === "paid"));
  assert.ok(statements.some(({ sql, values }) => sql.includes("INSERT INTO audit_events") && values[1] === "invoice.payment_confirmed"));
  assert.ok(!statements.some(({ sql }) => /wallets|ledger_entries|reserve_for_delivery/i.test(sql)));
});

test("Admin staff cannot confirm invoice payments", async () => {
  const { service } = makeService();
  await assert.rejects(
    () => service.payment(admin, invoiceId, { amount: "10.00", method: "cash", note: "Verified in the account." }),
    (error: unknown) => error instanceof ForbiddenException,
  );
});
