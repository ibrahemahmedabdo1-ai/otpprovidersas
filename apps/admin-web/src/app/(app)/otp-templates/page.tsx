"use client";
import { useCallback,useEffect,useState } from "react";
import { Alert,Empty,Loading } from "../../../components/ui";
import { api,errorText,fmtDate } from "../../../lib/api";
import { useApp } from "../../../components/Providers";

type Template={id:string;projectId:string;projectName:string;organization:string;channel:"email"|"whatsapp";locale:string;name:string;subject:string;body:string;status:string;version:number;isDefault:boolean;reviewNote:string|null;createdAt:string;createdBy:string};
export default function OtpTemplatesPage(){
 const {t}=useApp(); const [rows,setRows]=useState<Template[]|null>(null);const [status,setStatus]=useState("pending");const [err,setErr]=useState("");const [busy,setBusy]=useState("");
 const load=useCallback(async()=>{setRows(null);const r=await api<Template[]>("GET",`/v1/admin/otp-templates?status=${status}`);if(r.ok&&Array.isArray(r.data)){setRows(r.data);setErr("");}else{setRows([]);setErr(errorText(r));}},[status]);
 useEffect(()=>{void load();},[load]);
 async function review(id:string,decision:"approve"|"reject"){setBusy(id);setErr("");const r=await api("POST",`/v1/admin/otp-templates/${id}/review`,{decision});setBusy("");if(!r.ok)setErr(errorText(r));await load();}
 async function remove(id:string){if(!window.confirm(t("ot.deleteConfirm")))return;setBusy(id);setErr("");const r=await api("DELETE",`/v1/admin/otp-templates/${id}`);setBusy("");if(!r.ok){setErr(errorText(r));return;}await load();}
 return <><div className="pagehead"><h1>{t("ot.title")}</h1><p>{t("ot.sub")}</p></div>
 {err&&<Alert>{err}</Alert>}
 <div className="row" style={{gap:".5rem",marginBottom:"1rem"}}>{(["pending","approved","rejected"] as const).map(x=><button key={x} className={status===x?"btn":"btn ghost"} onClick={()=>setStatus(x)}>{t(("ot."+x) as "ot.pending")}</button>)}</div>
 {rows===null?<Loading/>:rows.length===0?<Empty title={t("ot.empty")}/>:<div className="grid">{rows.map(x=><section className="card" key={x.id}>
 <div className="row" style={{justifyContent:"space-between",gap:"1rem"}}><strong>{x.name} · v{x.version}</strong><span className={`chip ${x.status==="approved"?"ok":x.status==="rejected"?"bad":"warn"}`}>{x.status}</span></div>
 <p className="muted">{x.organization} / {x.projectName} · {x.channel.toUpperCase()} · {x.locale} · {fmtDate(x.createdAt)} · {x.createdBy}</p>
 {x.subject&&<p><strong>{t("ot.subject")}:</strong> {x.subject}</p>}<pre style={{whiteSpace:"pre-wrap",fontFamily:"inherit"}}>{x.body}</pre>
 {x.reviewNote&&<p>{t("ot.note")}: {x.reviewNote}</p>}
 {x.isDefault&&<p className="chip ok">{t("ot.default")}</p>}
 {(x.status==="pending"||!x.isDefault)&&<div className="row">{x.status==="pending"&&<><button className="btn" disabled={!!busy} onClick={()=>void review(x.id,"approve")}>{t("ot.approve")}</button><button className="btn ghost" disabled={!!busy} onClick={()=>void review(x.id,"reject")}>{t("ot.reject")}</button></>}{!x.isDefault&&<button className="btn ghost" disabled={!!busy} onClick={()=>void remove(x.id)}>{busy===x.id?t("ot.deleting"):t("ot.delete")}</button>}</div>}
 </section>)}</div>}</>;
}
