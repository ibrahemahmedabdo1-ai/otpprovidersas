import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { DashboardService } from "./dashboard.service";

const row = { paid: "0", promo: "0", paid_micro_usd: "0", promo_micro_usd: "0", reserved_micro_usd: "0", n: 0 };
const service = new DashboardService({ pool: { query: async () => ({ rows: [row] }) } } as unknown as DbService);
const as = (...roles: string[]) => ({ userId: "u1", role: roles[0], roles }) as unknown as AuthContext;

test("operations dashboard: super admin and admin staff only", async () => {
  await service.admin(as("super_admin"));
  await service.admin(as("admin_staff"));
  await service.admin(as("support_staff", "admin_staff"));
  for (const role of ["support_staff", "customer"]) await assert.rejects(service.admin(as(role)), { status: 403 });
});

test("support dashboard: super admin and support staff only", async () => {
  await service.support(as("super_admin"));
  await service.support(as("support_staff"));
  await service.support(as("admin_staff", "support_staff"));
  for (const role of ["admin_staff", "customer"]) await assert.rejects(service.support(as(role)), { status: 403 });
});
