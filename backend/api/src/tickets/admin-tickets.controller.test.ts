import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { AdminTicketsController } from "./admin-tickets.controller";

test("admin inbox exposes all support tickets through the admin route", async () => {
  let called = false;
  const tickets = { staffList: async (_ctx: unknown, status: unknown) => { called = true; assert.equal(status, "open"); return [{ id: "ticket-1" }]; } };
  const controller = new AdminTicketsController(tickets as never);
  const result = await controller.list({ auth: { role: "admin_staff" } } as never, "open");
  assert.equal(called, true);
  assert.deepEqual(result, [{ id: "ticket-1" }]);
});

test("customer and support roles cannot use the admin inbox route", async () => {
  const controller = new AdminTicketsController({ staffList: async () => [] } as never);
  await assert.rejects(() => controller.list({ auth: { role: "support_staff" } } as never), (e: unknown) => e instanceof ForbiddenException);
  await assert.rejects(() => controller.list({ auth: { role: "customer" } } as never), (e: unknown) => e instanceof ForbiddenException);
});
