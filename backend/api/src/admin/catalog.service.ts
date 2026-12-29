import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { isUuid, parseDisplayName, parseEmail, parsePassword } from "../auth/validators";
import { hashPassword } from "../auth/password";
import { writeAudit } from "../common/audit";
import { gatewayHealthEndpoint } from "./provider-health";
import { buildPublicPricing } from "./public-pricing";
import { parseCouponInput } from "./coupons";

/** Minimal fetch response shape; keeps the build independent of which @types/node resolves the global Response type. */
type MinimalResponse = { ok: boolean; status: number; json(): Promise<unknown> };
const bad = (fields: Record<string, string>): never => { throw new BadRequestException({ error: "validation_failed", fields }); };
const obj = (b: unknown): Record<string, unknown> => (b && typeof b === "object" ? (b as Record<string, unknown>) : {});
const int = (v: unknown, f: string, min: number, max: number): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) bad({ [f]: `integer ${min}-${max} required` });
  return v as number;
};

/** Pricing, packages, providers and account status. Every change is audited; activation and money-affecting steps need a Super Admin. */
@Injectable()
export class CatalogService {
  constructor(private readonly db: DbService) {}
  private staff(c: AuthContext) { if (c.role !== "super_admin" && c.role !== "admin_staff") throw new ForbiddenException({ error: "forbidden" }); }
  private sup(c: AuthContext) { if (c.role !== "super_admin") throw new ForbiddenException({ error: "forbidden" }); }
  private id(v: string) { if (!isUuid(v)) throw new NotFoundException({ error: "not_found" }); return v; }

  async packages(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query("SELECT id, name, price_micro_usd, credit_micro_usd, active, commercially_approved, created_at FROM packages ORDER BY created_at DESC");
    return r.rows.map((p) => ({ id: p.id, name: p.name, priceMicroUsd: String(p.price_micro_usd), creditMicroUsd: String(p.credit_micro_usd), active: p.active, approved: p.commercially_approved, createdAt: p.created_at }));
  }
  async supportPackages(c: AuthContext) {
    if (c.role !== "support_staff" && c.role !== "admin_staff" && c.role !== "super_admin") throw new ForbiddenException({ error: "forbidden" });
    const r = await this.db.pool.query("SELECT id, name, price_micro_usd, credit_micro_usd, active, commercially_approved, created_at FROM packages WHERE active = true AND commercially_approved = true ORDER BY price_micro_usd ASC");
    return r.rows.map((p) => ({ id: p.id, name: p.name, priceMicroUsd: String(p.price_micro_usd), creditMicroUsd: String(p.credit_micro_usd), active: p.active, approved: p.commercially_approved, createdAt: p.created_at }));
  }
  async createPackage(c: AuthContext, body: unknown, ip: string | null) {
    this.staff(c);
    const b = obj(body);
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (name.length < 2 || name.length > 80) bad({ name: "2-80 characters required" });
    const money = (v: unknown, f: string) => { if (typeof v !== "number" || !Number.isFinite(v) || v < 0.01 || v > 100000 || Math.round(v * 100) !== v * 100) bad({ [f]: "amount from 0.01 to 100000 with up to 2 decimals required" }); return Math.round((v as number) * 1_000_000); };
    const price = money(b.priceUsd, "priceUsd"), credit = money(b.creditUsd, "creditUsd");
    const r = await this.db.pool.query("INSERT INTO packages(name, price_micro_usd, credit_micro_usd) VALUES ($1,$2,$3) RETURNING id", [name, price, credit]);
    await writeAudit(this.db.pool, { actorId: c.userId, action: "package.created", subjectType: "package", subjectId: r.rows[0].id, ip, meta: { name, priceMicroUsd: price, creditMicroUsd: credit } });
    return { id: r.rows[0].id as string };
  }
  async setPackage(c: AuthContext, idRaw: string, body: unknown, ip: string | null) {
    this.sup(c); const id = this.id(idRaw); const b = obj(body);
    if (typeof b.active !== "boolean") bad({ active: "boolean required" });
    const active = b.active as boolean;
    const r = await this.db.pool.query("UPDATE packages SET active=$2, commercially_approved = commercially_approved OR $2 WHERE id=$1 RETURNING id", [id, active]);
    if (!r.rowCount) throw new NotFoundException({ error: "not_found" });
    await writeAudit(this.db.pool, { actorId: c.userId, action: active ? "package.activated" : "package.deactivated", subjectType: "package", subjectId: id, ip });
    return { ok: true };
  }

