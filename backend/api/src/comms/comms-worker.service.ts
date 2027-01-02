import { Inject, Injectable, Logger } from "@nestjs/common";
import { DbService } from "../db.service";
import { CONFIG } from "../tokens";
import type { AppConfig } from "../config";
import { AUTOMATIONS, type AutomationKey } from "./comms-content";
import { audienceSql, cleanFilters } from "./comms-audience";
import { LOCALES, renderMessage, type Content, type Vars } from "./comms-render";

export type CommSettings = {
  dailyLimit: number; batchSize: number; frequencyDays: number; sendHourFrom: number; sendHourTo: number; timezone: string;
  lowBalanceMicroUsd: number; doubleOptIn: boolean; marketingPaused: boolean; supportEmail: string; hijriAdjustDays: number;
};
// Resend's free plan allows 100 emails a day, shared with verification codes; communications take only part of it.
export const DEFAULT_SETTINGS: CommSettings = { dailyLimit: 40, batchSize: 10, frequencyDays: 3, sendHourFrom: 9, sendHourTo: 20, timezone: "Africa/Cairo", lowBalanceMicroUsd: 1_000_000, doubleOptIn: true, marketingPaused: false, supportEmail: "", hijriAdjustDays: 0 };

const safeLocale = (l: unknown) => ((LOCALES as readonly string[]).includes(String(l)) ? String(l) : "en");
const pick = (content: Record<string, Content>, locale: string): [Content, string] => {
  const use = content[locale] ? locale : content.en ? "en" : Object.keys(content)[0]!;
  return [content[use]!, use];
};

type Recipient = { userId: string; email: string; name: string; locale: string; company: string; country: string; token: string };

@Injectable()
export class CommsWorkerService {
  private readonly logger = new Logger(CommsWorkerService.name);
  constructor(private readonly db: DbService, @Inject(CONFIG) private readonly cfg: AppConfig) {}

  async settings(): Promise<CommSettings> {
    const r = await this.db.pool.query("SELECT value FROM comm_settings WHERE id");
    return { ...DEFAULT_SETTINGS, ...(r.rows[0]?.value ?? {}) };
  }

  links(token: string) {
    const base = this.cfg.appBaseUrl;
    return {
      oneClick: `${base}/api/v1/public/email/unsubscribe/${token}`,
      unsubscribe: `${base}/unsubscribe?t=${token}`,
      preferences: `${base}/email-preferences`,
      confirm: `${base}/unsubscribe?t=${token}&confirm=1`,
    };
  }

  vars(r: Partial<Recipient> & { email: string; locale: string }, s: CommSettings, extra: Vars = {}): Vars {
    return {
      customer_name: r.name ?? "", company_name: r.company ?? "", email: r.email, country: r.country ?? "", preferred_language: r.locale,
      dashboard_url: this.cfg.appBaseUrl, support_email: s.supportEmail, current_year: String(new Date().getUTCFullYear()), ...extra,
    };
  }

  /** Queues one message; the dedupe key makes a repeat impossible. */
  async queue(m: { class: "lifecycle" | "marketing" | "announcement"; userId: string; email: string; locale: string; dedupe: string; subject: string; html: string; text: string; campaignId?: string | null; automation?: string | null }): Promise<boolean> {
    const r = await this.db.pool.query(
      `INSERT INTO comm_messages(campaign_id,automation_key,class,user_id,email,locale,subject,html,body_text,dedupe_key)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (dedupe_key) DO NOTHING`,
      [m.campaignId ?? null, m.automation ?? null, m.class, m.userId, m.email, m.locale, m.subject, m.html, m.text, m.dedupe]);
    return (r.rowCount ?? 0) > 0;
  }

  /** Runs on every scheduler tick. Each part is isolated so one failure cannot stop the others. */
  async tick(): Promise<{ automated: number; enqueued: number; sent: number }> {
    const out = { automated: 0, enqueued: 0, sent: 0 };
    try {
      await this.healthGuard();
      out.automated = await this.runAutomations();
      out.enqueued = await this.startDueCampaigns();
      out.sent = await this.sendQueued();
      await this.finishCampaigns();
    } catch (error) {
      // Before migration 0028 the tables do not exist: stay silent and leave the rest of the tick alone.
      if ((error as { code?: string }).code !== "42P01") this.logger.error(`communications tick failed: ${(error as { code?: string }).code ?? "error"}`);
    }
    return out;
  }

