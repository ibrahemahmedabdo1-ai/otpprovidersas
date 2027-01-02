"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";

// Reached from an email link without signing in, so both languages are shown rather than guessing one.
export default function Unsubscribe() {
  const [token, setToken] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<{ status: string; email?: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("t") ?? "";
    setToken(t); setConfirming(q.get("confirm") === "1");
    void api<{ status: string; email: string }>("GET", `/v1/public/email/state/${encodeURIComponent(t)}`).then((r) => { if (r.ok && r.data) setState(r.data); else setFailed(true); });
  }, []);
  // A button, not an automatic action: mail scanners open links and must not change anyone's choice.
  async function go(action: "unsubscribe" | "confirm") {
    setBusy(true);
    const r = await api<{ status: string }>("POST", `/v1/public/email/${action}/${encodeURIComponent(token!)}`, { body: {} });
    setBusy(false);
    if (r.ok && r.data) setState((s) => ({ ...s, status: r.data!.status })); else setFailed(true);
  }
  return (
    <main style={{ maxWidth: 480, margin: "3rem auto", padding: "0 16px", textAlign: "center" }}>
      <div className="card">
        {failed && <p><span dir="rtl">الرابط غير صالح.</span><br />This link is not valid.</p>}
        {!failed && !state && <p>…</p>}
        {!failed && state && (
          <>
            {state.email && <p dir="ltr">{state.email}</p>}
            {state.status === "withdrawn" && <p><span dir="rtl">تم إلغاء اشتراكك من الرسائل التسويقية. رسائل الحساب ورموز التحقق مستمرة.</span><br />You are unsubscribed from marketing emails. Account messages and verification codes continue.</p>}
            {confirming && state.status === "pending" && <button className="btn" disabled={busy} onClick={() => void go("confirm")}>تأكيد الاشتراك · Confirm subscription</button>}
            {confirming && state.status === "granted" && <p><span dir="rtl">تم تأكيد اشتراكك.</span><br />Your subscription is confirmed.</p>}
            {!confirming && state.status !== "withdrawn" && <button className="btn" disabled={busy} onClick={() => void go("unsubscribe")}>إلغاء الاشتراك · Unsubscribe</button>}
          </>
        )}
      </div>
    </main>
  );
}
