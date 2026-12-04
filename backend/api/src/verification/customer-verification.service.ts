import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { writeAudit } from "../common/audit";
import { cleanIp } from "../common/ip";

@Injectable()
export class CustomerVerificationService {
  constructor(private readonly db: DbService) {}

  private organization(ctx: AuthContext) {
    if (ctx.role !== "customer" || !ctx.organizationId) throw new ForbiddenException({ error: "forbidden" });
    return ctx.organizationId;
  }

  async get(ctx: AuthContext) {
    const organizationId = this.organization(ctx);
    const r = await this.db.pool.query(
      "SELECT status,use_case,website,note,created_at,reviewed_at FROM customer_verifications WHERE organization_id=$1::uuid ORDER BY created_at DESC LIMIT 1",
      [organizationId],
    );
    const v = r.rows[0];
    return v
      ? { status: v.status as string, useCase: v.use_case as string | null, website: v.website as string | null, note: v.note as string | null, createdAt: v.created_at, reviewedAt: v.reviewed_at }
      : { status: "not_submitted", useCase: null, website: null, note: null, createdAt: null, reviewedAt: null };
  }

  async submit(ctx: AuthContext, body: unknown, ip?: string) {
    const organizationId = this.organization(ctx);
    const b = (body ?? {}) as { useCase?: unknown; website?: unknown };
    if (typeof b.useCase !== "string" || b.useCase.trim().length < 20 || b.useCase.length > 1000) {
      throw new BadRequestException({ error: "validation_failed", fields: { useCase: "Describe your business and intended OTP use in 20-1000 characters." } });
    }
    const useCase = b.useCase.trim();
    let website: string | null = null;
    if (b.website !== undefined && b.website !== null && String(b.website).trim()) {
      if (typeof b.website !== "string" || b.website.length > 200) {
        throw new BadRequestException({ error: "validation_failed", fields: { website: "Enter a valid HTTPS website." } });
      }
      try {
        const u = new URL(b.website.trim());
        if (u.protocol !== "https:" || !u.hostname.includes(".")) throw new Error("invalid");
        website = u.toString();
      } catch {
        throw new BadRequestException({ error: "validation_failed", fields: { website: "Enter a valid HTTPS website." } });
      }
    }

    return this.db.tx(async (c) => {
      const latest = await c.query(
        "SELECT id,status FROM customer_verifications WHERE organization_id=$1::uuid ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
        [organizationId],
      );
      if (latest.rows[0]?.status === "approved") throw new ConflictException({ error: "already_approved" });
      let id: string;
      if (latest.rows[0] && ["pending", "needs_info"].includes(String(latest.rows[0].status))) {
        id = latest.rows[0].id as string;
        await c.query(
          "UPDATE customer_verifications SET status='pending',use_case=$2,website=$3,note=NULL,reviewed_by=NULL,reviewed_at=NULL,created_at=now() WHERE id=$1::uuid",
          [id, useCase, website],
        );
      } else {
        const inserted = await c.query(
          "INSERT INTO customer_verifications(organization_id,status,use_case,website) VALUES($1::uuid,'pending',$2,$3) RETURNING id",
          [organizationId, useCase, website],
        );
        id = inserted.rows[0].id as string;
      }
      await c.query(
        "INSERT INTO notifications(user_id,kind,title,body) SELECT id,'customer_verification_submitted','Customer verification submitted',$1::text FROM users WHERE role IN ('admin_staff','super_admin') AND status='active'",
        ["A customer submitted organization verification " + id + " for review."],
      );
      await writeAudit(c, { actorId: ctx.userId, action: "customer.verification_submitted", subjectType: "organization", subjectId: organizationId, ip: cleanIp(ip), meta: { verificationId: id, website } });
      return { id, status: "pending" };
    });
  }
}
