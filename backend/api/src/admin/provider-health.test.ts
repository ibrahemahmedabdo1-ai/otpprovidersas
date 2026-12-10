import { describe, expect, it } from "vitest";
import { gatewayHealthEndpoint } from "./provider-health";

describe("gatewayHealthEndpoint", () => {
  it("returns the public readiness endpoint for a valid HTTPS gateway host", () => {
    expect(gatewayHealthEndpoint("https://gateway.example.com/")).toBe("https://gateway.example.com/health");
  });
  it("rejects missing, non-HTTPS, port-bearing and path-bearing URLs", () => {
    expect(gatewayHealthEndpoint("")).toBeNull();
    expect(gatewayHealthEndpoint("http://gateway.example.com")).toBeNull();
    expect(gatewayHealthEndpoint("https://gateway.example.com:8443")).toBeNull();
    expect(gatewayHealthEndpoint("https://gateway.example.com/admin")).toBeNull();
  });
});
