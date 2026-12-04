"use client";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../../components/Providers";
import { Alert, Loading } from "../../../components/ui";
import { api, errorText, fmtDate } from "../../../lib/api";

type Item = { key: string; label: string; state: "healthy" | "warning" | "critical" | "unknown"; detail: string; lastCheckedAt: string | null; impact: string; action: string };
type Snapshot = { checkedAt: string; overall: string; counts: { healthy: number; warning: number; critical: number; unknown: number }; items: Item[] };

export default function SystemMapPage() {
  const { locale } = useApp();
  const ar = locale === "ar";
  const [data, setData] = useState<Snapshot | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    const r = await api<Snapshot>("GET", "/v1/dashboard/system");
    setLoading(false);
    if (r.ok && r.data) { setData(r.data); setErr(""); }
    else setErr(errorText(r));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const label = (s: string) => ar ? ({ healthy: "سليم", warning: "تحذير", critical: "حرج", unknown: "غير معروف" }[s] ?? s) : ({ healthy: "Healthy", warning: "Warning", critical: "Critical", unknown: "Unknown" }[s] ?? s);
  return <>
    <div className="pagehead">
      <h1>{ar ? "خريطة النظام والصحة" : "System map & health"}</h1>
      <p>{ar ? "فحوصات تشغيلية من قاعدة البيانات والمزوّدين وقوائم المعالجة. التحذير يعني أن الجاهزية لم تثبت بعد." : "Operational checks from the database, providers and processing queues. A warning means production readiness is not yet proven."}</p>
      <button className="btn ghost small" disabled={loading} onClick={() => void load()}>{loading ? (ar ? "جارٍ الفحص…" : "Checking…") : (ar ? "تحديث الفحوصات" : "Refresh checks")}</button>
    </div>
    {err && <Alert>{err}</Alert>}
    {!data ? <Loading /> : <>
      <div className="grid">
        <div className="stat big"><div className="stat-label">{ar ? "الحالة العامة" : "Overall status"}</div><div className="stat-value">{label(data.overall)}</div><div className="stat-hint">{ar ? "آخر فحص: " : "Checked: "}{fmtDate(data.checkedAt, locale)}</div></div>
        <div className="stat"><div className="stat-label">{ar ? "سليم" : "Healthy"}</div><div className="stat-value">{data.counts.healthy}</div></div>
        <div className="stat"><div className="stat-label">{ar ? "تحذيرات" : "Warnings"}</div><div className="stat-value">{data.counts.warning}</div></div>
        <div className="stat"><div className="stat-label">{ar ? "حرج" : "Critical"}</div><div className="stat-value">{data.counts.critical}</div></div>
        <div className="stat"><div className="stat-label">{ar ? "غير معروف" : "Unknown"}</div><div className="stat-value">{data.counts.unknown}</div></div>
      </div>
      <div className="grid">
        {data.items.map(x => <article className="card" key={x.key}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{x.label}</strong>
            <span className={`chip ${x.state === "healthy" ? "ok" : x.state === "critical" ? "bad" : "warn"}`}>{label(x.state)}</span>
          </div>
          <p>{x.detail}</p>
          <p className="muted"><strong>{ar ? "التأثير: " : "Impact: "}</strong>{x.impact}</p>
          <p><strong>{ar ? "الإجراء: " : "Action: "}</strong>{x.action}</p>
          <p className="muted">{ar ? "آخر فحص: " : "Last check: "}{fmtDate(x.lastCheckedAt, locale)}</p>
        </article>)}
      </div>
      <p className="hint">{ar ? "هذه الفحوصات لا تستبدل اختبار إرسال حقيقي، ولا تسمح بتفعيل واتساب تلقائيًا. يجب إثبات التسليم والفوترة بشكل مستقل." : "These checks do not replace a real delivery test and never automatically enable WhatsApp. Delivery receipts and billing must be proven separately."}</p>
    </>}
  </>;
}
