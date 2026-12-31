import type { DbService } from "../db.service";

/** Live sending needs a health row newer than 30 minutes, so refresh a little before that. */
const FRESH_MINUTES = 20;

type DomainsResponse = { ok: boolean; status: number; json(): Promise<unknown> };

export async function probeResendSender(env: Record<string, string | undefined> = process.env): Promise<{ status: "healthy" | "degraded" | "down"; detail: string }> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !env.RESEND_WEBHOOK_SECRET) return { status: "down", detail: "credentials_missing" };
  const domain = env.EMAIL_FROM.match(/@([A-Za-z0-9.-]+)/)?.[1]?.toLowerCase();
  if (!domain) return { status: "down", detail: "sender_address_invalid" };
  try {
    const response = (await fetch("https://api.resend.com/domains", {
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}` },
      signal: AbortSignal.timeout(8000),
    })) as unknown as DomainsResponse;
    const payload = (await response.json().catch(() => ({}))) as { name?: string; data?: Array<{ name?: string; status?: string }> };
    // A sending-only key may not list domains. Resend still authenticated it, so it can send;
    // an unverified domain is then rejected per message and the reserved funds are released.
    if (response.status === 401 && payload.name === "restricted_api_key") return { status: "healthy", detail: "sending_key_accepted" };
    if (!response.ok) return { status: response.status >= 500 ? "degraded" : "down", detail: `provider_http_${response.status}` };
    const found = payload.data?.find((x) => String(x.name ?? "").toLowerCase() === domain);
    if (!found) return { status: "down", detail: "sender_domain_not_found" };
    return found.status === "verified" ? { status: "healthy", detail: "sender_domain_verified" } : { status: "down", detail: "sender_domain_not_verified" };
  } catch {
    return { status: "down", detail: "health_check_unreachable" };
  }
}

/** Records a new health result for email providers whose last one is stale. Never throws. */
export async function refreshEmailProviderHealth(db: DbService, env: Record<string, string | undefined> = process.env): Promise<void> {
  if (env.EMAIL_CUSTOMER_SEND_ENABLED !== "true") return;
  try {
    const stale = await db.pool.query(
      `SELECT p.id FROM providers p WHERE p.channel='email' AND p.kind='RESEND' AND p.enabled=true AND p.maintenance=false
         AND NOT EXISTS (SELECT 1 FROM provider_health h WHERE h.provider_id=p.id AND h.checked_at > now()-make_interval(mins=>$1))`,
      [FRESH_MINUTES],
    );
    if (!stale.rows.length) return;
    const started = Date.now();
    const result = await probeResendSender(env);
    for (const row of stale.rows) {
      await db.pool.query(
        "INSERT INTO provider_health(provider_id,status,success_rate,p95_latency_ms,circuit_state,detail) VALUES ($1,$2,$3,$4,$5,$6)",
        [row.id, result.status, result.status === "healthy" ? 1 : result.status === "down" ? 0 : null, Date.now() - started, result.status === "down" ? "open" : "closed", result.detail],
      );
    }
  } catch {
    // Leaving the old result in place keeps live sending closed once it ages out.
  }
}

/** The linked-device gateway reports its own readiness on a public health route. */
export async function probeWhatsAppGateway(gatewayUrl: string): Promise<{ status: "healthy" | "degraded" | "down"; detail: string }> {
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(gatewayUrl)) return { status: "down", detail: "gateway_url_not_configured" };
  try {
    const response = (await fetch(`${gatewayUrl}/health`, { signal: AbortSignal.timeout(8000) })) as unknown as DomainsResponse;
    const data = (await response.json().catch(() => ({}))) as { ready?: boolean; database?: string };
    if (response.ok && data.ready === true && data.database === "ok") return { status: "healthy", detail: "gateway_ready" };
    return response.ok ? { status: "degraded", detail: "gateway_not_ready" } : { status: "down", detail: `gateway_http_${response.status}` };
  } catch {
    return { status: "down", detail: "health_check_unreachable" };
  }
}

/** Same as the email refresh, for the WhatsApp gateway. Does nothing while customer sending is closed. Never throws. */
export async function refreshWhatsAppProviderHealth(db: DbService, env: Record<string, string | undefined> = process.env): Promise<void> {
  if (env.WA_CUSTOMER_SEND_ENABLED !== "true") return;
  try {
    const stale = await db.pool.query(
      `SELECT p.id, p.config->>'gateway_url' AS url FROM providers p WHERE p.key='whatsapp_linked_device' AND p.enabled=true AND p.maintenance=false
         AND NOT EXISTS (SELECT 1 FROM provider_health h WHERE h.provider_id=p.id AND h.checked_at > now()-make_interval(mins=>$1))`,
      [FRESH_MINUTES],
    );
    for (const row of stale.rows) {
      const started = Date.now();
      let result = await probeWhatsAppGateway(String(row.url ?? ""));
      if (result.status === "healthy") {
        // A ready gateway still cannot send until at least one linked phone is connected and enabled.
        const device = await db.pool.query("SELECT 1 FROM whatsapp_devices WHERE provider_id=$1 AND state='connected' AND routing_eligible=true LIMIT 1", [row.id]);
        if (!device.rows.length) result = { status: "degraded", detail: "no_enabled_phone" };
      }
      await db.pool.query(
        "INSERT INTO provider_health(provider_id,status,success_rate,p95_latency_ms,circuit_state,detail) VALUES ($1,$2,$3,$4,$5,$6)",
        [row.id, result.status, result.status === "healthy" ? 1 : result.status === "down" ? 0 : null, Date.now() - started, result.status === "down" ? "open" : "closed", result.detail],
      );
    }
  } catch {
    // The old result ages out and sending stays closed.
  }
}
