import assert from "node:assert/strict";
import { test } from "node:test";
import { AuthGuard } from "./auth.guard";

const guardFor = (user: Record<string, unknown>) =>
  new AuthGuard({ authenticate: async () => user } as never, { getAllAndOverride: () => false } as never);
const ctx = (path: string, method = "GET") =>
  ({ switchToHttp: () => ({ getRequest: () => ({ path, method, header: (n: string) => (n === "authorization" ? "Bearer t" : undefined) }) }), getHandler: () => null, getClass: () => null }) as never;

test("customer sessions cannot reach staff routes, whatever the letter case of the path", async () => {
  const guard = guardFor({ role: "customer", roles: ["customer"], mfaPending: false });
  for (const path of ["/v1/admin/users", "/V1/Admin/users", "/v1/ADMIN/staff", "/V1/support/tickets", "/v1/Support/deposits"]) {
    await assert.rejects(() => guard.canActivate(ctx(path)), /forbidden/i, path);
  }
});

test("staff keep their access", async () => {
  await assert.doesNotReject(() => guardFor({ role: "support_staff", roles: ["support_staff"] }).canActivate(ctx("/v1/support/tickets")));
  await assert.doesNotReject(() => guardFor({ role: "super_admin" }).canActivate(ctx("/V1/admin/users")));
});
