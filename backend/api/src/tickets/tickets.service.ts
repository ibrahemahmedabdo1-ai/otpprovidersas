import { alertStaffOfNewTicket } from "./staff-ticket-alert";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { hasRole } from "../auth/panels";
import { isUuid } from "../auth/validators";
import { writeAudit } from "../common/audit";
function plainTextFromHtml(source:string):string {
  let html=source;
  for (const tag of ["script","style"]) {
    const lower=html.toLowerCase(), open="<"+tag, close="</"+tag+">";
    let cursor=0, out="";
    while(cursor<html.length) {
      const start=lower.indexOf(open,cursor);
      if(start<0){out+=html.slice(cursor);break;}
      out+=html.slice(cursor,start);
      const openEnd=html.indexOf(">",start);
      if(openEnd<0)break;
      const end=lower.indexOf(close,openEnd+1);
      if(end<0)break;
      cursor=end+close.length;
    }
    html=out;
  }
  let out="",inside=false;
  for(const ch of html){if(ch==="<"){inside=true;continue;}if(ch===">"){inside=false;out+=" ";continue;}if(!inside)out+=ch;}
  return out.replaceAll("&nbsp;"," ").replaceAll("&amp;","&").replaceAll("&lt;","<").replaceAll("&gt;",">");
}

import { cleanIp } from "../common/ip";

export const TICKET_STATUSES = ["open", "pending_customer", "escalated", "resolved", "closed"] as const;
const MAX_OPEN_PER_ORG = 20;

// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;   // newlines and tabs are allowed in bodies
const text = (v: unknown, min: number, max: number, field: string): string => {
  if (typeof v !== "string") throw new BadRequestException({ error: "validation_failed", fields: { [field]: "text required" } });
  const s = v.trim();
  if (s.length < min || s.length > max || CTRL.test(s)) throw new BadRequestException({ error: "validation_failed", fields: { [field]: `${min}-${max} characters, no control characters` } });
  return s;
};
const oneLine = (s: string, field: string) => { if (/[\r\n]/.test(s)) throw new BadRequestException({ error: "validation_failed", fields: { [field]: "single line" } }); return s; };

/**
 * Support tickets. Customers see only their own organization's tickets and never internal notes or staff e-mail addresses.
 * Staff (support, admin, super admin) can read and reply. Nothing here touches wallets or secrets.
 */
@Injectable()
export class TicketsService {
  constructor(private readonly db: DbService) {}

  private id(v: string) { if (!isUuid(v)) throw new NotFoundException({ error: "not_found" }); return v; }
  private org(ctx: AuthContext): string {
    if ((ctx.role !== "customer" && ctx.role !== "super_admin") || !ctx.organizationId) throw new ForbiddenException({ error: "forbidden" });
    return ctx.organizationId;
  }
  private staff(ctx: AuthContext) {
    if (!hasRole(ctx.role, ctx.roles, "support_staff") && ctx.role !== "admin_staff" && ctx.role !== "super_admin") throw new ForbiddenException({ error: "forbidden" });
  }

  // ------------------------------------------------------------------ customer
  async customerList(ctx: AuthContext) {
    const org = this.org(ctx);
    const r = await this.db.pool.query("SELECT id, subject, status, priority, created_at, updated_at FROM tickets WHERE organization_id = $1::uuid ORDER BY updated_at DESC LIMIT 100", [org]);
    return r.rows.map((t) => ({ id: t.id as string, subject: t.subject as string, status: t.status as string, priority: t.priority as string, createdAt: t.created_at, updatedAt: t.updated_at }));
  }