  // ---- lifecycle automations: every message corresponds to a row that already exists ----
  /** Each query returns (user_id, ref, service). Only events after the rule was switched on are considered. */
  private automationSql(key: AutomationKey): string {
    const org = "JOIN organizations o ON o.id=";
    const balance = "w.paid_micro_usd+w.promo_micro_usd-w.reserved_micro_usd";
    switch (key) {
      case "welcome": return "SELECT u.id AS user_id, u.id::text AS ref, '' AS service FROM users u WHERE u.role='customer' AND u.email_verified_at >= $1";
      case "account_activated": return `SELECT o.owner_user_id AS user_id, o.id::text AS ref, '' AS service FROM customer_verifications v ${org}v.organization_id WHERE v.status='approved' AND v.reviewed_at >= $1`;
      case "api_ready": return `SELECT o.owner_user_id AS user_id, o.id::text AS ref, '' AS service FROM api_keys k JOIN projects p ON p.id=k.project_id ${org}p.organization_id WHERE k.mode='live' AND k.created_at >= $1`;
      case "first_delivery": return `SELECT o.owner_user_id AS user_id, o.id::text||':'||r.channel AS ref, CASE r.channel WHEN 'email' THEN 'Email OTP' ELSE 'WhatsApp OTP' END AS service
        FROM otp_deliveries d JOIN otp_requests r ON r.id=d.otp_request_id JOIN projects p ON p.id=r.project_id ${org}p.organization_id WHERE d.status='delivered' AND r.mode='live' AND r.created_at >= $1`;
      case "deposit_received": return `SELECT o.owner_user_id AS user_id, l.id::text AS ref, '' AS service FROM ledger_entries l JOIN wallets w ON w.id=l.wallet_id ${org}w.organization_id WHERE l.entry_type='deposit' AND l.bucket='paid' AND l.amount_micro_usd>0 AND l.created_at >= $1`;
      case "invoice_generated": return `SELECT o.owner_user_id AS user_id, i.id::text AS ref, '' AS service FROM invoices i JOIN wallets w ON w.id=i.wallet_id ${org}w.organization_id WHERE i.created_at >= $1`;
      // Once per top-up: a new deposit arms the warning again.
      case "low_balance": return `SELECT o.owner_user_id AS user_id, w.id::text||':'||d.id::text AS ref, '' AS service FROM wallets w ${org}w.organization_id
        JOIN LATERAL (SELECT id FROM ledger_entries l WHERE l.wallet_id=w.id AND l.entry_type='deposit' ORDER BY created_at DESC LIMIT 1) d ON true
        WHERE w.updated_at >= $1 AND ${balance} < $2::bigint`;
      // At most one digest per account per day.
      case "send_failures": return `SELECT DISTINCT o.owner_user_id AS user_id, o.id::text||':'||to_char(r.created_at,'YYYY-MM-DD') AS ref, '' AS service
        FROM otp_requests r JOIN projects p ON p.id=r.project_id ${org}p.organization_id WHERE r.mode='live' AND r.status='failed' AND r.created_at >= $1`;
      case "service_suspended": return "SELECT o.owner_user_id AS user_id, o.id::text||':'||extract(epoch FROM o.updated_at)::bigint AS ref, '' AS service FROM organizations o WHERE o.status='suspended' AND o.updated_at >= $1";
      case "service_restored": return `SELECT o.owner_user_id AS user_id, m.id::text AS ref, '' AS service FROM organizations o
        JOIN LATERAL (SELECT id FROM comm_messages WHERE user_id=o.owner_user_id AND automation_key='service_suspended' ORDER BY created_at DESC LIMIT 1) m ON true
        WHERE o.status='active' AND o.updated_at >= $1`;
    }
  }

