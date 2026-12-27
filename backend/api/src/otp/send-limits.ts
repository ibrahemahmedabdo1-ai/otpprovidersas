/**
 * Send limits for new OTP requests (idea of the per-recipient advisory lock and repeat-send
 * throttling taken from the older otp-provider project; rewritten for this schema).
 *
 * Must run INSIDE the transaction that inserts the otp_requests row. The transaction-scoped
 * advisory locks make "count, then insert" atomic, so parallel requests cannot all pass the check.
 * Locks are always taken in the order project -> recipient -> wallet row, to avoid deadlocks.
 */
import { HttpException, HttpStatus } from "@nestjs/common";
import type { PoolClient } from "pg";

export const RECIPIENT_WINDOW_LIMIT = 5;   // sends per recipient per 10 minutes
export const RECIPIENT_DAY_LIMIT = 20;     // sends per recipient per rolling 24 hours

export interface SendLimitInput { projectId: string; recipientHash: string; dailyLimit: number | null; mode: "test" | "live" }

const tooMany = (error: string, retryAfterSec?: number) =>
  new HttpException({ error, ...(retryAfterSec ? { retryAfterSec } : {}) }, HttpStatus.TOO_MANY_REQUESTS);

const lock = (c: PoolClient, key: string) => c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);

export async function enforceSendLimits(c: PoolClient, i: SendLimitInput): Promise<void> {
  if (i.dailyLimit !== null) {
    await lock(c, `otp:project:${i.projectId}`);
    // Live traffic is limited on live requests only; test keys count every request of the project.
    const d = await c.query(
      "SELECT count(*)::int AS n FROM otp_requests WHERE project_id = $1 AND ($2::text = 'test' OR mode = 'live') AND created_at >= date_trunc('day', now())",
      [i.projectId, i.mode]);
    if (d.rows[0].n >= i.dailyLimit) throw tooMany("daily_limit_reached");
  }
  await lock(c, `otp:recipient:${i.projectId}:${i.recipientHash}`);
  // statement_timestamp(), not now(): now() is fixed at BEGIN, before any wait for the lock.
  const r = await c.query(
    `SELECT count(*) FILTER (WHERE created_at > statement_timestamp() - interval '10 minutes')::int AS recent,
            count(*)::int AS day,
            ceil(extract(epoch FROM min(created_at) + interval '24 hours' - statement_timestamp()))::int AS day_retry
     FROM otp_requests WHERE project_id = $1 AND recipient_hash = $2 AND created_at > statement_timestamp() - interval '24 hours'`,
    [i.projectId, i.recipientHash]);
  const { recent, day, day_retry } = r.rows[0];
  if (day >= RECIPIENT_DAY_LIMIT) throw tooMany("recipient_daily_limit", Math.max(Number(day_retry), 1));
  if (recent >= RECIPIENT_WINDOW_LIMIT) throw tooMany("recipient_rate_limited", 600);
}
