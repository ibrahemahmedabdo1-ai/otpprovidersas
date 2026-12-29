import { test } from "node:test";
import assert from "node:assert/strict";
import { isGeneralQuestion, isSafeToSend } from "./auto-reply-rules";
import { redactForAi } from "./ai-client";

test("general product questions may be answered", () => {
  for (const q of ["How do I integrate the API?", "ازاي ابدأ الربط مع الـ API؟", "هل بتدعم واتساب؟", "如何接入 API？"]) assert.equal(isGeneralQuestion(q), true, q);
});

test("money, account, failures, complaints and requests for a person go to staff", () => {
  for (const q of ["How do I get a refund?", "ازاي اشحن الرصيد؟", "The API returns an error", "الكود لم يصل", "كيف أغير كلمة المرور؟", "I want to talk to a human", "عاوز موظف", "are you a bot? how does the API work", "هل انت روبوت", "مشكلة في الربط", "Wie kann ich meine Rechnung sehen?", "hello"]) assert.equal(isGeneralQuestion(q), false, q);
});

test("answers that state money, outcomes or outside links are not sent", () => {
  assert.equal(isSafeToSend("Create a project, then use a test API key. Docs: https://otpprovider.com/docs"), true);
  for (const d of ["It costs $0.01", "السعر 5 جنيه", "We have added it to your account", "I'm a real person", "تم تفعيل حسابك", "See https://evil.example.com", "See https://otpprovider.com.evil.io/x", "x".repeat(1600)]) assert.equal(isSafeToSend(d), false, d.slice(0, 40));
});

test("secrets and contact details are removed before reaching the model", () => {
  const out = redactForAi("mail me at a@b.com, code 123456, phone +20 100 123 4567, otp_test_abcdef123456");
  assert.doesNotMatch(out, /a@b\.com|123456|4567|abcdef/);
});
