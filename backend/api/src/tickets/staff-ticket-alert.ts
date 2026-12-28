import { Logger } from "@nestjs/common";
import type { DbService } from "../db.service";

const log = new Logger("StaffTicketAlert");
/** Above this many new tickets in an hour, stop mailing staff: protects the mail quota that OTP and account mail share. */
export const ALERTS_PER_HOUR = 30;

type Fetch = (url: string, init: Record<string, unknown>) => Promise<{ ok: boolean; status: number }>;

/**
 * Tell support staff that a ticket was opened. Call after the ticket is committed.
 * Best effort: it never throws, so a mail problem cannot fail the customer's request.
 * The message carries the subject and a portal link only, never the customer's text or address.
 */
export async function alertStaffOfNewTicket(db: DbService, ticketId: string, env: NodeJS.ProcessEnv = process.env, send: Fetch = fetch as unknown as Fetch): Promise<void> {
  const key = env.RESEND_API_KEY, from = env.EMAIL_FROM;
  if (!key || !from) return;
  try {
    const found = await db.pool.query(
      "SELECT subject, priority, (SELECT count(*)::int FROM tickets WHERE created_at > now() - interval '1 hour') AS recent FROM tickets WHERE id = $1::uuid",
      [ticketId],
    );
    const ticket = found.rows[0];
    if (!ticket) return;
    if (Number(ticket.recent) > ALERTS_PER_HOUR) { log.warn("New-ticket alerts paused: hourly limit reached"); return; }
    const staff = await db.pool.query(
      `SELECT u.email FROM users u
        WHERE u.status = 'active' AND u.email_verified_at IS NOT NULL
          AND (u.role IN ('support_staff','super_admin')
               OR EXISTS (SELECT 1 FROM staff_assignments sa JOIN roles r ON r.id = sa.role_id WHERE sa.user_id = u.id AND r.key IN ('support_staff','super_admin')))`,
    );
    const portal = (env.SUPPORT_PORTAL_URL || "https://support.otpprovider.com").replace(/\/+$/, "");
    // eslint-disable-next-line no-control-regex
    const subject = String(ticket.subject).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
    const results = await Promise.allSettled(staff.rows.map(async (row) => {
      const res = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          from, to: [row.email as string],
          subject: `New support ticket: ${subject}`.slice(0, 180),
          text: `A new support ticket is waiting.\n\nSubject: ${subject}\nPriority: ${String(ticket.priority)}\n\nOpen it: ${portal}/tickets/${ticketId}`,
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
    }));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) log.error(`New-ticket alert failed for ${failed} of ${results.length} staff`);
  } catch (e) {
    log.error(`New-ticket alert failed: ${e instanceof Error ? e.message : "unknown error"}`);
  }
}
