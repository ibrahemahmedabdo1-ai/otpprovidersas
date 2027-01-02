import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { isUuid } from "../auth/validators";
import { writeAudit } from "../common/audit";
import { builtInOtpTemplate, renderEmailHtml, renderOtpTemplate } from "../otp/otp-template-render";
import { checkCompanyName, checkHttpsUrl, checkSupportEmail, comparableName, FALLBACK_COMPANY_NAME, screenCompanyName, type BrandingValues } from "./branding-rules";

const COLUMNS = `company_name AS "companyName",logo_url AS "logoUrl",support_email AS "supportEmail",website_url AS "websiteUrl",
  verification_status AS "verificationStatus",approved,review_reasons AS "reviewReasons",review_note AS "reviewNote",created_at AS "createdAt",updated_at AS "updatedAt"`;
const LOCALES = ["en", "ar", "ru", "es", "de", "zh"];
const snapshot = (r: any): BrandingValues => ({ companyName: r.companyName, logoUrl: r.logoUrl, supportEmail: r.supportEmail, websiteUrl: r.websiteUrl });

@Injectable()
export class BrandingService {
  constructor(private readonly db: DbService) {}

  private organization(c: AuthContext): string {
    if (c.role !== "customer" || !c.organizationId) throw new ForbiddenException({ error: "forbidden" });
    return c.organizationId;
  }
  private staff(c: AuthContext) { if (!["admin_staff", "super_admin"].includes(c.role)) throw new ForbiddenException({ error: "forbidden" }); }

  async get(c: AuthContext) {
    const r = await this.db.pool.query(`SELECT ${COLUMNS} FROM customer_branding WHERE organization_id=$1::uuid`, [this.organization(c)]);
    return { branding: r.rows[0] ?? null, fallbackName: FALLBACK_COMPANY_NAME };
  }

  /** The organization always comes from the session. Any organization or customer id in the body is ignored. */
  async save(c: AuthContext, body: unknown, ip?: string) {
    const organizationId = this.organization(c);
    const b = (body ?? {}) as Record<string, unknown>;
    const name = checkCompanyName(b.companyName), logo = checkHttpsUrl(b.logoUrl, 500), support = checkSupportEmail(b.supportEmail), site = checkHttpsUrl(b.websiteUrl, 300);
    const fields: Record<string, string> = {};
    if (!name.ok) fields.companyName = name.error;
    if (!logo.ok) fields.logoUrl = logo.error;
    if (!support.ok) fields.supportEmail = support.error;
    if (!site.ok) fields.websiteUrl = site.error;
    if (!name.ok || !logo.ok || !support.ok || !site.ok) throw new BadRequestException({ error: "validation_failed", fields });
    const next: BrandingValues = { companyName: name.value, logoUrl: logo.value, supportEmail: support.value, websiteUrl: site.value };

    return this.db.tx(async (q) => {
      // Serialises saves of the same name so two customers cannot claim it at the same moment.
      await q.query("SELECT pg_advisory_xact_lock(hashtext($1::text))", [`branding:${comparableName(next.companyName)}`]);
      const before = (await q.query(`SELECT ${COLUMNS} FROM customer_branding WHERE organization_id=$1::uuid FOR UPDATE`, [organizationId])).rows[0];
      const reasons = screenCompanyName(next.companyName);
      const others = await q.query("SELECT company_name, approved->>'companyName' AS approved_name FROM customer_branding WHERE organization_id<>$1::uuid AND approved IS NOT NULL", [organizationId]);
      const mine = comparableName(next.companyName);
      if (others.rows.some((o: any) => comparableName(String(o.approved_name ?? "")) === mine)) reasons.push("used_by_another_customer");
      // A name staff already approved for this customer does not need a second review; a suspension is only lifted by staff.
      const alreadyApproved = before?.approved && comparableName(before.approved.companyName) === mine;
      const status = before?.verificationStatus === "suspended" ? "suspended" : reasons.length && !alreadyApproved ? "pending_review" : "approved";
      const approved = status === "approved" ? next : before?.approved ?? null;
      const r = await q.query(
        `INSERT INTO customer_branding(organization_id,company_name,logo_url,support_email,website_url,verification_status,approved,review_reasons)
         VALUES($1::uuid,$2,$3,$4,$5,$6,$7::jsonb,$8::text[])
         ON CONFLICT (organization_id) DO UPDATE SET company_name=$2,logo_url=$3,support_email=$4,website_url=$5,verification_status=$6,approved=$7::jsonb,review_reasons=$8::text[],updated_at=now()
         RETURNING ${COLUMNS}`,
        [organizationId, next.companyName, next.logoUrl, next.supportEmail, next.websiteUrl, status, approved ? JSON.stringify(approved) : null, reasons]);
      await writeAudit(q, { actorId: c.userId, action: "branding.saved", subjectType: "customer_branding", subjectId: organizationId, ip: ip ?? null,
        meta: { before: before ? snapshot(before) : null, after: next, status, reasons } });
      return { branding: r.rows[0], fallbackName: FALLBACK_COMPANY_NAME };
    });
  }

