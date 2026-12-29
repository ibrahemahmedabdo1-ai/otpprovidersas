import { Logger } from "@nestjs/common";
import type { DbService } from "../db.service";
import { writeAudit } from "../common/audit";
import { redactForAi, requestAiDraft, type AiDraft } from "./ai-client";
import { HANDOFF, isGeneralQuestion, isSafeToSend, type Lang } from "./auto-reply-rules";

const log = new Logger("SupportAutoReply");
export const ASSISTANT_EMAIL = "ai-assistant@invalid.local";
export const MAX_AI_REPLIES_PER_TICKET = 3;
export const MAX_AI_CALLS_PER_DAY = 100;

export type AutoReplyResult = "answered" | "handed_off" | "skipped";
type Draft = typeof requestAiDraft;
type Row = Record<string, unknown>;

const detect = (text: string, preferred: unknown): Lang => {
  if (/[\u0600-\u06ff]/.test(text)) return "ar";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  if (/[\u0400-\u04ff]/.test(text)) return "ru";
  return preferred === "es" || preferred === "de" ? preferred : "en";
};

/** The author of AI messages: a staff record that cannot sign in (no password, suspended, unroutable address). */
async function assistantId(db: DbService): Promise<string> {
  await db.pool.query(
    `INSERT INTO users(email, display_name, role, status, mfa_required) VALUES ($1::citext, 'AI Assistant', 'support_staff', 'suspended', true)
     ON CONFLICT (email) DO NOTHING`, [ASSISTANT_EMAIL]);
  return (await db.pool.query("SELECT id FROM users WHERE email = $1::citext", [ASSISTANT_EMAIL])).rows[0]!.id as string;
}

/**
 * Answer the customer's latest message when it is a general question; otherwise leave it for staff.
 * Off unless SUPPORT_AUTO_REPLY_ENABLED is "true". Never throws: the ticket is already saved.
 */
export async function autoReply(db: DbService, ticketId: string, organizationId: string, env: NodeJS.ProcessEnv = process.env, draft: Draft = requestAiDraft): Promise<AutoReplyResult> {
  if (env.SUPPORT_AUTO_REPLY_ENABLED !== "true") return "skipped";
  try {
    const bot = await assistantId(db);
    // Claim the customer's latest message so that repeated calls cannot answer it twice.
    const claim = await db.tx(async (c) => {
      const t = (await c.query(
        `SELECT t.subject, t.status, t.priority, t.assignee_id, t.created_by, t.customer_language, u.locale
           FROM tickets t JOIN users u ON u.id = t.created_by WHERE t.id = $1::uuid AND t.organization_id = $2::uuid FOR UPDATE OF t`,
        [ticketId, organizationId])).rows[0] as Row | undefined;
      if (!t || t.status !== "open") return null;
      const messages = (await c.query(
        `SELECT m.id, m.body, m.author_id FROM messages m JOIN conversations v ON v.id = m.conversation_id
          WHERE v.ticket_id = $1::uuid AND m.internal = false ORDER BY m.created_at`, [ticketId])).rows as Row[];
      const last = messages[messages.length - 1];
      if (!last || last.author_id !== t.created_by) return null;
      // Once a person has replied, the conversation is theirs.
      if (messages.some((m) => m.author_id !== t.created_by && m.author_id !== bot)) return null;
      const seen = (await c.query(
        `SELECT count(*) FILTER (WHERE subject_id = $1::text AND metadata->>'messageId' = $2::text)::int AS same, count(*)::int AS today
           FROM audit_events WHERE action = 'ticket.ai_attempt' AND created_at > now() - interval '24 hours'`,
        [ticketId, last.id])).rows[0] as Row;
      if (Number(seen.same) > 0) return null;
      // After a hand-off the conversation belongs to staff.
      const handed = await c.query("SELECT 1 FROM audit_events WHERE subject_id = $1::text AND action = 'ticket.ai_handoff' LIMIT 1", [ticketId]);
      if (handed.rows.length) return null;
      await writeAudit(c, { actorId: bot, action: "ticket.ai_attempt", subjectType: "ticket", subjectId: ticketId, ip: null, meta: { messageId: last.id } });
      return { t, messages, lastId: last.id as string, overBudget: Number(seen.today) >= MAX_AI_CALLS_PER_DAY };
    });
    if (!claim) return "skipped";

    const { t, messages, lastId } = claim;
    const replies = messages.filter((m) => m.author_id === bot).length;
    const lastText = String(messages[messages.length - 1]!.body);
    const lang = detect(`${String(t.subject)} ${lastText}`, t.customer_language ?? t.locale);
    const customerText = [String(t.subject), ...messages.filter((m) => m.author_id === t.created_by).map((m) => String(m.body))].join("\n");

    let answer: AiDraft | null = null;
    if (t.priority === "normal" && !t.assignee_id && !claim.overBudget && replies < MAX_AI_REPLIES_PER_TICKET && isGeneralQuestion(customerText)) {
      try {
        const got = await draft({
          subject: String(t.subject), customerLanguage: (t.customer_language as string | null) ?? null,
          messages: messages.slice(-15).map((m) => ({ speaker: m.author_id === t.created_by ? "customer" as const : "support" as const, body: redactForAi(String(m.body)) })),
        }, env);
        if (isSafeToSend(got.draft)) answer = got;
      } catch (e) {
        log.warn(`Draft unavailable: ${e instanceof Error ? e.message : "unknown"}`);
      }
    }
    // Customers are told about the automated assistant once, in the chat window, not under every message.
    const body = answer ? answer.draft : HANDOFF[lang];

    return await db.tx(async (c) => {
      const open = await c.query("SELECT status FROM tickets WHERE id = $1::uuid FOR UPDATE", [ticketId]);
      const latest = await c.query(
        `SELECT m.id FROM messages m JOIN conversations v ON v.id = m.conversation_id
          WHERE v.ticket_id = $1::uuid AND m.internal = false ORDER BY m.created_at DESC LIMIT 1`, [ticketId]);
      // Someone else wrote while the draft was being generated.
      if (open.rows[0]?.status !== "open" || latest.rows[0]?.id !== lastId) return "skipped" as const;
      await c.query(
        `INSERT INTO messages(conversation_id, author_id, reply_identity, internal, body)
         SELECT v.id, $2::uuid, 'support', false, $3::text FROM conversations v WHERE v.ticket_id = $1::uuid LIMIT 1`, [ticketId, bot, body]);
      // The ticket stays open, so staff still see it in their queue.
      await writeAudit(c, { actorId: bot, action: answer ? "ticket.ai_reply" : "ticket.ai_handoff", subjectType: "ticket", subjectId: ticketId, ip: null, meta: answer ? { employee: answer.employee.name, model: answer.model } : {} });
      return answer ? "answered" as const : "handed_off" as const;
    });
  } catch (e) {
    log.error(`Auto reply failed: ${e instanceof Error ? e.message : "unknown error"}`);
    return "skipped";
  }
}
