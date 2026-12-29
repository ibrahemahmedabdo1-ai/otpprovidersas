"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert, Loading } from "../../../../components/ui";
import { api, errorText, fmtDate } from "../../../../lib/api";
import { useApp } from "../../../../components/Providers";

type TicketMessage = { id: string; kind: "public" | "internal"; author: string; body: string; emailDeliveryStatus?: string | null; createdAt: string };
type Ticket = { id: string; subject: string; status: string; priority: string; requester: string; assignee: string | null; createdAt: string; updatedAt: string };
type Detail = { ticket: Ticket; messages: TicketMessage[] };
const ASSISTANT = "ai-assistant@invalid.local";
const STATUSES = ["open", "pending_customer", "escalated", "resolved", "closed"];

export default function AdminTicketPage() {
  const { t } = useApp();
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const r = await api<Detail>("GET", `/v1/support/tickets/${id}`);
    if (r.ok && r.data) { setDetail(r.data); setErr(""); }
    else setErr(errorText(r));
  }, [id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function post(action: string, payload: unknown = {}) {
    setBusy(true); setErr("");
    const r = await api("POST", `/v1/support/tickets/${id}/${action}`, payload);
    setBusy(false);
    if (r.ok) await load(); else setErr(errorText(r));
  }

  async function send() {
    const message = body.trim();
    if (!message) return;
    setBusy(true); setErr("");
    const action = internal ? "notes" : "reply";
    const r = await api("POST", `/v1/support/tickets/${id}/${action}`, { body: message });
    setBusy(false);
    if (r.ok) { setBody(""); setInternal(false); await load(); }
    else setErr(errorText(r));
  }

  return (
    <>
      <p><Link href="/tickets">← {t("tk.all")}</Link></p>
      {err && <Alert>{err}</Alert>}
      {!detail ? (err ? null : <Loading />) : (
        <>
          <div className="pagehead">
            <h1>{detail.ticket.subject}</h1>
            <p>{detail.ticket.requester} · {detail.ticket.status.replaceAll("_", " ")} · {detail.ticket.priority} · {detail.ticket.assignee ?? "Unassigned"}</p>
          </div>
          <div className="row" style={{ gap: ".5rem", flexWrap: "wrap", marginBottom: "1rem" }}>
            <button className="btn ghost small" disabled={busy} onClick={() => void post("assign")}>{t("tk.assign")}</button>
            {STATUSES.map((status) => (
              <button key={status} className="btn ghost small" disabled={busy || detail.ticket.status === status} onClick={() => void post("status", { status })}>
                Mark {status.replaceAll("_", " ")}
              </button>
            ))}
            <button className="btn ghost small" disabled={busy} onClick={() => void load()}>{t("tk.refresh")}</button>
          </div>
          <section aria-label="Ticket conversation">
            {detail.messages.map((m) => (
              <article key={m.id} className="card" style={m.kind === "internal" ? { borderStyle: "dashed" } : undefined}>
                <div className="row" style={{ justifyContent: "space-between", gap: "1rem" }}>
                  <strong>{m.author === ASSISTANT ? t("tk.fromAssistant") : m.author}</strong>
                  <span className="muted">{m.kind === "internal" ? t("tk.internal") : t(m.author === detail.ticket.requester ? "tk.fromCustomer" : m.author === ASSISTANT ? "tk.fromAssistant" : "tk.fromStaff")} · {fmtDate(m.createdAt)} {m.emailDeliveryStatus && <span className="chip">{m.emailDeliveryStatus}</span>}</span>
                </div>
                <p style={{ whiteSpace: "pre-wrap" }}>{m.body}</p>
              </article>
            ))}
            {detail.messages.length === 0 && <div className="card muted">{t("tk.noMessages")}</div>}
          </section>
          <section className="card">
            <div className="field">
              <label htmlFor="admin-ticket-reply">{internal ? "Internal note (customer cannot see this)" : "Reply to customer"}</label>
              <textarea id="admin-ticket-reply" rows={5} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
            </div>
            <label className="row" style={{ margin: ".5rem 0" }}>
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
              Internal note only
            </label>
            <p className="hint">{t("tk.security")}</p>
            <button className="btn" disabled={busy || !body.trim()} onClick={() => void send()}>{internal ? "Add internal note" : "Send reply"}</button>
          </section>
        </>
      )}
    </>
  );
}
