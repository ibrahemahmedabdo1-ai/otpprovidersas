"use client";
import { useCallback, useEffect, useState } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText } from "../../../lib/api";

type P = { id: string; key: string; channel: string; kind: string; enabled: boolean; maintenance: boolean; priority: number; weight: number; credentialsConfigured: boolean | null; health: string; successRate: number | null; checkedAt: string | null };

export default function Providers() {
  const { user, t } = useApp();
  const isSuper = user?.role === "super_admin";
  const [rows, setRows] = useState<P[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const r = await api<P[]>("GET", "/v1/admin/providers");
    if (r.ok && r.data) setRows(r.data); else { setRows([]); setErr(errorText(r)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function check(id: string) {
    setErr("");
    const r = await api("POST", `/v1/admin/providers/${id}/check`, {});
    if (!r.ok) setErr(errorText(r));
    await load();
  }
  async function set(id: string, body: Record<string, unknown>) {
    setErr("");
    const r = await api("POST", `/v1/admin/providers/${id}/set`, body);
    if (!r.ok) setErr(errorText(r));
    await load();
  }
  return (
    <>
      <div className="pagehead"><h1>{t("pr.title")}</h1><p>{t("pr.description")}</p></div>
      {err && <Alert>{err}</Alert>}
      {rows === null ? <Loading /> : rows.length === 0 ? <Empty title={t("pr.none")} /> : (
        <div className="tablewrap"><table>
          <thead><tr><th scope="col">{t("pr.key")}</th><th scope="col">{t("pr.channel")}</th><th scope="col">{t("pr.priority")}</th><th scope="col">{t("pr.weight")}</th><th scope="col">{t("pr.credentials")}</th><th scope="col">{t("pr.health")}</th><th scope="col">{t("pr.successRate")}</th><th scope="col">{t("pr.lastCheck")}</th><th scope="col">{t("pr.state")}</th><th scope="col">{t("pr.actions")}</th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id}>
              <td>{p.key}</td><td>{p.channel}</td><td>{p.priority}</td><td>{p.weight}</td>
              <td>{p.credentialsConfigured === null ? t("pr.external") : p.credentialsConfigured ? <span className="chip ok">{t("pr.configured")}</span> : <span className="chip bad">{t("pr.missing")}</span>}</td>
              <td><span className={`chip ${p.health === "healthy" || p.health === "ok" ? "ok" : p.health === "degraded" ? "warn" : "bad"}`}>{p.health === "healthy" || p.health === "ok" ? t("rt.enabled") : p.health === "degraded" ? t("rt.maintenance") : t("rt.disabled")}</span></td>
              <td>{p.successRate === null ? "—" : `${(p.successRate * 100).toFixed(1)}%`}</td>
              <td>{p.checkedAt ? new Date(p.checkedAt).toLocaleString() : t("pr.never")}</td>
              <td><span className={`chip ${p.enabled && !p.maintenance ? "ok" : p.maintenance ? "warn" : "bad"}`}>{p.maintenance ? t("pr.maintenance") : p.enabled ? t("pr.enable") : t("pr.disable")}</span></td>
              <td>{isSuper ? <><button className="btn small ghost" onClick={() => void check(p.id)}>{t("pr.checkNow")}</button>{" "}<button className="btn small" onClick={() => void set(p.id, { enabled: !p.enabled })}>{p.enabled ? t("pr.disable") : t("pr.enable")}</button>{" "}<button className="btn small" onClick={() => void set(p.id, { maintenance: !p.maintenance })}>{p.maintenance ? t("pr.endMaintenance") : t("pr.maintenance")}</button></> : <span className="muted">{t("pr.superOnly")}</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  );
}