  async runAutomations(): Promise<number> {
    const rules = await this.db.pool.query("SELECT key,enabled_at FROM comm_automations WHERE enabled=true AND enabled_at IS NOT NULL");
    if (!rules.rows.length) return 0;
    const s = await this.settings();
    let queued = 0;
    for (const rule of rules.rows) {
      const key = String(rule.key) as AutomationKey;
      const content = AUTOMATIONS[key];
      if (!content) continue;
      const params: unknown[] = [rule.enabled_at];
      if (key === "low_balance") params.push(s.lowBalanceMicroUsd);
      const due = await this.db.pool.query(
        `SELECT e.user_id, e.ref, e.service, u.email::text AS email, u.display_name AS name, u.locale, o.name AS company, o.country
         FROM (${this.automationSql(key)}) e JOIN users u ON u.id=e.user_id AND u.status='active' AND u.role='customer'
         LEFT JOIN LATERAL (SELECT name,country FROM organizations WHERE owner_user_id=u.id ORDER BY created_at LIMIT 1) o ON true
         WHERE NOT EXISTS (SELECT 1 FROM comm_messages m WHERE m.dedupe_key = 'auto:${key}:' || e.ref) LIMIT 50`, params);
      for (const row of due.rows) {
        const locale = safeLocale(row.locale);
        const [tpl, used] = pick(content, locale);
        const rendered = renderMessage(tpl, this.vars({ ...row, locale }, s, { service_name: row.service }), used);
        if (await this.queue({ class: "lifecycle", userId: row.user_id, email: row.email, locale: used, dedupe: `auto:${key}:${row.ref}`, automation: key, ...rendered })) queued++;
      }
    }
    return queued;
  }

  // ---- campaigns ----
  async recipients(campaign: { kind: string; category: string; segment: unknown }, s: CommSettings) {
    const { sql, params } = audienceSql(cleanFilters(campaign.segment), s.lowBalanceMicroUsd);
    // Announcements are essential service notices; everything else requires explicit consent for that category.
    let consent = "";
    if (campaign.kind !== "announcement") { params.push(campaign.category); consent = ` AND cp.consent_status='granted' AND $${params.length} = ANY(cp.categories)`; }
    return { sql: `${sql} AND s.email IS NULL AND u.email_verified_at IS NOT NULL${consent}`, params };
  }

  async enqueueCampaign(campaign: any, s: CommSettings): Promise<number> {
    const { sql, params } = await this.recipients(campaign, s);
    const rows = await this.db.pool.query(
      `SELECT DISTINCT ON (u.email) u.id AS "userId",u.email::text AS email,u.display_name AS name,u.locale,COALESCE(o.name,'') AS company,COALESCE(o.country,'') AS country,cp.token ${sql} LIMIT 5000`, params);
    let n = 0;
    for (const r of rows.rows as Recipient[]) {
      const marketing = campaign.kind !== "announcement";
      const [content, used] = pick(campaign.content, safeLocale(r.locale));
      const links = marketing ? this.links(r.token) : undefined;
      const rendered = renderMessage(content, this.vars(r, s, { campaign_name: campaign.name }), used, links);
      if (await this.queue({ class: marketing ? "marketing" : "announcement", userId: r.userId, email: r.email, locale: used, dedupe: `camp:${campaign.id}:${r.userId}`, campaignId: campaign.id, ...rendered })) n++;
    }
    return n;
  }

  async startDueCampaigns(): Promise<number> {
    const s = await this.settings();
    const due = await this.db.pool.query(
      `UPDATE comm_campaigns SET status='sending',updated_at=now() WHERE id IN (SELECT id FROM comm_campaigns WHERE status='scheduled' AND scheduled_at<=now() AND approved_by IS NOT NULL FOR UPDATE SKIP LOCKED LIMIT 3) RETURNING *`);
    let n = 0;
    for (const campaign of due.rows) n += await this.enqueueCampaign(campaign, s);
    return n;
  }

