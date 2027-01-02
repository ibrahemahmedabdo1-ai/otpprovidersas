"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Empty, Loading } from "../../../components/ui";
import { useApp } from "../../../components/Providers";
import { api, errorText, fmtDate } from "../../../lib/api";
import { COPY, type Copy } from "./labels";

type Any = Record<string, any>;
type Content = { subject: string; preview?: string; body: string };
type Draft = { id?: string; name: string; kind: string; category: string; recurrence: string; content: Record<string, Content>; segment: Any };
const LOCALES = ["ar", "en", "ru", "es", "de", "zh"];
const CATEGORIES = ["product", "offers", "seasonal", "newsletter", "education"];
const VARIABLES = ["customer_name", "company_name", "email", "country", "preferred_language", "dashboard_url", "support_email", "service_name", "campaign_name", "current_year"];
const emptyDraft = (kind: string): Draft => ({ name: "", kind, category: kind === "seasonal" ? "seasonal" : "product", recurrence: "none", content: {}, segment: {} });
const BASE = "/v1/admin/communications";

/** Loads a resource and reloads it when asked. */
function useResource<T>(path: string, fail: (m: string) => void, version: number) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    void api<T>("GET", path).then((r) => { if (!live) return; if (r.ok && r.data) setData(r.data); else fail(problem(r)); });
    return () => { live = false; };
  }, [path, version, fail]);
  return data;
}
const problem = (r: any) => (r.data?.fields ? Object.entries(r.data.fields).map(([k, v]) => `${k}: ${v}`).join(" — ") : errorText(r));

