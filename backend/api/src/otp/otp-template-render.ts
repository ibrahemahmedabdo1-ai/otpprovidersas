export type OtpTemplateText = { subject: string; body: string };

const BUILT_INS: Record<string, Record<"email" | "whatsapp", OtpTemplateText>> = {
  en: {
    email: { subject: "Your OTPProvider verification code", body: "Your verification code is: {code}\n\nIt expires in {expiry_minutes} minutes. If you did not request this code, ignore this email." },
    whatsapp: { subject: "", body: "OTPProvider verification code: {code}. It expires in {expiry_minutes} minutes. Do not share this code." },
  },
  ar: {
    email: { subject: "رمز التحقق الخاص بك من OTPProvider", body: "رمز التحقق الخاص بك هو: {code}\n\nتنتهي صلاحيته خلال {expiry_minutes} دقيقة. إذا لم تطلب هذا الرمز، فتجاهل هذه الرسالة." },
    whatsapp: { subject: "", body: "رمز التحقق من OTPProvider: {code}. تنتهي صلاحيته خلال {expiry_minutes} دقيقة. لا تشارك هذا الرمز." },
  },
  ru: {
    email: { subject: "Ваш код подтверждения OTPProvider", body: "Ваш код подтверждения: {code}\n\nСрок действия — {expiry_minutes} мин. Если вы не запрашивали этот код, проигнорируйте письмо." },
    whatsapp: { subject: "", body: "Код подтверждения OTPProvider: {code}. Срок действия — {expiry_minutes} мин. Не сообщайте этот код никому." },
  },
  es: {
    email: { subject: "Tu código de verificación de OTPProvider", body: "Tu código de verificación es: {code}\n\nCaduca en {expiry_minutes} minutos. Si no solicitaste este código, ignora este correo." },
    whatsapp: { subject: "", body: "Código de verificación de OTPProvider: {code}. Caduca en {expiry_minutes} minutos. No compartas este código." },
  },
  de: {
    email: { subject: "Dein OTPProvider-Bestätigungscode", body: "Dein Bestätigungscode lautet: {code}\n\nEr läuft in {expiry_minutes} Minuten ab. Wenn du diesen Code nicht angefordert hast, ignoriere diese E-Mail." },
    whatsapp: { subject: "", body: "OTPProvider-Bestätigungscode: {code}. Er läuft in {expiry_minutes} Minuten ab. Teile diesen Code mit niemandem." },
  },
  zh: {
    email: { subject: "你的 OTPProvider 验证码", body: "你的验证码是：{code}\n\n验证码将在 {expiry_minutes} 分钟后过期。如果你没有请求此验证码，请忽略此邮件。" },
    whatsapp: { subject: "", body: "OTPProvider 验证码：{code}。验证码将在 {expiry_minutes} 分钟后过期。请勿分享此验证码。" },
  },
};

export function builtInOtpTemplate(channel: "email" | "whatsapp", locale: string): OtpTemplateText {
  return BUILT_INS[locale]?.[channel] ?? BUILT_INS.en![channel];
}

export function renderOtpTemplate(source: OtpTemplateText, code: string, ttlSeconds: number): OtpTemplateText {
  const render = (value: string) => value
    .replaceAll("{code}", code)
    .replaceAll("{app_name}", "OTPProvider")
    .replaceAll("{expiry_minutes}", String(Math.ceil(ttlSeconds / 60)));
  return { subject: render(source.subject), body: render(source.body) };
}
