import test from "node:test";
import assert from "node:assert/strict";
import { buildInvoicePdf } from "./invoice-pdf";

test("invoice PDF is a valid PDF document and includes invoice content", () => {
  const pdf = buildInvoicePdf(["OTPProvider - TAX INVOICE", "Invoice: OTP-2026-000001", "TOTAL DUE: USD 10.00"]);
  const text = pdf.toString("ascii");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.match(text, /OTPProvider - TAX INVOICE/);
  assert.match(text, /OTP-2026-000001/);
  assert.match(text, /TOTAL DUE: USD 10.00/);
  assert.match(text, /xref/);
  assert.ok(text.endsWith("%%EOF"));
});
