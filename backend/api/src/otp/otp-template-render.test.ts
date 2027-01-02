import assert from "node:assert/strict";
import { test } from "node:test";
import { builtInOtpTemplate, renderOtpTemplate } from "./otp-template-render";

test("built-in OTP templates exist for all supported locales and both channels", () => {
  for (const locale of ["en", "ar", "ru", "es", "de", "zh"]) {
    for (const channel of ["email", "whatsapp"] as const) {
      const template = builtInOtpTemplate(channel, locale);
      assert.ok(template.body.includes("{{otp_code}}"));
      assert.ok(template.body.includes("{{expiry_minutes}}"));
      assert.ok(template.body.includes("{{company_name}}"));
    }
  }
});

test("built-in OTP template renderer substitutes every supported placeholder", () => {
  const rendered = renderOtpTemplate(
    { subject: "{app_name} code", body: "{app_name}: {code}; expires in {expiry_minutes} minutes" },
    "482913",
    91,
  );
  assert.equal(rendered.subject, "OTPProvider code");
  assert.equal(rendered.body, "OTPProvider: 482913; expires in 2 minutes");
});

test("unknown locales safely fall back to English", () => {
  assert.deepEqual(builtInOtpTemplate("email", "xx"), builtInOtpTemplate("email", "en"));
});