  /** What recipients would receive right now, with a made-up code. */
  async preview(c: AuthContext, localeRaw?: string) {
    const organizationId = this.organization(c);
    const locale = LOCALES.includes(String(localeRaw)) ? String(localeRaw) : "en";
    const r = await this.db.pool.query("SELECT approved,verification_status FROM customer_branding WHERE organization_id=$1::uuid", [organizationId]);
    const row = r.rows[0];
    const branding = row && row.verification_status !== "suspended" ? (row.approved as BrandingValues | null) : null;
    const email = renderOtpTemplate(builtInOtpTemplate("email", locale), "583921", 300, { branding });
    const whatsapp = renderOtpTemplate(builtInOtpTemplate("whatsapp", locale), "583921", 300, { branding });
    return { locale, companyName: branding?.companyName ?? FALLBACK_COMPANY_NAME, email: { ...email, html: renderEmailHtml(email.body, branding, locale) }, whatsapp: { body: whatsapp.body } };
  }

  async adminList(c: AuthContext, statusRaw?: string) {
    this.staff(c);
    const status = ["approved", "pending_review", "suspended"].includes(String(statusRaw)) ? statusRaw : null;
    const r = await this.db.pool.query(
      `SELECT b.organization_id AS "organizationId",o.name AS organization,${COLUMNS.replace(/created_at/, "b.created_at").replace(/updated_at/, "b.updated_at")}
       FROM customer_branding b JOIN organizations o ON o.id=b.organization_id
       WHERE ($1::text IS NULL OR b.verification_status=$1)
       ORDER BY CASE b.verification_status WHEN 'pending_review' THEN 0 WHEN 'suspended' THEN 1 ELSE 2 END, b.updated_at DESC LIMIT 300`, [status]);
    return r.rows;
  }

  async history(c: AuthContext, idRaw: string) {
    this.staff(c);
    if (!isUuid(idRaw)) throw new NotFoundException({ error: "not_found" });
    const r = await this.db.pool.query(
      `SELECT a.action,a.metadata,a.created_at AS "createdAt",COALESCE(u.email::text,'') AS actor FROM audit_events a LEFT JOIN users u ON u.id=a.actor_id
       WHERE a.subject_type='customer_branding' AND a.subject_id=$1 ORDER BY a.created_at DESC LIMIT 100`, [idRaw]);
    return r.rows;
  }

  /** approve: publish what the customer entered. suspend: stop using it. restore: bring back the last approved values. */
  async review(c: AuthContext, idRaw: string, body: unknown, ip?: string) {
    this.staff(c);
    if (!isUuid(idRaw)) throw new NotFoundException({ error: "not_found" });
    const b = (body ?? {}) as Record<string, unknown>;
    const decision = b.decision;
    if (decision !== "approve" && decision !== "suspend" && decision !== "restore") throw new BadRequestException({ error: "invalid_decision" });
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) : "";
    return this.db.tx(async (q) => {
      const row = (await q.query(`SELECT ${COLUMNS} FROM customer_branding WHERE organization_id=$1::uuid FOR UPDATE`, [idRaw])).rows[0];
      if (!row) throw new NotFoundException({ error: "not_found" });
      if (decision === "restore" && (row.verificationStatus !== "suspended" || !row.approved)) throw new BadRequestException({ error: "nothing_to_restore" });
      const status = decision === "suspend" ? "suspended" : "approved";
      const approved = decision === "approve" ? snapshot(row) : row.approved;
      const r = await q.query(
        `UPDATE customer_branding SET verification_status=$2,approved=$3::jsonb,review_note=NULLIF($4,''),reviewed_by=$5::uuid,reviewed_at=now(),
           review_reasons=CASE WHEN $2='approved' THEN '{}'::text[] ELSE review_reasons END,updated_at=now() WHERE organization_id=$1::uuid RETURNING ${COLUMNS}`,
        [idRaw, status, approved ? JSON.stringify(approved) : null, note, c.userId]);
      const action = decision === "approve" ? "branding.approved" : decision === "suspend" ? "branding.suspended" : "branding.restored";
      await writeAudit(q, { actorId: c.userId, action, subjectType: "customer_branding", subjectId: idRaw, ip: ip ?? null, meta: { note, values: snapshot(row) } });
      return r.rows[0];
    });
  }
}