function StatGrid({ c, stats }: { c: Copy; stats: Any }) {
  return <div className="grid">{Object.entries(c.stats).map(([k, label]) => <div className="stat" key={k}><div className="stat-label">{label}</div><div className="stat-value">{stats?.[k] ?? 0}</div></div>)}</div>;
}
function Table({ head, rows }: { head: string[]; rows: (string | number | React.ReactNode)[][] }) {
  return <div className="tablewrap"><table><thead><tr>{head.map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>;
}
function downloadCsv(name: string, head: string[], rows: (string | number)[][]) {
  // A leading =, +, - or @ would be run as a formula by spreadsheet programs.
  const cell = (v: string | number) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const url = URL.createObjectURL(new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

function SegmentFields({ c, value, onChange }: { c: Copy; value: Any; onChange: (v: Any) => void }) {
  const set = (k: string, v: unknown) => { const next = { ...value }; if (v === "" || v === false || (Array.isArray(v) && !v.length)) delete next[k]; else next[k] = v; onChange(next); };
  const f = c.filters;
  return (
    <div className="grid">
      <label>{f.accountStatus}<select value={value.accountStatus ?? ""} onChange={(e) => set("accountStatus", e.target.value)}><option value="">{f.any}</option><option value="active">{f.active}</option><option value="pending">{f.pending}</option></select></label>
      {(["usedEmail", "usedWhatsapp", "usingApi", "hasDeposit", "lowBalance"] as const).map((k) => <label key={k} className="row" style={{ gap: ".5rem" }}><input type="checkbox" style={{ width: "auto" }} checked={!!value[k]} onChange={(e) => set(k, e.target.checked)} />{f[k]}</label>)}
      {(["inactiveDays", "registeredWithinDays"] as const).map((k) => <label key={k}>{f[k]}<input type="number" min={1} value={value[k] ?? ""} onChange={(e) => set(k, e.target.value && Number(e.target.value))} /></label>)}
      {(["registeredFrom", "registeredTo"] as const).map((k) => <label key={k}>{f[k]}<input type="date" value={value[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></label>)}
      <label>{f.countries}<input dir="ltr" defaultValue={(value.countries ?? []).join(",")} onBlur={(e) => set("countries", e.target.value.toUpperCase().split(/[,\s]+/).filter(Boolean))} /></label>
      <label>{f.locales}<input dir="ltr" defaultValue={(value.locales ?? []).join(",")} onBlur={(e) => set("locales", e.target.value.toLowerCase().split(/[,\s]+/).filter(Boolean))} /></label>
    </div>
  );
}

function Editor({ c, initial, segments, done, fail, note }: { c: Copy; initial: Draft; segments: Any[]; done: () => void; fail: (m: string) => void; note: (m: string) => void }) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [lang, setLang] = useState(Object.keys(initial.content)[0] ?? "ar");
  const [shown, setShown] = useState<{ subject: string; html: string } | null>(null);
  const [width, setWidth] = useState(640);
  const [counts, setCounts] = useState<Any | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const text = draft.content[lang] ?? { subject: "", preview: "", body: "" };
  const setText = (patch: Partial<Content>) => setDraft((d) => ({ ...d, content: { ...d.content, [lang]: { ...text, ...patch } } }));
  const insert = (snippet: string) => {
    const el = area.current, at = el?.selectionStart ?? text.body.length, end = el?.selectionEnd ?? at;
    setText({ body: text.body.slice(0, at) + snippet + text.body.slice(end) }); el?.focus();
  };
  const filled = () => ({ ...draft, content: Object.fromEntries(Object.entries(draft.content).filter(([, v]) => v.subject || v.body)) });
  const call = async (path: string, body: unknown) => { setBusy(true); const r = await api<Any>("POST", `${BASE}${path}`, body); setBusy(false); if (!r.ok) fail(problem(r)); return r.ok ? r.data : null; };
  const save = async () => { if (await call(draft.id ? `/campaigns/${draft.id}` : "/campaigns", filled())) { note(c.saved); done(); } };
  const preview = async () => { const r = await call("/preview", { ...filled(), locale: lang }); if (r) setShown(r as never); };
  const test = async () => { const r = await call("/test", { ...filled(), locale: lang }); if (r) note(`${c.testSent} ${r.queuedTo}`); };
  const count = async () => { const r = await call("/audience", draft); if (r) setCounts(r); };
  const saveTemplate = async () => { if (await call("/templates", { name: draft.name, locale: lang, ...text })) note(c.saved); };

  return (
    <section className="card">
      <div className="grid">
        <label>{c.name}<input value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        {draft.kind !== "announcement" && <label>{c.category}<select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>{CATEGORIES.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>}
        <label>{c.yearly}<select value={draft.recurrence} onChange={(e) => setDraft({ ...draft, recurrence: e.target.value })}><option value="none">{c.none}</option><option value="yearly">{c.everyYear}</option><option value="hijri_yearly">{c.hijriYear}</option></select></label>
        <label>{c.language}<select value={lang} onChange={(e) => setLang(e.target.value)}>{LOCALES.map((l) => <option key={l} value={l}>{l}{draft.content[l]?.body ? " ✓" : ""}</option>)}</select></label>
      </div>
      <label>{c.subject}<input value={text.subject} maxLength={200} dir="auto" onChange={(e) => setText({ subject: e.target.value })} /></label>
      <label>{c.previewText}<input value={text.preview ?? ""} maxLength={200} dir="auto" onChange={(e) => setText({ preview: e.target.value })} /></label>
      <div className="row" style={{ gap: ".4rem", flexWrap: "wrap", margin: ".6rem 0" }}>
        <button type="button" className="btn ghost" onClick={() => insert("\n\n# ")}>{c.insert.heading}</button>
        <button type="button" className="btn ghost" onClick={() => insert("\n\n[[Open|{{dashboard_url}}]]\n\n")}>{c.insert.button}</button>
        <button type="button" className="btn ghost" onClick={() => insert("[text](https://)")}>{c.insert.link}</button>
        <button type="button" className="btn ghost" onClick={() => insert("\n\n![image](https://)\n\n")}>{c.insert.image}</button>
        <button type="button" className="btn ghost" onClick={() => insert("**text**")}>{c.insert.bold}</button>
        <select aria-label={c.insert.variable} style={{ width: "auto" }} value="" onChange={(e) => e.target.value && insert(`{{${e.target.value}}}`)}><option value="">{c.insert.variable}</option>{VARIABLES.map((v) => <option key={v} value={v}>{v}</option>)}</select>
      </div>
      <label>{c.body}<textarea ref={area} rows={10} dir="auto" value={text.body} onChange={(e) => setText({ body: e.target.value })} /></label>
      <h3>{c.audience}</h3>
      {segments.length > 0 && <label>{c.savedSegments}<select value="" onChange={(e) => { const s = segments.find((x) => x.id === e.target.value); if (s) setDraft({ ...draft, segment: s.filters }); }}><option value="">—</option>{segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      <SegmentFields key={JSON.stringify([draft.segment.countries, draft.segment.locales])} c={c} value={draft.segment} onChange={(segment) => setDraft((d) => ({ ...d, segment }))} />
      {counts && <div className="grid">{[[c.matching, counts.matching], [c.eligible, counts.eligible], [c.unsubscribedCount, counts.unsubscribed], [c.suppressed, counts.suppressed], [c.unverified, counts.unverified], [c.days, counts.estimatedDays]].map(([l, v]) => <div className="stat" key={l}><div className="stat-label">{l}</div><div className="stat-value">{v}</div></div>)}</div>}
      <div className="row" style={{ gap: ".5rem", flexWrap: "wrap" }}>
        <button className="btn" disabled={busy || draft.name.trim().length < 2} onClick={() => void save()}>{c.save}</button>
        <button className="btn ghost" disabled={busy} onClick={() => void preview()}>{c.preview}</button>
        <button className="btn ghost" disabled={busy} onClick={() => void test()}>{c.test}</button>
        <button className="btn ghost" disabled={busy} onClick={() => void count()}>{c.countAudience}</button>
        <button className="btn ghost" disabled={busy || draft.name.trim().length < 2} onClick={() => void saveTemplate()}>{c.saveTemplate}</button>
      </div>
      {shown && (
        <div style={{ marginTop: "1rem" }}>
          <div className="row" style={{ gap: ".5rem" }}><button className="btn ghost" onClick={() => setWidth(640)}>{c.desktop}</button><button className="btn ghost" onClick={() => setWidth(360)}>{c.mobile}</button></div>
          <p><strong dir="auto">{shown.subject}</strong></p>
          {/* sandbox="" runs no scripts and gives the preview no access to this page */}
          <iframe title={c.preview} sandbox="" srcDoc={shown.html} style={{ width, maxWidth: "100%", height: 460, border: "1px solid var(--line)", borderRadius: 12, background: "#fff" }} />
        </div>
      )}
    </section>
  );
}

function Campaigns({ c, kind, seed, fail, note, isOwner }: { c: Copy; kind: string; seed: Draft | null; fail: (m: string) => void; note: (m: string) => void; isOwner: boolean }) {
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<Draft | null>(seed);
  const [report, setReport] = useState<Any | null>(null);
  const [when, setWhen] = useState<Record<string, string>>({});
  const all = useResource<Any[]>(`${BASE}/campaigns`, fail, version);
  const segments = useResource<Any[]>(`${BASE}/segments`, fail, 0) ?? [];
  const rows = (all ?? []).filter((x) => x.kind === kind);
  const act = async (id: string, action: string, body: Any = {}) => {
    if (action === "send" && !window.confirm(c.confirmSend)) return;
    if (action === "schedule" && !window.confirm(c.confirmSchedule)) return;
    const r = await api("POST", `${BASE}/campaigns/${id}/action`, { action, confirm: true, ...body });
    if (!r.ok) fail(problem(r));
    setVersion((v) => v + 1);
  };
  const open = async (id: string) => { const r = await api<Any>("GET", `${BASE}/campaigns/${id}`); if (r.ok) setReport(r.data); else fail(problem(r)); };
  const allowed = (status: string): string[] => ({
    draft: ["submit", "duplicate", "cancel"], pending_approval: [...(isOwner ? ["approve", "reject"] : []), "cancel"], approved: [...(isOwner ? ["send", "schedule", "reject"] : []), "cancel"],
    scheduled: ["pause", "cancel"], sending: ["pause", "cancel"], paused: [...(isOwner ? ["resume"] : []), "cancel"], sent: ["duplicate"], cancelled: ["duplicate"],
  } as Record<string, string[]>)[status] ?? [];

  return (
    <>
      <button className="btn" onClick={() => setEditing(emptyDraft(kind))}>{c.newCampaign}</button>
      {editing && <Editor key={editing.id ?? `new-${editing.name}`} c={c} initial={editing} segments={segments} fail={fail} note={note} done={() => { setEditing(null); setVersion((v) => v + 1); }} />}
      {all === null ? <Loading /> : rows.length === 0 ? <Empty title={c.empty} /> : rows.map((x) => (
        <section className="card" key={x.id}>
          <div className="row" style={{ justifyContent: "space-between" }}><strong>{x.name}</strong><span className="chip">{c.status[x.status as keyof typeof c.status]}</span></div>
          <p className="muted">{x.scheduledAt ? fmtDate(x.scheduledAt) : fmtDate(x.createdAt)} · {c.stats.accepted}: {x.stats?.accepted ?? 0} · {c.stats.delivered}: {x.stats?.delivered ?? 0}</p>
          <div className="row" style={{ gap: ".5rem", flexWrap: "wrap" }}>
            {["draft", "pending_approval", "approved"].includes(x.status) && <button className="btn ghost" onClick={() => setEditing({ id: x.id, name: x.name, kind: x.kind, category: x.category, recurrence: x.recurrence, content: x.content, segment: x.segment })}>{c.edit}</button>}
            {allowed(x.status).map((a) => <button key={a} className={a === "approve" || a === "send" ? "btn" : "btn ghost"} onClick={() => void act(x.id, a, a === "schedule" ? { scheduledAt: when[x.id] ? new Date(when[x.id]!).toISOString() : "" } : {})}>{c.actions[a as keyof typeof c.actions]}</button>)}
            <button className="btn ghost" onClick={() => void open(x.id)}>{c.report}</button>
          </div>
          {x.status === "approved" && isOwner && <label>{c.when}<input type="datetime-local" value={when[x.id] ?? ""} onChange={(e) => setWhen({ ...when, [x.id]: e.target.value })} /></label>}
          {report && report.campaign.id === x.id && <><StatGrid c={c} stats={report.stats} /><p className="muted">{c.approxOpens}</p></>}
        </section>
      ))}
    </>
  );
}

export default function Communications() {
  const { locale, user } = useApp();
  const c: Copy = locale === "ar" ? COPY.ar : COPY.en;
  const [tab, setTab] = useState<keyof Copy["tabs"]>("overview");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [version, setVersion] = useState(0);
  const [seed, setSeed] = useState<Draft | null>(null);
  const fail = useCallback((m: string) => { setOk(""); setErr(m); }, []);
  const note = useCallback((m: string) => { setErr(""); setOk(m); }, []);
  const isOwner = user?.role === "super_admin";

  return (
    <>
      <div className="pagehead"><h1>{c.title}</h1><p>{c.sub}</p></div>
      {err && <Alert>{err}</Alert>}
      {ok && <Alert kind="ok">{ok}</Alert>}
      <div className="row" style={{ gap: ".4rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        {(Object.keys(c.tabs) as (keyof Copy["tabs"])[]).map((k) => <button key={k} className={tab === k ? "btn" : "btn ghost"} onClick={() => { setTab(k); setSeed(null); setErr(""); setOk(""); }}>{c.tabs[k]}</button>)}
      </div>
      {tab === "campaigns" && <Campaigns key="marketing" c={c} kind="marketing" seed={seed} fail={fail} note={note} isOwner={isOwner} />}
      {tab === "announcements" && <Campaigns key="announcement" c={c} kind="announcement" seed={seed} fail={fail} note={note} isOwner={isOwner} />}
      {tab === "seasonal" && <><Seasonal c={c} locale={locale} fail={fail} use={setSeed} /><Campaigns key={`seasonal-${seed?.name ?? ""}`} c={c} kind="seasonal" seed={seed} fail={fail} note={note} isOwner={isOwner} /></>}
      {["overview", "analytics"].includes(tab) && <Overview c={c} fail={fail} analytics={tab === "analytics"} />}
      {tab === "automations" && <Automations c={c} locale={locale} fail={fail} version={version} reload={() => setVersion((v) => v + 1)} isOwner={isOwner} />}
      {tab === "templates" && <Templates c={c} locale={locale} fail={fail} use={(d) => { setSeed(d); setTab("campaigns"); }} />}
      {tab === "segments" && <Segments c={c} fail={fail} note={note} />}
      {tab === "calendar" && <Calendar c={c} locale={locale} fail={fail} />}
      {tab === "consent" && <Consent c={c} fail={fail} note={note} />}
      {tab === "history" && <History c={c} fail={fail} />}
      {tab === "settings" && <Settings c={c} fail={fail} note={note} isOwner={isOwner} />}
    </>
  );
}

function Overview({ c, fail, analytics }: { c: Copy; fail: (m: string) => void; analytics: boolean }) {
  const d = useResource<Any>(BASE, fail, 0);
  if (!d) return <Loading />;
  const keys = Object.keys(c.stats) as (keyof Copy["stats"])[];
  const head = ["", ...keys.map((k) => c.stats[k])];
  const table = (title: string, rows: Any[]) => <><h3>{title}</h3>{rows.length ? <Table head={head} rows={rows.map((r) => [r.key, ...keys.map((k) => r[k] ?? 0)])} /> : <Empty title={c.empty} />}</>;
  return (
    <>
      <div className="grid">
        <div className="stat big"><div className="stat-label">{c.health}</div><div className="stat-value">{c.levels[d.health.level as keyof Copy["levels"]]}</div><div className="stat-hint">{c.stats.hardBounces}: {(d.health.bounceRate * 100).toFixed(1)}% · {c.stats.complaints}: {d.health.complaints}</div></div>
        {d.campaigns.map((x: Any) => <div className="stat" key={x.status}><div className="stat-label">{c.status[x.status as keyof Copy["status"]]}</div><div className="stat-value">{x.n}</div></div>)}
      </div>
      <StatGrid c={c} stats={d.last30} />
      <p className="muted">{c.approxOpens}</p>
      {analytics && <>
        {table(c.monthly, d.monthly)}{table(c.byLocale, d.byLocale)}{table(c.byCountry, d.byCountry)}
        <button className="btn ghost" onClick={() => downloadCsv("communications-report.csv", head, [...d.monthly, ...d.byLocale, ...d.byCountry].map((r: Any) => [r.key, ...keys.map((k) => r[k] ?? 0)]))}>{c.exportCsv}</button>
      </>}
    </>
  );
}

function Automations({ c, locale, fail, version, reload, isOwner }: { c: Copy; locale: string; fail: (m: string) => void; version: number; reload: () => void; isOwner: boolean }) {
  const rows = useResource<Any[]>(`${BASE}/automations`, fail, version);
  const toggle = async (key: string, enabled: boolean) => { const r = await api("POST", `${BASE}/automations/${key}`, { enabled }); if (!r.ok) fail(problem(r)); reload(); };
  if (!rows) return <Loading />;
  return <><p className="muted">{c.autoNote}</p>{rows.map((x) => {
    const t = x.content[locale === "ar" ? "ar" : "en"];
    return (
      <section className="card" key={x.key}>
        <div className="row" style={{ justifyContent: "space-between" }}><strong>{t.subject}</strong><span className={`chip ${x.enabled ? "ok" : ""}`}>{x.enabled ? c.enabled : c.disabled}</span></div>
        <p className="muted" style={{ whiteSpace: "pre-wrap" }}>{t.body.split("\n\n").slice(2, -1).join("\n")}</p>
        <p className="muted">{c.stats.selected}: {x.messages}</p>
        {isOwner && <button className={x.enabled ? "btn ghost" : "btn"} onClick={() => void toggle(x.key, !x.enabled)}>{x.enabled ? c.turnOff : c.turnOn}</button>}
      </section>
    );
  })}</>;
}

const occasionDraft = (key: string, calendar: string, content: Any): Draft => ({ ...emptyDraft("seasonal"), name: `${key} ${new Date().getFullYear()}`, content, recurrence: calendar === "hijri" ? "hijri_yearly" : "yearly" });

function Seasonal({ c, locale, fail, use }: { c: Copy; locale: string; fail: (m: string) => void; use: (d: Draft) => void }) {
  const cal = useResource<Any>(`${BASE}/calendar`, fail, 0);
  const tpl = useResource<Any>(`${BASE}/templates`, fail, 0);
  if (!cal || !tpl) return <Loading />;
  const dates = new Map<string, string>(cal.occasions.map((o: Any) => [o.key, o.date]));
  return <><p className="muted">{c.estimated}</p><Table head={[c.occasion, c.date, ""]} rows={[...tpl.builtIn].sort((a: Any, b: Any) => (dates.get(a.key) ?? "9").localeCompare(dates.get(b.key) ?? "9")).map((o: Any) => [
    o.content[locale === "ar" ? "ar" : "en"].subject, <span dir="ltr" key="d">{dates.get(o.key) ?? "—"}</span>,
    <button key="u" className="btn ghost" onClick={() => use(occasionDraft(o.key, o.calendar, o.content))}>{c.use}</button>,
  ])} /></>;
}

function Templates({ c, locale, fail, use }: { c: Copy; locale: string; fail: (m: string) => void; use: (d: Draft) => void }) {
  const d = useResource<Any>(`${BASE}/templates`, fail, 0);
  if (!d) return <Loading />;
  const lang = locale === "ar" ? "ar" : "en";
  return <Table head={[c.templateName, c.subject, ""]} rows={[
    ...d.saved.map((t: Any) => [`${t.name} (${t.locale})`, t.subject, <button key="s" className="btn ghost" onClick={() => use({ ...emptyDraft("marketing"), name: t.name, content: { [t.locale]: { subject: t.subject, preview: t.preview, body: t.body } } })}>{c.use}</button>]),
    ...d.builtIn.map((t: Any) => [t.key, t.content[lang].subject, <button key="b" className="btn ghost" onClick={() => use({ ...emptyDraft("marketing"), name: t.key, content: t.content })}>{c.use}</button>]),
  ]} />;
}

function Segments({ c, fail, note }: { c: Copy; fail: (m: string) => void; note: (m: string) => void }) {
  const [version, setVersion] = useState(0);
  const [name, setName] = useState("");
  const [filters, setFilters] = useState<Any>({});
  const [counts, setCounts] = useState<Any | null>(null);
  const rows = useResource<Any[]>(`${BASE}/segments`, fail, version) ?? [];
  const save = async () => { const r = await api("POST", `${BASE}/segments`, { name, filters }); if (r.ok) { note(c.saved); setVersion((v) => v + 1); } else fail(problem(r)); };
  const count = async () => { const r = await api<Any>("POST", `${BASE}/audience`, { segment: filters }); if (r.ok) setCounts(r.data); else fail(problem(r)); };
  return (
    <section className="card">
      <label>{c.segmentName}<input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
      <SegmentFields c={c} value={filters} onChange={setFilters} />
      <div className="row" style={{ gap: ".5rem" }}><button className="btn" disabled={name.trim().length < 2} onClick={() => void save()}>{c.saveSegment}</button><button className="btn ghost" onClick={() => void count()}>{c.countAudience}</button></div>
      {counts && <p>{c.matching}: {counts.matching} · {c.eligible}: {counts.eligible} · {c.unsubscribedCount}: {counts.unsubscribed} · {c.suppressed}: {counts.suppressed}</p>}
      <h3>{c.savedSegments}</h3>
      {rows.length ? <ul>{rows.map((s) => <li key={s.id}><strong>{s.name}</strong> <span dir="ltr" className="muted">{JSON.stringify(s.filters)}</span></li>)}</ul> : <Empty title={c.empty} />}
    </section>
  );
}

function Calendar({ c, locale, fail }: { c: Copy; locale: string; fail: (m: string) => void }) {
  const d = useResource<Any>(`${BASE}/calendar`, fail, 0);
  if (!d) return <Loading />;
  const lang = locale === "ar" ? "ar" : "en";
  const items = [
    ...d.occasions.map((o: Any) => ({ date: o.date, title: o.title[lang], tag: c.occasion })),
    ...d.campaigns.filter((x: Any) => x.scheduledAt).map((x: Any) => ({ date: x.scheduledAt.slice(0, 10), title: x.name, tag: c.status[x.status as keyof Copy["status"]] })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const months = [...new Set(items.map((i) => i.date.slice(0, 7)))];
  return (
    <>
      <p className="muted">{c.estimated} · {d.timezone}</p>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", alignItems: "start" }}>{months.map((m) => (
        <section className="card" key={m}><h3 dir="ltr">{m}</h3>{items.filter((i) => i.date.startsWith(m)).map((i, n) => <p key={n}><span dir="ltr" className="muted">{i.date.slice(8)}</span> · {i.title} <span className="chip">{i.tag}</span></p>)}</section>
      ))}</div>
      {d.automations.length > 0 && <p>{c.tabs.automations}: <span dir="ltr">{d.automations.join(", ")}</span></p>}
    </>
  );
}

function Consent({ c, fail, note }: { c: Copy; fail: (m: string) => void; note: (m: string) => void }) {
  const [version, setVersion] = useState(0);
  const [email, setEmail] = useState("");
  const consents = useResource<Any[]>(`${BASE}/consents`, fail, version);
  const blocked = useResource<Any[]>(`${BASE}/suppressions`, fail, version);
  const add = async () => { const r = await api("POST", `${BASE}/suppressions`, { email }); if (r.ok) { note(c.saved); setEmail(""); setVersion((v) => v + 1); } else fail(problem(r)); };
  if (!consents || !blocked) return <Loading />;
  return (
    <>
      <h3>{c.consents}</h3>
      {consents.length ? <Table head={[c.email, c.class, c.category, c.source, c.created]} rows={consents.map((x) => [x.email, x.status, x.categories.join(", "), x.source ?? "", fmtDate(x.updatedAt)])} /> : <Empty title={c.empty} />}
      <h3>{c.suppressions}</h3>
      <div className="row" style={{ gap: ".5rem" }}><input type="email" dir="ltr" value={email} aria-label={c.email} onChange={(e) => setEmail(e.target.value)} /><button className="btn ghost" disabled={!email} onClick={() => void add()}>{c.addSuppression}</button></div>
      {blocked.length ? <Table head={[c.email, c.reason, c.created]} rows={blocked.map((x) => [x.email, x.reason, fmtDate(x.createdAt)])} /> : <Empty title={c.empty} />}
    </>
  );
}

function History({ c, fail }: { c: Copy; fail: (m: string) => void }) {
  const rows = useResource<Any[]>(`${BASE}/history`, fail, 0);
  if (!rows) return <Loading />;
  return rows.length ? <Table head={[c.email, c.class, c.subject, c.category, c.created]} rows={rows.map((x) => [x.email, x.automation ?? x.class, x.subject, `${x.status}${x.error ? ` (${x.error})` : ""}`, fmtDate(x.createdAt)])} /> : <Empty title={c.empty} />;
}

function Settings({ c, fail, note, isOwner }: { c: Copy; fail: (m: string) => void; note: (m: string) => void; isOwner: boolean }) {
  const d = useResource<Any>(BASE, fail, 0);
  const [values, setValues] = useState<Any | null>(null);
  useEffect(() => { if (d) setValues(d.settings); }, [d]);
  if (!values) return <Loading />;
  const save = async () => { const r = await api("POST", `${BASE}/settings`, values); if (r.ok) note(c.saved); else fail(problem(r)); };
  return (
    <section className="card">
      <p className="muted">{c.quota}</p>
      <div className="grid">{(Object.keys(c.settings) as (keyof Copy["settings"])[]).map((k) => typeof values[k] === "boolean"
        ? <label key={k} className="row" style={{ gap: ".5rem" }}><input type="checkbox" style={{ width: "auto" }} checked={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.checked })} />{c.settings[k]}</label>
        : <label key={k}>{c.settings[k]}<input dir="ltr" type={typeof values[k] === "number" ? "number" : "text"} value={values[k]} onChange={(e) => setValues({ ...values, [k]: typeof d!.settings[k] === "number" ? Number(e.target.value) : e.target.value })} /></label>)}</div>
      {isOwner && <button className="btn" onClick={() => void save()}>{c.save}</button>}
    </section>
  );
}
