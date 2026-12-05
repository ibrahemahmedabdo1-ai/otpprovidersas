"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { api, errorText, fmtDate } from "../../../lib/api";

type T = { id: string; subject: string; status: string; priority: string; organization: string; assignee: string | null; updatedAt: string };
type E = { id: string; from: string; subject: string; preview: string; ticketId: string | null; status: string; receivedAt: string };

export default function Tickets() {
  const [rows, setRows] = useState<T[] | null>(null);
  const [emails, setEmails] = useState<E[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void Promise.all([
      api<T[]>("GET", "/v1/admin/tickets"),
      api<E[]>("GET", "/v1/admin/tickets/email-inbox"),
    ]).then(([tickets, inbox]) => {
      if (tickets.ok && tickets.data) setRows(tickets.data); else { setRows([]); setErr(errorText(tickets)); }
      if (inbox.ok && inbox.data) setEmails(inbox.data); else { setEmails([]); setErr((v) => v || errorText(inbox)); }
    });
  }, []);
  return (
    <>
      <div className="pagehead"><h1>Support tickets</h1><p>Customer website tickets and inbound support emails appear here. Admin and Support can reply to matched customer tickets; internal notes remain staff-only.</p></div>
      {err && <Alert>{err}</Alert>}
      <section className="card">
        <h2>Inbound support email</h2>
        {emails === null ? <Loading /> : emails.length === 0 ? <Empty title="No inbound emails yet" body="Emails sent to support@otpprovider.com will appear here after the Resend email.received webhook is enabled." /> : (
          <div className="tablewrap"><table>
            <thead><tr><th scope="col">From</th><th scope="col">Subject / message</th><th scope="col">Received</th><th scope="col">Status</th><th scope="col">Ticket</th></tr></thead>
            <tbody>{emails.map((e) => (
              <tr key={e.id}><td>{e.from}</td><td><strong>{e.subject}</strong><div className="muted">{e.preview}</div></td><td>{fmtDate(e.receivedAt)}</td><td><span className={`chip ${e.status === "matched" ? "ok" : "warn"}`}>{e.status}</span></td><td>{e.ticketId ? <Link href={`/tickets/${e.ticketId}`}>Open ticket</Link> : "Needs customer matching"}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <section className="card">
        <h2>Customer tickets</h2>
        {rows === null ? <Loading /> : rows.length === 0 ? <Empty title="No tickets yet" /> : (
          <div className="tablewrap"><table>
            <thead><tr><th scope="col">Subject</th><th scope="col">Organization</th><th scope="col">Status</th><th scope="col">Priority</th><th scope="col">Assignee</th><th scope="col">Updated</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id}><td><Link href={`/tickets/${t.id}`}>{t.subject}</Link></td><td>{t.organization}</td><td><span className={`chip ${t.status === "resolved" || t.status === "closed" ? "ok" : t.status === "escalated" ? "bad" : "warn"}`}>{t.status.replaceAll("_", " ")}</span></td><td>{t.priority}</td><td>{t.assignee ?? "Unassigned"}</td><td>{fmtDate(t.updatedAt)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
