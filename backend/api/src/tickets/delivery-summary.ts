import type { DbService } from "../db.service";

/** Counts of the organization's recent live deliveries. No recipients, codes or message text leave the platform. */
export async function deliverySummary(db: DbService, ticketId: string): Promise<string> {
  const rows = (await db.pool.query(
    `SELECT r.channel, d.status, d.provider_response->>'httpStatus' AS http, count(*)::int AS n
       FROM tickets t
       JOIN projects p ON p.organization_id = t.organization_id
       JOIN otp_requests r ON r.project_id = p.id AND r.mode = 'live'
       JOIN otp_deliveries d ON d.otp_request_id = r.id AND d.created_at > now() - interval '7 days'
      WHERE t.id = $1::uuid
      GROUP BY 1, 2, 3 ORDER BY 1, 2, 3 LIMIT 20`, [ticketId])).rows;
  if (!rows.length) return "No live deliveries recorded in the last 7 days.";
  return "Live deliveries in the last 7 days: " + rows.map((x) => `${x.channel} ${x.status}${x.http ? ` (provider HTTP ${x.http})` : ""} x${x.n}`).join("; ");
}
