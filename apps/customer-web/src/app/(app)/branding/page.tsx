"use client";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../../components/Providers";
import { Alert, Field, Loading } from "../../../components/ui";
import { api, errorText } from "../../../lib/api";

type Values = { companyName: string; logoUrl: string; supportEmail: string; websiteUrl: string };
type Saved = { companyName: string; logoUrl: string | null; supportEmail: string | null; websiteUrl: string | null; verificationStatus: "approved" | "pending_review" | "suspended"; reviewNote: string | null };
type Preview = { companyName: string; email: { subject: string; body: string }; whatsapp: { body: string } };

const COPY = {
  en: { title: "Company branding", sub: "Your company name appears in the OTP emails and WhatsApp messages your users receive.", name: "Company / brand name", logo: "Logo address (optional)", logoHint: "A public https:// image. It is shown in emails only.", support: "Support email (optional)", site: "Website (optional)", save: "Save", saved: "Saved.", approved: "Active in your messages", pending_review: "Waiting for review. Messages keep the last approved name until then.", suspended: "Suspended by OTPProvider. Messages use the default name.", note: "Reviewer note", preview: "Preview", email: "Email", wa: "WhatsApp", waNote: "This changes the message text only. The WhatsApp sender name and number stay the same.", invalid: "Check this value." },
  ar: { title: "هوية الشركة", sub: "اسم شركتك يظهر في رسائل رمز التحقق التي تصل لعملائك بالإيميل والواتساب.", name: "اسم الشركة / العلامة التجارية", logo: "رابط الشعار (اختياري)", logoHint: "صورة عامة برابط https://. تظهر في الإيميل فقط.", support: "إيميل الدعم (اختياري)", site: "الموقع الإلكتروني (اختياري)", save: "حفظ", saved: "تم الحفظ.", approved: "مُفعّل في رسائلك", pending_review: "قيد المراجعة. تستمر الرسائل بآخر اسم معتمد حتى تتم الموافقة.", suspended: "موقوف من إدارة OTPProvider. الرسائل تستخدم الاسم الافتراضي.", note: "ملاحظة المراجع", preview: "معاينة", email: "الإيميل", wa: "واتساب", waNote: "التغيير في نص الرسالة فقط. اسم ورقم مُرسل الواتساب لا يتغيران.", invalid: "راجع هذه القيمة." },
  ru: { title: "Бренд компании", sub: "Название вашей компании отображается в письмах и сообщениях WhatsApp с кодами подтверждения.", name: "Название компании / бренда", logo: "Адрес логотипа (необязательно)", logoHint: "Публичное изображение https://. Показывается только в письмах.", support: "Email поддержки (необязательно)", site: "Сайт (необязательно)", save: "Сохранить", saved: "Сохранено.", approved: "Используется в сообщениях", pending_review: "На проверке. До одобрения используется прежнее название.", suspended: "Приостановлено OTPProvider. Используется название по умолчанию.", note: "Комментарий проверяющего", preview: "Предпросмотр", email: "Письмо", wa: "WhatsApp", waNote: "Меняется только текст сообщения. Имя и номер отправителя WhatsApp не меняются.", invalid: "Проверьте значение." },
  es: { title: "Marca de la empresa", sub: "El nombre de tu empresa aparece en los correos y mensajes de WhatsApp con códigos que reciben tus usuarios.", name: "Nombre de la empresa / marca", logo: "Dirección del logo (opcional)", logoHint: "Imagen pública https://. Solo se muestra en los correos.", support: "Correo de soporte (opcional)", site: "Sitio web (opcional)", save: "Guardar", saved: "Guardado.", approved: "Activo en tus mensajes", pending_review: "En revisión. Mientras tanto se usa el último nombre aprobado.", suspended: "Suspendido por OTPProvider. Se usa el nombre predeterminado.", note: "Nota del revisor", preview: "Vista previa", email: "Correo", wa: "WhatsApp", waNote: "Solo cambia el texto del mensaje. El nombre y número del remitente de WhatsApp no cambian.", invalid: "Revisa este valor." },
  de: { title: "Firmenauftritt", sub: "Dein Firmenname erscheint in den E-Mails und WhatsApp-Nachrichten mit Codes, die deine Nutzer erhalten.", name: "Firmen- / Markenname", logo: "Logo-Adresse (optional)", logoHint: "Öffentliches https://-Bild. Wird nur in E-Mails angezeigt.", support: "Support-E-Mail (optional)", site: "Website (optional)", save: "Speichern", saved: "Gespeichert.", approved: "In deinen Nachrichten aktiv", pending_review: "Wird geprüft. Bis dahin wird der zuletzt freigegebene Name verwendet.", suspended: "Von OTPProvider gesperrt. Es wird der Standardname verwendet.", note: "Hinweis der Prüfung", preview: "Vorschau", email: "E-Mail", wa: "WhatsApp", waNote: "Nur der Nachrichtentext ändert sich. Name und Nummer des WhatsApp-Absenders bleiben gleich.", invalid: "Bitte prüfe diesen Wert." },
  zh: { title: "公司品牌", sub: "你的公司名称会显示在用户收到的验证码邮件和 WhatsApp 消息中。", name: "公司/品牌名称", logo: "Logo 地址（可选）", logoHint: "公开的 https:// 图片，仅在邮件中显示。", support: "客服邮箱（可选）", site: "网站（可选）", save: "保存", saved: "已保存。", approved: "已在消息中启用", pending_review: "等待审核。在此之前消息继续使用上次通过的名称。", suspended: "已被 OTPProvider 停用，消息使用默认名称。", note: "审核备注", preview: "预览", email: "邮件", wa: "WhatsApp", waNote: "仅修改消息文本。WhatsApp 发送方名称和号码不变。", invalid: "请检查此项。" },
} as const;

