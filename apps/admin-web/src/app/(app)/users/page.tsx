"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText, fmtDate, ROLE_LABEL } from "../../../lib/api";

type U = { id: string; email: string; name: string; role: string; status: string; organization: string | null; availableUsd: string; createdAt: string };

export default function Users() {
  const { user: me, t } = useApp();
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("customer");
  const [editUser, setEditUser] = useState<U | null>(null);
  const [editName, setEditName] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [rows, setRows] = useState<U[] | null>(null);
  const [err, setErr] = useState("");
  const [creditUser, setCreditUser] = useState<U | null>(null);
  const [creditAmount, setCreditAmount] = useState("5.00");
  const [creditBucket, setCreditBucket] = useState<"paid" | "promo">("promo");
  const [creditReason, setCreditReason] = useState("");
  const [creditConfirmed, setCreditConfirmed] = useState(false);
  const [creditBusy, setCreditBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const load = useCallback(async (query: string, status = statusFilter, role = roleFilter) => {
    setRows(null); setErr("");
    const p = new URLSearchParams();
    if (query) p.set("q", query);
    if (status) p.set("status", status);
    if (role) p.set("role", role);
    const suffix = p.toString();
    const r = await api<U[]>("GET", "/v1/admin/users" + (suffix ? "?" + suffix : ""));
    if (r.ok && r.data) setRows(r.data); else { setRows([]); setErr(errorText(r)); }
  }, [statusFilter, roleFilter]);
  useEffect(() => { void load(q.trim(), statusFilter, roleFilter); }, [load, q, statusFilter, roleFilter]);
  async function sendReset(u: U) {
    if (!window.confirm("Email a one-time password reset link (valid 1 hour) to " + u.email + "?")) return;
    setErr(""); setNotice("");
    const r = await api("POST", `/v1/auth/customers/${u.id}/password-reset`, {});
    if (r.ok) setNotice("Reset link sent to " + u.email + "."); else setErr(errorText(r));
  }
  async function toggle(u: U) {
    setErr("");
    const r = await api("POST", `/v1/admin/users/${u.id}/status`, { status: u.status === "active" ? "suspended" : "active" });
    if (!r.ok) setErr(errorText(r));
    await load(q.trim(), statusFilter, roleFilter);
  }
  async function submitCredit(e: FormEvent) {
    e.preventDefault();
    if (!creditUser || !creditConfirmed) return;
    setCreditBusy(true); setErr(""); setNotice("");
    const r = await api<{ credited: boolean; amountUsd: string; bucket: string }>("POST", "/v1/admin/users/" + creditUser.id + "/credit", { amountUsd: creditAmount.trim(), bucket: creditBucket, reason: creditReason.trim() });
    setCreditBusy(false);
    if (r.ok && r.data) {
      setNotice("Added $" + r.data.amountUsd + " " + (r.data.bucket === "promo" ? "bonus" : "paid") + " credit to " + creditUser.email + ".");
      setCreditUser(null); setCreditReason(""); setCreditConfirmed(false); await load(q.trim());
    } else setErr(errorText(r));
  }
  async function saveEdit(e: FormEvent) {
    e.preventDefault(); if (!editUser) return;
    setEditBusy(true); setErr(""); setNotice("");
    const r = await api("PATCH", "/v1/admin/users/" + editUser.id, { name: editName.trim() });
    setEditBusy(false);
    if (r.ok) { setNotice("Customer name updated."); setEditUser(null); await load(q.trim(), statusFilter, roleFilter); }
    else setErr(errorText(r));
  }
  async function deleteCustomer(u: U) {
    if (!window.confirm("Delete customer " + u.email + "? Login will be disabled and the account anonymized. Accounts with financial history cannot be deleted.")) return;
    setErr(""); setNotice("");
    const r = await api("DELETE", "/v1/admin/users/" + u.id);
    if (r.ok) { setNotice("Customer account closed and anonymized; financial records were preserved."); await load(q.trim(), statusFilter, roleFilter); }
    else setErr(errorText(r));
  }
  function search(e: FormEvent) { e.preventDefault(); void load(q.trim(), statusFilter, roleFilter); }
  return (
    <>
      <div className="pagehead"><h1>{t("nav.users")}</h1><p>Password hashes, secrets and MFA data are never shown. A Super Admin can manage accounts and grant paid or bonus wallet credit. Every grant is recorded in the immutable ledger.</p></div>
      <form className="row" onSubmit={search} role="search">
        <input aria-label="Search by email or name" placeholder="Email or name" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All statuses</option><option value="active">Active</option><option value="pending">Pending</option><option value="suspended">Suspended</option><option value="closed">Closed / deleted</option>
        </select>
        <select aria-label="Filter by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="customer">Customers</option><option value="">All roles</option><option value="admin_staff">Admin staff</option><option value="support_staff">Support staff</option><option value="super_admin">Super Admin</option>
        </select>
        <button className="btn" type="submit">Search</button>
      </form>
      {err && <Alert>{err}</Alert>}{notice && <Alert kind="ok">{notice}</Alert>}
      {rows === null ? <Loading /> : rows.length === 0 ? <Empty title="No users found" /> : (
        <div className="tablewrap"><table>
          <thead><tr><th scope="col">Email</th><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Organization</th><th scope="col">Available balance</th><th scope="col">Created</th><th scope="col">Action</th></tr></thead>
          <tbody>{rows.map((u) => (
            <tr key={u.id}><td>{u.email}</td><td>{u.name}</td><td>{ROLE_LABEL[u.role] ?? u.role}</td><td><span className={`chip ${u.status === "active" ? "ok" : u.status === "suspended" ? "bad" : "warn"}`}>{u.status}</span></td><td>{u.organization ?? ""}</td><td dir="ltr">${u.availableUsd}</td><td>{fmtDate(u.createdAt)}</td><td>{u.role === "customer" && u.status === "active" ? <button className="btn small" onClick={() => void sendReset(u)}>Send reset link</button> : null} {me?.role === "super_admin" && u.role === "customer" && u.status === "active" ? <><button className="btn small" onClick={() => { setCreditUser(u); setCreditAmount("5.00"); setCreditBucket("promo"); setCreditReason(""); setCreditConfirmed(false); }}>Add credit</button>{" "}<button className="btn small ghost" onClick={() => { setCreditUser(u); setCreditAmount("5.00"); setCreditBucket("promo"); setCreditReason("Welcome bonus"); setCreditConfirmed(false); }}>Welcome bonus</button></> : null} {me?.role === "super_admin" && u.role === "customer" && u.status !== "closed" ? <>
              <button className="btn small" onClick={() => { setEditUser(u); setEditName(u.name || ""); }}>Edit</button>{" "}
              <button className="btn small" onClick={() => void toggle(u)}>{u.status === "active" ? "Suspend" : "Activate"}</button>{" "}
              <button className="btn small ghost" onClick={() => void deleteCustomer(u)}>Delete</button>
            </> : null}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {editUser && (
        <div className="card" role="dialog" aria-modal="true" aria-label="Edit customer">
          <h2>Edit customer</h2><p>{editUser.email}</p>
          <form onSubmit={(e) => void saveEdit(e)}>
            <label htmlFor="edit-customer-name">Customer name</label><input id="edit-customer-name" value={editName} onChange={(e) => setEditName(e.target.value)} minLength={2} maxLength={100} required />
            <div className="row"><button className="btn" type="submit" disabled={editBusy || editName.trim().length < 2}>{editBusy ? "Saving…" : "Save changes"}</button><button className="btn ghost" type="button" disabled={editBusy} onClick={() => setEditUser(null)}>Cancel</button></div>
          </form>
        </div>
      )}
      {creditUser && (
        <div className="card" role="dialog" aria-modal="true" aria-label="Add customer wallet credit">
          <h2>{creditReason.startsWith("Welcome bonus") ? "Grant welcome bonus" : "Add wallet credit"}</h2>
          <p><strong>{creditUser.name || creditUser.email}</strong> · {creditUser.email}</p>
          <p className="hint">Current available balance: ${creditUser.availableUsd} USD. Welcome bonuses are promotional credits and do not represent cash received.</p>
          <form onSubmit={(e) => void submitCredit(e)}>
            <div className="field"><label htmlFor="credit-amount">Amount (USD)</label><input id="credit-amount" inputMode="decimal" value={creditAmount} maxLength={9} onChange={(e) => setCreditAmount(e.target.value)} required /></div>
            <div className="field"><label htmlFor="credit-bucket">Credit type</label><select id="credit-bucket" value={creditBucket} onChange={(e) => setCreditBucket(e.target.value as "paid" | "promo")}><option value="promo">Bonus credit (promotional / free)</option><option value="paid">Paid credit (funds received)</option></select></div>
            <div className="field"><label htmlFor="credit-reason">Reason (required, 5–500 characters)</label><textarea id="credit-reason" rows={3} maxLength={500} value={creditReason} onChange={(e) => setCreditReason(e.target.value)} required /></div>
            <label className="row" style={{ margin: ".5rem 0" }}><input type="checkbox" checked={creditConfirmed} onChange={(e) => setCreditConfirmed(e.target.checked)} /> I confirm this wallet credit and understand it will be recorded in the ledger.</label>
            <div className="row"><button className="btn" type="submit" disabled={creditBusy || !creditConfirmed || creditReason.trim().length < 5 || !/^\d{1,6}(\.\d{1,2})?$/.test(creditAmount.trim()) || Number(creditAmount) <= 0 || Number(creditAmount) > 10000}>{creditBusy ? "Adding credit…" : creditReason.startsWith("Welcome bonus") ? "Confirm welcome bonus" : "Confirm and add credit"}</button><button className="btn ghost" type="button" disabled={creditBusy} onClick={() => setCreditUser(null)}>Cancel</button></div>
          </form>
        </div>
      )}
    </>
  );
}
