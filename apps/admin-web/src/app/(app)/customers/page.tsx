"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText, fmtDate } from "../../../lib/api";

type C = { userId: string; organizationId: string; email: string; name: string; organization: string; createdAt: string; emailVerified: boolean; accountStatus: string; reviewStatus: string; bucket: string };
type Review = { id: string; status: string; useCase: string | null; website: string | null; note: string | null; submittedAt: string; reviewedAt: string | null; reviewer: string | null };
type D = { userId: string; organizationId: string; email: string; name: string; organization: string; country: string; accountStatus: string; createdAt: string; emailVerified: boolean; availableMicroUsd: string; reviews: Review[] };
const FILTERS: [string, string][] = [["", "All"], ["pending", "Pending email"], ["review", "Awaiting review"], ["active", "Active"], ["rejected", "Rejected"], ["suspended", "Suspended"]];
const chip = (b: string) => (b === "active" ? "ok" : b === "rejected" || b === "suspended" ? "bad" : "warn");

export default function Customers() {
  const { user, t } = useApp();
  const canDecide = user?.role === "super_admin" || user?.role === "admin_staff";
  const [filter, setFilter] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<C[] | null>(null);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<D | null>(null);
  const [confirm, setConfirm] = useState<{ c: C; decision: "approved" | "rejected" } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (status: string, query: string) => {
    setRows(null); setErr("");
    const p = new URLSearchParams(); if (status) p.set("status", status); if (query) p.set("q", query);
    const r = await api<C[]>("GET", `/v1/admin/customers${p.size ? `?${p}` : ""}`);
    if (r.ok && r.data) setRows(r.data); else { setRows([]); setErr(errorText(r)); }
  }, []);
  useEffect(() => { void load(filter, q); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [filter, load]);

  async function open(c: C) {
    setErr("");
    const r = await api<D>("GET", `/v1/admin/customers/${c.userId}`);
    if (r.ok && r.data) setDetail(r.data); else setErr(errorText(r));
  }
  async function decide() {
    if (!confirm) return;
    setBusy(true); setErr(""); setNotice("");
    const r = await api<{ changed: boolean }>("POST", `/v1/admin/organizations/${confirm.c.organizationId}/verification`, { status: confirm.decision, note: reason });
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); return; }
    setNotice(r.data?.changed === false ? "No change: this customer already had that decision." : confirm.decision === "approved" ? "Customer approved for live sending." : "Customer rejected.");
    setConfirm(null); setReason(""); setDetail(null);
    await load(filter, q);
  }

  return (
    <>
      <div className="pagehead"><h1>{t("nav.customers")}</h1><p>Approval lets a verified customer use live sending. It never adds credit or confirms a payment, and customers who have not verified their email cannot be approved.</p></div>
      {err && <Alert>{err}</Alert>}
      {notice && <Alert kind="ok">{notice}</Alert>}
      <form className="toolbar" onSubmit={(e: FormEvent) => { e.preventDefault(); void load(filter, q.trim()); }} role="search">
        <input aria-label="Search by email, name or organization" placeholder="Search email, name or organization" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
        <button className="btn small" type="submit">Search</button>
      </form>
      <div role="tablist" aria-label="Customer status">{FILTERS.map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} className={`btn small${filter === k ? " primary" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}</div>
      {rows === null ? <Loading /> : rows.length === 0 ? <Empty title="No customers match" body="Change the filter or search." /> : (
        <div className="tablewrap"><table>
          <thead><tr><th scope="col">Email</th><th scope="col">Name</th><th scope="col">Organization</th><th scope="col">Registered</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.userId}><td>{c.email}</td><td>{c.name}</td><td>{c.organization}</td><td>{fmtDate(c.createdAt)}</td>
              <td>{c.emailVerified ? "verified" : "not verified"}</td>
              <td><span className={`chip ${chip(c.bucket)}`}>{c.bucket === "pending" ? "pending email" : c.bucket === "review" ? "awaiting review" : c.bucket}</span></td>
              <td><button className="btn small" onClick={() => void open(c)}>Details</button>{canDecide && c.accountStatus === "active" && <>{" "}
                {c.reviewStatus !== "approved" && <button className="btn small" onClick={() => { setConfirm({ c, decision: "approved" }); setReason(""); }}>Approve</button>}{" "}
                {c.reviewStatus !== "rejected" && <button className="btn small" onClick={() => { setConfirm({ c, decision: "rejected" }); setReason(""); }}>Reject</button>}</>}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {detail && (
        <section aria-label="Customer details" className="card">
          <h2>{detail.name || detail.email}</h2>
          <p>{detail.email} · {detail.organization}{detail.country ? ` (${detail.country})` : ""} · registered {fmtDate(detail.createdAt)} · email {detail.emailVerified ? "verified" : "not verified"} · account {detail.accountStatus}</p>
          <p className="muted">Wallet balance is shown on the Users page. Approval never changes it.</p>
          {detail.reviews.length === 0 ? <p className="muted">No review submitted yet.</p> : <ul>{detail.reviews.map((r) => <li key={r.id}><strong>{r.status}</strong> · submitted {fmtDate(r.submittedAt)}{r.reviewer ? ` · by ${r.reviewer} on ${r.reviewedAt ? fmtDate(r.reviewedAt) : ""}` : ""}{r.website ? ` · ${r.website}` : ""}{r.useCase ? ` — ${r.useCase}` : ""}{r.note ? ` (note: ${r.note})` : ""}</li>)}</ul>}
          <button className="btn small" onClick={() => setDetail(null)}>Close</button>
        </section>
      )}
      {confirm && (
        <div role="dialog" aria-modal="true" aria-label={confirm.decision === "approved" ? "Confirm approval" : "Confirm rejection"} className="card">
          <h2>{confirm.decision === "approved" ? "Approve this customer?" : "Reject this customer?"}</h2>
          <p>{confirm.c.email} · {confirm.c.organization}. {confirm.decision === "approved" ? "They will be able to create live keys and send, subject to wallet balance and checks." : "Live keys and live sending stay blocked. The account and its history are kept."}</p>
          <label>{confirm.decision === "rejected" ? "Reason (required, shown to the customer)" : "Note (optional)"}<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></label>
          <button className="btn small" disabled={busy || (confirm.decision === "rejected" && reason.trim().length < 3)} onClick={() => void decide()}>{confirm.decision === "approved" ? "Approve customer" : "Reject customer"}</button>{" "}
          <button className="btn small" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
        </div>
      )}
    </>
  );
}
