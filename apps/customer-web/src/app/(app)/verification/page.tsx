"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useApp } from "../../../components/Providers";
import { Alert, Loading } from "../../../components/ui";
import { api, errorText } from "../../../lib/api";
import { fmtDate } from "../../../lib/format";

type Verification = { status: string; useCase: string | null; website: string | null; note: string | null; createdAt: string | null; reviewedAt: string | null };

export default function VerificationPage() {
  const { t, locale } = useApp();
  const ar = locale === "ar";
  const [data, setData] = useState<Verification | null>(null);
  const [useCase, setUseCase] = useState("");
  const [website, setWebsite] = useState("");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Verification>("GET", "/v1/console/verification");
    if (r.ok && r.data) {
      setData(r.data);
      setUseCase(r.data.useCase ?? "");
      setWebsite(r.data.website ?? "");
      setErr("");
    } else setErr(errorText(t, r));
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setOk("");
    setBusy(true);
    const r = await api("POST", "/v1/console/verification", { body: { useCase, website: website.trim() || undefined } });
    setBusy(false);
    if (r.ok) {
      setOk(ar ? "تم إرسال بيانات النشاط إلى الإدارة للمراجعة." : "Your organization details were submitted to Admin for review.");
      await load();
    } else setErr(errorText(t, r));
  }

  const statusText = (s: string) => {
    const labels: Record<string, string> = ar
      ? { not_submitted: "لم يتم التقديم", pending: "قيد المراجعة", needs_info: "مطلوب معلومات إضافية", approved: "تم الاعتماد", rejected: "مرفوض" }
      : { not_submitted: "Not submitted", pending: "Pending review", needs_info: "More information needed", approved: "Approved", rejected: "Rejected" };
    return labels[s] ?? s.replaceAll("_", " ");
  };

  return <>
    <div className="pagehead">
      <h1>{ar ? "التحقق من حساب المؤسسة" : "Organization verification"}</h1>
      <p>{ar ? "يلزم اعتماد الإدارة للمؤسسة قبل تفعيل إرسال OTP المباشر." : "Administrator approval is required before live OTP sending can be enabled."}</p>
    </div>
    {err && <Alert>{err}</Alert>}
    {ok && <Alert kind="ok">{ok}</Alert>}
    {!data ? <Loading /> : <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong>{ar ? "حالة المراجعة" : "Review status"}</strong>
        <span className={`chip ${data.status === "approved" ? "ok" : data.status === "rejected" ? "bad" : "warn"}`}>{statusText(data.status)}</span>
      </div>
      {data.note && <Alert kind={data.status === "rejected" ? "error" : "warn"}>{data.note}</Alert>}
      {data.reviewedAt && <p className="muted">{ar ? "تاريخ المراجعة: " : "Reviewed: "}{fmtDate(data.reviewedAt, locale)}</p>}
      {data.status === "approved" ? (
        <Alert kind="ok">{ar ? "تم اعتماد مؤسستك. يظل الإرسال مشروطًا برصيد كافٍ ومفتاح API ومزود إرسال جاهز." : "Your organization is approved. Sending still requires sufficient wallet balance, an API key, and a healthy provider."}</Alert>
      ) : (
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="useCase">{ar ? "نشاط المؤسسة والغرض من استخدام OTP (20 إلى 1000 حرف)" : "Business and intended OTP use (20–1000 characters)"}</label>
            <textarea id="useCase" rows={5} maxLength={1000} minLength={20} required value={useCase} onChange={e => setUseCase(e.target.value)} placeholder={ar ? "اشرح نشاطك وما الذي سيتحقق منه عملاؤك باستخدام OTP." : "Describe your business and what customers will verify using OTP."} />
          </div>
          <div className="field">
            <label htmlFor="website">{ar ? "موقع المؤسسة (اختياري، HTTPS)" : "Business website (optional, HTTPS)"}</label>
            <input id="website" type="url" value={website} onChange={e => setWebsite(e.target.value)} placeholder="https://example.com" />
          </div>
          <button className="btn" disabled={busy || useCase.trim().length < 20}>
            {busy ? (ar ? "جارٍ الإرسال…" : "Submitting…") : data.status === "pending" || data.status === "needs_info" ? (ar ? "تحديث وإعادة الإرسال" : "Update and resubmit") : (ar ? "إرسال للمراجعة" : "Submit for administrator review")}
          </button>
        </form>
      )}
    </div>}
  </>;
}
