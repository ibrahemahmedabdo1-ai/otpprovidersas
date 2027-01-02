/** Safe email rendering: a small markup is turned into HTML; customer data is inserted last and always escaped. */
export const LOCALES = ["en", "ar", "ru", "es", "de", "zh"] as const;
export type Locale = (typeof LOCALES)[number];
export const VARIABLES = ["customer_name", "company_name", "email", "country", "preferred_language", "dashboard_url", "support_email", "service_name", "campaign_name", "current_year"] as const;
export type Vars = Partial<Record<(typeof VARIABLES)[number], string>>;
export type Content = { subject: string; preview?: string; body: string };

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
const NAME_FALLBACK: Record<string, string> = { en: "there", ar: "عميلنا العزيز", ru: "клиент", es: "cliente", de: "Kunde", zh: "客户" };

const OPEN = "\u0001", CLOSE = "\u0002";
const protect = (s: string) => s.replace(/[\u0001\u0002]/g, "").replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, n: string) => `${OPEN}${n}${CLOSE}`);
const fill = (s: string, vars: Vars, locale: string, escape: boolean) => s.replace(/\u0001([a-z_]+)\u0002/g, (_m, n: string) => {
  const v = (vars as Record<string, string | undefined>)[n] || (n === "customer_name" ? NAME_FALLBACK[locale] ?? "there" : n === "company_name" ? "OTPProvider" : "");
  return escape ? escapeHtml(v) : v;
});

export function unknownVariables(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]!).filter((n) => !(VARIABLES as readonly string[]).includes(n));
}
/** Links, images and buttons must be https, or the dashboard address. Returns the offending targets. */
export function unsafeLinks(body: string): string[] {
  const targets = [...body.matchAll(/\]\(([^)\s]*)\)/g), ...body.matchAll(/\[\[[^\]|]*\|([^\]]*)\]\]/g)].map((m) => m[1]!.trim());
  return targets.filter((t) => !/^(https:\/\/[^\s"'<>]+|\{\{\s*dashboard_url\s*\}\}[^\s"'<>]*)$/.test(t));
}

const SAFE_URL = `((?:https://|\\u0001dashboard_url\\u0002)[^\\s)\\]|]*)`;
const IMAGE = new RegExp(`!\\[([^\\]]*)\\]\\(${SAFE_URL}\\)`, "g");
const BUTTON = new RegExp(`\\[\\[([^\\]|]+)\\|${SAFE_URL}\\]\\]`, "g");
const LINK = new RegExp(`\\[([^\\]]+)\\]\\(${SAFE_URL}\\)`, "g");

function markupToHtml(body: string): string {
  return protect(body).split(/\n{2,}/).map((block) => {
    const html = escapeHtml(block.trim())
      .replace(IMAGE, '<img src="$2" alt="$1" style="display:block;max-width:100%;height:auto;border-radius:8px">')
      .replace(BUTTON, '<a href="$2" style="display:inline-block;background:#0f9d6e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">$1</a>')
      .replace(LINK, '<a href="$2" style="color:#0b7a55">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    if (!html) return "";
    const lines = html.split("\n");
    if (lines.every((l) => l.startsWith("- "))) return `<ul style="margin:0 0 14px;padding-inline-start:22px;line-height:1.7">${lines.map((l) => `<li>${l.slice(2)}</li>`).join("")}</ul>`;
    if (html.startsWith("# ")) return `<h2 style="margin:0 0 14px;font-size:21px">${html.slice(2)}</h2>`;
    return `<p style="margin:0 0 14px;line-height:1.7;white-space:pre-line">${html}</p>`;
  }).join("");
}
const markupToText = (body: string) => protect(body)
  .replace(IMAGE, "$1").replace(BUTTON, "$1: $2").replace(LINK, "$1 ($2)").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^# /gm, "").trim();

const FOOTER: Record<string, [string, string, string]> = {
  en: ["You receive this because you subscribed to OTPProvider updates.", "Unsubscribe", "Email preferences"],
  ar: ["تصلك هذه الرسالة لأنك اشتركت في رسائل OTPProvider.", "إلغاء الاشتراك", "تفضيلات البريد"],
  ru: ["Вы получаете это письмо, потому что подписались на новости OTPProvider.", "Отписаться", "Настройки писем"],
  es: ["Recibes este correo porque te suscribiste a las novedades de OTPProvider.", "Darse de baja", "Preferencias de correo"],
  de: ["Du erhältst diese E-Mail, weil du OTPProvider-Neuigkeiten abonniert hast.", "Abbestellen", "E-Mail-Einstellungen"],
  zh: ["您订阅了 OTPProvider 的消息，因此收到此邮件。", "退订", "邮件偏好"],
};

export function renderMessage(content: Content, vars: Vars, locale: string, links?: { unsubscribe: string; preferences: string }): { subject: string; html: string; text: string } {
  const subject = fill(protect(content.subject), vars, locale, false).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const preview = fill(protect(content.preview ?? ""), vars, locale, true);
  const [reason, unsub, prefs] = FOOTER[locale] ?? FOOTER.en!;
  const footerHtml = links
    ? `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#64748b">${escapeHtml(reason)}<br><a href="${escapeHtml(links.unsubscribe)}" style="color:#475569">${unsub}</a> &nbsp;·&nbsp; <a href="${escapeHtml(links.preferences)}" style="color:#475569">${prefs}</a></p>` : "";
  const html = `<!doctype html><html lang="${escapeHtml(locale)}" dir="${locale === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:12px;background:#f1f5f9;font-family:Arial,sans-serif;color:#172033">`
    + (preview ? `<div style="display:none;max-height:0;overflow:hidden">${preview}</div>` : "")
    + `<div style="max-width:560px;margin:12px auto;background:#ffffff;border-radius:14px;overflow:hidden;word-break:break-word">`
    + `<div style="background:#0b1418;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:bold" dir="ltr">OTPProvider</div>`
    + `<div style="padding:24px">${fill(markupToHtml(content.body), vars, locale, true)}${footerHtml}</div></div></body></html>`;
  const text = fill(markupToText(content.body), vars, locale, false) + (links ? `\n\n--\n${reason}\n${unsub}: ${links.unsubscribe}\n${prefs}: ${links.preferences}` : "");
  return { subject, html, text };
}
