import test from "node:test";
import assert from "node:assert/strict";
import { gatewayHealthEndpoint } from "./provider-health";

test("gatewayHealthEndpoint builds the public readiness endpoint for a valid HTTPS host", () => {
  assert.equal(gatewayHealthEndpoint("https://gateway.example.com/"), "https://gateway.example.com/health");
});

test("gatewayHealthEndpoint rejects missing, non-HTTPS, port-bearing and path-bearing URLs", () => {
  assert.equal(gatewayHealthEndpoint(""), null);
  assert.equal(gatewayHealthEndpoint("http://gateway.example.com"), null);
  assert.equal(gatewayHealthEndpoint("https://gateway.example.com:8443"), null);
  assert.equal(gatewayHealthEndpoint("https://gateway.example.com/admin"), null);
});