  async finishCampaigns(): Promise<void> {
    const done = await this.db.pool.query(
      `UPDATE comm_campaigns c SET status='sent',completed_at=now(),updated_at=now() WHERE c.status='sending'
         AND NOT EXISTS (SELECT 1 FROM comm_messages m WHERE m.campaign_id=c.id AND m.status IN ('queued','sending'))
         AND c.updated_at < now() - interval '5 seconds' RETURNING *`);
    for (const c of done.rows) {
      if (c.recurrence === "none" || !c.scheduled_at) continue;
      // Next year's copy is only a draft: its date (moon sighting, for Hijri occasions) and text need a fresh approval.
      const next = new Date(c.scheduled_at);
      next.setUTCDate(next.getUTCDate() + (c.recurrence === "hijri_yearly" ? 354 : 365));
      await this.db.pool.query(
        "INSERT INTO comm_campaigns(name,kind,category,content,segment,recurrence,scheduled_at,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [c.name, c.kind, c.category, JSON.stringify(c.content), JSON.stringify(c.segment), c.recurrence, next, c.created_by]);
    }
  }

  // ---- delivery ----
  private inSendWindow(s: CommSettings, now = new Date()): boolean {
    const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: s.timezone }).format(now));
    return hour >= s.sendHourFrom && hour < s.sendHourTo;
  }

  async sendQueued(): Promise<number> {
    const apiKey = process.env.RESEND_API_KEY ?? "", from = process.env.EMAIL_FROM ?? "";
    if (!apiKey || !from) return 0;
    const s = await this.settings();
    // A message left in 'sending' by a crashed run is retried; the provider idempotency key prevents a second copy.
    await this.db.pool.query("UPDATE comm_messages SET status='queued' WHERE status='sending' AND next_attempt_at < now() - interval '10 minutes'");
    const used = await this.db.pool.query("SELECT count(*)::int AS n FROM comm_messages WHERE accepted_at > now() - interval '24 hours'");
    const room = Math.min(s.batchSize, s.dailyLimit - Number(used.rows[0].n));
    if (room <= 0) return 0;
    const bulkAllowed = !s.marketingPaused && this.inSendWindow(s);
    const claimed = await this.db.pool.query(
      `UPDATE comm_messages SET status='sending',attempts=attempts+1,next_attempt_at=now() WHERE id IN (
         SELECT m.id FROM comm_messages m LEFT JOIN comm_campaigns c ON c.id=m.campaign_id
         WHERE m.status='queued' AND m.next_attempt_at<=now() AND (m.class='lifecycle' OR (c.status='sending' AND (m.class='announcement' OR $2)))
         ORDER BY CASE m.class WHEN 'lifecycle' THEN 0 WHEN 'announcement' THEN 1 ELSE 2 END, m.created_at
         FOR UPDATE OF m SKIP LOCKED LIMIT $1) RETURNING *`, [room, bulkAllowed]);
    let sent = 0;
    for (const m of claimed.rows) if (await this.deliver(m, s, apiKey, from)) sent++;
    return sent;
  }

  private async deliver(m: any, s: CommSettings, apiKey: string, from: string): Promise<boolean> {
    const skip = async (reason: string) => { await this.db.pool.query("UPDATE comm_messages SET status='skipped',error=$2 WHERE id=$1", [m.id, reason]); return false; };
    // Consent and suppression are checked again at the moment of sending, not only when the audience was built.
    const now = await this.db.pool.query(
      `SELECT s.email IS NOT NULL AS suppressed, cp.consent_status, cp.categories, cp.token, c.category
       FROM (SELECT 1) x LEFT JOIN comm_suppressions s ON s.email=$1::citext LEFT JOIN comm_preferences cp ON cp.user_id=$2 LEFT JOIN comm_campaigns c ON c.id=$3`,
      [m.email, m.user_id, m.campaign_id]);
    const state = now.rows[0];
    if (state.suppressed) return skip("suppressed");
    const headers: Record<string, string> = {};
    if (m.class === "marketing") {
      if (state.consent_status !== "granted" || !state.categories?.includes(state.category)) return skip("no_consent");
      const recent = await this.db.pool.query("SELECT max(accepted_at) AS at FROM comm_messages WHERE user_id=$1 AND class='marketing' AND accepted_at > now()-make_interval(days=>$2)", [m.user_id, s.frequencyDays]);
      if (recent.rows[0].at) {
        await this.db.pool.query("UPDATE comm_messages SET status='queued',attempts=attempts-1,next_attempt_at=$2::timestamptz+make_interval(days=>$3),error='frequency_limit' WHERE id=$1", [m.id, recent.rows[0].at, s.frequencyDays]);
        return false;
      }
      headers["List-Unsubscribe"] = `<${this.links(state.token).oneClick}>`;
      headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
    }
    const retry = async (reason: string) => {
      const final = m.attempts >= 5;
      await this.db.pool.query("UPDATE comm_messages SET status=$2,error=$3,next_attempt_at=now()+make_interval(mins=>$4) WHERE id=$1", [m.id, final ? "failed" : "queued", reason, 2 ** m.attempts]);
      return false;
    };
    try {
      const response = (await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "Idempotency-Key": `comm-${m.id}` },
        body: JSON.stringify({ from, to: [m.email], subject: m.subject, html: m.html, text: m.body_text, headers, tags: [{ name: "service", value: "comms" }] }),
        signal: AbortSignal.timeout(12000),
      })) as unknown as { ok: boolean; status: number; json(): Promise<any> };
      if (response.status === 429 || response.status >= 500) return retry(`http_${response.status}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.id) { await this.db.pool.query("UPDATE comm_messages SET status='failed',error=$2 WHERE id=$1", [m.id, `http_${response.status}`]); return false; }
      await this.db.pool.query("UPDATE comm_messages SET status='accepted',provider_message_id=$2,accepted_at=now(),error=NULL WHERE id=$1", [m.id, String(payload.id)]);
      return true;
    } catch {
      return retry("network");
    }
  }

  /** Delivery events for communication emails (the Resend signature is verified by the caller). */
  async handleEvent(event: { id: string; type: string; messageId: string; bounceType?: string }): Promise<boolean> {
    try {
      const found = await this.db.pool.query("SELECT id,email::text AS email,user_id FROM comm_messages WHERE provider_message_id=$1", [event.messageId]);
      const m = found.rows[0];
      if (!m) return false;
      const fresh = await this.db.pool.query("INSERT INTO comm_events(provider_event_id,message_id,type) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [event.id, m.id, event.type]);
      if (!fresh.rowCount) return true;
      const set = (sql: string) => this.db.pool.query(`UPDATE comm_messages SET ${sql} WHERE id=$1`, [m.id]);
      if (event.type === "email.delivered") await set("delivered_at=COALESCE(delivered_at,now()),status=CASE WHEN status='accepted' THEN 'delivered' ELSE status END");
      else if (event.type === "email.opened") await set("opened_at=COALESCE(opened_at,now())");
      else if (event.type === "email.clicked") await set("clicked_at=COALESCE(clicked_at,now())");
      else if (event.type === "email.delivery_delayed") await set("error='soft_bounce'");
      else if (event.type === "email.failed") await set("status='failed',error='provider_failed'");
      else if (event.type === "email.bounced" || event.type === "email.complained") {
        const complaint = event.type === "email.complained";
        const soft = !complaint && /transient|soft/i.test(event.bounceType ?? "");
        await set(complaint ? "status='complained'" : soft ? "status='bounced',error='soft_bounce'" : "status='bounced',error='hard_bounce'");
        if (!soft) {
          await this.db.pool.query("INSERT INTO comm_suppressions(email,reason) VALUES($1,$2) ON CONFLICT (email) DO NOTHING", [m.email, complaint ? "complaint" : "hard_bounce"]);
          if (complaint && m.user_id) await this.withdraw(m.user_id, "complaint", null);
        }
      }
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === "42P01") return false;
      throw error;
    }
  }

  async withdraw(userId: string, source: string, ip: string | null): Promise<void> {
    await this.db.pool.query(
      `INSERT INTO comm_preferences(user_id,consent_status,categories,consent_source) VALUES($1,'withdrawn','{}',$2)
       ON CONFLICT (user_id) DO UPDATE SET consent_status='withdrawn',categories='{}',consent_source=$2,updated_at=now()`, [userId, source]);
    await this.db.pool.query("INSERT INTO comm_consent_history(user_id,action,source,ip) VALUES($1,'withdrawn',$2,$3)", [userId, source, ip]);
    await this.db.pool.query("UPDATE comm_messages SET status='skipped',error='no_consent' WHERE user_id=$1 AND class='marketing' AND status='queued'", [userId]);
  }

  /** Bounce and complaint rates over 30 days. Marketing pauses itself before a domain's reputation suffers. */
  async health() {
    const r = await this.db.pool.query(
      `SELECT count(*) FILTER (WHERE accepted_at IS NOT NULL)::int AS accepted, count(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS delivered,
         count(*) FILTER (WHERE status='bounced' AND error='hard_bounce')::int AS "hardBounces", count(*) FILTER (WHERE error='soft_bounce')::int AS "softBounces",
         count(*) FILTER (WHERE status='complained')::int AS complaints, count(*) FILTER (WHERE status='failed')::int AS failed
       FROM comm_messages WHERE created_at > now()-interval '30 days'`);
    const h = r.rows[0] as Record<"accepted" | "delivered" | "hardBounces" | "softBounces" | "complaints" | "failed", number>;
    const bounceRate = h.accepted ? h.hardBounces / h.accepted : 0, complaintRate = h.accepted ? h.complaints / h.accepted : 0;
    const level = h.accepted >= 50 && (bounceRate > 0.04 || complaintRate > 0.001) ? "critical" : bounceRate > 0.02 || h.complaints > 0 ? "warning" : "good";
    return { ...h, bounceRate, complaintRate, level };
  }
  async healthGuard(): Promise<void> {
    if ((await this.health()).level !== "critical") return;
    await this.db.pool.query(`UPDATE comm_settings SET value = value || '{"marketingPaused":true}'::jsonb WHERE id`);
  }
}