  async customerCreate(ctx: AuthContext, body: unknown, ip: string | undefined) {
    const org = this.org(ctx);
    const b = (body ?? {}) as Record<string, unknown>;
    const subject = oneLine(text(b.subject, 3, 150, "subject"), "subject");
    const message = text(b.body, 1, 5000, "body");
    const created = await this.db.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1::text))", [`tickets:${org}`]);
      const open = await c.query("SELECT count(*)::int AS n FROM tickets WHERE organization_id = $1::uuid AND status <> 'closed' AND status <> 'resolved'", [org]);
      if ((open.rows[0]?.n as number) >= MAX_OPEN_PER_ORG) throw new ConflictException({ error: "too_many_open_tickets" });
      const t = await c.query("INSERT INTO tickets(organization_id, created_by, subject) VALUES ($1::uuid, $2::uuid, $3::text) RETURNING id", [org, ctx.userId, subject]);
      const tid = t.rows[0].id as string;
      const conv = await c.query("INSERT INTO conversations(ticket_id, organization_id) VALUES ($1::uuid, $2::uuid) RETURNING id", [tid, org]);
      await c.query("INSERT INTO messages(conversation_id, author_id, reply_identity, internal, body) VALUES ($1::uuid, $2::uuid, 'self', false, $3::text)", [conv.rows[0].id, ctx.userId, message]);
      await writeAudit(c, { actorId: ctx.userId, action: "ticket.created", subjectType: "ticket", subjectId: tid, ip: cleanIp(ip) });
      return { id: tid, status: "open" };
    });
    await alertStaffOfNewTicket(this.db, created.id);
    return created;
  }

  async customerGet(ctx: AuthContext, ticketId: string) {
    const org = this.org(ctx);
    const id = this.id(ticketId);
    const t = await this.db.pool.query("SELECT id, subject, status, priority, created_at, updated_at FROM tickets WHERE id = $1::uuid AND organization_id = $2::uuid", [id, org]);
    if (!t.rows[0]) throw new NotFoundException({ error: "not_found" });
    const m = await this.db.pool.query(
      `SELECT m.id, m.body, m.created_at, m.author_id = $2::uuid AS mine, mt.body AS translation
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN LATERAL (SELECT x.body FROM message_translations x WHERE x.message_id = m.id
         AND x.target_lang = COALESCE((SELECT customer_language FROM tickets WHERE id = c.ticket_id), (SELECT locale FROM users WHERE id = $2::uuid))) mt ON m.author_id <> $2::uuid
       WHERE c.ticket_id = $1::uuid AND m.internal = false ORDER BY m.created_at, m.id`, [id, ctx.userId]);
    const x = t.rows[0];
    return {
      ticket: { id: x.id as string, subject: x.subject as string, status: x.status as string, priority: x.priority as string, createdAt: x.created_at, updatedAt: x.updated_at },
      messages: m.rows.map((r) => ({ id: r.id as string, from: (r.mine as boolean) ? "you" : "support", body: (r.translation as string | null) ?? (r.body as string), original: r.translation ? (r.body as string) : null, translated: Boolean(r.translation), createdAt: r.created_at })),
    };
  }

  async customerReply(ctx: AuthContext, ticketId: string, body: unknown, ip: string | undefined) {
    const org = this.org(ctx);
    const id = this.id(ticketId);
    const message = text((body as { body?: unknown } | null)?.body, 1, 5000, "body");
    return this.db.tx(async (c) => {
      const t = await c.query("SELECT status FROM tickets WHERE id = $1::uuid AND organization_id = $2::uuid FOR UPDATE", [id, org]);
      if (!t.rows[0]) throw new NotFoundException({ error: "not_found" });
      if (t.rows[0].status === "closed") throw new ConflictException({ error: "ticket_closed" });
      const conv = await c.query("SELECT id FROM conversations WHERE ticket_id = $1::uuid LIMIT 1", [id]);
      await c.query("INSERT INTO messages(conversation_id, author_id, reply_identity, internal, body) VALUES ($1::uuid, $2::uuid, 'self', false, $3::text)", [conv.rows[0].id, ctx.userId, message]);
      await c.query("UPDATE tickets SET status = CASE WHEN status IN ('pending_customer','resolved') THEN 'open' ELSE status END WHERE id = $1::uuid", [id]);
      await writeAudit(c, { actorId: ctx.userId, action: "ticket.customer_reply", subjectType: "ticket", subjectId: id, ip: cleanIp(ip) });
      return { ok: true };
    });
  }

  async adminInboundEmailList(ctx: AuthContext) {
    this.staff(ctx);
    const r = await this.db.pool.query(
      `SELECT id,from_email,subject,body_text,ticket_id,status,received_at
       FROM support_inbound_emails ORDER BY received_at DESC LIMIT 100`
    );
    return r.rows.map(x => ({ id:x.id, from:x.from_email, subject:x.subject, preview:String(x.body_text ?? "").slice(0,240), ticketId:x.ticket_id ?? null, status:x.status, receivedAt:x.received_at }));
  }

  /** Ingest a verified Resend email.received event. Email bodies are untrusted text; they never trigger actions. */
  async handleInboundResendEvent(event: unknown, svixEventId?: string) {
    const e = (event ?? {}) as Record<string, any>;
    const data = (e.data ?? {}) as Record<string, any>;
    const emailId = typeof data.email_id === "string" ? data.email_id : "";
    const eventId = typeof svixEventId === "string" ? svixEventId : "";
    if (!emailId || !eventId || !/^[A-Za-z0-9_-]{6,160}$/.test(emailId) || !/^[A-Za-z0-9_-]{6,160}$/.test(eventId)) {
      return { ok: true, ignored: true };
    }
    // Keep inbox-reading credentials separate from the send-only transactional key.
    const apiKey = process.env.RESEND_INBOX_API_KEY ?? ""; // keep inbound reading separate from the send-only transactional key
    if (!apiKey) throw new ServiceUnavailableException({ error: "inbound_email_not_configured" });
    const inboxEvent=e.type==="inbox.email.received";
    if(!inboxEvent) {
      // Resend Receiving payloads normally use string[], but normalize string,
      // array, and object-shaped recipient values to avoid silently dropping mail.
      const rawRecipients = data.to ?? data.recipients ?? data.email?.to ?? [];
      const recipients = (Array.isArray(rawRecipients) ? rawRecipients : [rawRecipients])
        .flatMap((value: unknown) => {
          if (typeof value === "string") return [value.toLowerCase()];
          if (value && typeof value === "object") {
            const item = value as Record<string, unknown>;
            return [item.email, item.address].filter((x): x is string => typeof x === "string").map(x => x.toLowerCase());
          }
          return [];
        });
      if(!recipients.some((x:string)=>x.replace(/[<>]/g,"").includes("support@otpprovider.com"))) return {ok:true,ignored:true};
    }
    let inboxId:string|null=null,threadId:string|null=null;
    let fetchUrl=`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`;
    if(inboxEvent) {
      inboxId=typeof data.inbox_id==="string"?data.inbox_id:null;
      threadId=typeof data.thread_id==="string"?data.thread_id:null;
      const expectedInbox=process.env.RESEND_SUPPORT_INBOX_ID??"68c9e270-af05-4298-b80e-7377b0fe019e";
      if(inboxId!==expectedInbox||!threadId||data.email?.direction!=="inbound") return {ok:true,ignored:true};
      fetchUrl=`https://api.resend.com/inboxes/${encodeURIComponent(inboxId)}/threads/${encodeURIComponent(threadId)}/emails/${encodeURIComponent(emailId)}`;
    }
    const response = await fetch(fetchUrl, {
      headers: { authorization: `Bearer ${apiKey}`, "user-agent":"OTPProvider-Support/1.0" }, signal: AbortSignal.timeout(12000),
    }) as any;
    if (!response.ok) throw new ServiceUnavailableException({ error: "inbound_email_fetch_failed" });
    const mail = await response.json() as Record<string, any>;
    const fromRaw = typeof mail.from === "string" ? mail.from : (typeof data.email?.from === "string" ? data.email.from : typeof data.from === "string" ? data.from : "");
    const address = fromRaw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase() ?? "";
    if (!address) return { ok: true, ignored: true };
    const subject = (typeof mail.subject === "string" ? mail.subject : typeof data.email?.subject === "string" ? data.email.subject : typeof data.subject === "string" ? data.subject : "Support request").trim().slice(0,150) || "Support request";
    const rawText = typeof mail.text === "string" ? mail.text : typeof mail.html === "string" ? plainTextFromHtml(mail.html) : "";
    const body = rawText.replace(/\u0000/g,"").trim().slice(0,5000) || "(No readable message body)";
    const outcome = await this.db.tx(async (c) => {
      const claimed = await c.query(
        `INSERT INTO support_inbound_emails(resend_email_id,resend_event_id,from_email,subject,body_text,status,resend_inbox_id,resend_thread_id,resend_message_id)
         VALUES($1,$2,$3,$4,$5,'unmatched',$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
        [emailId,eventId,address,subject,body,inboxId,threadId,typeof mail.message_id==='string'?mail.message_id:null]
      );
      if (!claimed.rows[0]) return { ok: true, duplicate: true };
      const user = await c.query(
        `SELECT u.id,o.id AS organization_id FROM users u JOIN organizations o ON o.owner_user_id=u.id
         WHERE lower(u.email)=lower($1) AND u.role='customer' AND u.status='active' AND u.email_verified_at IS NOT NULL LIMIT 1`,
        [address]
      );
      if (!user.rows[0]) return { ok: true, unmatched: true };
      const orgId = String(user.rows[0].organization_id), userId = String(user.rows[0].id);
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1::text))", [`tickets:${orgId}`]);
      const open = await c.query("SELECT count(*)::int AS n FROM tickets WHERE organization_id=$1::uuid AND status NOT IN ('closed','resolved')", [orgId]);
      if (Number(open.rows[0]?.n ?? 0) >= MAX_OPEN_PER_ORG) return { ok: true, unmatched: true, reason: "open_ticket_limit" };
      const ticket = await c.query("INSERT INTO tickets(organization_id,created_by,subject) VALUES($1::uuid,$2::uuid,$3) RETURNING id", [orgId,userId,subject]);
      const conversation = await c.query("INSERT INTO conversations(ticket_id,organization_id) VALUES($1::uuid,$2::uuid) RETURNING id", [ticket.rows[0].id,orgId]);
      await c.query("INSERT INTO messages(conversation_id,author_id,reply_identity,internal,body) VALUES($1::uuid,$2::uuid,'self',false,$3)", [conversation.rows[0].id,userId,body]);
      await c.query("UPDATE support_inbound_emails SET ticket_id=$2::uuid,status='matched' WHERE id=$1::uuid", [claimed.rows[0].id,ticket.rows[0].id]);
      await writeAudit(c,{actorId:userId,action:"ticket.created_from_email",subjectType:"ticket",subjectId:String(ticket.rows[0].id),ip:null,meta:{inboundEmailId:emailId}});
      return { ok: true, ticketId: String(ticket.rows[0].id) };
    });
    if ("ticketId" in outcome && outcome.ticketId) await alertStaffOfNewTicket(this.db, outcome.ticketId);
    return outcome;
  }

  /** Persist Resend delivery receipts for customer-visible support replies. Inbox-originated replies use the original support@ thread. */
  async handleOutboundResendEvent(event:unknown) {
    const e=(event??{}) as Record<string,any>,data=(e.data??{}) as Record<string,any>;
    const id=typeof data.email_id==="string"?data.email_id:"";
    const type=typeof e.type==="string"?e.type:"";
    if(!id||!["email.delivered","email.bounced","email.failed","email.complained","inbox.email.sent"].includes(type)) return {ok:true,ignored:true};
    const status=type==="email.delivered"?"delivered":type==="inbox.email.sent"?"sent":type==="email.bounced"?"bounced":type==="email.complained"?"complained":"failed";
    const r=await this.db.pool.query(
      `UPDATE support_outbound_emails SET status=$2,last_event=$3,delivered_at=CASE WHEN $2='delivered' THEN COALESCE(delivered_at,now()) ELSE delivered_at END,updated_at=now()
       WHERE resend_message_id=$1`,
      [id,status,type]
    );
    return {ok:true,updated:r.rowCount??0};
  }

  // --------------------------------------------------------------------- staff
  async staffList(ctx: AuthContext, statusRaw: unknown) {
    this.staff(ctx);
    const status = typeof statusRaw === "string" && (TICKET_STATUSES as readonly string[]).includes(statusRaw) ? statusRaw : null;
    const r = await this.db.pool.query(
      `SELECT t.id, t.subject, t.status, t.priority, t.created_at, t.updated_at, u.email AS requester, a.email AS assignee, o.name AS organization
       FROM tickets t JOIN users u ON u.id = t.created_by LEFT JOIN users a ON a.id = t.assignee_id JOIN organizations o ON o.id = t.organization_id
       WHERE ($1::text IS NULL OR t.status = $1::text)
         AND ($2::boolean = false OR t.assignee_id IS NULL OR t.assignee_id = $3::uuid)
       ORDER BY t.updated_at DESC LIMIT 100`, [status, (hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin")), ctx.userId]);
    return r.rows.map((t) => ({ id: t.id as string, subject: t.subject as string, status: t.status as string, priority: t.priority as string, requester: t.requester as string, organization: t.organization as string, assignee: (t.assignee as string | null) ?? null, createdAt: t.created_at, updatedAt: t.updated_at }));
  }

  async staffGet(ctx: AuthContext, ticketId: string) {
    this.staff(ctx);
    const id = this.id(ticketId);
    const t = await this.db.pool.query(
      `SELECT t.id, t.subject, t.status, t.priority, t.created_at, t.updated_at, u.email AS requester, a.email AS assignee,
              t.translation_enabled, t.customer_language, t.customer_language_source
       FROM tickets t JOIN users u ON u.id = t.created_by LEFT JOIN users a ON a.id = t.assignee_id
       WHERE t.id = $1::uuid AND ($2::boolean = false OR t.assignee_id IS NULL OR t.assignee_id = $3::uuid)`, [id, (hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin")), ctx.userId]);
    if (!t.rows[0]) throw new NotFoundException({ error: "not_found" });
    const m = await this.db.pool.query(
      `SELECT m.id, m.body, m.internal, m.created_at, u.email AS author, mt.body AS translation, mt.target_lang AS translation_lang, se.status AS email_delivery_status
       FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.id = m.author_id
       LEFT JOIN support_outbound_emails se ON se.ticket_message_id=m.id
       LEFT JOIN LATERAL (SELECT x.body, x.target_lang FROM message_translations x WHERE x.message_id = m.id
         AND x.target_lang = COALESCE((SELECT p.language FROM user_translation_prefs p WHERE p.user_id = $2::uuid), (SELECT locale FROM users WHERE id = $2::uuid))) mt ON true
       WHERE c.ticket_id = $1::uuid ORDER BY m.created_at, m.id`, [id, ctx.userId]);
    const x = t.rows[0];
    return {
      ticket: { id: x.id as string, subject: x.subject as string, status: x.status as string, priority: x.priority as string, requester: x.requester as string, assignee: (x.assignee as string | null) ?? null, createdAt: x.created_at, updatedAt: x.updated_at,
        translationEnabled: x.translation_enabled as boolean, customerLanguage: (x.customer_language as string | null) ?? null, customerLanguageSource: (x.customer_language_source as string | null) ?? null },
      messages: m.rows.map((r) => ({ id: r.id as string, kind: (r.internal as boolean) ? "internal" : "public", author: r.author as string, body: r.body as string, translation: (r.translation as string | null) ?? null, translationLang: (r.translation_lang as string | null) ?? null, emailDeliveryStatus: (r.email_delivery_status as string | null) ?? null, createdAt: r.created_at })),
    };
  }

  async aiDraft(ctx: AuthContext, ticketId: string) {
    this.staff(ctx);
    const token = process.env.AI_WORKFORCE_SUPPORT_TOKEN ?? "";
    const endpoint = process.env.AI_WORKFORCE_SUPPORT_URL ?? "https://ai-workforce-free.vercel.app/api/support-draft";
    if (!token) throw new ServiceUnavailableException({ error: "ai_draft_not_configured" });

    const snapshot = await this.staffGet(ctx, ticketId);
    const publicMessages = snapshot.messages
      .filter((m) => m.kind === "public")
      .slice(-15)
      .map((m) => ({
        speaker: m.author === snapshot.ticket.requester ? "customer" : "support",
        body: String(m.body ?? "")
          .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "[REDACTED AUTH]")
          .replace(/\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret)\s*[:=]\s*[^\s,;]+/gi, "[REDACTED CREDENTIAL]")
          .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED EMAIL]")
          .replace(/\b\+?\d[\d ().-]{7,}\d\b/g, "[REDACTED PHONE]")
          .replace(/\b\d{4,8}\b/g, "[REDACTED CODE]")
          .slice(0, 1600),
      }))
      .filter((m) => m.body.trim().length > 0);

    if (!publicMessages.length) throw new BadRequestException({ error: "ticket_has_no_public_context" });
    const payload = {
      subject: String(snapshot.ticket.subject ?? "").slice(0, 180),
      customerLanguage: snapshot.ticket.customerLanguage,
      messages: publicMessages,
    };
    let responseOk = false;
    let responseData: Record<string, unknown> = {};
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(55000),
      }) as unknown as { ok: boolean; json(): Promise<unknown> };
      responseOk = response.ok;
      responseData = await response.json().catch(() => ({})) as Record<string, unknown>;
    } catch {
      throw new ServiceUnavailableException({ error: "ai_draft_unavailable" });
    }
    const data = responseData;
    if (!responseOk) {
      throw new ServiceUnavailableException({
        error: typeof data.error === "string" ? data.error : "ai_draft_unavailable",
      });
    }
    const draft = typeof data.draft === "string" ? data.draft.trim() : "";
    const language = typeof data.language === "string" ? data.language : "";
    const employee = data.employee && typeof data.employee === "object"
      ? data.employee as Record<string, unknown>
      : {};
    if (draft.length < 5 || draft.length > 5000 || data.humanReviewRequired !== true || data.execution !== "draft_only") {
      throw new ServiceUnavailableException({ error: "invalid_ai_draft_response" });
    }
    return {
      draft,
      language,
      employee: {
        name: typeof employee.name === "string" ? employee.name : "OTPProvider AI Support",
        role: typeof employee.role === "string" ? employee.role : "Support",
      },
      model: typeof data.model === "string" ? data.model : null,
      humanReviewRequired: true,
      execution: "draft_only",
    };
  }

  async staffPost(ctx: AuthContext, ticketId: string, internal: boolean, body: unknown, ip: string | undefined) {
    this.staff(ctx);
    const id = this.id(ticketId);
    const message = text((body as { body?: unknown } | null)?.body, 1, 5000, "body");
    const identity = (hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin")) ? "support" : "admin";
    const result = await this.db.tx(async (c) => {
      const t = await c.query("SELECT status, assignee_id FROM tickets WHERE id = $1::uuid AND ($2::boolean = false OR assignee_id IS NULL OR assignee_id = $3::uuid) FOR UPDATE", [id, (hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin")), ctx.userId]);
      if (!t.rows[0]) throw new NotFoundException({ error: "not_found" });
      if ((hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin")) && !t.rows[0].assignee_id) await c.query("UPDATE tickets SET assignee_id = $2::uuid WHERE id = $1::uuid AND assignee_id IS NULL", [id, ctx.userId]);
      if (t.rows[0].status === "closed") throw new ConflictException({ error: "ticket_closed" });
      const conv = await c.query("SELECT id FROM conversations WHERE ticket_id = $1::uuid LIMIT 1", [id]);
      const ins = await c.query("INSERT INTO messages(conversation_id, author_id, reply_identity, internal, body) VALUES ($1::uuid, $2::uuid, $3::text, $4::boolean, $5::text) RETURNING id", [conv.rows[0].id, ctx.userId, identity, internal, message]);
      if (!internal) await c.query("UPDATE tickets SET status = CASE WHEN status = 'open' THEN 'pending_customer' ELSE status END WHERE id = $1::uuid", [id]);
      else await c.query("UPDATE tickets SET updated_at = now() WHERE id = $1::uuid", [id]);
      await writeAudit(c, { actorId: ctx.userId, action: internal ? "ticket.internal_note" : "ticket.staff_reply", subjectType: "ticket", subjectId: id, ip: cleanIp(ip) });
      return { ok: true, id: ins.rows[0].id as string };
    });
    if (!internal) {
      const recipient = await this.db.pool.query(
        "SELECT u.email,t.subject,ie.from_email,ie.resend_inbox_id,ie.resend_thread_id,ie.resend_email_id FROM tickets t JOIN users u ON u.id=t.created_by LEFT JOIN LATERAL (SELECT from_email,resend_inbox_id,resend_thread_id,resend_email_id FROM support_inbound_emails WHERE ticket_id=t.id AND resend_thread_id IS NOT NULL ORDER BY received_at DESC LIMIT 1) ie ON true WHERE t.id=$1::uuid",
        [id]
      );
      const to=String(recipient.rows[0]?.from_email??recipient.rows[0]?.email??"").toLowerCase();
      const apiKey=process.env.RESEND_API_KEY??"",from=process.env.EMAIL_FROM??"";
      let status:"not_configured"|"failed"|"sent"="not_configured",resendMessageId:string|null=null;
      if(to&&apiKey) {
        const safe=(v:string)=>v.replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]??ch));
        const subject=String(recipient.rows[0]?.subject??"Support request").slice(0,150);
        const html="<div style=\"font-family:Arial,sans-serif;max-width:640px;margin:auto\"><h2>OTPProvider Support</h2><p>Our team replied to your request: <strong>"+safe(subject)+"</strong></p><p style=\"white-space:pre-wrap\">"+safe(message)+"</p><p>Reply to this email to continue the conversation.</p></div>";
        try {
          const inboxId=recipient.rows[0]?.resend_inbox_id,threadId=recipient.rows[0]?.resend_thread_id,emailId=recipient.rows[0]?.resend_email_id;
          const isThreaded=typeof inboxId==="string"&&typeof threadId==="string"&&typeof emailId==="string";
          const url=isThreaded
            ? "https://api.resend.com/inboxes/"+encodeURIComponent(inboxId)+"/threads/"+encodeURIComponent(threadId)+"/emails/"+encodeURIComponent(emailId)+"/reply"
            : "https://api.resend.com/emails";
          const payload=isThreaded?{text:message,html}:{from,to:[to],reply_to:["support@otpprovider.com"],subject:"Re: "+subject,text:message,html,tags:[{name:"service",value:"support"},{name:"ticket_id",value:id}]};
          const sent=await fetch(url,{
            method:"POST",headers:{authorization:"Bearer "+apiKey,"content-type":"application/json","Idempotency-Key":"support-reply-"+result.id,"user-agent":"OTPProvider-Support/1.0"},
            body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)
          }) as any;
          const response=await sent.json().catch(()=>({})) as Record<string,unknown>;
          if(sent.ok&&typeof response.id==="string"){status="sent";resendMessageId=response.id;}
          else status="failed";
        } catch { status="failed"; }
      } else if(to&&from) { status="failed"; }
      await this.db.pool.query(
        `INSERT INTO support_outbound_emails(ticket_id,ticket_message_id,recipient_email,resend_message_id,status,sent_at)
         VALUES($1::uuid,$2::uuid,$3,NULLIF($4,''),$5,CASE WHEN $5='sent' THEN now() ELSE NULL END)
         ON CONFLICT(ticket_message_id) DO UPDATE SET recipient_email=EXCLUDED.recipient_email,resend_message_id=EXCLUDED.resend_message_id,status=EXCLUDED.status,sent_at=EXCLUDED.sent_at,updated_at=now()`,
        [id,result.id,to||"unknown@invalid.local",resendMessageId??"",status]
      );
    }
    return result;
  }

  async assignToMe(ctx: AuthContext, ticketId: string, ip: string | undefined) {
    this.staff(ctx);
    const id = this.id(ticketId);
    return this.db.tx(async (c) => {
      const r = await c.query("UPDATE tickets SET assignee_id = $2::uuid WHERE id = $1::uuid AND ($3::boolean = false OR assignee_id IS NULL OR assignee_id = $2::uuid) RETURNING id", [id, ctx.userId, (hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin"))]);
      if (!r.rows[0]) throw new NotFoundException({ error: "not_found" });
      await writeAudit(c, { actorId: ctx.userId, action: "ticket.assigned", subjectType: "ticket", subjectId: id, ip: cleanIp(ip) });
      return { ok: true };
    });
  }

  async setStatus(ctx: AuthContext, ticketId: string, body: unknown, ip: string | undefined) {
    this.staff(ctx);
    const id = this.id(ticketId);
    const s = (body as { status?: unknown } | null)?.status;
    if (typeof s !== "string" || !(TICKET_STATUSES as readonly string[]).includes(s)) throw new BadRequestException({ error: "validation_failed", fields: { status: TICKET_STATUSES.join(", ") } });
    return this.db.tx(async (c) => {
      const r = await c.query("UPDATE tickets SET status = $2::text, assignee_id = CASE WHEN $3::boolean THEN COALESCE(assignee_id, $4::uuid) ELSE assignee_id END WHERE id = $1::uuid AND ($3::boolean = false OR assignee_id IS NULL OR assignee_id = $4::uuid) RETURNING id", [id, s, (hasRole(ctx.role, ctx.roles, "support_staff") && !hasRole(ctx.role, ctx.roles, "admin_staff") && !hasRole(ctx.role, ctx.roles, "super_admin")), ctx.userId]);
      if (!r.rows[0]) throw new NotFoundException({ error: "not_found" });
      await writeAudit(c, { actorId: ctx.userId, action: "ticket.status_changed", subjectType: "ticket", subjectId: id, ip: cleanIp(ip), meta: { status: s } });
      return { status: s };
    });
  }
}
