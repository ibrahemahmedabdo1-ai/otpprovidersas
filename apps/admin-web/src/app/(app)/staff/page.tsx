"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Field } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText } from "../../../lib/api";

type WorkforceStaff = { id: string; name: string; role: string; department: string; status: string; autonomy_level: string; project_name: string | null; company_name: string; updated_at: string };

export default function Staff() {
  const { user, t } = useApp();
  const isSuper = user?.role === "super_admin";
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("support_staff");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ k: "ok" | "error"; t: string } | null>(null);
  const [workforce, setWorkforce] = useState<{ configured: boolean; employees: WorkforceStaff[] } | null>(null);
  const [workforceError, setWorkforceError] = useState("");
  useEffect(() => { if (!isSuper) return; let live = true; void api<{ configured: boolean; employees: WorkforceStaff[] }>("GET", "/v1/admin/staff/workforce").then((r) => { if (!live) return; if (r.ok && r.data) setWorkforce(r.data); else setWorkforceError(errorText(r)); }).catch(() => { if (live) setWorkforceError("Could not load the Code Empire AI staff directory."); }); return () => { live = false; }; }, [isSuper]);
  async function create(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    const r = await api("POST", "/v1/admin/staff", { email: email.trim(), name: name.trim(), role, password });
    if (r.ok) { setMsg({ k: "ok", t: `Account created for ${email.trim()}. Share the password privately. They must set up MFA at first sign-in.` }); setEmail(""); setName(""); setPassword(""); }
    else setMsg({ k: "error", t: errorText(r) });
  }
  if (!isSuper) return <Alert kind="warn">Only a Super Admin can create staff accounts.</Alert>;
  return (
    <>
      <div className="pagehead"><h1>{t("nav.staff")}</h1><p>Create an Admin or Support account. The new person must enrol MFA at first sign-in. Suspend them later from Users.</p></div>
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      <section className="card" style={{ marginBottom: "1rem" }}>
        <h2>Code Empire — AI Workforce</h2>
        <p>Virtual AI employees assigned to OTPProvider, Near Me, Loma Travel and shared services. This directory is read-only; these are not human login accounts.</p>
        {workforceError && <Alert>{workforceError}</Alert>}
        {workforce === null ? <p>Loading AI employee directory…</p> : !workforce.configured ? <Alert kind="warn">The workforce directory connection is not configured.</Alert> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Project</th><th>Status</th></tr></thead>
            <tbody>{workforce.employees.map((employee) => (
              <tr key={employee.id}><td>{employee.name}</td><td>{employee.role}</td><td>{employee.department}</td><td>{employee.project_name ?? "Shared"}</td><td><span className={`chip ${employee.status === "active" ? "ok" : "warn"}`}>{employee.status === "active" ? "Active" : "Configured"}</span></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <form className="card" onSubmit={create}>
        <Field label="Email">{(p) => <input {...p} type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />}</Field>
        <Field label="Display name">{(p) => <input {...p} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Role">{(p) => <select {...p} value={role} onChange={(e) => setRole(e.target.value)}><option value="support_staff">Support</option><option value="admin_staff">Admin</option></select>}</Field>
        <Field label="Initial password" hint="At least 12 characters. Not stored in plain text.">{(p) => <input {...p} type="password" required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}</Field>
        <button className="btn" type="submit">Create account</button>
      </form>
    </>
  );
}
