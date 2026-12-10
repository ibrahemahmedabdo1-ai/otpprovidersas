/** Build the gateway public readiness endpoint without accepting paths, ports or arbitrary schemes. */
export function gatewayHealthEndpoint(value: unknown): string | null {
  const base = typeof value === "string" ? value.replace(/\/+$/, "") : "";
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(base)) return null;
  return base + "/health";
}
