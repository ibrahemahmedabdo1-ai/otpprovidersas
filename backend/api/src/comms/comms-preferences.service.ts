import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { CommsWorkerService } from "./comms-worker.service";
import { renderMessage } from "./comms-render";
import { CATEGORIES } from "./comms.service";

const CONFIRM: Record<string, { subject: string; body: (url: string) => string }> = {
  en: { subject: "Confirm your OTPProvider subscription", body: () => "Please confirm that you want to receive OTPProvider updates. If you did not ask for this, ignore this email." },
  ar: { subject: "أكّد اشتراكك في رسائل OTPProvider", body: () => "يرجى تأكيد رغبتك في استلام رسائل OTPProvider. إذا لم تطلب ذلك فتجاهل هذه الرسالة." },
  ru: { subject: "Подтвердите подписку на OTPProvider", body: () => "Подтвердите, что хотите получать новости OTPProvider. Если вы этого не запрашивали, проигнорируйте письмо." },
  es: { subject: "Confirma tu suscripción a OTPProvider", body: () => "Confirma que quieres recibir novedades de OTPProvider. Si no lo pediste, ignora este correo." },
  de: { subject: "Bestätige dein OTPProvider-Abo", body: () => "Bitte bestätige, dass du Neuigkeiten von OTPProvider erhalten möchtest. Falls nicht, ignoriere diese E-Mail." },
  zh: { subject: "确认订阅 OTPProvider", body: () => "请确认您希望接收 OTPProvider 的消息。如非本人操作，请忽略此邮件。" },
};
const BUTTON: Record<string, string> = { en: "Confirm subscription", ar: "تأكيد الاشتراك", ru: "Подтвердить", es: "Confirmar", de: "Bestätigen", zh: "确认订阅" };
const TOKEN = /^[0-9a-f]{64}$/;

@Injectable()
export class CommsPreferencesService {
  constructor(private readonly db: DbService, private readonly worker: CommsWorkerService) {}

  async get(c: AuthContext) {
    const r = await this.db.pool.query(`SELECT consent_status AS status,categories,consent_at AS "consentAt" FROM comm_preferences WHERE user_id=$1`, [c.userId]);
    const history = await this.db.pool.query(`SELECT action,source,categories,created_at AS "createdAt" FROM comm_consent_history WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`, [c.userId]);
    return { preference: r.rows[0] ?? { status: "none", categories: [], consentAt: null }, categories: CATEGORIES, history: history.rows };
  }

  /** Choosing at least one category is the explicit opt-in; choosing none withdraws consent. */
  async save(c: AuthContext, body: unknown, ip?: string) {
    const raw = (body as { categories?: unknown })?.categories;
    if (!Array.isArray(raw)) throw new BadRequestException({ error: "validation_failed" });
    const categories = CATEGORIES.filter((x) => raw.includes(x));
    if (!categories.length) { await this.worker.withdraw(c.userId, "preference_center", ip ?? null); return this.get(c); }
    const s = await this.worker.settings();
    const current = await this.db.pool.query("SELECT consent_status FROM comm_preferences WHERE user_id=$1", [c.userId]);
    const status = current.rows[0]?.consent_status === "granted" || !s.doubleOptIn ? "granted" : "pending";
    const r = await this.db.pool.query(
      `INSERT INTO comm_preferences(user_id,consent_status,categories,consent_at,consent_source) VALUES($1,$2::text,$3,CASE WHEN $2::text='granted' THEN now() END,'preference_center')
       ON CONFLICT (user_id) DO UPDATE SET consent_status=$2::text,categories=$3,consent_at=COALESCE(CASE WHEN comm_preferences.consent_status='granted' THEN comm_preferences.consent_at END,CASE WHEN $2::text='granted' THEN now() END),consent_source='preference_center',updated_at=now()
       RETURNING token`, [c.userId, status, categories]);
    await this.db.pool.query("INSERT INTO comm_consent_history(user_id,action,source,categories,ip) VALUES($1,$2,'preference_center',$3,$4)", [c.userId, status === "granted" ? "granted" : "requested", categories, ip ?? null]);
    if (status === "pending") {
      const u = await this.db.pool.query("SELECT email::text AS email,locale FROM users WHERE id=$1", [c.userId]);
      const { email, locale } = u.rows[0];
      const l = CONFIRM[locale] ? locale : "en";
      const rendered = renderMessage({ subject: CONFIRM[l]!.subject, body: `# ${CONFIRM[l]!.subject}\n\n${CONFIRM[l]!.body("")}\n\n[[${BUTTON[l]}|{{dashboard_url}}/unsubscribe?t=${r.rows[0].token}&confirm=1]]` },
        this.worker.vars({ email, locale: l }, s), l);
      // One confirmation email per hour at most.
      await this.worker.queue({ class: "lifecycle", automation: "consent_confirm", userId: c.userId, email, locale: l, dedupe: `confirm:${c.userId}:${Math.floor(Date.now() / 3_600_000)}`, ...rendered });
    }
    return this.get(c);
  }

  private async byToken(token: string) {
    if (!TOKEN.test(token)) throw new NotFoundException({ error: "not_found" });
    const r = await this.db.pool.query("SELECT p.user_id,p.consent_status,p.categories,p.updated_at,u.email::text AS email FROM comm_preferences p JOIN users u ON u.id=p.user_id WHERE p.token=$1", [token]);
    if (!r.rows[0]) throw new NotFoundException({ error: "not_found" });
    return r.rows[0];
  }
  /** Public pages show a masked address only. */
  async publicState(token: string) {
    const p = await this.byToken(token);
    return { status: p.consent_status, email: p.email.replace(/^(.{2}).*(@.*)$/, "$1***$2") };
  }
  async unsubscribe(token: string, ip?: string) {
    const p = await this.byToken(token);
    if (p.consent_status !== "withdrawn") {
      await this.worker.withdraw(p.user_id, "unsubscribe_link", ip ?? null);
      await this.db.pool.query("UPDATE comm_messages SET unsubscribed_at=now() WHERE id=(SELECT id FROM comm_messages WHERE user_id=$1 AND class='marketing' AND accepted_at IS NOT NULL ORDER BY accepted_at DESC LIMIT 1)", [p.user_id]);
    }
    return { status: "withdrawn" };
  }
  async confirm(token: string, ip?: string) {
    const p = await this.byToken(token);
    // Only a pending request made in the last 7 days can be confirmed; an old link cannot undo an unsubscribe.
    const r = await this.db.pool.query("UPDATE comm_preferences SET consent_status='granted',consent_at=now(),updated_at=now() WHERE user_id=$1 AND consent_status='pending' AND updated_at > now()-interval '7 days' RETURNING categories", [p.user_id]);
    if (r.rows[0]) await this.db.pool.query("INSERT INTO comm_consent_history(user_id,action,source,categories,ip) VALUES($1,'granted','double_opt_in',$2,$3)", [p.user_id, r.rows[0].categories, ip ?? null]);
    return { status: r.rows[0] ? "granted" : p.consent_status };
  }
}
