import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { NotificationsService } from "./notifications.service";

const userId = "22222222-2222-4222-8222-222222222222";
const notificationId = "33333333-3333-4333-8333-333333333333";
const customer = { userId, role: "customer" } as unknown as AuthContext;

test("notification list is scoped to the authenticated user", async () => {
  let sql = "";
  let values: unknown[] = [];
  const db = { pool: { query: async (q: string, v: unknown[]) => { sql = q; values = v; return { rows: [] }; } } } as unknown as DbService;
  await new NotificationsService(db).list(customer);
  assert.match(sql, /WHERE user_id=\$1::uuid/);
  assert.deepEqual(values, [userId]);
});

test("mark read is scoped to the authenticated user", async () => {
  let sql = "";
  let values: unknown[] = [];
  const db = { pool: { query: async (q: string, v: unknown[]) => { sql = q; values = v; return { rows: [{ id: notificationId }] }; } } } as unknown as DbService;
  await new NotificationsService(db).markRead(customer, notificationId);
  assert.match(sql, /WHERE id=\$1::uuid AND user_id=\$2::uuid/);
  assert.deepEqual(values, [notificationId, userId]);
});

test("a notification belonging to another user is indistinguishable from missing", async () => {
  const db = { pool: { query: async () => ({ rows: [] }) } } as unknown as DbService;
  await assert.rejects(
    () => new NotificationsService(db).markRead(customer, notificationId),
    (error: { getStatus?: () => number }) => error.getStatus?.() === 404,
  );
});
