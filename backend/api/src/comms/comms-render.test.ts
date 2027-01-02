import assert from "node:assert/strict";
import { test } from "node:test";
import { nextHijri, nextOccurrence, OCCASIONS, AUTOMATIONS } from "./comms-content";
import { renderMessage, unsafeLinks, unknownVariables } from "./comms-render";
import { cleanContent } from "./comms.service";
import { audienceSql, cleanFilters } from "./comms-audience";

const links = { unsubscribe: "https://c.example/unsubscribe?t=1", preferences: "https://c.example/email-preferences" };

test("customer data is escaped and cannot inject markup or links", () => {
  const r = renderMessage({ subject: "Hi {{customer_name}}", body: "# Hello {{customer_name}}\n\n{{company_name}}" },
    { customer_name: "[[Click|https://evil.example]] <script>", company_name: "**x** ![a](https://evil.example/a.png)" }, "en");
  assert.ok(!r.html.includes("<script>") && !r.html.includes('href="https://evil') && !r.html.includes('src="https://evil'));
  assert.ok(!/[\u0001\u0002]/.test(r.html + r.text + r.subject));
});

test("buttons, images and links render; unsafe targets are rejected", () => {
  const r = renderMessage({ subject: "s", body: "[[Go|{{dashboard_url}}]]\n\n![b](https://a.example/b.png)\n\n[more](https://a.example)" }, { dashboard_url: "https://console.example" }, "en", links);
  assert.ok(r.html.includes('href="https://console.example"') && r.html.includes('src="https://a.example/b.png"'));
  assert.ok(r.html.includes("Unsubscribe") && r.text.includes(links.unsubscribe));
  assert.deepEqual(unsafeLinks("[x](javascript:alert(1)) [[y|http://a.example]]").length, 2);
  assert.deepEqual(unknownVariables("{{otp_code}} {{email}}"), ["otp_code"]);
  assert.throws(() => cleanContent({ en: { subject: "s", body: "{{password}}" } }));
});

test("a block of dashed lines becomes a list", () => {
  assert.ok(renderMessage({ subject: "s", body: "- one\n- two" }, {}, "en").html.includes(">one</li><li>two</li></ul>"));
});

test("Arabic is right-to-left and every other language left-to-right", () => {
  for (const locale of ["en", "ar", "ru", "es", "de", "zh"]) assert.ok(renderMessage({ subject: "s", body: "b" }, {}, locale).html.includes(`dir="${locale === "ar" ? "rtl" : "ltr"}"`));
});

test("all built-in occasion and lifecycle emails are valid in Arabic and English", () => {
  for (const item of [...OCCASIONS, ...Object.values(AUTOMATIONS)]) {
    assert.doesNotThrow(() => cleanContent({ ar: item.ar, en: item.en }));
  }
});

test("Hijri dates come from the calendar and can be moved for moon sighting", () => {
  const from = new Date(Date.UTC(2027, 0, 2));
  const ramadan = nextHijri(9, 1, from);
  assert.equal(ramadan.getUTCFullYear(), 2027);
  assert.equal(ramadan.getUTCMonth(), 1, "Ramadan 1448 begins in February 2027");
  assert.equal(nextHijri(9, 1, from, 1).getTime() - ramadan.getTime(), 86_400_000);
  assert.ok(nextHijri(10, 1, from) > ramadan);
  assert.equal(nextOccurrence({ calendar: "gregorian", month: 1, day: 1 }, from)!.getUTCFullYear(), 2028);
});

test("segment filters are parameterised and cannot carry SQL", () => {
  const f = cleanFilters({ countries: ["EG", "x'; DROP TABLE users;--"], inactiveDays: "30; DELETE", registeredFrom: "2026-01-01' OR 1=1", locales: ["ar", "zz"] });
  assert.deepEqual(f, { countries: ["EG"], locales: ["ar"] });
  const q = audienceSql(f, 1);
  assert.ok(!q.sql.includes("'EG'") && q.params.length === 2);
});
