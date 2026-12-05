import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.service";
import type { DbService } from "../db.service";
import { OtpTemplatesService } from "./otp-templates.service";

const templateId = "11111111-1111-4111-8111-111111111111";
const staff = { userId: "22222222-2222-4222-8222-222222222222", role: "super_admin" } as unknown as AuthContext;

function makeService(initialStatus = "pending") {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const query = async (sql: string, values: unknown[] = []) => {
    statements.push({ sql, values });
    if (sql.includes("SELECT * FROM otp_message_templates")) {
      return { rows: [{ id: templateId, status: initialStatus, project_id: "33333333-3333-4333-8333-333333333333", channel: "email", locale: "en", version: 1 }] };
    }
    if (sql.startsWith("UPDATE otp_message_templates SET status=")) {
      const status = String(values[1]);
      return { rows: [{ id: templateId, status, version: 1, isDefault: status === "approved" }] };
    }
    return { rows: [] };
  };
  const db = {
    pool: { query },
    tx: async (fn: (client: { query: typeof query }) => unknown) => fn({ query }),
  } as unknown as DbService;
  return { service: new OtpTemplatesService(db), statements };
}

test("admin template queues support pending, approved and rejected filters", async () => {
  for (const status of ["pending", "approved", "rejected"]) {
    const { service, statements } = makeService();
    const result = await service.adminList(staff, status);
    assert.deepEqual(result, []);
    assert.equal(statements[0]?.values[0], status);
  }
});

test("Super Admin approval promotes a pending template to the approved default", async () => {
  const { service, statements } = makeService();
  const result = await service.review(staff, templateId, { decision: "approve", note: "Reviewed and approved." });
  assert.deepEqual(result, { id: templateId, status: "approved", version: 1, isDefault: true });
  assert.ok(statements.some(({ sql }) => sql.includes("SET is_default=false")));
  assert.ok(statements.some(({ sql, values }) => sql.startsWith("UPDATE otp_message_templates SET status=") && values[1] === "approved"));
  assert.ok(statements.some(({ sql, values }) => sql.includes("INSERT INTO audit_events") && values[1] === "otp_template.approved"));
});

test("Super Admin rejection keeps a pending template non-default", async () => {
  const { service, statements } = makeService();
  const result = await service.review(staff, templateId, { decision: "reject", note: "Does not meet policy." });
  assert.deepEqual(result, { id: templateId, status: "rejected", version: 1, isDefault: false });
  assert.ok(!statements.some(({ sql }) => sql.includes("SET is_default=false")));
  assert.ok(statements.some(({ sql, values }) => sql.startsWith("UPDATE otp_message_templates SET status=") && values[1] === "rejected"));
  assert.ok(statements.some(({ sql, values }) => sql.includes("INSERT INTO audit_events") && values[1] === "otp_template.rejected"));
});

test("a reviewed template cannot be approved or rejected again", async () => {
  const { service, statements } = makeService("approved");
  await assert.rejects(
    () => service.review(staff, templateId, { decision: "reject" }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.equal(statements.filter(({ sql }) => sql.startsWith("UPDATE otp_message_templates")).length, 0);
});

test("only approved default templates can be selected for live delivery", async () => {
  const { service, statements } = makeService();
  await service.approved("33333333-3333-4333-8333-333333333333", "email", "en");
  assert.match(statements[0]?.sql ?? "", /status='approved' AND is_default=true/);
});
