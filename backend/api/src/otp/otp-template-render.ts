import { FALLBACK_COMPANY_NAME, type BrandingValues } from "../branding/branding-rules";

export type OtpTemplateText = { subject: string; body: string };
export type OtpRenderContext = { branding?: BrandingValues | null; customerName?: string };

const email = (subject: string, welcome: string, code: string, expiry: string): OtpTemplateText =>
  ({ subject, body: `${welcome}\n\n${code}\n\n${expiry}` });
const whatsapp = (welcome: string, code: string, expiry: string, secret: string): OtpTemplateText =>
  ({ subject: "", body: `${welcome} 👋\n\n${code}\n\n${expiry}\n${secret}` });

const BUILT_INS: Record<string, Record<"email" | "whatsapp", OtpTemplateText>> = {
  en: {
    email: email("Your {{company_name}} verification code", "Welcome to {{company_name}}.", "Your verification code is: {{otp_code}}", "It expires in {{expiry_minutes}} minutes. If you did not request this code, ignore this email."),
    whatsapp: whatsapp("Welcome to {{company_name}}", "Your verification code is: {{otp_code}}", "It expires in {{expiry_minutes}} minutes.", "Do not share this code with anyone."),
  },
  ar: {
    email: email("رمز التحقق الخاص بك من {{company_name}}", "مرحبًا بك في {{company_name}}.", "رمز التحقق الخاص بك هو: {{otp_code}}", "تنتهي صلاحيته خلال {{expiry_minutes}} دقيقة. إذا لم تطلب هذا الرمز، فتجاهل هذه الرسالة."),
    whatsapp: whatsapp("مرحبًا بك في {{company_name}}", "رمز التحقق الخاص بك هو: {{otp_code}}", "تنتهي صلاحيته خلال {{expiry_minutes}} دقيقة.", "لا تشارك هذا الرمز مع أي شخص."),
  },
  ru: {
    email: email("Ваш код подтверждения {{company_name}}", "Добро пожаловать в {{company_name}}.", "Ваш код подтверждения: {{otp_code}}", "Срок действия — {{expiry_minutes}} мин. Если вы не запрашивали этот код, проигнорируйте письмо."),
    whatsapp: whatsapp("Добро пожаловать в {{company_name}}", "Ваш код подтверждения: {{otp_code}}", "Срок действия — {{expiry_minutes}} мин.", "Не сообщайте этот код никому."),
  },
  es: {
    email: email("Tu código de verificación de {{company_name}}", "Te damos la bienvenida a {{company_name}}.", "Tu código de verificación es: {{otp_code}}", "Caduca en {{expiry_minutes}} minutos. Si no solicitaste este código, ignora este correo."),
    whatsapp: whatsapp("Te damos la bienvenida a {{company_name}}", "Tu código de verificación es: {{otp_code}}", "Caduca en {{expiry_minutes}} minutos.", "No compartas este código con nadie."),
  },
  de: {
    email: email("Dein {{company_name}}-Bestätigungscode", "Willkommen bei {{company_name}}.", "Dein Bestätigungscode lautet: {{otp_code}}", "Er läuft in {{expiry_minutes}} Minuten ab. Wenn du diesen Code nicht angefordert hast, ignoriere diese E-Mail."),
    whatsapp: whatsapp("Willkommen bei {{company_name}}", "Dein Bestätigungscode lautet: {{otp_code}}", "Er läuft in {{expiry_minutes}} Minuten ab.", "Teile diesen Code mit niemandem."),
  },
  zh: {
    email: email("你的 {{company_name}} 验证码", "欢迎使用 {{company_name}}。", "你的验证码是：{{otp_code}}", "验证码将在 {{expiry_minutes}} 分钟后过期。如果你没有请求此验证码，请忽略此邮件。"),
    whatsapp: whatsapp("欢迎使用 {{company_name}}", "你的验证码是：{{otp_code}}", "验证码将在 {{expiry_minutes}} 分钟后过期。", "请勿与任何人分享此验证码。"),
  },
};

export function builtInOtpTemplate(channel: "email" | "whatsapp", locale: string): OtpTemplateText {
  return BUILT_INS[locale]?.[channel] ?? BUILT_INS.en![channel];
}

/** One pass over the template, so text inside a substituted value is never expanded again. */
const TOKEN = /\{\{(company_name|otp_code|customer_name|expiry_minutes|support_email|website_url)\}\}|\{(code|app_name|expiry_minutes)\}/g;

export function renderOtpTemplate(source: OtpTemplateText, code: string, ttlSeconds: number, context: OtpRenderContext = {}): OtpTemplateText {
  const branding = context.branding ?? null;
  const company = branding?.companyName || FALLBACK_COMPANY_NAME;
  const values: Record<string, string> = {
    company_name: company, app_name: company, otp_code: code, code,
    expiry_minutes: String(Math.ceil(ttlSeconds / 60)),
    customer_name: context.customerName ?? "",
    support_email: branding?.supportEmail ?? "", website_url: branding?.websiteUrl ?? "",
  };
  const render = (value: string) => value.replace(TOKEN, (_m, double: string, single: string) => values[double ?? single] ?? "");
  let subject = render(source.subject).replace(/[\r\n]+/g, " ").trim();
  let body = render(source.body);
  // A customer's older template may not mention their company; their name is still added.
  if (branding) {
    if (subject && !subject.includes(company)) subject = `${company}: ${subject}`;
    if (!body.includes(company)) body = `${company}\n\n${body}`;
  }
  return { subject, body };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));

/** Responsive, table-free email layout. Every value is escaped; links and images come only from validated https addresses. */
export function renderEmailHtml(bodyText: string, branding: BrandingValues | null, locale: string): string {
  const name = escapeHtml(branding?.companyName || FALLBACK_COMPANY_NAME);
  const logo = branding?.logoUrl ? `<img src="${escapeHtml(branding.logoUrl)}" alt="${name}" style="display:block;max-width:160px;max-height:56px;margin:0 0 12px">` : "";
  const footer = [
    branding?.supportEmail ? `<a href="mailto:${escapeHtml(branding.supportEmail)}" style="color:#475569">${escapeHtml(branding.supportEmail)}</a>` : "",
    branding?.websiteUrl ? `<a href="${escapeHtml(branding.websiteUrl)}" style="color:#475569">${escapeHtml(branding.websiteUrl)}</a>` : "",
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");
  const dir = locale === "ar" ? "rtl" : "ltr";
  return `<!doctype html><html lang="${escapeHtml(locale)}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:16px;font-family:Arial,sans-serif;color:#172033;background:#ffffff">`
    + `<div style="max-width:520px;margin:16px auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px;word-break:break-word">`
    + `${logo}<h2 style="margin:0 0 16px;font-size:20px">${name}</h2><p style="white-space:pre-wrap;line-height:1.6;margin:0">${escapeHtml(bodyText)}</p>`
    + (footer ? `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #e5e7eb;font-size:13px;color:#475569">${footer}</p>` : "")
    + `</div></body></html>`;
}
