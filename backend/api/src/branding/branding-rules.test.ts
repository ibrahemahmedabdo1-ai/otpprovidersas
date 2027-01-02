import assert from "node:assert/strict";
import { test } from "node:test";
import { builtInOtpTemplate, renderEmailHtml, renderOtpTemplate } from "../otp/otp-template-render";
import { checkCompanyName, checkHttpsUrl, checkSupportEmail, cleanCustomerName, screenCompanyName } from "./branding-rules";

const brand = (companyName: string) => ({ companyName, logoUrl: null, supportEmail: null, websiteUrl: null });

test("each customer's name appears in the email subject, email body and WhatsApp message", () => {
  for (const name of ["ABC Store", "مطعم النيل"]) {
    for (const locale of ["en", "ar", "ru", "es", "de", "zh"]) {
      const email = renderOtpTemplate(builtInOtpTemplate("email", locale), "583921", 300, { branding: brand(name) });
      const wa = renderOtpTemplate(builtInOtpTemplate("whatsapp", locale), "583921", 300, { branding: brand(name) });
      for (const text of [email.subject, email.body, wa.body]) assert.ok(text.includes(name), `${locale}: ${text}`);
      for (const text of [email.body, wa.body]) assert.ok(text.includes("583921") && !text.includes("{"), text);
      assert.ok(wa.body.length <= 500);
    }
  }
});

test("without branding the fallback name is used", () => {
  const r = renderOtpTemplate(builtInOtpTemplate("email", "en"), "111111", 300);
  assert.equal(r.subject, "Your OTPProvider verification code");
  assert.ok(r.body.startsWith("Welcome to OTPProvider."));
});

test("older custom templates keep working and still carry the company name", () => {
  const r = renderOtpTemplate({ subject: "Login", body: "Code {code}" }, "222222", 60, { branding: brand("ABC Store") });
  assert.deepEqual(r, { subject: "ABC Store: Login", body: "ABC Store\n\nCode 222222" });
  assert.deepEqual(renderOtpTemplate({ subject: "Login", body: "Code {code}" }, "222222", 60), { subject: "Login", body: "Code 222222" });
});

test("substituted values are not expanded a second time", () => {
  const r = renderOtpTemplate({ subject: "", body: "{{customer_name}}: {{otp_code}}" }, "333333", 60, { customerName: "{{otp_code}}" });
  assert.equal(r.body, "{{otp_code}}: 333333");
});

test("HTML injection is escaped in the email", () => {
  const html = renderEmailHtml('<script>alert(1)</script> "x"', { companyName: "<img src=x onerror=alert(1)>", logoUrl: 'https://a.example/l.png?"><script>', supportEmail: null, websiteUrl: null }, "en");
  assert.ok(!html.includes("<script>") && !html.includes("<img src=x"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes('name="viewport"'));
  assert.ok(renderEmailHtml("x", null, "ar").includes('dir="rtl"'));
});

test("company names are validated", () => {
  for (const ok of ["ABC Store", "متجر الأمل", "O'Neil & Sons", "Café 24"]) assert.equal(checkCompanyName(ok).ok, true, ok);
  for (const bad of ["", "A", "<b>Bank</b>", "Shop {code}", "line\nbreak", "ab\u202Ecd", "Pay\u200BPal", "visit evil.com", "Call 01001234567", "123", "x".repeat(61), 5])
    assert.equal(checkCompanyName(bad).ok, false, String(bad));
});

test("impersonation attempts are held for review", () => {
  for (const name of ["PayPal", "Pay Pal Support", "G00gle", "Рaypal", "National Bank", "البنك الأهلي", "OTPProvider", "Аcme"]) assert.ok(screenCompanyName(name).length > 0, name);
  for (const name of ["ABC Store", "Metalworks", "Pineapple House", "مطعم النيل"]) assert.deepEqual(screenCompanyName(name), [], name);
});

test("links, emails and recipient names are restricted", () => {
  assert.equal(checkHttpsUrl("https://abc.example", 300).ok, true);
  for (const bad of ["javascript:alert(1)", "http://abc.example", "https://user:pw@abc.example", "https://127.0.0.1/x", "https://localhost"]) assert.equal(checkHttpsUrl(bad, 300).ok, false, bad);
  assert.equal(checkSupportEmail("help@abc.example").ok, true);
  assert.equal(checkSupportEmail("a@b.example?subject=<x>").ok, false);
  assert.equal(cleanCustomerName("Mona Ali"), "Mona Ali");
  assert.equal(cleanCustomerName("win at evil.com now"), "");
  assert.equal(cleanCustomerName("call 999"), "");
});
