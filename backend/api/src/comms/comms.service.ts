import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { isUuid } from "../auth/validators";
import { writeAudit } from "../common/audit";
import { AUTOMATIONS, nextOccurrence, OCCASIONS, type AutomationKey } from "./comms-content";
import { audienceSql, cleanFilters } from "./comms-audience";
import { LOCALES, renderMessage, unknownVariables, unsafeLinks, type Content } from "./comms-render";
import { CommsWorkerService, DEFAULT_SETTINGS, type CommSettings } from "./comms-worker.service";

const KINDS = ["marketing", "seasonal", "announcement"] as const;
export const CATEGORIES = ["product", "offers", "seasonal", "newsletter", "education"] as const;
const RECURRENCE = ["none", "yearly", "hijri_yearly"];
const CAMPAIGN = `id,name,kind,category,status,content,segment,recurrence,scheduled_at AS "scheduledAt",approved_at AS "approvedAt",completed_at AS "completedAt",created_at AS "createdAt"`;
const STATS = `count(*)::int AS selected, count(*) FILTER (WHERE accepted_at IS NOT NULL)::int AS accepted, count(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS delivered,
  count(*) FILTER (WHERE status='bounced' AND error='hard_bounce')::int AS "hardBounces", count(*) FILTER (WHERE error='soft_bounce')::int AS "softBounces",
  count(*) FILTER (WHERE status='complained')::int AS complaints, count(*) FILTER (WHERE status='failed')::int AS failed, count(*) FILTER (WHERE status='skipped')::int AS skipped,
  count(*) FILTER (WHERE status IN ('queued','sending'))::int AS waiting, count(*) FILTER (WHERE opened_at IS NOT NULL)::int AS opened,
  count(*) FILTER (WHERE clicked_at IS NOT NULL)::int AS clicked, count(*) FILTER (WHERE unsubscribed_at IS NOT NULL)::int AS unsubscribed`;
const bad = (fields: Record<string, string>): never => { throw new BadRequestException({ error: "validation_failed", fields }); };
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

export function cleanContent(raw: unknown): Record<string, Content> {
  const out: Record<string, Content> = {};
  for (const [locale, value] of Object.entries(obj(raw))) {
    if (!(LOCALES as readonly string[]).includes(locale)) continue;
    const v = obj(value);
    const subject = String(v.subject ?? "").trim(), preview = String(v.preview ?? "").trim(), body = String(v.body ?? "").replace(/\r\n/g, "\n").trim();
    if (!subject && !body) continue;
    if (!subject || subject.length > 200) bad({ [`${locale}.subject`]: "1-200 characters" });
    if (!body || body.length > 10_000) bad({ [`${locale}.body`]: "1-10000 characters" });
    if (preview.length > 200) bad({ [`${locale}.preview`]: "Up to 200 characters" });
    const unknown = unknownVariables(`${subject}\n${preview}\n${body}`);
    if (unknown.length) bad({ [`${locale}.body`]: `Unknown variable: ${unknown[0]}` });
    if (unsafeLinks(body).length) bad({ [`${locale}.body`]: "Links and images must start with https:// or {{dashboard_url}}" });
    out[locale] = { subject, preview, body };
  }
  if (!Object.keys(out).length) bad({ content: "Write the subject and message in at least one language" });
  return out;
}

@Injectable()
export class CommsService {
  constructor(private readonly db: DbService, private readonly worker: CommsWorkerService) {}

  private staff(c: AuthContext) { if (!["admin_staff", "super_admin"].includes(c.role)) throw new ForbiddenException({ error: "forbidden" }); }
  private owner(c: AuthContext) { if (c.role !== "super_admin") throw new ForbiddenException({ error: "super_admin_required" }); }
  private id(raw: string) { if (!isUuid(raw)) throw new NotFoundException({ error: "not_found" }); return raw; }
  private audit(c: AuthContext, action: string, id: string, ip: string | undefined, meta: Record<string, unknown> = {}) {
    return writeAudit(this.db.pool, { actorId: c.userId, action: `comms.${action}`, subjectType: "communication", subjectId: id, ip: ip ?? null, meta });
  }

