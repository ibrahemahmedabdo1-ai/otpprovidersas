import { ForbiddenException, Injectable } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.service";
import { DbService } from "../db.service";

type State = "healthy" | "warning" | "critical" | "unknown";
type Item = { key: string; label: string; state: State; detail: string; lastCheckedAt: string | null; impact: string; action: string };

@Injectable()
export class SystemMapService {
  constructor(private readonly db: DbService) {}

  private admin(ctx: AuthContext) {
    if (ctx.role !== "super_admin" && ctx.role !== "admin_staff") throw new ForbiddenException({ error: "forbidden" });
  }

  async snapshot(ctx: AuthContext) {
    this.admin(ctx);
    const checkedAt = new Date().toISOString();
    const items: Item[] = [];
    const push = (item: Item) => items.push(item);
    const dbUp = await this.db.ping();

    push({ key: "api", label: "API runtime", state: "healthy", detail: "Authenticated system-health endpoint responded.", lastCheckedAt: checkedAt, impact: "Core API process is reachable.", action: "Continue monitoring." });
    push({ key: "database", label: "Neon PostgreSQL", state: dbUp ? "healthy" : "critical", detail: dbUp ? "Database connection check succeeded." : "Database ping failed.", lastCheckedAt: checkedAt, impact: dbUp ? "Core data access is available." : "Authentication, wallet and OTP operations may fail.", action: dbUp ? "Monitor latency and connection pool." : "Check Neon availability and DATABASE_URL." });

    if (dbUp) {
      const safe = async (sql: string) => { try { return await this.db.pool.query(sql); } catch { return null; } };
      const [providers, devices, queues, security, otp, mail, onboarding] = await Promise.all([
        safe(`SELECT p.key,p.kind,p.channel,p.enabled,p.maintenance,h.status,h.checked_at,h.detail
          FROM providers p LEFT JOIN LATERAL (
            SELECT status,checked_at,detail FROM provider_health ph WHERE ph.provider_id=p.id ORDER BY checked_at DESC LIMIT 1
          ) h ON true ORDER BY p.channel,p.priority`),
        safe("SELECT state,count(*)::int AS n FROM whatsapp_devices GROUP BY state"),
        safe("SELECT count(*) FILTER (WHERE status='dead')::int AS dead,count(*) FILTER (WHERE status='pending' AND next_attempt_at<=now())::int AS overdue FROM webhook_deliveries"),
        safe("SELECT count(*)::int AS n FROM login_history WHERE suspicious=true AND created_at>=now()-interval '24 hours'"),
        safe("SELECT count(*)::int AS total,count(*) FILTER (WHERE status='failed')::int AS failed FROM otp_requests WHERE created_at>=now()-interval '1 hour' AND mode='live'"),
        safe("SELECT count(*)::int AS total,count(*) FILTER (WHERE domain_verified=true)::int AS verified FROM email_configs"),
        safe("SELECT (SELECT count(*)::int FROM users WHERE role='customer' AND status='pending') AS pending_email,(SELECT count(*)::int FROM organizations o LEFT JOIN LATERAL (SELECT status FROM customer_verifications WHERE organization_id=o.id ORDER BY created_at DESC LIMIT 1) cv ON true WHERE cv.status IS DISTINCT FROM 'approved') AS pending_review"),
      ]);

      if (providers) {
        for (const p of providers.rows) {
          const stale = !p.checked_at || Date.now() - new Date(p.checked_at).getTime() > 30 * 60 * 1000;
          const state: State = !p.enabled || p.maintenance ? "warning" : p.status === "down" ? "critical" : p.status === "healthy" && !stale ? "healthy" : "warning";
          push({
            key: "provider:" + p.key, label: String(p.key) + " (" + String(p.channel) + ")", state,
            detail: !p.enabled ? "Provider disabled." : p.maintenance ? "Provider in maintenance." : stale ? "Health check missing or older than 30 minutes." : "Latest provider health: " + String(p.status ?? "unknown") + (p.detail ? "; " + String(p.detail) : ""),
            lastCheckedAt: p.checked_at ? new Date(p.checked_at).toISOString() : null,
            impact: "OTP delivery availability for " + String(p.channel) + ".",
            action: state === "healthy" ? "Continue monitoring provider receipts." : "Verify credentials and run a fresh provider health check before enabling live traffic.",
          });
        }
      } else {
        push({ key: "providers", label: "Provider registry", state: "unknown", detail: "Provider health query unavailable.", lastCheckedAt: checkedAt, impact: "Provider readiness cannot be confirmed.", action: "Check provider schema and API database permissions." });
      }

      if (devices) {
        const connected = devices.rows.filter(x => x.state === "connected").reduce((n, x) => n + Number(x.n), 0);
        const total = devices.rows.reduce((n, x) => n + Number(x.n), 0);
        push({ key: "whatsapp-devices", label: "WhatsApp linked devices", state: connected > 0 ? "warning" : "warning", detail: connected + " connected of " + total + " registered. A connected session alone is not proof of customer delivery.", lastCheckedAt: checkedAt, impact: "WhatsApp customer OTP is not yet approved for live traffic.", action: "Keep customer routing disabled until delivery receipts, message-ID matching and billing reconciliation pass." });
      } else {
        push({ key: "whatsapp-devices", label: "WhatsApp devices", state: "unknown", detail: "Device status query unavailable.", lastCheckedAt: checkedAt, impact: "WhatsApp route readiness unknown.", action: "Check gateway and device registry." });
      }

      if (queues) {
        const dead = Number(queues.rows[0]?.dead ?? 0), overdue = Number(queues.rows[0]?.overdue ?? 0);
        push({ key: "webhook-queue", label: "Webhook delivery queue", state: dead > 0 ? "critical" : overdue > 0 ? "warning" : "healthy", detail: dead + " dead deliveries; " + overdue + " overdue pending deliveries.", lastCheckedAt: checkedAt, impact: "Customer webhook notifications may be delayed or lost.", action: dead + overdue > 0 ? "Inspect failed attempts and retry safely." : "Continue monitoring queue age." });
      } else {
        push({ key: "webhook-queue", label: "Webhook queue", state: "unknown", detail: "Queue query unavailable.", lastCheckedAt: checkedAt, impact: "Webhook processing cannot be confirmed.", action: "Check queue tables and scheduler." });
      }

      if (security) {
        const n = Number(security.rows[0]?.n ?? 0);
        push({ key: "security", label: "Suspicious login signals", state: n > 10 ? "critical" : n > 0 ? "warning" : "healthy", detail: n + " suspicious login events in the last 24 hours.", lastCheckedAt: checkedAt, impact: "Potential account takeover or credential stuffing.", action: n > 0 ? "Review login history and revoke suspicious sessions." : "Continue monitoring authentication signals." });
      }

      if (otp) {
        const total = Number(otp.rows[0]?.total ?? 0), failed = Number(otp.rows[0]?.failed ?? 0), rate = total ? failed / total : 0;
        push({ key: "otp-delivery", label: "Live OTP outcomes (1h)", state: rate >= 0.25 && total >= 4 ? "critical" : failed > 0 ? "warning" : "healthy", detail: failed + " failed of " + total + " live OTP requests (" + (rate * 100).toFixed(1) + "%).", lastCheckedAt: checkedAt, impact: "Customer verification success may be affected.", action: failed > 0 ? "Inspect provider failures and receipts before increasing traffic." : "Continue monitoring delivery outcomes." });
      }

      push({ key: "private-storage", label: "Private evidence storage and scanning", state: "warning", detail: "Private bucket otp-private-evidence exists, but the application upload/download pipeline, signed URLs, file validation and malware scanning are not wired.", lastCheckedAt: checkedAt, impact: "Transfer proof files cannot yet be accepted through a secure attachment pipeline.", action: "Wire the existing private bucket through authenticated uploads, signed downloads, file validation, malware scanning and audit logging before enabling proof uploads." });

      if (onboarding) {
        const pendingEmail = Number(onboarding.rows[0]?.pending_email ?? 0), pendingReview = Number(onboarding.rows[0]?.pending_review ?? 0);
        push({ key: "customer-onboarding", label: "Customer activation queue", state: pendingEmail + pendingReview > 0 ? "warning" : "healthy", detail: pendingEmail + " customers have not completed email verification; " + pendingReview + " organizations are not approved for live sending.", lastCheckedAt: checkedAt, impact: "Customers remain unable to use live OTP until verification and review are complete.", action: "Review pending signups and approve only legitimate customer organizations." });
      }

      if (mail) {
        const total = Number(mail.rows[0]?.total ?? 0), verified = Number(mail.rows[0]?.verified ?? 0);
        push({ key: "mail-center", label: "Admin Mail Center", state: total > 0 && total === verified ? "warning" : "warning", detail: verified + " verified of " + total + " mailbox-domain records. Transactional Resend sending is separate from a shared inbox.", lastCheckedAt: checkedAt, impact: "Shared inbox, sent folders and inbound routing are not yet fully configured.", action: "Verify the inbound mailbox domain and complete the secure inbound/outbound Mail Center before relying on it." });
      }

      const emailProvider = providers?.rows?.find((p: any) => p.channel === "email" && p.kind === "RESEND");
      const emailHealthy = Boolean(emailProvider?.status === "healthy" && emailProvider?.checked_at && Date.now() - new Date(emailProvider.checked_at).getTime() <= 30 * 60 * 1000);
      push({ key: "transactional-email", label: "Transactional verification email", state: emailHealthy ? "healthy" : "warning", detail: emailHealthy ? "Resend sender domain passed a recent health check." : "Resend provider health is not currently proven by a recent successful sender-domain check.", lastCheckedAt: emailProvider?.checked_at ? new Date(emailProvider.checked_at).toISOString() : checkedAt, impact: "Registration verification messages may fail if sender readiness is not confirmed.", action: emailHealthy ? "Monitor delivered and bounced events." : "Run Admin > Providers > Check after deploying the verified-sender health check." });
    }

    const counts = {
      healthy: items.filter(x => x.state === "healthy").length,
      warning: items.filter(x => x.state === "warning").length,
      critical: items.filter(x => x.state === "critical").length,
      unknown: items.filter(x => x.state === "unknown").length,
    };
    return { checkedAt, overall: counts.critical ? "critical" : counts.warning || counts.unknown ? "warning" : "healthy", counts, items };
  }
}
