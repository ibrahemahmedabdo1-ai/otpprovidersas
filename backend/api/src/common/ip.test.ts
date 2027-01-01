import assert from "node:assert/strict";
import { test } from "node:test";
import { platformIp } from "./ip";

test("client address comes from the platform headers only on the platform", () => {
  assert.equal(platformIp({ "x-real-ip": "203.0.113.7" }, true), "203.0.113.7");
  assert.equal(platformIp({ "x-vercel-forwarded-for": "2001:db8::1, 10.0.0.1" }, true), "2001:db8::1");
  assert.equal(platformIp({ "x-real-ip": "203.0.113.7" }, false), null);
  assert.equal(platformIp({ "x-real-ip": "not-an-ip" }, true), null);
});