  async dashboard(c: AuthContext) {
    this.staff(c);
    const [campaigns, consents, month, byLocale, byCountry, monthly] = await Promise.all([
      this.db.pool.query("SELECT status,count(*)::int AS n FROM comm_campaigns GROUP BY status"),
      this.db.pool.query("SELECT consent_status AS status,count(*)::int AS n FROM comm_preferences GROUP BY consent_status"),
      this.db.pool.query(`SELECT ${STATS} FROM comm_messages WHERE created_at > now()-interval '30 days'`),
      this.db.pool.query(`SELECT locale AS key,${STATS} FROM comm_messages GROUP BY locale ORDER BY 1`),
      this.db.pool.query(`SELECT COALESCE(o.country,'--') AS key,${STATS} FROM comm_messages m LEFT JOIN LATERAL (SELECT country FROM organizations WHERE owner_user_id=m.user_id ORDER BY created_at LIMIT 1) o ON true GROUP BY 1 ORDER BY 2 DESC LIMIT 20`),
      this.db.pool.query(`SELECT to_char(date_trunc('month',created_at),'YYYY-MM') AS key,${STATS} FROM comm_messages GROUP BY 1 ORDER BY 1 DESC LIMIT 12`),
    ]);
    return { campaigns: campaigns.rows, consents: consents.rows, last30: month.rows[0], byLocale: byLocale.rows, byCountry: byCountry.rows, monthly: monthly.rows, health: await this.worker.health(), settings: await this.worker.settings() };
  }

