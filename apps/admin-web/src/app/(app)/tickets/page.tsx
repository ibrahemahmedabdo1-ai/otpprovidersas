"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { api, errorText, fmtDate } from "../../../lib/api";
import { useApp } from "../../../components/Providers";

type T = { id: string; subject: string; status: string; priority: string; organization: string; assignee: string | null; updatedAt: string };
type E = { id: string; from: string; subject: string; preview: string; ticketId: string | null; status: string; receivedAt: string };

export default function Tickets() {
  const { t } = useApp();
  const [rows, setRows] = useState<T[] | null>(null);
  const [emails, setEmails] = useState<E[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const [tickets, inbox] = await Promise.all([
      api<T[]>("GET", "/v1/admin/tickets"),
      api<E[]>("GET", "/v1/admin/tickets/email-inbox"),
    ]);
    if (tickets.ok && tickets.data) setRows(tickets.data); else { setRows([]); setErr(errorText(tickets)); }
    if (inbox.ok && inbox.data) setEmails(inbox.data); else { setEmails([]); setErr((v) => v || errorText(inbox)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(timer);
  }, [load]);
  return (
    <>
      <div className="pagehead"><h1>{t("tk.title")}</h1><p>{t("tk.sub")}</p><button className="btn ghost small" onClick={() => void load()}>{t("tk.refresh")}</button></div>
      {err && <Alert>{err}</Alert>}
      <section className="card">
        <h2>{t("tk.inbound")}</h2>
        {emails === null ? <Loading /> : emails.length === 0 ? <Empty title={t("tk.noEmails")} body={t("tk.emailHint")} /> : (
          <div className="tablewrap"><table>
            <thead><tr><th scope="col">{t("tk.from")}</th><th scope="col">{t("tk.subjectPreview")}</th><th scope="col">{t("tk.received")}</th><th scope="col">{t("tk.status")}</th><th scope="col">{t("tk.ticket")}</th></tr></thead>
            <tbody>{emails.map((e) => (
              <tr key={e.id}><td>{e.from}</td><td><strong>{e.subject}</strong><div className="muted">{e.preview}</div></td><td>{fmtDate(e.receivedAt)}</td><td><span className={`chip ${e.status === "matched" ? "ok" : "warn"}`}>{e.status === "matched" ? t("tk.matched") : e.status === "ignored" ? t("tk.ignored") : t("tk.needsMatch")}</span></td><td>{e.ticketId ? <Link href={`/tickets/${e.ticketId}`}>Open ticket</Link> : "Needs customer matching"}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <section className="card">
        <h2>{t("tk.customers")}</h2>
        {rows === null ? <Loading /> : rows.length === 0 ? <Empty title={t("tk.noTickets")} /> : (
          <div className="tablewrap"><table>
            <thead><tr><th scope="col">Subject</th><th scope="col">Organization</th><th scope="col">{t("tk.status")}</th><th scope="col">Priority</th><th scope="col">Assignee</th><th scope="col">Updated</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id}><td><Link href={`/tickets/${t.id}`}>{t.subject}</Link></td><td>{t.organization}</td><td><span className={`chip ${t.status === "resolved" || t.status === "closed" ? "ok" : t.status === "escalated" ? "bad" : "warn"}`}>{t.status.replaceAll("_", " ")}</span></td><td>{t.priority}</td><td>{t.assignee ?? "Unassigned"}</td><td>{fmtDate(t.updatedAt)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
