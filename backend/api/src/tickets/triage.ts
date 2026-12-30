import { Logger } from "@nestjs/common";
import type { DbService } from "../db.service";
import { writeAudit } from "../common/audit";
import { redactForAi, requestAiDraft } from "./ai-client";
import { MAX_AI_CALLS_PER_DAY } from "./auto-reply";

const log = new Logger("SupportTriage");

/**
 * Ask the triage employee once per ticket how urgent it is. Priority is only ever raised.
 * Runs with the other automatic AI features and never throws.
 */
export async function triageTicket(db: DbService, ticketId: string, organizationId: string, env: NodeJS.ProcessEnv = process.env, draft: typeof requestAiDraft = requestAiDraft): Promise<"raised" | "unchanged" | "skipped"> {
  if (env.SUPPORT_AUTO_REPLY_ENABLED !== "true") return "skipped";
  try {
    const claim = await db.tx(async (c) => {
      const t = (await c.query("SELECT subject, priority, customer_language, created_by FROM tickets WHERE id = $1::uuid AND organization_id = $2::uuid AND status = 'open' FOR UPDATE", [ticketId, organizationId])).rows[0];
      if (!t || t.priority !== "normal") return null;
      const seen = (await c.query(
        `SELECT count(*) FILTER (WHERE action = 'ticket.ai_triage' AND subject_id = $1::text)::int AS same,
                count(*) FILTER (WHERE action IN ('ticket.ai_triage','ticket.ai_attempt') AND created_at > now() - interval '24 hours')::int AS today
           FROM audit_events WHERE action IN ('ticket.ai_triage','ticket.ai_attempt')`, [ticketId])).rows[0]!;
      if (Number(seen.same) > 0 || Number(seen.today) >= MAX_AI_CALLS_PER_DAY) return null;
      const messages = (await c.query(
        `SELECT m.body FROM messages m JOIN conversations v ON v.id = m.conversation_id
          WHERE v.ticket_id = $1::uuid AND m.internal = false AND m.author_id = $2::uuid ORDER BY m.created_at LIMIT 5`, [ticketId, t.created_by])).rows;
      if (!messages.length) return null;
      await writeAudit(c, { actorId: null, action: "ticket.ai_triage", subjectType: "ticket", subjectId: ticketId, ip: null, meta: {} });
      return { t, messages };
    });
    if (!claim) return "skipped";
    const got = await draft({
      purpose: "triage", subject: String(claim.t.subject), customerLanguage: (claim.t.customer_language as string | null) ?? null,
      messages: claim.messages.map((m) => ({ speaker: "customer" as const, body: redactForAi(String(m.body)) })),
    }, env);
    if (got.purpose !== "triage" || (got.priority !== "high" && got.priority !== "urgent")) return "unchanged";
    const r = await db.pool.query("UPDATE tickets SET priority = $2::text, updated_at = now() WHERE id = $1::uuid AND priority = 'normal'", [ticketId, got.priority]);
    return r.rowCount ? "raised" : "unchanged";
  } catch (e) {
    log.warn(`Triage unavailable: ${e instanceof Error ? e.message : "unknown"}`);
    return "skipped";
  }
}