const EMPTY: Values = { companyName: "", logoUrl: "", supportEmail: "", websiteUrl: "" };

export default function BrandingPage() {
  const { t, locale } = useApp();
  const c = COPY[locale as keyof typeof COPY] ?? COPY.en;
  const [values, setValues] = useState<Values>(EMPTY);
  const [saved, setSaved] = useState<Saved | null | undefined>(undefined);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const apply = (b: Saved | null) => {
    setSaved(b);
    if (b) setValues({ companyName: b.companyName, logoUrl: b.logoUrl ?? "", supportEmail: b.supportEmail ?? "", websiteUrl: b.websiteUrl ?? "" });
  };
  const loadPreview = useCallback(async () => {
    const r = await api<Preview>("GET", `/v1/console/branding/preview?locale=${locale}`);
    if (r.ok) setPreview(r.data);
  }, [locale]);
  useEffect(() => {
    void api<{ branding: Saved | null }>("GET", "/v1/console/branding").then((r) => {
      if (r.ok && r.data) apply(r.data.branding); else { setSaved(null); setErr(errorText(t, r)); }
    });
  }, [t]);
  useEffect(() => { void loadPreview(); }, [loadPreview]);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(""); setFields({}); setDone(false);
    const r = await api<{ branding: Saved; fields?: Record<string, string> }>("POST", "/v1/console/branding", { body: values });
    setBusy(false);
    if (r.ok && r.data) { apply(r.data.branding); setDone(true); await loadPreview(); return; }
    if (r.data?.fields) setFields(r.data.fields); else setErr(errorText(t, r));
  }

  const input = (key: keyof Values, label: string, hint?: string, extra: Record<string, unknown> = {}) => (
    <Field label={label} hint={hint} error={fields[key] ? c.invalid : undefined}>
      {(p) => <input {...p} {...extra} value={values[key]} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />}
    </Field>
  );

  if (saved === undefined) return <Loading />;
  return (
    <>
      <div className="pagehead"><h1>{c.title}</h1><p>{c.sub}</p></div>
      {err && <Alert>{err}</Alert>}
      {done && <Alert kind="ok">{c.saved}</Alert>}
      {saved && <Alert kind={saved.verificationStatus === "approved" ? "ok" : saved.verificationStatus === "suspended" ? "error" : "warn"}>{c[saved.verificationStatus]}{saved.reviewNote ? ` — ${c.note}: ${saved.reviewNote}` : ""}</Alert>}
      <form className="card" onSubmit={save} noValidate>
        {input("companyName", c.name, undefined, { required: true, maxLength: 60, autoComplete: "organization" })}
        {input("logoUrl", c.logo, c.logoHint, { type: "url", dir: "ltr", maxLength: 500 })}
        {input("supportEmail", c.support, undefined, { type: "email", dir: "ltr", maxLength: 200 })}
        {input("websiteUrl", c.site, undefined, { type: "url", dir: "ltr", maxLength: 300 })}
        <button className="btn" disabled={busy || values.companyName.trim().length < 2}>{c.save}</button>
      </form>
      {preview && (
        <div className="card">
          <h2>{c.preview}</h2>
          <h3>{c.email}</h3>
          <p><strong>{preview.email.subject}</strong></p>
          <p style={{ whiteSpace: "pre-wrap" }}>{preview.email.body}</p>
          <h3>{c.wa}</h3>
          <p style={{ whiteSpace: "pre-wrap" }}>{preview.whatsapp.body}</p>
          <p className="hint">{c.waNote}</p>
        </div>
      )}
    </>
  );
}
