"use client";
import { useEffect, useState } from "react";
import { useApp } from "../../../components/Providers";
import { Alert, Loading } from "../../../components/ui";
import { api, errorText } from "../../../lib/api";

const COPY = {
  en: { title: "Email preferences", sub: "Choose the optional emails you want. Account, payment and security messages are always sent.", c: { product: "Product announcements", offers: "Offers", seasonal: "Seasonal greetings", newsletter: "Newsletter", education: "Tips and guides" }, save: "Save my choices", stop: "Unsubscribe from all", saved: "Saved.", pending: "Check your inbox and confirm your subscription.", granted: "You are subscribed.", none: "You are not subscribed to optional emails.", withdrawn: "You unsubscribed from optional emails.", history: "History" },
  ar: { title: "تفضيلات البريد", sub: "اختر الرسائل الاختيارية التي تريدها. رسائل الحساب والدفع والأمان تُرسل دائمًا.", c: { product: "إعلانات المنتج", offers: "العروض", seasonal: "تهاني المناسبات", newsletter: "النشرة الدورية", education: "شروحات ونصائح" }, save: "حفظ اختياراتي", stop: "إلغاء الاشتراك من الكل", saved: "تم الحفظ.", pending: "افتح بريدك وأكّد الاشتراك.", granted: "أنت مشترك.", none: "أنت غير مشترك في الرسائل الاختيارية.", withdrawn: "ألغيت الاشتراك في الرسائل الاختيارية.", history: "السجل" },
  ru: { title: "Настройки писем", sub: "Выберите необязательные письма. Письма об аккаунте, оплате и безопасности отправляются всегда.", c: { product: "Новости продукта", offers: "Предложения", seasonal: "Поздравления", newsletter: "Рассылка", education: "Советы и руководства" }, save: "Сохранить", stop: "Отписаться от всего", saved: "Сохранено.", pending: "Проверьте почту и подтвердите подписку.", granted: "Вы подписаны.", none: "Вы не подписаны на необязательные письма.", withdrawn: "Вы отписались.", history: "История" },
  es: { title: "Preferencias de correo", sub: "Elige los correos opcionales. Los de cuenta, pagos y seguridad se envían siempre.", c: { product: "Novedades del producto", offers: "Ofertas", seasonal: "Felicitaciones", newsletter: "Boletín", education: "Consejos y guías" }, save: "Guardar", stop: "Darme de baja de todo", saved: "Guardado.", pending: "Revisa tu correo y confirma la suscripción.", granted: "Estás suscrito.", none: "No estás suscrito a correos opcionales.", withdrawn: "Te diste de baja.", history: "Historial" },
  de: { title: "E-Mail-Einstellungen", sub: "Wähle optionale E-Mails. Nachrichten zu Konto, Zahlung und Sicherheit werden immer gesendet.", c: { product: "Produktneuigkeiten", offers: "Angebote", seasonal: "Festtagsgrüße", newsletter: "Newsletter", education: "Tipps und Anleitungen" }, save: "Speichern", stop: "Alles abbestellen", saved: "Gespeichert.", pending: "Bitte bestätige das Abo in deinem Postfach.", granted: "Du bist angemeldet.", none: "Du hast keine optionalen E-Mails abonniert.", withdrawn: "Du hast dich abgemeldet.", history: "Verlauf" },
  zh: { title: "邮件偏好", sub: "选择您想接收的可选邮件。账户、支付和安全通知始终会发送。", c: { product: "产品公告", offers: "优惠", seasonal: "节日问候", newsletter: "新闻通讯", education: "使用技巧" }, save: "保存", stop: "全部退订", saved: "已保存。", pending: "请到邮箱确认订阅。", granted: "您已订阅。", none: "您未订阅可选邮件。", withdrawn: "您已退订。", history: "记录" },
} as const;
type Data = { preference: { status: "none" | "pending" | "granted" | "withdrawn"; categories: string[] }; categories: string[]; history: { action: string; createdAt: string }[] };

export default function EmailPreferences() {
  const { t, locale } = useApp();
  const copy = COPY[locale as keyof typeof COPY] ?? COPY.en;
  const [data, setData] = useState<Data | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const apply = (d: Data) => { setData(d); setChosen(d.preference.categories); };
  useEffect(() => { void api<Data>("GET", "/v1/console/email-preferences").then((r) => { if (r.ok && r.data) apply(r.data); else setErr(errorText(t, r)); }); }, [t]);
  async function save(categories: string[]) {
    setBusy(true); setErr(""); setDone(false);
    const r = await api<Data>("POST", "/v1/console/email-preferences", { body: { categories } });
    setBusy(false);
    if (r.ok && r.data) { apply(r.data); setDone(true); } else setErr(errorText(t, r));
  }
  if (!data) return err ? <Alert>{err}</Alert> : <Loading />;
  return (
    <>
      <div className="pagehead"><h1>{copy.title}</h1><p>{copy.sub}</p></div>
      {err && <Alert>{err}</Alert>}
      {done && <Alert kind="ok">{copy.saved}</Alert>}
      <Alert kind={data.preference.status === "granted" ? "ok" : "warn"}>{copy[data.preference.status]}</Alert>
      <div className="card">
        {/* Nothing is pre-ticked: ticking a box and saving is the consent. */}
        {data.categories.map((k) => (
          <label key={k} style={{ display: "flex", gap: ".6rem", alignItems: "center", margin: ".5rem 0" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={chosen.includes(k)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, k] : c.filter((x) => x !== k)))} />
            {copy.c[k as keyof typeof copy.c] ?? k}
          </label>
        ))}
        <button className="btn" disabled={busy} onClick={() => void save(chosen)}>{copy.save}</button>{" "}
        <button className="btn ghost" disabled={busy || data.preference.status === "withdrawn"} onClick={() => void save([])}>{copy.stop}</button>
      </div>
      {data.history.length > 0 && <div className="card"><h3>{copy.history}</h3><ul>{data.history.map((h, i) => <li key={i} dir="ltr">{h.action} · {new Date(h.createdAt).toLocaleString(locale)}</li>)}</ul></div>}
    </>
  );
}