  // ---- campaigns ----
  async list(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT ${CAMPAIGN},(SELECT row_to_json(x) FROM (SELECT ${STATS} FROM comm_messages m WHERE m.campaign_id=comm_campaigns.id) x) AS stats FROM comm_campaigns ORDER BY created_at DESC LIMIT 200`);
    return r.rows;
  }

  private parse(body: unknown) {
    const b = obj(body);
    const name = String(b.name ?? "").trim();
    if (name.length < 2 || name.length > 120) bad({ name: "2-120 characters" });
    const kind = String(b.kind ?? "marketing");
    if (!(KINDS as readonly string[]).includes(kind)) bad({ kind: "Unknown kind" });
    const category = kind === "announcement" ? "service" : String(b.category ?? (kind === "seasonal" ? "seasonal" : "product"));
    if (kind !== "announcement" && !(CATEGORIES as readonly string[]).includes(category)) bad({ category: "Unknown category" });
    const recurrence = RECURRENCE.includes(String(b.recurrence)) ? String(b.recurrence) : "none";
    return { name, kind, category, recurrence, content: cleanContent(b.content), segment: cleanFilters(b.segment) };
  }

  async create(c: AuthContext, body: unknown, ip?: string) {
    this.staff(c);
    const v = this.parse(body);
    const r = await this.db.pool.query(`INSERT INTO comm_campaigns(name,kind,category,recurrence,content,segment,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${CAMPAIGN}`,
      [v.name, v.kind, v.category, v.recurrence, JSON.stringify(v.content), JSON.stringify(v.segment), c.userId]);
    await this.audit(c, "campaign_created", r.rows[0].id, ip, { name: v.name });
    return r.rows[0];
  }

  private async find(idRaw: string) {
    const r = await this.db.pool.query(`SELECT ${CAMPAIGN} FROM comm_campaigns WHERE id=$1`, [this.id(idRaw)]);
    if (!r.rows[0]) throw new NotFoundException({ error: "not_found" });
    return r.rows[0];
  }

  /** Any edit returns the campaign to draft, so approved text can never change unnoticed. */
  async update(c: AuthContext, idRaw: string, body: unknown, ip?: string) {
    this.staff(c);
    const v = this.parse(body);
    const r = await this.db.pool.query(
      `UPDATE comm_campaigns SET name=$2,kind=$3,category=$4,recurrence=$5,content=$6,segment=$7,status='draft',approved_by=NULL,approved_at=NULL,updated_at=now()
       WHERE id=$1 AND status IN ('draft','pending_approval','approved','scheduled','paused') AND NOT EXISTS (SELECT 1 FROM comm_messages m WHERE m.campaign_id=comm_campaigns.id) RETURNING ${CAMPAIGN}`,
      [this.id(idRaw), v.name, v.kind, v.category, v.recurrence, JSON.stringify(v.content), JSON.stringify(v.segment)]);
    if (!r.rows[0]) throw new BadRequestException({ error: "campaign_cannot_be_edited" });
    await this.audit(c, "campaign_updated", idRaw, ip);
    return r.rows[0];
  }

  async act(c: AuthContext, idRaw: string, body: unknown, ip?: string) {
    this.staff(c);
    const b = obj(body), action = String(b.action ?? "");
    const campaign = await this.find(idRaw);
    const move = async (from: string[], to: string, extra = "", params: unknown[] = []) => {
      const r = await this.db.pool.query(`UPDATE comm_campaigns SET status=$2,updated_at=now()${extra} WHERE id=$1 AND status=ANY($3::text[]) RETURNING ${CAMPAIGN}`, [campaign.id, to, from, ...params]);
      if (!r.rows[0]) throw new BadRequestException({ error: "action_not_allowed_in_this_state" });
      await this.audit(c, `campaign_${action}`, campaign.id, ip, { from: campaign.status, to });
      return r.rows[0];
    };
    switch (action) {
      case "submit": return move(["draft"], "pending_approval");
      case "approve": this.owner(c); return move(["pending_approval"], "approved", ",approved_by=$4::uuid,approved_at=now()", [c.userId]);
      case "reject": this.owner(c); return move(["pending_approval", "approved"], "draft", ",approved_by=NULL,approved_at=NULL");
      case "schedule": case "send": {
        this.owner(c);
        if (b.confirm !== true) throw new BadRequestException({ error: "confirmation_required" });
        const at = action === "send" ? new Date() : new Date(String(b.scheduledAt ?? ""));
        if (Number.isNaN(at.getTime()) || (action === "schedule" && at.getTime() < Date.now() - 60_000)) bad({ scheduledAt: "Choose a future date and time" });
        return move(["approved", "scheduled"], "scheduled", ",scheduled_at=$4::timestamptz", [at.toISOString()]);
      }
      case "pause": return move(["scheduled", "sending"], "paused");
      case "resume": {
        this.owner(c);
        const started = await this.db.pool.query("SELECT 1 FROM comm_messages WHERE campaign_id=$1 LIMIT 1", [campaign.id]);
        return move(["paused"], started.rows[0] ? "sending" : "scheduled");
      }
      case "cancel": {
        const out = await move(["draft", "pending_approval", "approved", "scheduled", "sending", "paused"], "cancelled");
        await this.db.pool.query("UPDATE comm_messages SET status='skipped',error='cancelled' WHERE campaign_id=$1 AND status='queued'", [campaign.id]);
        return out;
      }
      case "duplicate": {
        const r = await this.db.pool.query(`INSERT INTO comm_campaigns(name,kind,category,recurrence,content,segment,created_by)
          SELECT left(name || ' (copy)',120),kind,category,recurrence,content,segment,$2 FROM comm_campaigns WHERE id=$1 RETURNING ${CAMPAIGN}`, [campaign.id, c.userId]);
        await this.audit(c, "campaign_duplicate", r.rows[0].id, ip, { source: campaign.id });
        return r.rows[0];
      }
      default: throw new BadRequestException({ error: "invalid_action" });
    }
  }

  async report(c: AuthContext, idRaw: string) {
    this.staff(c);
    const campaign = await this.find(idRaw);
    const total = await this.db.pool.query(`SELECT ${STATS} FROM comm_messages WHERE campaign_id=$1`, [campaign.id]);
    const byLocale = await this.db.pool.query(`SELECT locale AS key,${STATS} FROM comm_messages WHERE campaign_id=$1 GROUP BY locale`, [campaign.id]);
    return { campaign, stats: total.rows[0], byLocale: byLocale.rows };
  }

  /** Counts only: this never returns addresses. */
  async audience(c: AuthContext, body: unknown) {
    this.staff(c);
    const b = obj(body), s = await this.worker.settings();
    const kind = String(b.kind ?? "marketing"), category = String(b.category ?? "product");
    const { sql, params } = audienceSql(cleanFilters(b.segment), s.lowBalanceMicroUsd);
    params.push(category);
    const consent = `cp.consent_status='granted' AND $${params.length}::text = ANY(cp.categories)`;
    const eligible = `s.email IS NULL AND u.email_verified_at IS NOT NULL${kind === "announcement" ? "" : ` AND ${consent}`}`;
    const r = await this.db.pool.query(
      `SELECT count(*)::int AS matching, count(*) FILTER (WHERE ${eligible} AND $${params.length}::text IS NOT NULL)::int AS eligible,
        count(*) FILTER (WHERE cp.consent_status='withdrawn')::int AS unsubscribed, count(*) FILTER (WHERE s.email IS NOT NULL)::int AS suppressed,
        count(*) FILTER (WHERE u.email_verified_at IS NULL)::int AS unverified ${sql}`, params);
    const row = r.rows[0];
    return { ...row, dailyLimit: s.dailyLimit, estimatedDays: Math.ceil(row.eligible / Math.max(1, s.dailyLimit)) };
  }

  async preview(c: AuthContext, body: unknown) {
    this.staff(c);
    const b = obj(body), locale = String(b.locale ?? "en"), content = cleanContent(b.content), s = await this.worker.settings();
    const tpl = content[locale] ?? Object.values(content)[0]!;
    const links = b.kind === "announcement" ? undefined : this.worker.links("preview");
    return renderMessage(tpl, this.worker.vars({ email: c.email, locale, name: c.displayName || undefined, company: "ABC Store" }, s, { campaign_name: String(b.name ?? ""), service_name: "Email OTP" }), locale, links);
  }

  /** A test goes only to the signed-in staff member's own address. */
  async test(c: AuthContext, body: unknown, ip?: string) {
    const rendered = await this.preview(c, body);
    const recent = await this.db.pool.query("SELECT count(*)::int AS n FROM comm_messages WHERE user_id=$1 AND automation_key='test' AND created_at > now()-interval '1 hour'", [c.userId]);
    if (recent.rows[0].n >= 10) throw new BadRequestException({ error: "too_many_test_emails" });
    await this.worker.queue({ class: "lifecycle", automation: "test", userId: c.userId, email: c.email, locale: String(obj(body).locale ?? "en"), dedupe: `test:${c.userId}:${Date.now()}`, ...rendered, subject: `[TEST] ${rendered.subject}` });
    await this.audit(c, "test_email", c.userId, ip);
    await this.worker.sendQueued();
    return { queuedTo: c.email };
  }

  // ---- templates and segments ----
  async templates(c: AuthContext) {
    this.staff(c);
    const saved = await this.db.pool.query(`SELECT id,name,locale,subject,preview_text AS preview,body FROM comm_templates ORDER BY name,locale LIMIT 300`);
    return { saved: saved.rows, builtIn: OCCASIONS.map((o) => ({ key: o.key, calendar: o.calendar, content: { ar: o.ar, en: o.en } })) };
  }
  async saveTemplate(c: AuthContext, body: unknown, ip?: string) {
    this.staff(c);
    const b = obj(body), name = String(b.name ?? "").trim(), locale = String(b.locale ?? "en");
    if (name.length < 2 || name.length > 80) bad({ name: "2-80 characters" });
    const t = cleanContent({ [locale]: b })[locale]!;
    const r = await this.db.pool.query(
      `INSERT INTO comm_templates(name,locale,subject,preview_text,body,updated_by) VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT (name,locale) DO UPDATE SET subject=$3,preview_text=$4,body=$5,updated_by=$6,updated_at=now() RETURNING id`, [name, locale, t.subject, t.preview ?? "", t.body, c.userId]);
    await this.audit(c, "template_saved", r.rows[0].id, ip, { name, locale });
    return r.rows[0];
  }
  async segments(c: AuthContext) { this.staff(c); return (await this.db.pool.query("SELECT id,name,filters FROM comm_segments ORDER BY name")).rows; }
  async saveSegment(c: AuthContext, body: unknown, ip?: string) {
    this.staff(c);
    const b = obj(body), name = String(b.name ?? "").trim();
    if (name.length < 2 || name.length > 80) bad({ name: "2-80 characters" });
    const r = await this.db.pool.query("INSERT INTO comm_segments(name,filters) VALUES($1,$2) ON CONFLICT (name) DO UPDATE SET filters=$2 RETURNING id,name,filters", [name, JSON.stringify(cleanFilters(b.filters))]);
    await this.audit(c, "segment_saved", r.rows[0].id, ip, { name });
    return r.rows[0];
  }

  // ---- automations and settings (Super Admin changes) ----
  async automations(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT a.key,a.enabled,(SELECT count(*)::int FROM comm_messages m WHERE m.automation_key=a.key) AS sent FROM comm_automations a`);
    const map = new Map(r.rows.map((x: any) => [x.key, x]));
    return (Object.keys(AUTOMATIONS) as AutomationKey[]).map((key) => ({ key, enabled: Boolean(map.get(key)?.enabled), messages: map.get(key)?.sent ?? 0, content: AUTOMATIONS[key] }));
  }
  async setAutomation(c: AuthContext, key: string, body: unknown, ip?: string) {
    this.owner(c);
    if (!Object.hasOwn(AUTOMATIONS, key)) throw new NotFoundException({ error: "not_found" });
    const enabled = obj(body).enabled === true;
    // enabled_at restarts the window, so switching a rule on never emails about old events.
    await this.db.pool.query(
      `INSERT INTO comm_automations(key,enabled,enabled_at,updated_by) VALUES($1,$2,now(),$3)
       ON CONFLICT (key) DO UPDATE SET enabled=$2,enabled_at=CASE WHEN $2 AND NOT comm_automations.enabled THEN now() ELSE comm_automations.enabled_at END,updated_by=$3`, [key, enabled, c.userId]);
    await this.audit(c, enabled ? "automation_enabled" : "automation_disabled", key, ip);
    return { key, enabled };
  }
  async saveSettings(c: AuthContext, body: unknown, ip?: string) {
    this.owner(c);
    const b = obj(body), next: CommSettings = await this.worker.settings();
    const int = (k: "dailyLimit" | "batchSize" | "frequencyDays" | "sendHourFrom" | "sendHourTo" | "lowBalanceMicroUsd" | "hijriAdjustDays", min: number, max: number) => {
      if (b[k] === undefined) return;
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < min || n > max) bad({ [k]: `${min}-${max}` });
      next[k] = n;
    };
    int("dailyLimit", 0, 100_000); int("batchSize", 1, 50); int("frequencyDays", 0, 60); int("sendHourFrom", 0, 23); int("sendHourTo", 1, 24);
    int("lowBalanceMicroUsd", 0, 1_000_000_000); int("hijriAdjustDays", -2, 2);
    if (next.sendHourTo <= next.sendHourFrom) bad({ sendHourTo: "Must be after the start hour" });
    for (const k of ["doubleOptIn", "marketingPaused"] as const) if (typeof b[k] === "boolean") next[k] = b[k] as boolean;
    if (typeof b.timezone === "string") { try { new Intl.DateTimeFormat("en", { timeZone: b.timezone }); next.timezone = b.timezone; } catch { bad({ timezone: "Unknown time zone" }); } }
    if (typeof b.supportEmail === "string") {
      const v = b.supportEmail.trim();
      if (v && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v)) bad({ supportEmail: "Invalid address" });
      next.supportEmail = v;
    }
    await this.db.pool.query("UPDATE comm_settings SET value=$1 WHERE id", [JSON.stringify(next)]);
    await this.audit(c, "settings_saved", "settings", ip, next as unknown as Record<string, unknown>);
    return { ...DEFAULT_SETTINGS, ...next };
  }

  // ---- calendar, consent, suppression, history ----
  async calendar(c: AuthContext) {
    this.staff(c);
    const s = await this.worker.settings(), now = new Date();
    const occasions = OCCASIONS.flatMap((o) => { const d = nextOccurrence(o, now, s.hijriAdjustDays); return d ? [{ key: o.key, date: d.toISOString().slice(0, 10), calendar: o.calendar, title: { ar: o.ar.subject, en: o.en.subject } }] : []; })
      .sort((a, b) => a.date.localeCompare(b.date));
    const campaigns = await this.db.pool.query(`SELECT id,name,status,recurrence,scheduled_at AS "scheduledAt" FROM comm_campaigns WHERE status<>'cancelled' ORDER BY scheduled_at NULLS LAST LIMIT 200`);
    return { occasions, campaigns: campaigns.rows, automations: (await this.db.pool.query("SELECT key FROM comm_automations WHERE enabled")).rows.map((x: any) => x.key), hijriAdjustDays: s.hijriAdjustDays, timezone: s.timezone };
  }
  async consents(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT u.email::text AS email,p.consent_status AS status,p.categories,p.consent_source AS source,p.consent_at AS "consentAt",p.updated_at AS "updatedAt"
      FROM comm_preferences p JOIN users u ON u.id=p.user_id ORDER BY p.updated_at DESC LIMIT 100`);
    return r.rows;
  }
  async suppressions(c: AuthContext) { this.staff(c); return (await this.db.pool.query(`SELECT email::text AS email,reason,created_at AS "createdAt" FROM comm_suppressions ORDER BY created_at DESC LIMIT 200`)).rows; }
  async suppress(c: AuthContext, body: unknown, ip?: string) {
    this.staff(c);
    const email = String(obj(body).email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) bad({ email: "Invalid address" });
    await this.db.pool.query("INSERT INTO comm_suppressions(email,reason,created_by) VALUES($1,'manual',$2) ON CONFLICT (email) DO NOTHING", [email, c.userId]);
    await this.audit(c, "suppression_added", c.userId, ip);
    return { ok: true };
  }
  async history(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT email::text AS email,class,automation_key AS automation,subject,status,error,created_at AS "createdAt",accepted_at AS "acceptedAt" FROM comm_messages ORDER BY created_at DESC LIMIT 200`);
    return r.rows;
  }
}
