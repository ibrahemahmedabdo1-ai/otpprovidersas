"use client";
import { useCallback, useEffect, useState } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText, fmtDate } from "../../../lib/api";

type Row = { organizationId: string; organization: string; companyName: string; logoUrl: string | null; supportEmail: string | null; websiteUrl: string | null; verificationStatus: string; approved: { companyName: string } | null; reviewReasons: string[]; reviewNote: string | null; updatedAt: string };
type Change = { action: string; actor: string; createdAt: string; metadata: { after?: { companyName?: string }; values?: { companyName?: string }; note?: string; status?: string } };

const COPY = {
  en: { title: "Customer branding", sub: "Company names that appear in customers' OTP messages. Review names that look like another brand.", all: "All", pending_review: "Needs review", approved: "Approved", suspended: "Suspended", empty: "Nothing here.", inUse: "In messages now", none: "Default name", why: "Flagged", approve: "Approve", suspend: "Suspend", restore: "Restore", history: "History", note: "Note for the customer (optional)" },
  ar: { title: "هوية العملاء", sub: "أسماء الشركات التي تظهر في رسائل التحقق. راجع أي اسم يشبه علامة تجارية أخرى.", all: "الكل", pending_review: "يحتاج مراجعة", approved: "معتمد", suspended: "موقوف", empty: "لا يوجد شيء.", inUse: "المستخدم في الرسائل الآن", none: "الاسم الافتراضي", why: "سبب التعليق", approve: "اعتماد", suspend: "إيقاف", restore: "استرجاع", history: "السجل", note: "ملاحظة للعميل (اختياري)" },
};

export default function Branding() {
  const { locale } = useApp();
  const c = locale === "ar" ? COPY.ar : COPY.en;
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<Record<string, Change[]>>({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const r = await api<Row[]>("GET", `/v1/admin/branding${status ? `?status=${status}` : ""}`);
    if (r.ok && Array.isArray(r.data)) { setRows(r.data); setErr(""); } else { setRows([]); setErr(errorText(r)); }
  }, [status]);
  useEffect(() => { void load(); }, [load]);

  async function showHistory(id: string) {
    const r = await api<Change[]>("GET", `/v1/admin/branding/${id}/history`);
    if (r.ok && r.data) setHistory((h) => ({ ...h, [id]: r.data! })); else setErr(errorText(r));
  }
  async function review(id: string, decision: "approve" | "suspend" | "restore") {
    setBusy(id); setErr("");
    const r = await api("POST", `/v1/admin/branding/${id}/review`, { decision, note: notes[id] ?? "" });
    setBusy("");
    if (!r.ok) setErr(errorText(r));
    await load();
    if (history[id]) await showHistory(id);
  }
  const label = (s: string) => (c as Record<string, string>)[s] ?? s;

  return (
    <>
      <div className="pagehead"><h1>{c.title}</h1><p>{c.sub}</p></div>
      {err && <Alert>{err}</Alert>}
      <div className="row" style={{ gap: ".5rem", marginBottom: "1rem" }}>
        {["", "pending_review", "approved", "suspended"].map((s) => <button key={s} className={status === s ? "btn" : "btn ghost"} onClick={() => setStatus(s)}>{s ? label(s) : c.all}</button>)}
      </div>
      {rows === null ? <Loading /> : rows.length === 0 ? <Empty title={c.empty} /> : <div className="grid">{rows.map((x) => (
        <section className="card" key={x.organizationId}>
          <div className="row" style={{ justifyContent: "space-between", gap: "1rem" }}>
            <strong>{x.companyName}</strong>
            <span className={`chip ${x.verificationStatus === "approved" ? "ok" : x.verificationStatus === "suspended" ? "bad" : "warn"}`}>{label(x.verificationStatus)}</span>
          </div>
          <p className="muted">{x.organization} · {fmtDate(x.updatedAt)}</p>
          <p>{c.inUse}: <strong>{x.verificationStatus !== "suspended" && x.approved ? x.approved.companyName : c.none}</strong></p>
          {x.reviewReasons.length > 0 && <p>{c.why}: <span dir="ltr">{x.reviewReasons.join(", ")}</span></p>}
          <p className="muted" dir="ltr">{[x.supportEmail, x.websiteUrl, x.logoUrl].filter(Boolean).join(" · ")}</p>
          <div className="field"><label htmlFor={`n-${x.organizationId}`}>{c.note}</label>
            <input id={`n-${x.organizationId}`} maxLength={500} value={notes[x.organizationId] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [x.organizationId]: e.target.value }))} /></div>
          <div className="row" style={{ gap: ".5rem", flexWrap: "wrap" }}>
            {x.verificationStatus === "pending_review" && <button className="btn" disabled={!!busy} onClick={() => void review(x.organizationId, "approve")}>{c.approve}</button>}
            {x.verificationStatus !== "suspended" && <button className="btn ghost" disabled={!!busy} onClick={() => void review(x.organizationId, "suspend")}>{c.suspend}</button>}
            {x.verificationStatus === "suspended" && x.approved && <button className="btn" disabled={!!busy} onClick={() => void review(x.organizationId, "restore")}>{c.restore}</button>}
            <button className="btn ghost" onClick={() => void showHistory(x.organizationId)}>{c.history}</button>
          </div>
          {history[x.organizationId] && <ul>{history[x.organizationId]!.map((h, i) => (
            <li key={i}><span dir="ltr">{h.action.replace("branding.", "")}</span> — {h.metadata.after?.companyName ?? h.metadata.values?.companyName}{h.metadata.note ? ` (${h.metadata.note})` : ""} · <span className="muted">{h.actor} · {fmtDate(h.createdAt)}</span></li>
          ))}</ul>}
        </section>
      ))}</div>}
    </>
  );
}
