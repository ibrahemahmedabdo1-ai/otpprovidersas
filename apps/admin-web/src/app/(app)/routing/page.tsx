"use client";
import { useCallback, useEffect, useState } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText } from "../../../lib/api";

type Channel = "email" | "whatsapp";
type Route = { providerId: string; channel: Channel; enabled: boolean; priority: number; weight: number };
type Project = { id: string; name: string; organization: string; routes: Route[] };
type Provider = { id: string; key: string; channel: Channel; enabled: boolean; maintenance: boolean; priority: number; weight: number; health: string };
type Data = { projects: Project[]; providers: Provider[] };
type Edit = { enabled: boolean; priority: number; weight: number };

export default function ProjectRoutingPage() {
  const { user } = useApp();
  const isSuper = user?.role === "super_admin";
  const [data, setData] = useState<Data | null>(null);
  const [projectId, setProjectId] = useState("");
  const [channel, setChannel] = useState<Channel>("email");
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const r = await api<Data>("GET", "/v1/admin/routing");
    if (r.ok && r.data) {
      setData(r.data);
      if (!projectId && r.data.projects[0]) setProjectId(r.data.projects[0].id);
      setErr("");
    } else setErr(errorText(r));
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  const project = data?.projects.find((p) => p.id === projectId) ?? data?.projects[0];
  const providers = (data?.providers ?? []).filter((p) => p.channel === channel);
  const configured = Boolean(project?.routes.some((r) => r.channel === channel));

  useEffect(() => {
    if (!project || !data) { setEdits({}); return; }
    const next: Record<string, Edit> = {};
    for (const p of providers) {
      const saved = project.routes.find((r) => r.channel === channel && r.providerId === p.id);
      next[p.id] = saved
        ? { enabled: saved.enabled, priority: saved.priority, weight: saved.weight }
        : { enabled: !configured, priority: p.priority, weight: p.weight };
    }
    setEdits(next);
  }, [project?.id, channel, data]);

  function edit(id: string, patch: Partial<Edit>) {
    setEdits((current) => ({ ...current, [id]: { ...(current[id] ?? { enabled: false, priority: 100, weight: 100 }), ...patch } }));
  }

  async function save() {
    if (!project) return;
    setBusy(true); setErr(""); setNotice("");
    const routes = providers.map((p) => ({ providerId: p.id, ...(edits[p.id] ?? { enabled: false, priority: p.priority, weight: p.weight }) }));
    const r = await api("POST", `/v1/admin/projects/${project.id}/routing`, { channel, routes });
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); return; }
    setNotice("Project routing rules saved.");
    await load();
  }

  async function reset() {
    if (!project) return;
    setBusy(true); setErr(""); setNotice("");
    const r = await api("POST", `/v1/admin/projects/${project.id}/routing`, { channel, routes: [] });
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); return; }
    setNotice("This project now uses the global provider priority for this channel.");
    await load();
  }

  return (
    <>
      <div className="pagehead">
        <h1>Project routing</h1>
        <p>Choose which providers a project may use and set its provider order. Projects without explicit rules use the global provider priority.</p>
      </div>
      {err && <Alert>{err}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {!data ? (err ? null : <Loading />) : data.projects.length === 0 ? (
        <Empty title="No customer projects yet" />
      ) : (
        <>
          <div className="card">
            <div className="row" style={{ gap: "1rem", flexWrap: "wrap" }}>
              <label className="field">
                <span>Project</span>
                <select value={project?.id ?? ""} onChange={(e) => setProjectId(e.target.value)}>
                  {data.projects.map((p) => <option key={p.id} value={p.id}>{p.organization} — {p.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Channel</span>
                <select value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
                  <option value="email">Email</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
              </label>
            </div>
            <p className="hint">
              {configured
                ? "Explicit project rules are active. Disabled routes are excluded; if all are disabled, sending fails closed."
                : "No project-specific rules are saved. The project currently follows global provider priority."}
            </p>
          </div>
          {providers.length === 0 ? <Empty title={`No ${channel} providers configured`} /> : (
            <div className="tablewrap">
              <table>
                <thead><tr><th scope="col">Use</th><th scope="col">Provider</th><th scope="col">Current health</th><th scope="col">Global state</th><th scope="col">Project priority</th><th scope="col">Weight</th></tr></thead>
                <tbody>
                  {providers.map((p) => {
                    const value = edits[p.id] ?? { enabled: !configured, priority: p.priority, weight: p.weight };
                    return (
                      <tr key={p.id}>
                        <td><input aria-label={`Use ${p.key}`} type="checkbox" checked={value.enabled} disabled={!isSuper || busy} onChange={(e) => edit(p.id, { enabled: e.target.checked })} /></td>
                        <td>{p.key}</td>
                        <td><span className={`chip ${p.health === "healthy" ? "ok" : p.health === "degraded" ? "warn" : "bad"}`}>{p.health}</span></td>
                        <td>{p.maintenance ? "Maintenance" : p.enabled ? "Enabled" : "Disabled"}</td>
                        <td><input aria-label={`Priority for ${p.key}`} type="number" min="0" max="10000" value={value.priority} disabled={!isSuper || busy} onChange={(e) => edit(p.id, { priority: Number(e.target.value) })} /></td>
                        <td><input aria-label={`Weight for ${p.key}`} type="number" min="0" max="10000" value={value.weight} disabled={!isSuper || busy} onChange={(e) => edit(p.id, { weight: Number(e.target.value) })} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="row" style={{ gap: ".75rem", marginTop: "1rem", flexWrap: "wrap" }}>
            <button className="btn" disabled={!isSuper || busy || providers.length === 0} onClick={() => void save()}>{busy ? "Saving…" : "Save project rules"}</button>
            <button className="btn ghost" disabled={!isSuper || busy || !configured} onClick={() => void reset()}>Use global routing</button>
            {!isSuper && <span className="muted">Only Super Admin can change production routing.</span>}
          </div>
        </>
      )}
    </>
  );
}