  async coupons(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT c.id, c.code::text AS code, p.name, p.value, p.active, c.max_redemptions, c.max_per_org, c.redeemed_count, c.expires_at
      FROM coupons c JOIN promotions p ON p.id = c.promotion_id ORDER BY c.id DESC LIMIT 200`);
    return r.rows.map((x) => ({ id: x.id, code: x.code, name: x.name, creditMicroUsd: String(x.value), active: x.active, maxRedemptions: x.max_redemptions, maxPerOrg: x.max_per_org, redeemed: x.redeemed_count, expiresAt: x.expires_at }));
  }
  async createCoupon(c: AuthContext, body: unknown, ip: string | null) {
    this.sup(c);
    const p = parseCouponInput(obj(body));
    if (!p.ok) return bad(p.fields);
    const v = p.value;
    try {
      const id = await this.db.tx(async (q) => {
        const pr = await q.query("INSERT INTO promotions(name, kind, value, active, ends_at, created_by) VALUES ($1,'extra_credit',$2,true,$3,$4) RETURNING id", [v.name, v.creditMicro, v.expiresAt, c.userId]);
        const cr = await q.query("INSERT INTO coupons(code, promotion_id, max_redemptions, max_per_org, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING id", [v.code, pr.rows[0].id, v.maxRedemptions, v.maxPerOrg, v.expiresAt]);
        await writeAudit(q, { actorId: c.userId, action: "coupon.created", subjectType: "coupon", subjectId: cr.rows[0].id, ip, meta: { code: v.code, creditMicroUsd: v.creditMicro, maxRedemptions: v.maxRedemptions, maxPerOrg: v.maxPerOrg } });
        return cr.rows[0].id as string;
      });
      return { id };
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new ConflictException({ error: "code_taken" });
      throw e;
    }
  }
  async setCoupon(c: AuthContext, idRaw: string, body: unknown, ip: string | null) {
    this.sup(c); const id = this.id(idRaw); const b = obj(body);
    if (typeof b.active !== "boolean") bad({ active: "boolean required" });
    const r = await this.db.pool.query("UPDATE promotions SET active = $2 WHERE id = (SELECT promotion_id FROM coupons WHERE id = $1) RETURNING id", [id, b.active]);
    if (!r.rowCount) throw new NotFoundException({ error: "not_found" });
    await writeAudit(this.db.pool, { actorId: c.userId, action: b.active ? "coupon.activated" : "coupon.deactivated", subjectType: "coupon", subjectId: id, ip });
    return { ok: true };
  }

  async prices(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query("SELECT id, channel, country, unit_price_micro_usd, version, status, effective_from, created_at FROM prices ORDER BY channel, country, version DESC LIMIT 200");
    return r.rows.map((p) => ({ id: p.id, channel: p.channel, country: p.country, unitPriceMicroUsd: String(p.unit_price_micro_usd), version: p.version, status: p.status, effectiveFrom: p.effective_from, createdAt: p.created_at }));
  }
  async createPrice(c: AuthContext, body: unknown, ip: string | null) {
    this.staff(c); const b = obj(body);
    const channel = b.channel; if (channel !== "email" && channel !== "whatsapp") bad({ channel: "email or whatsapp" });
    const country = typeof b.country === "string" ? b.country.trim().toUpperCase() : "*";
    if (country !== "*" && !/^[A-Z]{2}$/.test(country)) bad({ country: "* or two letters" });
    const micro = int(b.unitPriceMicroUsd, "unitPriceMicroUsd", 0, 10_000_000);
    const r = await this.db.pool.query(
      "INSERT INTO prices(channel,country,unit_price_micro_usd,version) VALUES ($1,$2,$3,(SELECT COALESCE(MAX(version),0)+1 FROM prices WHERE channel=$1 AND country=$2)) RETURNING id, version", [channel, country, micro]);
    await writeAudit(this.db.pool, { actorId: c.userId, action: "price.proposed", subjectType: "price", subjectId: r.rows[0].id, ip, meta: { channel, country, micro } });
    return { id: r.rows[0].id as string, version: r.rows[0].version as number };
  }
  async approvePrice(c: AuthContext, idRaw: string, ip: string | null) {
    this.sup(c); const id = this.id(idRaw);
    const cl = await this.db.pool.connect();
    try {
      await cl.query("BEGIN");
      const p = await cl.query("SELECT channel, country, status FROM prices WHERE id=$1 FOR UPDATE", [id]);
      if (!p.rowCount) throw new NotFoundException({ error: "not_found" });
      if (p.rows[0].status !== "pending_approval") throw new ConflictException({ error: "price_not_pending" });
      await cl.query("UPDATE prices SET status='retired' WHERE channel=$1 AND country=$2 AND status='active'", [p.rows[0].channel, p.rows[0].country]);
      await cl.query("UPDATE prices SET status='active', approved_by=$2, effective_from=now() WHERE id=$1", [id, c.userId]);
      await writeAudit(cl, { actorId: c.userId, action: "price.approved", subjectType: "price", subjectId: id, ip });
      await cl.query("COMMIT");
    } catch (e) { await cl.query("ROLLBACK").catch(() => undefined); throw e; } finally { cl.release(); }
    return { ok: true };
  }

  async providers(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT p.id, p.key, p.channel, p.kind, p.enabled, p.maintenance, p.priority, p.weight, p.cost_micro_usd,
      p.config->>'gateway_url' AS gateway_url, h.status AS health_status, h.success_rate, h.checked_at
      FROM providers p
      LEFT JOIN LATERAL (
        SELECT status, success_rate, checked_at FROM provider_health
        WHERE provider_id=p.id ORDER BY checked_at DESC LIMIT 1
      ) h ON true
      ORDER BY p.channel, p.priority`);
    return r.rows.map((p) => {
      const credentialsConfigured = p.kind === "RESEND"
        ? Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.RESEND_WEBHOOK_SECRET)
        : p.kind === "PERSONAL_LINKED_DEVICE"
          ? Boolean(process.env.WA_GATEWAY_TOKEN && typeof p.gateway_url === "string" && p.gateway_url.startsWith("https://"))
          : null;
      return {
        id: p.id, key: p.key, channel: p.channel, kind: p.kind, enabled: p.enabled, maintenance: p.maintenance,
        priority: p.priority, weight: p.weight, costMicroUsd: String(p.cost_micro_usd),
        credentialsConfigured, health: p.health_status ?? "unknown",
        successRate: p.success_rate === null ? null : Number(p.success_rate), checkedAt: p.checked_at ?? null,
      };
    });
  }
  /** Perform an on-demand, secret-safe connectivity check and persist its result. No provider state is changed. */
  async checkProvider(c: AuthContext, idRaw: string, ip: string | null) {
    this.sup(c);
    const id = this.id(idRaw);
    const found = await this.db.pool.query("SELECT id, key, kind, config->>'gateway_url' AS gateway_url FROM providers WHERE id=$1", [id]);
    const p = found.rows[0];
    if (!p) throw new NotFoundException({ error: "not_found" });
    const started = Date.now();
    let status: "healthy" | "degraded" | "down" | "unknown" = "unknown";
    let detail = "health_check_not_supported";
    try {
      if (p.kind === "RESEND") {
        if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !process.env.RESEND_WEBHOOK_SECRET) {
          detail = "credentials_missing";
        } else {
          const senderMatch = process.env.EMAIL_FROM.match(/@([A-Za-z0-9.-]+)/);
          const senderDomain = senderMatch?.[1]?.toLowerCase();
          if (!senderDomain) {
            status = "down";
            detail = "sender_address_invalid";
          } else {
            const response = await fetch("https://api.resend.com/domains", {
              headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` },
              signal: AbortSignal.timeout(8000),
            }) as unknown as MinimalResponse;
            if (!response.ok) {
              status = response.status >= 500 ? "degraded" : "down";
              detail = `provider_http_${response.status}`;
            } else {
              const payload = await response.json().catch(() => ({})) as { data?: Array<{ name?: string; status?: string }> };
              const domain = payload.data?.find((x) => String(x.name ?? "").toLowerCase() === senderDomain);
              if (!domain) {
                status = "down";
                detail = "sender_domain_not_found";
              } else if (domain.status !== "verified") {
                status = "down";
                detail = "sender_domain_not_verified";
              } else {
                status = "healthy";
                detail = "sender_domain_verified";
              }
            }
          }
        }
      } else if (p.kind === "PERSONAL_LINKED_DEVICE") {
        const healthUrl = gatewayHealthEndpoint(p.gateway_url);
        if (!healthUrl) {
          detail = "gateway_url_not_configured";
        } else {
          // The gateway health route is public for Railway health checks; it does not need the message token.
          const response = await fetch(healthUrl, {
            signal: AbortSignal.timeout(8000),
          }) as unknown as MinimalResponse;
          const data = await response.json().catch(() => ({})) as { ready?: boolean; database?: string };
          status = response.ok && data.ready === true && data.database === "ok" ? "healthy" : response.ok ? "degraded" : "down";
          detail = status === "healthy" ? "gateway_ready" : response.ok ? "gateway_not_ready" : `gateway_http_${response.status}`;
        }
      }
    } catch {
      status = "down";
      detail = "health_check_unreachable";
    }
    const latency = Date.now() - started;
    const checked = await this.db.pool.query(
      "INSERT INTO provider_health(provider_id,status,success_rate,p95_latency_ms,circuit_state,detail) VALUES ($1,$2,$3,$4,$5,$6) RETURNING checked_at",
      [id, status, status === "healthy" ? 1 : status === "down" ? 0 : null, latency, status === "down" ? "open" : "closed", detail],
    );
    await writeAudit(this.db.pool, { actorId: c.userId, action: "provider.health_checked", subjectType: "provider", subjectId: id, ip, meta: { status, latencyMs: latency, detail } });
    return { id, status, latencyMs: latency, detail, checkedAt: checked.rows[0].checked_at };
  }

  async setProvider(c: AuthContext, idRaw: string, body: unknown, ip: string | null) {
    this.sup(c); const id = this.id(idRaw); const b = obj(body);
    const sets: string[] = []; const vals: unknown[] = [id];
    for (const k of ["enabled", "maintenance"] as const) if (k in b) { if (typeof b[k] !== "boolean") bad({ [k]: "boolean" }); vals.push(b[k]); sets.push(`${k}=$${vals.length}`); }
    if ("priority" in b) { vals.push(int(b.priority, "priority", 0, 10000)); sets.push(`priority=$${vals.length}`); }
    if ("weight" in b) { vals.push(int(b.weight, "weight", 0, 10000)); sets.push(`weight=$${vals.length}`); }
    if (!sets.length) bad({ body: "nothing to change" });
    const r = await this.db.pool.query(`UPDATE providers SET ${sets.join(",")}, updated_at=now() WHERE id=$1 RETURNING key`, vals);
    if (!r.rowCount) throw new NotFoundException({ error: "not_found" });
    await writeAudit(this.db.pool, { actorId: c.userId, action: "provider.updated", subjectType: "provider", subjectId: id, ip, meta: { key: r.rows[0].key, ...b } });
    return { ok: true };
  }

  /** Read-only project routing matrix. Secrets and credential values are never returned. */
  async routing(c: AuthContext) {
    this.staff(c);
    const [projects, providers] = await Promise.all([
      this.db.pool.query(`SELECT p.id, p.name, o.name AS organization,
        COALESCE(json_agg(json_build_object('providerId', r.provider_id, 'channel', r.channel, 'enabled', r.enabled,
          'priority', r.priority, 'weight', r.weight)) FILTER (WHERE r.provider_id IS NOT NULL), '[]'::json) AS routes
        FROM projects p JOIN organizations o ON o.id=p.organization_id
        LEFT JOIN project_provider_routes r ON r.project_id=p.id
        GROUP BY p.id, p.name, o.name ORDER BY o.name, p.name`),
      this.db.pool.query(`SELECT p.id, p.key, p.channel, p.enabled, p.maintenance, p.priority, p.weight,
        COALESCE(h.status,'unknown') AS health
        FROM providers p LEFT JOIN LATERAL (
          SELECT status FROM provider_health WHERE provider_id=p.id ORDER BY checked_at DESC LIMIT 1
        ) h ON true ORDER BY p.channel, p.priority, p.key`),
    ]);
    return {
      projects: projects.rows.map((p) => ({ id: p.id, name: p.name, organization: p.organization, routes: p.routes })),
      providers: providers.rows.map((p) => ({ id: p.id, key: p.key, channel: p.channel, enabled: p.enabled,
        maintenance: p.maintenance, priority: p.priority, weight: p.weight, health: p.health })),
    };
  }

  /** Super Admin controls per-project allowlists and deterministic route order. An empty route list restores global priority. */
  async setProjectRouting(c: AuthContext, projectIdRaw: string, body: unknown, ip: string | null) {
    this.sup(c);
    const projectId = this.id(projectIdRaw);
    const b = obj(body);
    if (b.channel !== "email" && b.channel !== "whatsapp") bad({ channel: "email or whatsapp" });
    const channel = b.channel as "email" | "whatsapp";
    if (!Array.isArray(b.routes) || b.routes.length > 20) bad({ routes: "array of up to 20 provider routes required" });
    const routeInputs = b.routes as unknown[];
    const routes: { providerId: string; enabled: boolean; priority: number; weight: number }[] = routeInputs.map((item: unknown, index: number) => {
      const x = obj(item);
      const providerId = typeof x.providerId === "string" ? x.providerId : "";
      if (!isUuid(providerId)) bad({ [`routes.${index}.providerId`]: "valid provider id required" });
      if (typeof x.enabled !== "boolean") bad({ [`routes.${index}.enabled`]: "boolean required" });
      return {
        providerId,
        enabled: x.enabled as boolean,
        priority: int(x.priority, `routes.${index}.priority`, 0, 10000),
        weight: int(x.weight, `routes.${index}.weight`, 0, 10000),
      };
    });
    if (new Set(routes.map((r) => r.providerId)).size !== routes.length) bad({ routes: "provider ids must be unique" });
    await this.db.tx(async (tx) => {
      const project = await tx.query("SELECT id FROM projects WHERE id=$1::uuid FOR UPDATE", [projectId]);
      if (!project.rows[0]) throw new NotFoundException({ error: "not_found" });
      const ids = routes.map((r) => r.providerId);
      if (ids.length) {
        const valid = await tx.query("SELECT id FROM providers WHERE id = ANY($1::uuid[]) AND channel=$2", [ids, channel]);
        if (valid.rowCount !== ids.length) bad({ routes: "every provider must exist and match the selected channel" });
      }
      if (routes.length === 0) {
        await tx.query("DELETE FROM project_provider_routes WHERE project_id=$1::uuid AND channel=$2", [projectId, channel]);
        await writeAudit(tx, { actorId: c.userId, action: "project.routing_reset", subjectType: "project", subjectId: projectId, ip, meta: { channel, mode: "global_priority" } });
        return;
      }
      await tx.query("UPDATE project_provider_routes SET enabled=false, updated_by=$3, updated_at=now() WHERE project_id=$1::uuid AND channel=$2", [projectId, channel, c.userId]);
      for (const route of routes) {
        await tx.query(`INSERT INTO project_provider_routes(project_id,provider_id,channel,enabled,priority,weight,created_by,updated_by)
          VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7::uuid,$7::uuid)
          ON CONFLICT (project_id,provider_id) DO UPDATE SET channel=EXCLUDED.channel,enabled=EXCLUDED.enabled,
            priority=EXCLUDED.priority,weight=EXCLUDED.weight,updated_by=EXCLUDED.updated_by,updated_at=now()`,
          [projectId, route.providerId, channel, route.enabled, route.priority, route.weight, c.userId]);
      }
      await writeAudit(tx, { actorId: c.userId, action: "project.routing_updated", subjectType: "project", subjectId: projectId,
        ip, meta: { channel, routeCount: routes.length, enabledCount: routes.filter((r) => r.enabled).length } });
    });
    return { ok: true, channel, routesSaved: routes.length };
  }

  async setUserStatus(c: AuthContext, idRaw: string, body: unknown, ip: string | null) {
    this.sup(c); const id = this.id(idRaw); const b = obj(body);
    if (b.status !== "active" && b.status !== "suspended") bad({ status: "active or suspended" });
    if (id === c.userId) throw new ForbiddenException({ error: "cannot_change_own_status" });
    const r = await this.db.pool.query("UPDATE users SET status=$2 WHERE id=$1 AND role <> 'super_admin' AND status IN ('active','suspended') RETURNING id", [id, b.status]);
    if (!r.rowCount) throw new NotFoundException({ error: "not_found" });
    if (b.status === "suspended") await this.db.pool.query("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [id]).catch(() => undefined);
    await writeAudit(this.db.pool, { actorId: c.userId, action: `user.${b.status}`, subjectType: "user", subjectId: id, ip });
    return { ok: true };
  }

  /** Public footer details; only what an admin saved, nothing invented. */
  async publicCompany() {
    const r = await this.db.pool.query("SELECT value FROM system_settings WHERE key='company'");
    const v = obj(r.rows[0]?.value);
    const str = (k: string, max: number) => (typeof v[k] === "string" ? (v[k] as string).slice(0, max) : "");
    return { legalName: str("legalName", 120), address: str("address", 400), email: str("email", 120), phone: str("phone", 40) };
  }
  /** Approved prices and live providers only. No costs, margins or internal state. */
  async publicPricing() {
    const whatsappFlags = process.env.WA_CUSTOMER_SEND_ENABLED === "true" && process.env.WHATSAPP_LINKED_DEVICE_ENABLED === "true";
    const [pr, pv] = await Promise.all([
      this.db.pool.query("SELECT channel, country, unit_price_micro_usd AS micro FROM prices WHERE status='active'"),
      this.db.pool.query(
        `SELECT p.channel,
          bool_or(p.enabled AND NOT p.maintenance
            AND EXISTS (SELECT 1 FROM provider_health h WHERE h.provider_id=p.id AND h.status='healthy' AND h.checked_at > now()-interval '30 minutes')
            AND (
              (p.channel='email' AND p.kind='RESEND')
              OR (p.channel='whatsapp' AND p.key='whatsapp_linked_device'
                AND p.config->>'customer_sending_enabled'='true'
                AND p.config->>'delivery_receipts'='otp_delivery_link_v1'
                AND $1::boolean)
            )
          ) AS live
         FROM providers p WHERE p.channel IN ('email','whatsapp') GROUP BY p.channel`,
        [whatsappFlags],
      ),
    ]);
    return buildPublicPricing(pr.rows, pv.rows);
  }
  async setCompany(c: AuthContext, body: unknown, ip: string | null) {
    this.sup(c); const b = obj(body);
    const t = (k: string, max: number): string => {
      const v = typeof b[k] === "string" ? (b[k] as string).trim() : "";
      if (v.length > max || /[<>]/.test(v)) bad({ [k]: `up to ${max} characters, no < or >` });
      return v;
    };
    const value = { legalName: t("legalName", 120), address: t("address", 400), email: t("email", 120), phone: t("phone", 40), paymentInstructions: t("paymentInstructions", 1000) };
    if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) bad({ email: "not a valid email" });
    await this.db.pool.query("INSERT INTO system_settings(key,value,updated_by,updated_at) VALUES ('company',$1::jsonb,$2,now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()", [JSON.stringify(value), c.userId]);
    await writeAudit(this.db.pool, { actorId: c.userId, action: "company.updated", subjectType: "setting", subjectId: "company", ip });
    return { ok: true };
  }
  async company(c: AuthContext) {
    this.staff(c);
    // Payment details are for signed-in customers and admins only, never the public footer.
    const r = await this.db.pool.query("SELECT value->>'paymentInstructions' AS p FROM system_settings WHERE key='company'");
    return { ...(await this.publicCompany()), paymentInstructions: String(r.rows[0]?.p ?? "") };
  }

  async tickets(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT t.id, t.subject, t.status, t.priority, t.created_at, t.updated_at, o.name AS organization, u.email AS assignee
      FROM tickets t JOIN organizations o ON o.id=t.organization_id LEFT JOIN users u ON u.id=t.assignee_id ORDER BY t.updated_at DESC LIMIT 100`);
    return r.rows.map((t) => ({ id: t.id, subject: t.subject, status: t.status, priority: t.priority, organization: t.organization, assignee: t.assignee ?? null, updatedAt: t.updated_at }));
  }
  async deliveries(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT d.id, d.event_type, d.status, d.attempts, d.last_status_code, d.last_error, d.created_at, w.url
      FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id ORDER BY d.created_at DESC LIMIT 100`);
    return r.rows.map((d) => {
      let host = ""; try { host = new URL(d.url as string).host; } catch { /* ignore */ }
      return { id: d.id, event: d.event_type, status: d.status, attempts: d.attempts, code: d.last_status_code, error: d.last_error ? String(d.last_error).slice(0, 160) : null, host, createdAt: d.created_at };
    });
  }

  async orgs(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query("SELECT o.id, o.name, o.country, o.status, o.risk_level, o.created_at, u.email AS owner, (SELECT status FROM customer_verifications cv WHERE cv.organization_id=o.id ORDER BY cv.created_at DESC LIMIT 1) AS verification FROM organizations o JOIN users u ON u.id=o.owner_user_id ORDER BY o.created_at DESC LIMIT 100");
    return r.rows.map((o) => ({ id: o.id, name: o.name, country: o.country ?? "", status: o.status, riskLevel: o.risk_level, owner: o.owner, verification: o.verification ?? "none", createdAt: o.created_at }));
  }
  async updateOrg(c: AuthContext, idRaw: string, body: unknown, ip: string | null) {
    this.sup(c); const id = this.id(idRaw); const b = obj(body);
    const sets: string[] = []; const vals: unknown[] = [id];
    if ("name" in b) { const n = typeof b.name === "string" ? b.name.trim() : ""; if (n.length < 2 || n.length > 120) bad({ name: "2-120 characters" }); vals.push(n); sets.push(`name=$${vals.length}`); }
    if ("country" in b) { const k = typeof b.country === "string" ? b.country.trim().toUpperCase() : ""; if (k && !/^[A-Z]{2}$/.test(k)) bad({ country: "two letters" }); vals.push(k || null); sets.push(`country=$${vals.length}`); }
    if ("status" in b) { if (b.status !== "active" && b.status !== "suspended") bad({ status: "active or suspended" }); vals.push(b.status); sets.push(`status=$${vals.length}`); }
    if ("riskLevel" in b) { if (!["low", "normal", "elevated", "high"].includes(String(b.riskLevel))) bad({ riskLevel: "low, normal, elevated or high" }); vals.push(b.riskLevel); sets.push(`risk_level=$${vals.length}`); }
    if (!sets.length) bad({ body: "nothing to change" });
    const r = await this.db.pool.query(`UPDATE organizations SET ${sets.join(",")}, updated_at=now() WHERE id=$1 AND status IN ('active','suspended') RETURNING id`, vals);
    if (!r.rowCount) throw new NotFoundException({ error: "not_found" });
    await writeAudit(this.db.pool, { actorId: c.userId, action: "organization.updated", subjectType: "organization", subjectId: id, ip, meta: b });
    return { ok: true };
  }
  /** Admin or Super Admin decide a customer's live-sending review. Atomic and idempotent (SQL function); Support cannot decide. */
  async setVerification(c: AuthContext, idRaw: string, body: unknown, ip: string | null) {
    this.staff(c); const id = this.id(idRaw); const b = obj(body);
    if (b.status !== "approved" && b.status !== "rejected") bad({ status: "approved or rejected" });
    const note = typeof b.note === "string" ? b.note : "";
    try {
      const r = await this.db.pool.query("SELECT changed, new_status, previous_status FROM admin_decide_customer_review($1::uuid,$2::uuid,$3::text,$4::text,$5::inet)", [id, c.userId, b.status, note, ip]);
      return { ok: true, changed: r.rows[0].changed as boolean, status: r.rows[0].new_status as string, previous: r.rows[0].previous_status as string };
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      if (m.includes("organization_not_found")) throw new NotFoundException({ error: "not_found" });
      if (m.includes("email_not_verified")) throw new ConflictException({ error: "email_not_verified", message: "The customer has not verified their email yet." });
      if (m.includes("reason_required")) bad({ note: "A reason of at least 3 characters is required to reject." });
      if (m.includes("not_permitted")) throw new ForbiddenException({ error: "forbidden" });
      throw e;
    }
  }

  /** Read-only customer queue for Admin, Super Admin and Support. Filter buckets: pending (email not verified), review (awaiting decision), active, rejected, suspended. */
  async customers(c: AuthContext, statusRaw: unknown, qRaw: unknown) {
    if (!["super_admin", "admin_staff", "support_staff"].includes(c.role)) throw new ForbiddenException({ error: "forbidden" });
    const status = typeof statusRaw === "string" && ["pending", "review", "active", "rejected", "suspended"].includes(statusRaw) ? statusRaw : null;
    const q = typeof qRaw === "string" ? qRaw.trim().slice(0, 100) : "";
    const like = q ? `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%` : null;
    const r = await this.db.pool.query(
      `SELECT * FROM (
         SELECT u.id AS user_id, o.id AS organization_id, u.email::text AS email, u.display_name, o.name AS organization, u.created_at, u.email_verified_at, u.status AS account_status,
                coalesce(cv.status,'none') AS review_status,
                CASE WHEN u.status='suspended' THEN 'suspended' WHEN u.status='pending' THEN 'pending'
                     WHEN cv.status='rejected' THEN 'rejected' WHEN cv.status='approved' THEN 'active' ELSE 'review' END AS bucket
         FROM users u JOIN organizations o ON o.owner_user_id=u.id
         LEFT JOIN LATERAL (SELECT status FROM customer_verifications WHERE organization_id=o.id ORDER BY created_at DESC, id DESC LIMIT 1) cv ON true
         WHERE u.role='customer' AND ($1::text IS NULL OR u.email::text ILIKE $1::text ESCAPE '\\' OR u.display_name ILIKE $1::text ESCAPE '\\' OR o.name ILIKE $1::text ESCAPE '\\')
       ) x WHERE ($2::text IS NULL OR bucket=$2::text) ORDER BY created_at DESC LIMIT 100`, [like, status]);
    return r.rows.map((x) => ({ userId: x.user_id, organizationId: x.organization_id, email: x.email, name: x.display_name, organization: x.organization, createdAt: x.created_at, emailVerified: x.email_verified_at !== null, accountStatus: x.account_status, reviewStatus: x.review_status, bucket: x.bucket }));
  }

  async customerDetail(c: AuthContext, idRaw: string) {
    if (!["super_admin", "admin_staff", "support_staff"].includes(c.role)) throw new ForbiddenException({ error: "forbidden" });
    const id = this.id(idRaw);
    const u = await this.db.pool.query(
      `SELECT u.id, o.id AS organization_id, u.email::text AS email, u.display_name, u.status, u.created_at, u.email_verified_at, o.name AS organization, o.country,
              COALESCE(w.paid_micro_usd + w.promo_micro_usd - w.reserved_micro_usd, 0)::bigint AS available
       FROM users u JOIN organizations o ON o.owner_user_id=u.id LEFT JOIN wallets w ON w.organization_id=o.id WHERE u.id=$1 AND u.role='customer'`, [id]);
    if (!u.rowCount) throw new NotFoundException({ error: "not_found" });
    const x = u.rows[0];
    const h = await this.db.pool.query(
      `SELECT cv.id, cv.status, cv.use_case, cv.website, cv.note, cv.created_at, cv.reviewed_at, rv.email::text AS reviewer
       FROM customer_verifications cv LEFT JOIN users rv ON rv.id=cv.reviewed_by WHERE cv.organization_id=$1 ORDER BY cv.created_at DESC, cv.id DESC LIMIT 10`, [x.organization_id]);
    return { userId: x.id, organizationId: x.organization_id, email: x.email, name: x.display_name, organization: x.organization, country: x.country ?? "", accountStatus: x.status, createdAt: x.created_at, emailVerified: x.email_verified_at !== null, availableMicroUsd: String(x.available),
      reviews: h.rows.map((r) => ({ id: r.id, status: r.status, useCase: r.use_case, website: r.website, note: r.note, submittedAt: r.created_at, reviewedAt: r.reviewed_at, reviewer: r.reviewer })) };
  }
  async createStaff(c: AuthContext, body: unknown, ip: string | null) {
    this.sup(c); const b = obj(body);
    if (b.role !== "admin_staff" && b.role !== "support_staff") bad({ role: "admin_staff or support_staff" });
    const email = parseEmail(b.email); if (!email.ok) bad({ email: email.error });
    const name = parseDisplayName(typeof b.name === "string" ? b.name : ""); if (!name.ok) bad({ name: name.error });
    const pw = parsePassword(typeof b.password === "string" ? b.password : "", email.ok ? email.value : ""); if (!pw.ok) bad({ password: pw.error });
    const hash = await hashPassword(pw.ok ? pw.value : "");
    const r = await this.db.pool.query(
      `INSERT INTO users(email, password_hash, display_name, role, status, email_verified_at, mfa_required)
       VALUES ($1::citext, $2::text, $3::text, $4::text, 'active', now(), true) ON CONFLICT (email) DO NOTHING RETURNING id`,
      [email.ok ? email.value : "", hash, name.ok ? name.value : "", b.role]);
    if (!r.rows[0]) throw new ConflictException({ error: "email_taken" });
    await writeAudit(this.db.pool, { actorId: c.userId, action: "admin.staff_created", subjectType: "user", subjectId: r.rows[0].id, ip, meta: { role: b.role } });
    return { id: r.rows[0].id as string, email: email.ok ? email.value : "", role: b.role as string };
  }
}
